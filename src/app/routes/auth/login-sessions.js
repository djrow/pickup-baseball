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
 * @fileoverview Login, magic-link, session lifecycle, history, and calendar-token routes for `/api/auth`.
 * @module routes/auth/login-sessions
 */

import { Hono } from 'hono';
import { getCookie, deleteCookie } from 'hono/cookie';
import {
  SESSION_COOKIE_NAME,
  MAX_SESSIONS_PER_USER,
  sha256Hex,
  hashSessionId,
  escapeHtml,
  getSafeRelativeRedirect,
  getClientIp,
  checkRateLimit,
  requireAuth,
  ensureUserCalendarToken,
  regenerateUserCalendarToken,
  purgeSessionCache,
  purgeUserSessionCache
} from '../../security.js';
import { logEvent } from '../../errors.js';
import {
  upsertUserAndCreateSession,
  handleSendCode,
  verifyAndConsumeAuthCode
} from './helpers.js';

export const authLoginSessionsRouter = /** @type {AppHono} */ (new Hono());

authLoginSessionsRouter.post('/send-code', handleSendCode);
authLoginSessionsRouter.post('/request-code', handleSendCode);

authLoginSessionsRouter.post('/verify-code', async (c) => {
  try {
    const body = await /** @type {any} */ (c.req).json();
    const { email, code } = body;
    if (!email || !code) {
      return c.json({ error: 'Email and 6-digit verification code are required.' }, 400);
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanCode = String(code).trim();

    const clientIp = getClientIp(c);
    const ipLimit = await checkRateLimit(c.env.DB, `verify_code_ip:${clientIp}`, 10, 600, c.env);
    if (!ipLimit.allowed) {
      return c.json({ error: 'Too many verification attempts. Please wait 10 minutes before trying again.' }, 429);
    }

    const emailLimit = await checkRateLimit(c.env.DB, `verify_code_email:${cleanEmail}`, 10, 600, c.env);
    if (!emailLimit.allowed) {
      return c.json({ error: 'Too many verification attempts for this email. Please wait 10 minutes before trying again.' }, 429);
    }

    const banRecord = await c.env.DB.prepare('SELECT id FROM banned_emails WHERE email = ?').bind(cleanEmail).first();
    if (banRecord) {
      return c.json({ error: 'This email address has been restricted from accessing this service.' }, 403);
    }

    const checkRes = await verifyAndConsumeAuthCode(c.env.DB, c.env, cleanEmail, cleanCode);
    if (!checkRes.ok) {
      return c.json({ error: checkRes.error }, /** @type {any} */ (checkRes.status));
    }
    const latestActive = checkRes.authCode;
    const sharedDevice = body.shared_device !== undefined
      ? Boolean(body.shared_device)
      : (body.sharedDevice !== undefined ? Boolean(body.sharedDevice) : Boolean(latestActive.shared_device));
    const { user, isTemporary } = await upsertUserAndCreateSession(c, cleanEmail, latestActive.name, { sharedDevice });

    return c.json({
      success: true,
      temporarySession: isTemporary,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        isAdmin: Boolean(user.is_admin || user.role === 'admin')
      }
    });
  } catch (err) {
    console.error('[Auth] Error verifying code:', err);
    return c.json({ error: 'Failed to verify code.' }, 500);
  }
});

authLoginSessionsRouter.get('/verify-magic', async (c) => {
  try {
    const token = c.req.query('token');
    const redirect = c.req.query('redirect') || '';
    const sharedDeviceQuery = c.req.query('shared_device') || '';
    if (!token) {
      return c.text('Invalid or missing magic link token.', 400);
    }

    const isTest = Boolean(c.env && c.env.NODE_ENV === 'test');
    const tokenHash = await sha256Hex(token);
    const authRecord = isTest
      ? await c.env.DB.prepare(`
          SELECT id FROM auth_codes
          WHERE (token = ? OR token = ?) AND token NOT LIKE 'erasure:%' AND used_at IS NULL AND datetime(expires_at) > datetime('now')
        `).bind(tokenHash, token).first()
      : await c.env.DB.prepare(`
          SELECT id FROM auth_codes
          WHERE token = ? AND token NOT LIKE 'erasure:%' AND used_at IS NULL AND datetime(expires_at) > datetime('now')
        `).bind(tokenHash).first();

    if (!authRecord) {
      return c.text('This sign-in link is invalid or has expired. Please request a new one on the login page.', 400);
    }

    const safeToken = escapeHtml(token);
    const safeRedirect = escapeHtml(redirect);
    const safeShared = escapeHtml(sharedDeviceQuery);
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Complete Sign In</title></head><body><h1>Complete Sign In</h1><p>Click below to finish signing in.</p><form method="POST" action="/api/auth/verify-magic"><input type="hidden" name="token" value="${safeToken}"><input type="hidden" name="redirect" value="${safeRedirect}"><input type="hidden" name="shared_device" value="${safeShared}"><button type="submit">Complete Sign In</button></form></body></html>`;
    return c.html(html, 200, { 'Cache-Control': 'no-store' });
  } catch (err) {
    console.error('[Auth] Error rendering magic link confirmation:', err);
    return c.redirect('/login.html?error=expired');
  }
});

authLoginSessionsRouter.post('/verify-magic', async (c) => {
  try {
    const form = /** @type {Record<string, any>} */ (await c.req.parseBody().catch(() => ({})));
    const token = (form && form.token ? String(form.token) : '') || c.req.query('token');
    const redirect = (form && form.redirect ? String(form.redirect) : '') || c.req.query('redirect');
    const sharedDeviceParam = (form && form.shared_device !== undefined && form.shared_device !== '')
      ? String(form.shared_device)
      : c.req.query('shared_device');
    if (!token) {
      return c.text('Invalid or missing magic link token.', 400);
    }

    const clientIp = getClientIp(c);
    const ipLimit = await checkRateLimit(c.env.DB, `verify_magic_ip:${clientIp}`, 15, 600, c.env);
    if (!ipLimit.allowed) {
      return c.text('Too many sign-in link attempts. Please wait 10 minutes before trying again.', 429);
    }

    const isTest = Boolean(c.env && c.env.NODE_ENV === 'test');
    const tokenHash = await sha256Hex(token);
    const authRecord = isTest
      ? await c.env.DB.prepare(`
          SELECT * FROM auth_codes
          WHERE (token = ? OR token = ?) AND token NOT LIKE 'erasure:%' AND used_at IS NULL AND datetime(expires_at) > datetime('now')
        `).bind(tokenHash, token).first()
      : await c.env.DB.prepare(`
          SELECT * FROM auth_codes
          WHERE token = ? AND token NOT LIKE 'erasure:%' AND used_at IS NULL AND datetime(expires_at) > datetime('now')
        `).bind(tokenHash).first();

    if (!authRecord) {
      return c.text('This sign-in link is invalid or has expired. Please request a new one on the login page.', 400);
    }

    const cleanEmail = String(authRecord.email || '').trim().toLowerCase();
    const banRecord = await c.env.DB.prepare('SELECT id FROM banned_emails WHERE email = ?').bind(cleanEmail).first();
    if (banRecord) {
      return c.text('This email address has been restricted from accessing this service.', 403);
    }

    const consumeRes = await c.env.DB.prepare(
      'UPDATE auth_codes SET used_at = CURRENT_TIMESTAMP WHERE id = ? AND used_at IS NULL'
    ).bind(authRecord.id).run();
    if (!consumeRes || !consumeRes.meta || consumeRes.meta.changes === 0) {
      return c.text('This sign-in link has already been used or has expired. Please request a new one on the login page.', 400);
    }
    const sharedDevice = sharedDeviceParam !== undefined && sharedDeviceParam !== ''
      ? (sharedDeviceParam === '1' || sharedDeviceParam === 'true')
      : Boolean(authRecord.shared_device);
    await upsertUserAndCreateSession(c, cleanEmail, authRecord.name, { sharedDevice });

    return c.redirect(getSafeRelativeRedirect(redirect));
  } catch (err) {
    console.error('[Auth] Error handling magic link:', err);
    return c.text('Internal error verifying magic link.', 500);
  }
});

authLoginSessionsRouter.get('/me', async (c) => {
  const user = c.get('user');
  if (user && !user.calendarToken && !user.calendar_token && c.env && (c.env.BASEBALL_DB || c.env.DB)) {
    const db = c.env.BASEBALL_DB || c.env.DB;
    try {
      const token = await ensureUserCalendarToken(db, user.id, null);
      if (token) {
        user.calendar_token = token;
        user.calendarToken = token;
      }
    } catch (e) { /* ignore */ }
  }
  return c.json({ user });
});

const EVENT_MILESTONES = [1, 5, 10, 25, 50];
const TASK_MILESTONES = [1, 5, 15];

authLoginSessionsRouter.get('/me/history', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (!db) return c.json({ error: 'Database unavailable.' }, 500);
  const nowIso = new Date().toISOString();
  const evRes = await db.prepare(
    `SELECT e.id, e.title, e.event_date FROM attendees a JOIN events e ON e.id = a.event_id
     WHERE a.user_id = ? AND a.status = 'attending' AND e.status = 'active' AND e.event_date < ?
     ORDER BY e.event_date DESC LIMIT 200`
  ).bind(user.id, nowIso).all();
  const taskRes = await db.prepare(
    `SELECT d.id, d.title, e.id AS event_id, e.title AS event_title, e.event_date
     FROM duty_assignments da JOIN attendees a ON a.id = da.attendee_id
     JOIN event_duties d ON d.id = da.duty_id JOIN events e ON e.id = d.event_id
     WHERE a.user_id = ? AND a.status = 'attending' AND e.status = 'active' AND e.event_date < ?
     ORDER BY e.event_date DESC LIMIT 200`
  ).bind(user.id, nowIso).all();
  const events = (evRes && evRes.results) || [];
  const tasks = (taskRes && taskRes.results) || [];
  const milestones = [];
  EVENT_MILESTONES.forEach((n) => {
    if (events.length >= n) milestones.push({ type: 'events', threshold: n, label: n === 1 ? 'First Event attended' : n + ' Events attended' });
  });
  TASK_MILESTONES.forEach((n) => {
    if (tasks.length >= n) milestones.push({ type: 'tasks', threshold: n, label: n === 1 ? 'First Volunteer Task completed' : n + ' Volunteer Tasks completed' });
  });
  c.header('Cache-Control', 'private, no-store');
  return c.json({
    events_attended: events.length,
    tasks_completed: tasks.length,
    events,
    tasks,
    milestones
  });
});

authLoginSessionsRouter.post('/calendar-token/regenerate', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (!db) return c.json({ error: 'Database unavailable.' }, 500);

  try {
    const newToken = await regenerateUserCalendarToken(db, user.id);
    if (!newToken) {
      return c.json({ error: 'Failed to generate new calendar token.' }, 500);
    }
    user.calendarToken = newToken;
    user.calendar_token = newToken;
    await purgeUserSessionCache(db, user.id);
    return c.json({
      success: true,
      calendarToken: newToken,
      calendar_token: newToken,
      message: 'Personal calendar link rotated! Update any subscribed calendar apps with your new link.'
    });
  } catch (err) {
    console.error('[Auth] Error rotating calendar token:', err);
    return c.json({ error: 'Failed to reset personal calendar link.' }, 500);
  }
});

authLoginSessionsRouter.get('/sessions', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && c.env.DB;
  if (!db) return c.json({ error: 'Database unavailable.' }, 500);

  const currentSessionId = getCookie(c, SESSION_COOKIE_NAME) || '';
  const currentSessionHash = currentSessionId ? await hashSessionId(currentSessionId) : '';
  await db.prepare(
    "DELETE FROM sessions WHERE user_id = ? AND datetime(expires_at) <= datetime('now')"
  ).bind(user.id).run();

  const { results } = await db.prepare(`
    SELECT id, expires_at, COALESCE(is_temporary, 0) as is_temporary, created_at
    FROM sessions
    WHERE user_id = ? AND datetime(expires_at) > datetime('now')
    ORDER BY datetime(created_at) DESC, rowid DESC
  `).bind(user.id).all();

  const rows = results || [];
  const sessions = rows.map((row) => ({
    isCurrent: row.id === currentSessionHash,
    isTemporary: Boolean(row.is_temporary),
    createdAt: row.created_at,
    expiresAt: row.expires_at
  }));

  return c.json({
    activeCount: sessions.length,
    maxSessions: MAX_SESSIONS_PER_USER,
    currentSessionTemporary: Boolean(user.sessionIsTemporary),
    sessions
  });
});

authLoginSessionsRouter.post('/logout-other-devices', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && c.env.DB;
  if (!db) return c.json({ error: 'Database unavailable.' }, 500);

  const currentSessionId = getCookie(c, SESSION_COOKIE_NAME) || '';
  const currentSessionHash = currentSessionId ? await hashSessionId(currentSessionId) : '';
  await purgeUserSessionCache(db, user.id, currentSessionHash);

  const delRes = await db.prepare(
    'DELETE FROM sessions WHERE user_id = ? AND id != ?'
  ).bind(user.id, currentSessionHash).run();
  const revokedCount = (delRes && delRes.meta && typeof delRes.meta.changes === 'number') ? delRes.meta.changes : 0;

  const countRow = await db.prepare(
    "SELECT COUNT(*) as c FROM sessions WHERE user_id = ? AND datetime(expires_at) > datetime('now')"
  ).bind(user.id).first();
  const activeCount = countRow ? Number(countRow.c || 0) : 1;

  return c.json({
    success: true,
    revokedCount,
    activeCount,
    maxSessions: MAX_SESSIONS_PER_USER,
    message: revokedCount > 0
      ? `Signed out of ${revokedCount} other device(s). Only this device remains signed in.`
      : 'No other active devices found — only this device is signed in.'
  });
});

authLoginSessionsRouter.post('/logout', async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE_NAME);
  if (sessionId) {
    await purgeSessionCache(sessionId);
    if (c.env.DB) {
      try {
        const hashedId = await hashSessionId(sessionId);
        await c.env.DB.prepare(
          'DELETE FROM sessions WHERE id = ?'
        ).bind(hashedId).run();
      } catch (e) {
        logEvent('warn', 'auth_logout_session_delete_failed', { err: e });
      }
    }
  }
  const isHttps = new URL(c.req.url).protocol === 'https:';
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/', httpOnly: true, sameSite: 'Lax', secure: isHttps });
  return c.json({ success: true, message: 'Logged out successfully.' });
});
