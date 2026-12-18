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
 * @fileoverview Shared authentication, OTP, erasure, and walk-up song helpers for `/api/auth`.
 * @module routes/auth/helpers
 */

import { setCookie } from 'hono/cookie';
import {
  SESSION_COOKIE_NAME,
  SESSION_DURATION_SECONDS,
  TEMPORARY_SESSION_DURATION_SECONDS,
  MAX_SESSIONS_PER_USER,
  AUTH_CODE_EXPIRY_MS,
  MAX_CODE_VERIFY_ATTEMPTS,
  generateToken,
  generateCode,
  sha256Hex,
  hashSessionId,
  isValidEmailAddress,
  getClientIp,
  getSafePublicOrigin,
  checkRateLimit,
  constantTimeEqual,
  verifyTurnstileIfConfigured,
  ensureUserCalendarToken,
  enforceUserSessionCap,
  CANONICAL_MEMBER_ROLE
} from '../../security.js';
import { pruneEphemeralBaseballRows } from '../../schema.js';
import { resolveConfig } from '../../config.js';
import { sendAuthCode } from '../../mailer.js';
import { ERROR_CODES, jsonError, logEvent } from '../../errors.js';
import { promoteNextWaitlistedPlayer, isDeliverableEmail } from '../events/helpers.js';

export const ERASURE_TOKEN_PREFIX = 'erasure:';
export const ERASURE_REQUEST_GENERIC_MSG = 'If records matching that email address exist, a 6-digit erasure verification code has been sent. It expires in 10 minutes.';
export const ERASURE_CONFIRM_INVALID_MSG = 'Invalid or expired verification code. Please request a new code.';

export async function upsertUserAndCreateSession(c, cleanEmail, fallbackName, { sharedDevice = false } = {}) {
  const db = c.env.DB;
  let user = await db.prepare('SELECT * FROM users WHERE email = ?').bind(cleanEmail).first();
  if (!user) {
    const displayName = (fallbackName || cleanEmail.split('@')[0]).slice(0, 120);
    const configuredAdminEmail = resolveConfig(c.env).ADMIN_EMAIL.toLowerCase();
    const shouldBeAdmin = Boolean(configuredAdminEmail && cleanEmail === configuredAdminEmail);
    const role = shouldBeAdmin ? 'admin' : CANONICAL_MEMBER_ROLE;
    const isAdminFlag = shouldBeAdmin ? 1 : 0;
    const calendarToken = generateToken();

    const insertRes = await db.prepare(
      'INSERT INTO users (name, email, role, is_admin, calendar_token) VALUES (?, ?, ?, ?, ?)'
    ).bind(displayName, cleanEmail, role, isAdminFlag, calendarToken).run();
    user = await db.prepare('SELECT * FROM users WHERE id = ?').bind(insertRes.meta.last_row_id).first();
  } else if (!user.calendar_token) {
    user.calendar_token = await ensureUserCalendarToken(db, user.id, user.calendar_token);
  }

  // Prune expired sessions and keep at most (MAX_SESSIONS_PER_USER - 1) prior active sessions
  await enforceUserSessionCap(db, user.id, Math.max(0, MAX_SESSIONS_PER_USER - 1));
  await pruneEphemeralBaseballRows(db);

  const isTemporary = Boolean(sharedDevice);
  const durationSeconds = isTemporary ? TEMPORARY_SESSION_DURATION_SECONDS : SESSION_DURATION_SECONDS;
  const sessionId = generateToken();
  const storedSessionId = await hashSessionId(sessionId);
  const expiresAt = new Date(Date.now() + durationSeconds * 1000).toISOString();
  await db.prepare(
    'INSERT INTO sessions (id, user_id, expires_at, is_temporary) VALUES (?, ?, ?, ?)'
  ).bind(storedSessionId, user.id, expiresAt, isTemporary ? 1 : 0).run();

  const isHttps = new URL(c.req.url).protocol === 'https:';
  /** @type {import('hono/utils/cookie').CookieOptions} */
  const cookieOpts = {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttps,
    path: '/'
  };
  // Shared-device logins omit maxAge so browsers treat them as session-only cookies (paired with 4h server TTL)
  if (!isTemporary) {
    cookieOpts.maxAge = SESSION_DURATION_SECONDS;
  }
  setCookie(c, SESSION_COOKIE_NAME, sessionId, cookieOpts);

  return { user, isTemporary };
}

export async function handleSendCode(c) {
  try {
    const body = await /** @type {any} */ (c.req).json();
    let { email, name, cf_turnstile_response } = body;
    const sharedDevice = Boolean(body.shared_device || body.sharedDevice);
    if (!isValidEmailAddress(email) || email.trim().toLowerCase().endsWith('.invalid')) {
      return c.json({ error: 'A valid email address is required.' }, 400);
    }

    email = email.trim().toLowerCase();
    name = (name || '').toString().trim().slice(0, 120);

    const clientIp = getClientIp(c);
    if (!(await verifyTurnstileIfConfigured(c.env, cf_turnstile_response, clientIp))) {
      return c.json({ error: 'Bot verification failed. Please refresh and try again.' }, 403);
    }

    const ipLimit = await checkRateLimit(c.env.DB, `send_code_ip:${clientIp}`, 5, 600, c.env);
    if (!ipLimit.allowed) {
      return c.json({ error: 'Too many sign-in requests from your network. Please wait 10 minutes and try again.' }, 429);
    }
    const emailLimit = await checkRateLimit(c.env.DB, `send_code_email:${email}`, 3, 600, c.env);
    if (!emailLimit.allowed) {
      return c.json({ error: 'Too many sign-in codes requested for this email. Please check your inbox or wait 10 minutes.' }, 429);
    }

    const banRecord = await c.env.DB.prepare('SELECT id FROM banned_emails WHERE email = ?').bind(email).first();
    if (banRecord) {
      return c.json({ error: 'This email address has been restricted from accessing this service.' }, 403);
    }

    const existingUser = await c.env.DB.prepare('SELECT id, name FROM users WHERE email = ?').bind(email).first();
    if (existingUser && existingUser.name) {
      name = existingUser.name;
    }

    const code = generateCode();
    const token = generateToken();
    const isTest = Boolean(c.env && c.env.NODE_ENV === 'test');
    const storedCode = isTest ? code : await sha256Hex(code);
    const storedToken = isTest ? token : await sha256Hex(token);
    const expiresAt = new Date(Date.now() + AUTH_CODE_EXPIRY_MS).toISOString();

    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM auth_codes WHERE LOWER(email) = LOWER(?) AND used_at IS NULL AND token NOT LIKE 'erasure:%'").bind(email),
      c.env.DB.prepare(
        'INSERT INTO auth_codes (email, name, code, token, attempts, shared_device, expires_at) VALUES (?, ?, ?, ?, 0, ?, ?)'
      ).bind(email, name, storedCode, storedToken, sharedDevice ? 1 : 0, expiresAt)
    ]);

    const origin = getSafePublicOrigin(c);
    try {
      await sendAuthCode(c.env, origin, { email, name: name || 'Player', code, token, sharedDevice });
    } catch (_mailErr) {
      return jsonError(c, 500, ERROR_CODES.MAIL_ERROR, 'Failed to dispatch verification code.');
    }

    return c.json({
      success: true,
      message: `A 6-digit code has been sent to ${email}. It expires in 10 minutes.`
    });
  } catch (err) {
    return jsonError(c, 500, ERROR_CODES.INTERNAL_ERROR, 'Failed to dispatch verification code.');
  }
}

export async function verifyAndConsumeAuthCode(db, env, cleanEmail, cleanCode, options = {}) {
  const erasureOnly = Boolean(options.erasureOnly);
  const genericFailMsg = erasureOnly
    ? ERASURE_CONFIRM_INVALID_MSG
    : 'Invalid or expired code. Please request a new code.';
  const latestActive = erasureOnly
    ? await db.prepare(`
        SELECT * FROM auth_codes
        WHERE LOWER(email) = LOWER(?) AND token LIKE 'erasure:%' AND used_at IS NULL AND datetime(expires_at) > datetime('now')
        ORDER BY id DESC LIMIT 1
      `).bind(cleanEmail).first()
    : await db.prepare(`
        SELECT * FROM auth_codes
        WHERE LOWER(email) = LOWER(?) AND token NOT LIKE 'erasure:%' AND used_at IS NULL AND datetime(expires_at) > datetime('now')
        ORDER BY id DESC LIMIT 1
      `).bind(cleanEmail).first();

  if (!latestActive) {
    return { ok: false, status: 400, error: genericFailMsg };
  }

  const isTest = Boolean(env && env.NODE_ENV === 'test');
  const codeHash = await sha256Hex(cleanCode);
  const codeMatches = constantTimeEqual(latestActive.code, codeHash)
    || (isTest && constantTimeEqual(latestActive.code, cleanCode));
  if (!codeMatches) {
    await db.prepare(`
      UPDATE auth_codes
      SET attempts = COALESCE(attempts, 0) + 1,
          used_at = CASE WHEN COALESCE(attempts, 0) + 1 >= ? THEN CURRENT_TIMESTAMP ELSE used_at END
      WHERE id = ? AND used_at IS NULL
    `).bind(MAX_CODE_VERIFY_ATTEMPTS, latestActive.id).run();
    if (erasureOnly) {
      return { ok: false, status: 400, error: ERASURE_CONFIRM_INVALID_MSG };
    }
    const updatedRow = await db.prepare('SELECT attempts FROM auth_codes WHERE id = ?').bind(latestActive.id).first();
    const newAttempts = updatedRow ? Number(updatedRow.attempts || 0) : (Number(latestActive.attempts || 0) + 1);
    if (newAttempts >= MAX_CODE_VERIFY_ATTEMPTS) {
      return { ok: false, status: 400, error: 'Too many failed attempts. This code has been invalidated—please request a new code.' };
    }
    return { ok: false, status: 400, error: `Invalid verification code (${MAX_CODE_VERIFY_ATTEMPTS - newAttempts} attempt(s) remaining).` };
  }

  const consumeRes = await db.prepare(
    'UPDATE auth_codes SET used_at = CURRENT_TIMESTAMP WHERE id = ? AND used_at IS NULL AND COALESCE(attempts, 0) < ?'
  ).bind(latestActive.id, MAX_CODE_VERIFY_ATTEMPTS).run();
  if (!consumeRes || !consumeRes.meta || consumeRes.meta.changes === 0) {
    return { ok: false, status: 400, error: genericFailMsg };
  }

  return { ok: true, authCode: latestActive };
}

export async function verifyRecentOtpForUser(c, db, user, providedCode) {
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  const rawCode = providedCode !== undefined && providedCode !== null ? String(providedCode).trim() : '';

  if (rawCode) {
    const rl = await checkRateLimit(db, `reauth_otp_user:${user.id}`, 10, 600, c.env);
    if (!rl.allowed) {
      return { ok: false, status: 429, error: 'Too many verification attempts. Please wait 10 minutes before trying again.' };
    }
    return verifyAndConsumeAuthCode(db, c.env, cleanEmail, rawCode);
  }

  const recentVerified = await db.prepare(`
    SELECT id FROM auth_codes
    WHERE LOWER(email) = LOWER(?)
      AND token NOT LIKE 'erasure:%'
      AND used_at IS NOT NULL
      AND COALESCE(attempts, 0) < ?
      AND datetime(used_at) >= datetime('now', '-10 minutes')
    ORDER BY id DESC LIMIT 1
  `).bind(cleanEmail, MAX_CODE_VERIFY_ATTEMPTS).first();

  if (!recentVerified) {
    return {
      ok: false,
      status: 403,
      requiresReauth: true,
      error: 'Recent email verification is required to delete your account. Request a verification code and enter it to confirm.'
    };
  }
  return { ok: true };
}

export async function promoteFutureEventWaitlists(c, eventIds) {
  if (!Array.isArray(eventIds) || eventIds.length === 0) return;
  const origin = getSafePublicOrigin(c);
  for (const evId of eventIds) {
    await promoteNextWaitlistedPlayer(c, origin, evId).catch((err) => {
      logEvent('warn', 'erasure_waitlist_promote_failed', { eventId: evId, err });
    });
  }
}

export function buildWaiverRetentionNotice(result, isVisitorOnly = false) {
  const yrs = result.retentionYears || 3;
  const subjectLabel = isVisitorOnly ? 'Your personal data and RSVPs' : 'Your account and personal data';
  if (result.waivers && result.waivers.length > 0) {
    const untilDate = result.latestRetentionUntil ? result.latestRetentionUntil.slice(0, 10) : `${yrs} years`;
    return `${subjectLabel} have been erased. ${result.waivers.length} signed liability waiver(s) have been placed in restricted Legal-Defense Quarantine until ${untilDate} (${yrs} years from signing or last attendance) and will then be permanently purged.`;
  }
  return `${subjectLabel} have been permanently erased. (Signed liability waivers are retained in restricted Admin-only quarantine for ${yrs} years when present; none were on file.)`;
}

export async function hasErasableRecordsForEmail(db, cleanEmail) {
  if (!cleanEmail || !isDeliverableEmail(cleanEmail)) {
    return { exists: false, name: '' };
  }
  const emailHash = await sha256Hex(cleanEmail);
  const [userRow, attRow, waiverRow, commentRow, consentRow] = await Promise.all([
    db.prepare('SELECT id, name FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1').bind(cleanEmail).first(),
    db.prepare('SELECT id, name FROM attendees WHERE LOWER(email) = LOWER(?) LIMIT 1').bind(cleanEmail).first(),
    db.prepare("SELECT id, printed_name FROM waivers WHERE LOWER(email) = LOWER(?) AND COALESCE(status, 'active') != 'quarantined' LIMIT 1").bind(cleanEmail).first(),
    db.prepare('SELECT id, author_name FROM comments WHERE LOWER(author_email) = LOWER(?) LIMIT 1').bind(cleanEmail).first(),
    db.prepare('SELECT id FROM consent_records WHERE subject_email_hash = ? LIMIT 1').bind(emailHash).first()
  ]);

  const exists = Boolean(userRow || attRow || waiverRow || commentRow || consentRow);
  const name = (userRow && userRow.name)
    || (attRow && attRow.name)
    || (waiverRow && waiverRow.printed_name)
    || (commentRow && commentRow.author_name)
    || '';
  return { exists, name: String(name || '').trim() };
}

export function sanitizeWalkupSongPayload(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (s.startsWith('{')) {
    try {
      const obj = JSON.parse(s);
      if (obj && typeof obj === 'object' && obj.label) {
        const clean = {
          label: String(obj.label).trim().slice(0, 140),
          trackName: obj.trackName ? String(obj.trackName).trim().slice(0, 80) : '',
          artistName: obj.artistName ? String(obj.artistName).trim().slice(0, 60) : '',
          albumName: obj.albumName ? String(obj.albumName).trim().slice(0, 80) : '',
          releaseYear: obj.releaseYear ? String(obj.releaseYear).trim().slice(0, 4) : '',
          artworkUrl: typeof obj.artworkUrl === 'string' && obj.artworkUrl.startsWith('https://') ? obj.artworkUrl.slice(0, 300) : '',
          deezerId: obj.deezerId ? String(obj.deezerId).replace(/\D/g, '').slice(0, 15) : '',
          durationSec: Number(obj.durationSec) > 0 ? Math.min(3600, Math.round(Number(obj.durationSec))) : 0,
          clipStart: Math.max(0, Math.min(3600, Math.round(Number(obj.clipStart) || 0))),
          youtubeId: typeof obj.youtubeId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(obj.youtubeId) ? obj.youtubeId : '',
          youtubeTitle: obj.youtubeTitle ? String(obj.youtubeTitle).trim().slice(0, 100) : '',
          clipUrl: typeof obj.clipUrl === 'string' && obj.clipUrl.startsWith('/api/auth/walkup-clip/') ? obj.clipUrl.slice(0, 200) : ''
        };
        if (!clean.deezerId && typeof obj.previewUrl === 'string' && obj.previewUrl.startsWith('https://')) {
          clean.previewUrl = obj.previewUrl.slice(0, 400);
        }
        return JSON.stringify(clean).slice(0, 2000);
      }
    } catch (e) {
      // Fall through to plain text truncation
    }
  }
  return s.slice(0, 200);
}
