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
 * @fileoverview Admin user/role/badge/ban management, setup-health, and global app settings routes for `/api/auth`.
 * @module routes/auth/admin
 */

import { Hono } from 'hono';
import {
  isValidEmailAddress,
  generateToken,
  safeFetchExternalUrl,
  readResponseWithByteCap,
  APPSCRIPT_EXEC_URL_RE,
  validateAppscriptRedirectUrl,
  requireAdmin,
  purgeUserSessionCache,
  isMemberRole,
  normalizeMemberRole
} from '../../security.js';
import { getRequireLoginSetting, getDisallowZeroLoginMediaSetting } from '../../schema.js';
import { resolveConfig } from '../../config.js';
import { logEvent } from '../../errors.js';
import { executeTwoTierErasure } from '../../erasure.js';
import { purgePublicEdgeCache } from '../../edge-cache.js';
import { promoteFutureEventWaitlists, sanitizeWalkupSongPayload } from './helpers.js';

export const authAdminRouter = /** @type {AppHono} */ (new Hono());

authAdminRouter.get('/users', requireAdmin, async (c) => {
  try {
    const { results } = await c.env.DB.prepare(`
      SELECT 
        u.id,
        u.name,
        u.email,
        u.bio,
        COALESCE(u.walkup_song, '') as walkup_song,
        CASE
          WHEN u.avatar_url LIKE 'data:%' THEN '/api/users/' || u.id || '/avatar?v=' || length(u.avatar_url)
          ELSE COALESCE(u.avatar_url, '')
        END as avatarUrl,
        COALESCE(u.role, CASE WHEN u.is_admin = 1 THEN 'admin' ELSE 'member' END) as role,
        u.is_admin as isAdmin,
        COALESCE(u.is_moderator, 0) as is_moderator,
        COALESCE(u.chat_muted, 0) as chat_muted,
        u.chat_muted_reason as chat_muted_reason,
        u.chat_muted_at as chat_muted_at,
        COALESCE(u.machine_badge, 0) as machine_badge,
        COALESCE(u.field_badge, 0) as field_badge,
        COALESCE(u.hero_credits, 0) as hero_credits,
        COALESCE(u.waiver_status, 'none') as waiver_status,
        u.waiver_signed_at as waiver_signed_at,
        (SELECT w.certificate_id FROM waivers w WHERE (w.user_id = u.id OR LOWER(w.email) = LOWER(u.email)) AND COALESCE(w.status, 'active') != 'quarantined' ORDER BY w.id DESC LIMIT 1) as waiver_certificate_id,
        u.created_at as createdAt,
        (SELECT COUNT(*) FROM attendees WHERE user_id = u.id AND status = 'attending') as eventsAttended
      FROM users u
      ORDER BY 
        CASE WHEN u.role = 'admin' OR u.is_admin = 1 THEN 1 
             WHEN u.role = 'organizer' THEN 2 
             ELSE 3 END,
        u.name COLLATE NOCASE ASC
      LIMIT 1000
    `).all();
    return c.json({ users: results || [] });
  } catch (err) {
    console.error('[Auth] Error fetching users:', err);
    return c.json({ error: 'Failed to fetch users list.' }, 500);
  }
});

// POST /api/auth/users — Admin-only create user account (supports optional email for offline members, waiver & walkup song)
authAdminRouter.post('/users', requireAdmin, async (c) => {
  try {
    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    const cleanName = String(body.name || '').trim().slice(0, 120);
    if (!cleanName) {
      return c.json({ error: 'Member name is required.' }, 400);
    }

    const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    let cleanEmail = '';
    let isOfflineAccount = false;

    if (rawEmail) {
      if (!isValidEmailAddress(rawEmail) || rawEmail.endsWith('.invalid')) {
        return c.json({ error: 'Please enter a valid email address or leave email blank for an offline member.' }, 400);
      }
      const bannedRow = await c.env.DB.prepare('SELECT id FROM banned_emails WHERE LOWER(email) = LOWER(?)').bind(rawEmail).first();
      if (bannedRow) {
        return c.json({ error: 'This email address is currently banned. Remove the ban before creating an account.' }, 400);
      }
      const existingRow = await c.env.DB.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').bind(rawEmail).first();
      if (existingRow) {
        return c.json({ error: 'An account with this email address already exists.' }, 409);
      }
      cleanEmail = rawEmail;
    } else {
      isOfflineAccount = true;
      cleanEmail = `offline-${generateToken().slice(0, 12)}@noemail.invalid`;
    }

    const rawRole = (body.role !== undefined && body.role !== null && String(body.role).trim() !== '')
      ? String(body.role).trim().toLowerCase()
      : 'member';
    if (!['admin', 'organizer'].includes(rawRole) && !isMemberRole(rawRole)) {
      return c.json({ error: 'Invalid role. Must be admin, organizer, or member.' }, 400);
    }
    const role = normalizeMemberRole(rawRole);
    if (isOfflineAccount && role !== 'member') {
      return c.json({ error: 'Offline accounts without an email address must use the member role.' }, 400);
    }
    const isAdminFlag = role === 'admin' ? 1 : 0;

    const rawWaiver = (body.waiver_status !== undefined && body.waiver_status !== null && String(body.waiver_status).trim() !== '')
      ? String(body.waiver_status).trim().toLowerCase()
      : 'none';
    if (!['none', 'paper'].includes(rawWaiver)) {
      return c.json({ error: "Invalid waiver_status. Must be 'none' or 'paper'." }, 400);
    }
    const waiverSignedAt = rawWaiver === 'paper' ? new Date().toISOString() : null;

    const cleanWalkupSong = sanitizeWalkupSongPayload(body.walkup_song);
    const calendarToken = generateToken();

    const insertRes = await c.env.DB.prepare(
      'INSERT INTO users (name, email, role, is_admin, waiver_status, waiver_signed_at, calendar_token, walkup_song) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      cleanName,
      cleanEmail,
      role,
      isAdminFlag,
      rawWaiver,
      waiverSignedAt,
      calendarToken,
      cleanWalkupSong
    ).run();

    const createdId = Number(insertRes && insertRes.meta ? insertRes.meta.last_row_id : 0);
    /** @type {Record<string, any>|null} */
    const createdRow = createdId
      ? await c.env.DB.prepare(`
          SELECT
            id, name, email, bio, walkup_song,
            COALESCE(role, CASE WHEN is_admin = 1 THEN 'admin' ELSE 'member' END) as role,
            is_admin as isAdmin,
            COALESCE(is_moderator, 0) as is_moderator,
            COALESCE(chat_muted, 0) as chat_muted,
            COALESCE(machine_badge, 0) as machine_badge,
            COALESCE(field_badge, 0) as field_badge,
            COALESCE(hero_credits, 0) as hero_credits,
            COALESCE(waiver_status, 'none') as waiver_status,
            waiver_signed_at as waiver_signed_at,
            created_at as createdAt
          FROM users WHERE id = ?
        `).bind(createdId).first()
      : null;

    return c.json({
      success: true,
      message: isOfflineAccount
        ? `Offline member account created for ${cleanName}.`
        : `Member account created for ${cleanName} (${cleanEmail}).`,
      user: createdRow
        ? {
            ...createdRow,
            isAdmin: Boolean(createdRow.isAdmin),
            isOffline: isOfflineAccount,
            eventsAttended: 0
          }
        : {
            id: createdId,
            name: cleanName,
            email: cleanEmail,
            bio: null,
            walkup_song: cleanWalkupSong,
            role,
            isAdmin: Boolean(isAdminFlag),
            is_moderator: 0,
            chat_muted: 0,
            machine_badge: 0,
            field_badge: 0,
            hero_credits: 0,
            waiver_status: rawWaiver,
            waiver_signed_at: waiverSignedAt,
            isOffline: isOfflineAccount,
            eventsAttended: 0
          }
    }, 201);
  } catch (err) {
    if (String((err && err.message) || '').toUpperCase().includes('UNIQUE')) {
      return c.json({ error: 'An account with this email address already exists.' }, 409);
    }
    console.error('[Auth] Error creating user:', err);
    return c.json({ error: 'Failed to create member account.' }, 500);
  }
});

// PUT /api/auth/users/:id/walkup-song — Admin-only set/update/clear a user's walkup song
authAdminRouter.put('/users/:id/walkup-song', requireAdmin, async (c) => {
  const targetId = parseInt(c.req.param('id'), 10);
  if (!targetId || isNaN(targetId) || targetId <= 0) {
    return c.json({ error: 'Invalid user ID.' }, 400);
  }
  const targetUser = await c.env.DB.prepare('SELECT id, name, email, walkup_song FROM users WHERE id = ?').bind(targetId).first();
  if (!targetUser) {
    return c.json({ error: 'User not found.' }, 404);
  }
  try {
    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    const cleanWalkupSong = sanitizeWalkupSongPayload(body.walkup_song);
    await c.env.DB.prepare('UPDATE users SET walkup_song = ? WHERE id = ?').bind(cleanWalkupSong, targetId).run();
    await purgeUserSessionCache(c.env.DB, targetId);
    return c.json({
      success: true,
      message: cleanWalkupSong
        ? `Walk-up song updated for ${targetUser.name}.`
        : `Walk-up song cleared for ${targetUser.name}.`,
      user: {
        id: targetId,
        walkup_song: cleanWalkupSong
      }
    });
  } catch (err) {
    console.error('[Auth] Error updating user walk-up song:', err);
    return c.json({ error: 'Failed to update walk-up song.' }, 500);
  }
});

authAdminRouter.put('/users/:id/role', requireAdmin, async (c) => {
  const targetId = parseInt(c.req.param('id'), 10);
  if (!targetId || isNaN(targetId) || targetId <= 0) {
    return c.json({ error: 'Invalid user ID.' }, 400);
  }
  const { role: rawRole } = await /** @type {any} */ (c.req).json();
  if (!['admin', 'organizer'].includes(rawRole) && !isMemberRole(rawRole)) {
    return c.json({ error: 'Invalid role. Must be admin, organizer, or member.' }, 400);
  }
  const role = normalizeMemberRole(rawRole);

  /** @type {Record<string, any>|null} */
  const targetUser = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  if (!targetUser) {
    return c.json({ error: 'User not found.' }, 404);
  }

  if (targetUser.email && String(targetUser.email).toLowerCase().endsWith('.invalid') && role !== 'member') {
    return c.json({ error: 'Offline accounts without a real email address must keep the member role.' }, 400);
  }

  if ((targetUser.role === 'admin' || targetUser.is_admin === 1) && role !== 'admin') {
    const adminCountRow = await c.env.DB.prepare("SELECT COUNT(*) as c FROM users WHERE (role = 'admin' OR is_admin = 1) AND id != ?").bind(targetId).first();
    if (!adminCountRow || adminCountRow.c === 0) {
      return c.json({ error: 'Cannot demote the last remaining administrator.' }, 400);
    }
  }

  const isAdminFlag = role === 'admin' ? 1 : 0;
  await c.env.DB.prepare('UPDATE users SET role = ?, is_admin = ? WHERE id = ?').bind(role, isAdminFlag, targetId).run();
  await purgeUserSessionCache(c.env.DB, targetId);

  return c.json({
    success: true,
    message: `Role updated to ${role}.`,
    user: { id: targetId, role, isAdmin: Boolean(isAdminFlag) }
  });
});

// PUT /api/auth/users/:id/moderator — Admin-only delegation of Clubhouse Moderator abilities
authAdminRouter.put('/users/:id/moderator', requireAdmin, async (c) => {
  const targetId = parseInt(c.req.param('id'), 10);
  if (!targetId || isNaN(targetId) || targetId <= 0) {
    return c.json({ error: 'Invalid user ID.' }, 400);
  }
  const targetUser = await c.env.DB.prepare('SELECT id, name, email, role, is_admin, COALESCE(is_moderator, 0) as is_moderator FROM users WHERE id = ?').bind(targetId).first();
  if (!targetUser) {
    return c.json({ error: 'User not found.' }, 404);
  }

  const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
  const enableMod = Boolean(body.is_moderator);

  if ((targetUser.is_admin === 1 || targetUser.role === 'admin') && !enableMod) {
    return c.json({ error: 'Administrators always retain full moderation abilities.' }, 400);
  }

  const modVal = enableMod ? 1 : 0;
  await c.env.DB.prepare('UPDATE users SET is_moderator = ? WHERE id = ?').bind(modVal, targetId).run();
  await purgeUserSessionCache(c.env.DB, targetId);

  return c.json({
    success: true,
    message: enableMod
      ? `${targetUser.name} has been delegated Clubhouse Moderator permissions.`
      : `Clubhouse Moderator permissions revoked for ${targetUser.name}.`,
    user: {
      id: targetId,
      is_moderator: modVal,
      isModerator: Boolean(modVal)
    }
  });
});

authAdminRouter.put('/users/:id/badges', requireAdmin, async (c) => {
  const targetId = parseInt(c.req.param('id'), 10);
  if (!targetId || isNaN(targetId) || targetId <= 0) {
    return c.json({ error: 'Invalid user ID.' }, 400);
  }
  const targetUser = await c.env.DB.prepare("SELECT id, email, machine_badge, field_badge, hero_credits, COALESCE(waiver_status, 'none') as waiver_status, waiver_signed_at FROM users WHERE id = ?").bind(targetId).first();
  if (!targetUser) {
    return c.json({ error: 'User not found.' }, 404);
  }

  try {
    const body = await /** @type {any} */ (c.req).json();
    const newMachineBadge = body.machine_badge !== undefined ? (body.machine_badge ? 1 : 0) : (targetUser.machine_badge || 0);
    const newFieldBadge = body.field_badge !== undefined ? (body.field_badge ? 1 : 0) : (targetUser.field_badge || 0);
    const newHeroCredits = body.hero_credits !== undefined ? Math.max(0, parseInt(body.hero_credits, 10) || 0) : (targetUser.hero_credits || 0);
    let newWaiverStatus = targetUser.waiver_status || 'none';
    let newWaiverSignedAt = targetUser.waiver_signed_at || null;
    if (body.waiver_status !== undefined) {
      const requestedStatus = String(body.waiver_status || '').trim().toLowerCase();
      if (!['none', 'paper', 'digital'].includes(requestedStatus)) {
        return c.json({ error: "Invalid waiver_status. Must be 'none', 'paper', or 'digital'." }, 400);
      }
      if (targetUser.waiver_status === 'digital' && requestedStatus !== 'digital') {
        return c.json({ error: 'Cannot overwrite an existing digital ESIGN waiver.' }, 409);
      }
      if (requestedStatus === 'digital' && targetUser.waiver_status !== 'digital') {
        return c.json({ error: "Check-in can only set 'none' or 'paper'; digital waivers must be signed via ESIGN." }, 400);
      }
      newWaiverStatus = requestedStatus;
      newWaiverSignedAt = requestedStatus === 'none' ? null : (targetUser.waiver_signed_at || new Date().toISOString());
    }

    await c.env.DB.prepare(
      'UPDATE users SET machine_badge = ?, field_badge = ?, hero_credits = ?, waiver_status = ?, waiver_signed_at = ? WHERE id = ?'
    ).bind(newMachineBadge, newFieldBadge, newHeroCredits, newWaiverStatus, newWaiverSignedAt, targetId).run();
    await purgeUserSessionCache(c.env.DB, targetId);

    return c.json({
      success: true,
      message: `Account settings updated for ${targetUser.email}.`,
      user: {
        id: targetId,
        machine_badge: newMachineBadge,
        field_badge: newFieldBadge,
        hero_credits: newHeroCredits,
        waiver_status: newWaiverStatus,
        waiver_signed_at: newWaiverSignedAt
      }
    });
  } catch (err) {
    console.error('[Auth] Error updating user badges/credits:', err);
    return c.json({ error: 'Failed to update user badges.' }, 500);
  }
});

authAdminRouter.delete('/users/:id', requireAdmin, async (c) => {
  const currentUser = c.get('user');
  const targetId = parseInt(c.req.param('id'), 10);
  if (!targetId || isNaN(targetId) || targetId <= 0) {
    return c.json({ error: 'Invalid user ID.' }, 400);
  }
  if (targetId === currentUser.id) {
    return c.json({ error: 'You cannot delete your own administrator account.' }, 400);
  }

  /** @type {Record<string, any>|null} */
  const targetUser = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  if (!targetUser) {
    return c.json({ error: 'User not found.' }, 404);
  }

  const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
  const ban = c.req.query('ban') === 'true';
  const reason = (c.req.query('reason') || body.reason || 'Banned by administrator').toString().slice(0, 200);
  const keepApprovedGallery = c.req.query('keep_approved_gallery') === 'true'
    || body.keep_approved_gallery === true
    || body.keep_approved_gallery === 'true';

  if (ban) {
    await purgeUserSessionCache(c.env.DB, targetId);
  }

  const result = await executeTwoTierErasure({
    db: c.env.DB,
    chatDb: c.env.CHAT_DB,
    env: c.env,
    userId: targetId,
    email: targetUser.email,
    actorType: 'admin',
    actorId: currentUser.id,
    banEmail: ban,
    banReason: reason,
    keepApprovedGallery
  });

  await promoteFutureEventWaitlists(c, result.affectedFutureEventIds);

  return c.json({
    success: true,
    emailBanned: result.emailBanned,
    waiversQuarantined: result.counts.waiversQuarantined,
    retentionYears: result.retentionYears,
    latestRetentionUntil: result.latestRetentionUntil,
    keepApprovedGallery: result.keepApprovedGallery,
    counts: result.counts,
    message: ban
      ? `User ${targetUser.email} has been removed and banned from re-registering.`
      : `User ${targetUser.email} has been removed.`
  });
});

authAdminRouter.get('/banned-emails', requireAdmin, async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM banned_emails ORDER BY id DESC LIMIT 500').all();
  return c.json({ bannedEmails: results || [] });
});

authAdminRouter.post('/banned-emails', requireAdmin, async (c) => {
  const currentUser = c.get('user');
  const { email, reason } = await /** @type {any} */ (c.req).json();
  if (!isValidEmailAddress(email)) {
    return c.json({ error: 'A valid email is required.' }, 400);
  }
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail === currentUser.email.toLowerCase()) {
    return c.json({ error: 'You cannot ban your own administrator email address.' }, 400);
  }
  const cleanReason = (reason || 'Banned by admin').toString().trim().slice(0, 200);

  const targetUserRow = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(cleanEmail).first();
  if (targetUserRow && targetUserRow.id) {
    await purgeUserSessionCache(c.env.DB, Number(targetUserRow.id));
  }

  await c.env.DB.batch([
    c.env.DB.prepare('INSERT OR REPLACE INTO banned_emails (email, reason) VALUES (?, ?)').bind(cleanEmail, cleanReason),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = ?)').bind(cleanEmail),
    c.env.DB.prepare('DELETE FROM auth_codes WHERE email = ?').bind(cleanEmail)
  ]);

  return c.json({ success: true, message: `Email ${cleanEmail} added to ban list and any active sessions revoked.` });
});

authAdminRouter.delete('/banned-emails/:id', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (!id || isNaN(id) || id <= 0) {
    return c.json({ error: 'Invalid ban entry ID.' }, 400);
  }
  await c.env.DB.prepare('DELETE FROM banned_emails WHERE id = ?').bind(id).run();
  return c.json({ success: true, message: 'Ban removed.' });
});

authAdminRouter.get('/admin/setup-health', requireAdmin, async (c) => {
  const env = /** @type {Record<string, any>} */ (c.env || {});
  const cfg = resolveConfig(env);
  const hasSecret = (val) => typeof val === 'string' && val.trim().length > 0;

  const sessionSecretConfigured = hasSecret(env.SESSION_SECRET);
  const waiverSecretConfigured = hasSecret(env.WAIVER_SIGNING_SECRET);
  const cronSecretConfigured = hasSecret(env.CRON_SECRET) || hasSecret(env.REMINDERS_SECRET);
  const inviteSecretConfigured = hasSecret(env.INVITE_SECRET);
  const mailProvider = cfg.MAIL_PROVIDER || 'mock';
  const mailKey = mailProvider === 'brevo' ? 'BREVO_API_KEY' : 'RESEND_API_KEY';
  const mailConfigured = mailProvider === 'brevo' ? hasSecret(env.BREVO_API_KEY) : hasSecret(env.RESEND_API_KEY);
  const storageProvider = cfg.STORAGE_PROVIDER || 'local';
  const storageConfigured = storageProvider === 'r2' || storageProvider === 'gdrive';

  const items = [
    {
      key: 'SESSION_SECRET',
      configured: sessionSecretConfigured
    },
    {
      key: 'WAIVER_SIGNING_SECRET',
      configured: waiverSecretConfigured
    },
    {
      key: 'CRON_SECRET',
      configured: cronSecretConfigured
    },
    {
      key: 'INVITE_SECRET',
      configured: inviteSecretConfigured
    },
    {
      key: mailKey,
      configured: mailConfigured,
      mailProvider
    },
    {
      key: 'STORAGE_PROVIDER',
      configured: storageConfigured,
      provider: storageProvider
    }
  ];

  const missingKeys = items.filter((item) => !item.configured).map((item) => item.key);

  return c.json({
    healthy: missingKeys.length === 0,
    missingCount: missingKeys.length,
    missingKeys,
    preset: cfg.COMMUNITY_PRESET,
    communityName: cfg.COMMUNITY_NAME,
    mailProvider,
    mailConfigured,
    storageProvider,
    items
  });
});

export async function getSettingsHandler(c) {
  const requireLogin = await getRequireLoginSetting(c.env.DB, c.env);
  const disallowZeroLoginMedia = await getDisallowZeroLoginMediaSetting(c.env.DB, c.env);
  let appscriptUrl = (c.env && c.env.APPSCRIPT_UPLOAD_URL) || '';
  if (c.env && c.env.DB) {
    try {
      const row = await c.env.DB.prepare("SELECT value FROM app_settings WHERE key = 'appscript_upload_url'").first();
      if (row && row.value) appscriptUrl = row.value;
    } catch (e) {
      logEvent('warn', 'settings_appscript_read_failed', { err: e });
    }
  }
  const user = c.get('user');
  const payload = {
    require_login_to_rsvp: requireLogin,
    disallow_zero_login_media: disallowZeroLoginMedia,
    appscript_configured: Boolean(appscriptUrl && appscriptUrl.trim())
  };
  if (user && user.isAdmin) {
    payload.appscript_upload_url = appscriptUrl;
  }
  return c.json(payload);
}

export async function putSettingsHandler(c) {
  const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
  let requireLoginVal = null;
  if (body.require_login_to_rsvp !== undefined) {
    requireLoginVal = body.require_login_to_rsvp ? 'true' : 'false';
    await c.env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('require_login_to_rsvp', ?)").bind(requireLoginVal).run();
  }
  let disallowZeroLoginMediaVal = null;
  if (body.disallow_zero_login_media !== undefined) {
    disallowZeroLoginMediaVal = body.disallow_zero_login_media ? 'true' : 'false';
    await c.env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('disallow_zero_login_media', ?)").bind(disallowZeroLoginMediaVal).run();
  }
  if (body.appscript_upload_url !== undefined) {
    const cleanUrl = String(body.appscript_upload_url).trim();
    if (cleanUrl && !APPSCRIPT_EXEC_URL_RE.test(cleanUrl)) {
      return c.json({ error: 'Invalid Google Apps Script URL. Expected format: https://script.google.com/macros/s/.../exec' }, 400);
    }
    await c.env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('appscript_upload_url', ?)").bind(cleanUrl).run();
  }
  await purgePublicEdgeCache(c, { config: true });
  return c.json({
    success: true,
    require_login_to_rsvp: requireLoginVal !== null ? (requireLoginVal === 'true') : undefined,
    disallow_zero_login_media: disallowZeroLoginMediaVal !== null ? (disallowZeroLoginMediaVal === 'true') : undefined,
    appscript_upload_url: body.appscript_upload_url !== undefined ? String(body.appscript_upload_url).trim() : undefined,
    message: 'Settings saved.'
  });
}

export async function testAppscriptHandler(c) {
  try {
    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    let targetUrl = (body && body.url ? String(body.url) : '').trim();
    if (!targetUrl && c.env && c.env.DB) {
      try {
        const row = await c.env.DB.prepare("SELECT value FROM app_settings WHERE key = 'appscript_upload_url'").first();
        targetUrl = (row && row.value) ? row.value.trim() : '';
      } catch (e) {
        logEvent('warn', 'settings_appscript_read_failed', { err: e });
      }
    }
    if (!targetUrl && c.env && c.env.APPSCRIPT_UPLOAD_URL) {
      targetUrl = c.env.APPSCRIPT_UPLOAD_URL.trim();
    }

    if (!targetUrl) {
      return c.json({ success: false, error: 'No Google Apps Script URL provided.' }, 400);
    }

    if (!APPSCRIPT_EXEC_URL_RE.test(targetUrl)) {
      return c.json({ success: false, error: 'Invalid Google Apps Script URL. Expected format: https://script.google.com/macros/s/.../exec' }, 400);
    }

    const fetched = await safeFetchExternalUrl(
      targetUrl,
      {
        method: 'GET',
        validator: validateAppscriptRedirectUrl,
        headers: {
          'Accept': 'application/json'
        }
      },
      3,
      8000
    );
    if (!fetched.ok) {
      return c.json({
        success: false,
        error: fetched.error || 'Could not connect to Google Apps Script.'
      }, 400);
    }
    const res = fetched.res;

    if (res.status === 403) {
      return c.json({
        success: false,
        error: 'Google Apps Script returned 403 Forbidden. Ensure "Who has access" is set to "Anyone" in your Apps Script deployment configuration.'
      }, 400);
    }

    if (!res.ok) {
      return c.json({
        success: false,
        error: `Google Apps Script returned HTTP ${res.status}: ${res.statusText}`
      }, 400);
    }

    const capped = await readResponseWithByteCap(res, 65536);
    if (!capped.ok) {
      return c.json({
        success: false,
        error: capped.error || 'Google Apps Script response exceeded size limit.'
      }, 400);
    }
    let data = null;
    try {
      data = JSON.parse(new TextDecoder().decode(capped.bytes));
    } catch (e) {
      data = null;
    }
    if (!data || (data.status !== 'ok' && data.success !== true)) {
      return c.json({
        success: false,
        error: `Unexpected response from Apps Script: ${JSON.stringify(data || {})}`
      }, 400);
    }

    return c.json({
      success: true,
      message: 'Connected successfully to Google Apps Script Web App!',
      app: data.app || 'Google Apps Script Uploader',
      timestamp: data.timestamp || new Date().toISOString()
    });
  } catch (err) {
    return c.json({
      success: false,
      error: `Connection failed: ${err.message || 'Network error'}`
    }, 500);
  }
}


