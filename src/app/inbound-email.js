/*
 * Copyright 2026 Pickup Baseball Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * @fileoverview Inbound Email -> Clubhouse `#announcements` Bridge (Resend Receiving).
 *
 * Handles Svix-verified `email.received` webhook events from Resend:
 * 1. Verifies the inbound email targets the configured secret `INBOUND_ANNOUNCEMENTS_RECIPIENT`.
 * 2. Fetches the full received email from Resend's Receiving API (`GET /emails/receiving/{id}`).
 * 3. Enforces sender allowlist (`INBOUND_ANNOUNCEMENTS_ALLOWED_SENDERS` or `ADMIN_EMAIL`)
 *    AND cryptographic SPF + DKIM + DMARC authentication (`pass`).
 * 4. Cleans plain text + links (stripping signatures & quoted reply threads), deduplicates
 *    atomically via `chat_meta`, inserts into `#announcements`, and schedules Web Push.
 *
 * @module app/inbound-email
 */

import { constantTimeEqual, normalizeMemberRole, sha256Hex } from './security.js';
import { ERROR_CODES, getRequestId, jsonError, logEvent } from './errors.js';
import { resolveConfig } from './config.js';
import { dispatchMessagePush, schedulePush } from './push-sender.js';

const RESEND_RECEIVING_API_BASE = 'https://api.resend.com/emails/receiving';
const SAFE_EMAIL_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;
const MAX_ANNOUNCEMENT_CHARS = 16000;

/**
 * Extract a normalized lowercase email address from a raw header/address value.
 * Handles `"Display Name <user@example.com>"`, `"<user@example.com>"`, and `"user@example.com"`.
 * @param {any} raw
 * @returns {string}
 */
export function extractEmailAddress(raw) {
  if (!raw) return '';
  if (typeof raw === 'object') {
    const candidate = raw.email || raw.address || raw.value || '';
    return extractEmailAddress(candidate);
  }
  const str = String(raw).trim();
  if (!str) return '';
  const angleMatch = str.match(/<([^<>\s@]+@[^<>\s@]+)>/);
  if (angleMatch && angleMatch[1]) {
    return angleMatch[1].trim().toLowerCase();
  }
  const bareMatch = str.match(/([^\s<>,;"']+@[^\s<>,;"']+)/);
  if (bareMatch && bareMatch[1]) {
    return bareMatch[1].trim().toLowerCase();
  }
  return '';
}

/**
 * Collect all normalized lowercase recipient addresses from Resend webhook + received email payloads.
 * Covers `to`, `cc`, `bcc`, `received_for`, and delivery headers so BCC sends are always matched.
 * @param {Record<string, any>|null|undefined} eventData
 * @param {Record<string, any>|null|undefined} receivedEmail
 * @returns {Set<string>}
 */
export function collectRecipientAddresses(eventData, receivedEmail) {
  /** @type {Set<string>} */
  const out = new Set();

  /** @param {any} val */
  const addValue = (val) => {
    if (!val) return;
    if (Array.isArray(val)) {
      for (const item of val) addValue(item);
      return;
    }
    if (typeof val === 'string') {
      for (const part of val.split(',')) {
        const addr = extractEmailAddress(part);
        if (addr) out.add(addr);
      }
      return;
    }
    const addr = extractEmailAddress(val);
    if (addr) out.add(addr);
  };

  for (const src of [eventData, receivedEmail]) {
    if (!src || typeof src !== 'object') continue;
    addValue(src.to);
    addValue(src.cc);
    addValue(src.bcc);
    addValue(src.received_for);
    if (src.headers && typeof src.headers === 'object') {
      addValue(getHeaderCaseInsensitive(src.headers, 'delivered-to'));
      addValue(getHeaderCaseInsensitive(src.headers, 'x-original-to'));
      addValue(getHeaderCaseInsensitive(src.headers, 'to'));
      addValue(getHeaderCaseInsensitive(src.headers, 'cc'));
    }
  }
  return out;
}

/**
 * Case-insensitive header lookup on a plain object or Headers instance.
 * @param {Record<string, any>|Headers|null|undefined} headers
 * @param {string} name
 * @returns {string}
 */
export function getHeaderCaseInsensitive(headers, name) {
  if (!headers) return '';
  const target = String(name || '').toLowerCase();
  if (typeof headers.get === 'function') {
    return String(headers.get(name) || headers.get(target) || '').trim();
  }
  if (typeof headers !== 'object') return '';
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return v.map((x) => String(x || '')).join(', ').trim();
      return String(v || '').trim();
    }
  }
  return '';
}

/**
 * Case-insensitive lookup returning only the single topmost (first) header value.
 * Used for security-sensitive headers such as `Authentication-Results` where
 * downstream MTAs prepend their result and lower/forged entries must not be merged.
 * @param {Record<string, any>|Headers|null|undefined} headers
 * @param {string} name
 * @returns {string}
 */
export function getFirstHeaderCaseInsensitive(headers, name) {
  if (!headers) return '';
  const target = String(name || '').toLowerCase();
  if (typeof headers.get === 'function') {
    return String(headers.get(name) || headers.get(target) || '').trim();
  }
  if (typeof headers !== 'object') return '';
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return String(v[0] || '').trim();
      return String(v || '').trim();
    }
  }
  return '';
}

/**
 * Resolve the set of lowercase sender emails allowed to post announcements via email.
 * Uses `INBOUND_ANNOUNCEMENTS_ALLOWED_SENDERS` (comma-separated) or falls back to `ADMIN_EMAIL`.
 * @param {Record<string, any>|null|undefined} env
 * @returns {Set<string>}
 */
export function getAllowedInboundSenders(env) {
  /** @type {Set<string>} */
  const allowed = new Set();
  const raw = env && env.INBOUND_ANNOUNCEMENTS_ALLOWED_SENDERS
    ? String(env.INBOUND_ANNOUNCEMENTS_ALLOWED_SENDERS)
    : (env && env.ADMIN_EMAIL ? String(env.ADMIN_EMAIL) : '');
  for (const part of raw.split(',')) {
    const addr = extractEmailAddress(part);
    if (addr) allowed.add(addr);
  }
  return allowed;
}

/**
 * Verify cryptographic email sender authentication (SPF + DKIM + DMARC all `pass`).
 * Inspects Resend's structured `authentication` object first, falling back to `Authentication-Results`.
 * @param {Record<string, any>|null|undefined} receivedEmail
 * @returns {{ ok: boolean, spf: string, dkim: string, dmarc: string, reason?: string }}
 */
export function verifyInboundEmailAuth(receivedEmail) {
  const auth = receivedEmail && receivedEmail.authentication;
  if (auth && typeof auth === 'object') {
    const spf = String(auth.spf || '').trim().toLowerCase();
    const dkim = String(auth.dkim || '').trim().toLowerCase();
    const dmarc = String(auth.dmarc || '').trim().toLowerCase();
    if (spf === 'pass' && dkim === 'pass' && dmarc === 'pass') {
      return { ok: true, spf, dkim, dmarc };
    }
    return { ok: false, spf, dkim, dmarc, reason: 'email_auth_failed' };
  }

  const authResults = getFirstHeaderCaseInsensitive(receivedEmail && receivedEmail.headers, 'authentication-results');
  if (authResults) {
    const hasFailure = /\b(?:spf|dkim|dmarc)=(?:fail|softfail|permerror|temperror)\b/i.test(authResults);
    const spfPass = !hasFailure && /\bspf=pass\b/i.test(authResults);
    const dkimPass = !hasFailure && /\bdkim=pass\b/i.test(authResults);
    const dmarcPass = !hasFailure && /\bdmarc=pass\b/i.test(authResults);
    const spf = spfPass ? 'pass' : 'fail';
    const dkim = dkimPass ? 'pass' : 'fail';
    const dmarc = dmarcPass ? 'pass' : 'fail';
    if (spfPass && dkimPass && dmarcPass) {
      return { ok: true, spf, dkim, dmarc };
    }
    return { ok: false, spf, dkim, dmarc, reason: 'email_auth_header_failed' };
  }

  return { ok: false, spf: 'missing', dkim: 'missing', dmarc: 'missing', reason: 'email_auth_missing' };
}

/**
 * Returns true if the email carries an Auto-Submitted header indicating an automated reply/bounce.
 * @param {Record<string, any>|null|undefined} headers
 * @returns {boolean}
 */
export function isAutoSubmittedEmail(headers) {
  const val = getHeaderCaseInsensitive(headers, 'auto-submitted').toLowerCase();
  return Boolean(val && val !== 'no');
}

const NAMED_HTML_ENTITIES = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'"
};

/**
 * Decode common HTML entities into plain text in a single pass (avoids double-unescaping).
 * @param {string} str
 * @returns {string}
 */
function decodeHtmlEntities(str) {
  return String(str || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, lower)) {
      return NAMED_HTML_ENTITIES[lower];
    }
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10FFFF ? String.fromCodePoint(code) : '';
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code >= 32 && code <= 0x10FFFF ? String.fromCodePoint(code) : '';
    }
    return match;
  });
}

/**
 * Convert fallback HTML email content into clean plain text while preserving clickable URLs.
 * @param {string|null|undefined} html
 * @returns {string}
 */
export function htmlToPlainText(html) {
  if (!html || typeof html !== 'string') return '';
  let out = html;
  let prev;
  do {
    prev = out;
    out = out
      .replace(/<head\b[^>]*>[\s\S]*?<\/head\b[^>]*>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi, ' ')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, ' ');
  } while (out !== prev);

  out = out
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\b[^>]*>/gi, (_m, href, inner) => {
      const cleanHref = decodeHtmlEntities(String(href || '')).trim();
      let cleanInner = String(inner || '');
      let prevInner;
      do {
        prevInner = cleanInner;
        cleanInner = cleanInner.replace(/<[^>]*>/g, ' ');
      } while (cleanInner !== prevInner);
      const label = decodeHtmlEntities(cleanInner).replace(/\s+/g, ' ').trim();
      if (!/^https?:\/\//i.test(cleanHref)) return label;
      if (!label || label.toLowerCase() === cleanHref.toLowerCase()) return cleanHref;
      return `${label} (${cleanHref})`;
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ');

  do {
    prev = out;
    out = out.replace(/<[^>]*>/g, '');
  } while (out !== prev);

  out = decodeHtmlEntities(out);
  return out;
}

/**
 * Clean plain-text email body for Clubhouse display:
 * normalizes newlines, removes email signatures (`-- `) and trailing quoted replies, and collapses excess blank lines.
 * @param {string|null|undefined} rawText
 * @returns {string}
 */
export function cleanEmailBodyText(rawText) {
  if (!rawText || typeof rawText !== 'string') return '';
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u200B\uFEFF]/g, '');

  const rawLines = normalized.split('\n');
  const keptLines = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const trimmed = line.trim();
    // Standard RFC 3676 signature delimiter (`-- ` or `--` on its own line)
    if (line === '-- ' || trimmed === '--') {
      break;
    }
    // Standard Gmail quoted reply attribution line followed by quoted lines
    if (/^On .+ wrote:\s*$/i.test(trimmed)) {
      const remaining = rawLines.slice(i + 1).map((l) => l.trim()).filter(Boolean);
      if (remaining.length === 0 || remaining[0].startsWith('>')) {
        break;
      }
    }
    keptLines.push(line.replace(/[ \t]+$/g, ''));
  }

  // Strip trailing quoted lines (`> ...`) if any remain at the bottom
  while (keptLines.length > 0 && keptLines[keptLines.length - 1].trim() === '') {
    keptLines.pop();
  }
  while (keptLines.length > 0 && keptLines[keptLines.length - 1].trim().startsWith('>')) {
    keptLines.pop();
  }

  return keptLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Format an inbound email into a plain-text Clubhouse `#announcements` post.
 * @param {string|null|undefined} subject
 * @param {string|null|undefined} text
 * @param {string|null|undefined} html
 * @returns {string}
 */
export function formatAnnouncementMessage(subject, text, html) {
  const cleanSubject = String(subject || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const preferredText = (typeof text === 'string' && text.trim()) ? text : htmlToPlainText(html);
  const cleanBody = cleanEmailBodyText(preferredText);

  let combined = '';
  if (cleanSubject && cleanBody) {
    if (cleanBody.toLowerCase().startsWith(cleanSubject.toLowerCase())) {
      combined = `📣 ${cleanBody}`;
    } else {
      combined = `📣 ${cleanSubject}\n\n${cleanBody}`;
    }
  } else if (cleanSubject) {
    combined = `📣 ${cleanSubject}`;
  } else if (cleanBody) {
    combined = cleanBody;
  }

  if (combined.length > MAX_ANNOUNCEMENT_CHARS) {
    return combined.slice(0, MAX_ANNOUNCEMENT_CHARS - 2).trimEnd() + '\n…';
  }
  return combined;
}

/**
 * Parse optional boolean flag with default value.
 * @param {any} raw
 * @param {boolean} fallback
 * @returns {boolean}
 */
function parsePushFlag(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(s)) return false;
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  return fallback;
}

/**
 * Fetch the full received email payload from Resend's Receiving API.
 * @param {Record<string, any>} env
 * @param {string} emailId
 * @returns {Promise<{ ok: boolean, email?: Record<string, any>, status?: number, error?: string, code?: string }>}
 */
async function fetchResendReceivedEmail(env, emailId) {
  const apiKey = String((env && (env.RESEND_RECEIVING_API_KEY || env.RESEND_API_KEY)) || '').trim();
  if (!apiKey) {
    return { ok: false, status: 503, code: 'missing_api_key', error: 'Resend API key is not configured for receiving emails.' };
  }

  let res;
  try {
    res = await fetch(`${RESEND_RECEIVING_API_BASE}/${encodeURIComponent(emailId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json'
      }
    });
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'network_error',
      error: err && err.message ? err.message : 'Failed to reach Resend Receiving API.'
    };
  }

  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      status: 503,
      code: 'unauthorized',
      error: 'Resend API key lacks permission to read received emails (use a Full Access key or set RESEND_RECEIVING_API_KEY).'
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status >= 500 ? 502 : 400,
      code: `http_${res.status}`,
      error: `Resend Receiving API returned HTTP ${res.status}.`
    };
  }

  let body;
  try {
    body = await res.json();
  } catch (err) {
    return { ok: false, status: 502, code: 'invalid_json', error: 'Resend Receiving API returned invalid JSON.' };
  }

  const email = (body && typeof body === 'object' && body.data && typeof body.data === 'object') ? body.data : body;
  if (!email || typeof email !== 'object') {
    return { ok: false, status: 502, code: 'empty_response', error: 'Resend Receiving API returned empty payload.' };
  }
  return { ok: true, email };
}

/**
 * Handle a Svix-verified `email.received` Resend webhook event and post authorized emails
 * to Clubhouse `#announcements`.
 * @param {AppContext} c
 * @param {Record<string, any>|null|undefined} eventData
 * @returns {Promise<Response>}
 */
export async function handleResendInboundEmail(c, eventData) {
  const env = /** @type {Record<string, any>} */ (c.env || {});
  const requestId = getRequestId(c);

  const configuredRecipient = extractEmailAddress(env.INBOUND_ANNOUNCEMENTS_RECIPIENT);
  if (!configuredRecipient) {
    return c.json({ ok: true, ignored: 'inbound_announcements_not_configured' });
  }

  const allowedSenders = getAllowedInboundSenders(env);
  if (allowedSenders.size === 0) {
    logEvent('warn', 'inbound_email_no_allowed_senders', { requestId });
    return c.json({ ok: true, ignored: 'no_allowed_senders_configured' });
  }

  const emailId = eventData && typeof eventData.email_id === 'string' ? eventData.email_id.trim() : '';
  if (!emailId || !SAFE_EMAIL_ID_RE.test(emailId)) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, 'Missing or invalid email_id in email.received payload.');
  }

  // Fast pre-check on webhook sender metadata to avoid fetching emails from unknown senders
  const webhookFrom = extractEmailAddress(eventData && eventData.from);
  if (webhookFrom && !allowedSenders.has(webhookFrom)) {
    logEvent('warn', 'inbound_email_sender_rejected', { requestId, emailId, stage: 'webhook_metadata' });
    return c.json({ ok: true, ignored: 'unauthorized_sender' });
  }

  const fetched = await fetchResendReceivedEmail(env, emailId);
  if (!fetched.ok || !fetched.email) {
    const fetchStatus = fetched.status || 502;
    const fetchError = fetched.error || 'Failed to fetch received email from Resend.';
    logEvent('error', 'inbound_email_fetch_failed', {
      requestId,
      emailId,
      code: fetched.code || 'unknown',
      status: fetchStatus,
      msg: fetchError
    });
    const errCode = fetchStatus === 400 ? ERROR_CODES.VALIDATION_ERROR : ERROR_CODES.INTERNAL_ERROR;
    return jsonError(c, fetchStatus, errCode, fetchError);
  }

  const receivedEmail = fetched.email;

  // 1. Verify recipient includes our secret inbound announcements address
  const recipients = collectRecipientAddresses(eventData, receivedEmail);
  let recipientMatched = false;
  for (const addr of recipients) {
    if (constantTimeEqual(addr, configuredRecipient)) {
      recipientMatched = true;
      break;
    }
  }
  if (!recipientMatched) {
    logEvent('info', 'inbound_email_recipient_mismatch', { requestId, emailId });
    return c.json({ ok: true, ignored: 'recipient_mismatch' });
  }

  // 2. Verify sender against allowlist using the fetched email record
  const verifiedFrom = extractEmailAddress(receivedEmail.from || (eventData && eventData.from));
  if (!verifiedFrom || !allowedSenders.has(verifiedFrom)) {
    logEvent('warn', 'inbound_email_sender_rejected', { requestId, emailId, stage: 'received_email' });
    return c.json({ ok: true, ignored: 'unauthorized_sender' });
  }

  // 3. Verify cryptographic SPF + DKIM + DMARC authentication
  const authCheck = verifyInboundEmailAuth(receivedEmail);
  if (!authCheck.ok) {
    logEvent('warn', 'inbound_email_auth_rejected', {
      requestId,
      emailId,
      reason: authCheck.reason,
      spf: authCheck.spf,
      dkim: authCheck.dkim,
      dmarc: authCheck.dmarc
    });
    return c.json({ ok: true, ignored: authCheck.reason || 'email_auth_failed' });
  }

  // 4. Ignore automated out-of-office / auto-submitted messages
  if (isAutoSubmittedEmail(receivedEmail.headers)) {
    logEvent('info', 'inbound_email_auto_submitted_ignored', { requestId, emailId });
    return c.json({ ok: true, ignored: 'auto_submitted' });
  }

  const subject = typeof receivedEmail.subject === 'string'
    ? receivedEmail.subject
    : (eventData && typeof eventData.subject === 'string' ? eventData.subject : '');
  const content = formatAnnouncementMessage(subject, receivedEmail.text, receivedEmail.html);
  if (!content) {
    return c.json({ ok: true, ignored: 'empty_email_body' });
  }

  const db = env.BASEBALL_DB || env.DB;
  const chatDb = env.CHAT_DB;
  if (!chatDb) {
    return jsonError(c, 500, ERROR_CODES.INTERNAL_ERROR, 'Chat database unavailable.');
  }

  const channel = await chatDb.prepare("SELECT * FROM channels WHERE slug = 'announcements' LIMIT 1").first();
  if (!channel) {
    return jsonError(c, 500, ERROR_CODES.INTERNAL_ERROR, 'Announcements channel not found.');
  }

  // Resolve author from BASEBALL_DB by verified sender email (falling back to primary admin)
  const cfg = resolveConfig(env);
  let userRow = null;
  if (db) {
    userRow = await db.prepare(`
      SELECT id, name, email, role, is_admin, is_moderator,
             COALESCE(machine_badge, 0) as machine_badge,
             COALESCE(field_badge, 0) as field_badge
      FROM users
      WHERE LOWER(email) = ?
      LIMIT 1
    `).bind(verifiedFrom).first();
    if (!userRow) {
      userRow = await db.prepare(`
        SELECT id, name, email, role, is_admin, is_moderator,
               COALESCE(machine_badge, 0) as machine_badge,
               COALESCE(field_badge, 0) as field_badge
        FROM users
        WHERE is_admin = 1 OR role = 'admin'
        ORDER BY id ASC
        LIMIT 1
      `).first();
    }
  }

  const authorId = userRow && userRow.id ? Number(userRow.id) : 0;
  const authorName = (userRow && userRow.name) || (env.ADMIN_NAME && String(env.ADMIN_NAME).trim()) || cfg.COMMUNITY_NAME || 'Organizer';
  const authorRole = userRow ? normalizeMemberRole(userRow.role || (userRow.is_admin === 1 ? 'admin' : 'organizer')) : 'admin';
  const authorBadges = JSON.stringify({
    machine: Boolean(userRow && userRow.machine_badge),
    machineBadge: Boolean(userRow && userRow.machine_badge),
    field: Boolean(userRow && userRow.field_badge),
    fieldBadge: Boolean(userRow && userRow.field_badge),
    role: authorRole
  });

  // Atomic idempotency check via chat_meta so webhook retries never duplicate posts
  const rawDedupId = String(
    receivedEmail.message_id ||
    (eventData && eventData.message_id) ||
    emailId
  ).trim().toLowerCase();
  const dedupKey = `inbound_email:${await sha256Hex(rawDedupId)}`;
  const dedupClaim = await chatDb.prepare(
    'INSERT OR IGNORE INTO chat_meta (key, value) VALUES (?, ?)'
  ).bind(dedupKey, JSON.stringify({ email_id: emailId, claimed_at: new Date().toISOString() })).run();

  if (!dedupClaim || !dedupClaim.meta || Number(dedupClaim.meta.changes || 0) === 0) {
    logEvent('info', 'inbound_email_duplicate_ignored', { requestId, emailId });
    return c.json({ ok: true, duplicate: true });
  }

  const metadataJson = JSON.stringify({
    source: 'email',
    email_id: emailId,
    subject: subject.trim().slice(0, 300)
  });

  let newMsgId;
  try {
    const insRes = await chatDb.prepare(`
      INSERT INTO messages (
        channel_id, parent_message_id, author_id, author_name, author_role,
        author_badges, content, iv, key_epoch, message_type, metadata_json
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, NULL, 1, 'text', ?)
    `).bind(
      channel.id,
      authorId,
      authorName,
      authorRole,
      authorBadges,
      content,
      metadataJson
    ).run();
    newMsgId = Number(insRes && insRes.meta ? insRes.meta.last_row_id : 0);
  } catch (err) {
    try {
      await chatDb.prepare('DELETE FROM chat_meta WHERE key = ?').bind(dedupKey).run();
    } catch (cleanupErr) {
      logEvent('warn', 'inbound_email_dedup_cleanup_failed', { requestId, emailId, err: cleanupErr });
    }
    throw err;
  }

  if (authorId > 0 && newMsgId > 0) {
    try {
      await chatDb.prepare(`
        INSERT INTO channel_members (channel_id, user_id, last_read_message_id)
        VALUES (?, ?, ?)
        ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read_message_id = MAX(last_read_message_id, ?)
      `).bind(channel.id, authorId, newMsgId, newMsgId).run();
    } catch (e) {
      logEvent('warn', 'inbound_email_read_watermark_failed', { requestId, channelId: channel.id, err: e });
    }
  }

  const createdRow = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(newMsgId).first();
  const pushEnabled = parsePushFlag(env.INBOUND_ANNOUNCEMENTS_PUSH, true);
  if (pushEnabled && createdRow) {
    const authorObj = {
      id: authorId,
      name: authorName,
      role: authorRole,
      isAdmin: authorRole === 'admin' || Boolean(userRow && userRow.is_admin === 1),
      isModerator: Boolean(userRow && userRow.is_moderator === 1),
      isOrganizer: authorRole === 'organizer' || authorRole === 'admin'
    };
    schedulePush(c, () => dispatchMessagePush(env, {
      channel,
      message: createdRow,
      author: authorObj,
      mentionIds: [],
      mentionEveryone: false
    }));
  }

  logEvent('info', 'inbound_email_announcement_posted', {
    requestId,
    emailId,
    channelId: channel.id,
    messageId: newMsgId,
    pushEnabled
  });

  return c.json({
    ok: true,
    posted: true,
    channel: channel.slug,
    message_id: newMsgId
  }, 201);
}
