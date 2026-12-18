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
 * @fileoverview Opt-In, Configurable Web Push Notifications Router.
 * Manages per-member browser push subscriptions and preferences.
 * Every notification category is OFF by default (explicit opt-in).
 *
 * @module app/routes/push
 */

import { Hono } from 'hono';
import { requireAuth, checkRateLimit, isPrivateIpOrHost } from '../security.js';
import { jsonError, ERROR_CODES } from '../errors.js';

export const pushRouter = /** @type {AppHono} */ (new Hono());

const BOOL_PREFS = [
  'notify_rainouts', 'notify_reminders', 'notify_announcements',
  'notify_mentions', 'notify_everyone', 'notify_dms', 'notify_replies',
  'notify_reactions', 'notify_moderation', 'hide_previews', 'quiet_enabled'
];
const PREF_COLUMNS = BOOL_PREFS.concat(['quiet_start', 'quiet_end', 'quiet_tz']);

/** @param {any} v @param {string} fallback */
function cleanTime(v, fallback) {
  return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : fallback;
}

/** @param {any} v */
function cleanTz(v) {
  if (typeof v !== 'string' || v.length > 64) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v });
    return v;
  } catch (e) {
    return 'UTC';
  }
}

/** Normalize request body into ordered DB values. @param {any} body */
function parsePrefs(body) {
  const b = body && typeof body === 'object' ? body : {};
  /** @type {Record<string, any>} */
  const out = {};
  BOOL_PREFS.forEach((k) => { out[k] = b[k] === true ? 1 : 0; });
  out.quiet_start = cleanTime(b.quiet_start, '22:00');
  out.quiet_end = cleanTime(b.quiet_end, '07:00');
  out.quiet_tz = cleanTz(b.quiet_tz);
  return out;
}

/** @param {Record<string, any>|null} row */
function prefsToJson(row) {
  /** @type {Record<string, any>} */
  const out = {};
  BOOL_PREFS.forEach((k) => { out[k] = row ? Boolean(row[k]) : false; });
  out.quiet_start = row && row.quiet_start ? row.quiet_start : '22:00';
  out.quiet_end = row && row.quiet_end ? row.quiet_end : '07:00';
  out.quiet_tz = row && row.quiet_tz ? row.quiet_tz : 'UTC';
  return out;
}

pushRouter.get('/vapid-public-key', (c) => {
  const publicKey = (c.env && c.env.VAPID_PUBLIC_KEY) ? String(c.env.VAPID_PUBLIC_KEY).trim() : '';
  return c.json({
    enabled: Boolean(publicKey),
    publicKey: publicKey || null
  });
});

pushRouter.get('/preferences', requireAuth, async (c) => {
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  const user = c.get('user');
  if (!db || !user) return jsonError(c, 500, ERROR_CODES.INTERNAL_ERROR, 'Database unavailable.');

  const rows = await db.prepare(
    'SELECT id, endpoint, ' + PREF_COLUMNS.join(', ') + ', updated_at FROM push_subscriptions WHERE user_id = ? ORDER BY updated_at DESC'
  ).bind(user.id).all();
  const list = (rows && rows.results) ? rows.results : [];
  return c.json(Object.assign({
    subscribed: list.length > 0,
    subscriptionCount: list.length
  }, prefsToJson(list[0] || null)));
});

/** @param {string} rawUrl @param {boolean} isTestEnv */
function validatePushEndpoint(rawUrl, isTestEnv) {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > 2048) {
    return { ok: false, status: 400, error: 'Valid HTTPS push subscription endpoint is required.' };
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (e) {
    return { ok: false, status: 400, error: 'Invalid push subscription endpoint URL.' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return { ok: false, status: 400, error: 'Push subscription endpoint must be a clean HTTPS URL.' };
  }
  if (!isTestEnv && parsed.port && parsed.port !== '443') {
    return { ok: false, status: 403, error: 'Push subscription endpoint must use standard HTTPS port 443.' };
  }
  if (isPrivateIpOrHost(parsed.hostname, isTestEnv) || (!isTestEnv && !parsed.hostname.includes('.'))) {
    return { ok: false, status: 403, error: 'Push subscription endpoint host is not permitted.' };
  }
  return { ok: true };
}

pushRouter.post('/subscribe', requireAuth, async (c) => {
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  const user = c.get('user');
  if (!db || !user) return jsonError(c, 500, ERROR_CODES.INTERNAL_ERROR, 'Database unavailable.');

  const rl = await checkRateLimit(db, `push_sub:${user.id}`, 20, 600, c.env);
  if (!rl.allowed) {
    return jsonError(c, 429, ERROR_CODES.RATE_LIMITED, 'Too many push subscription requests. Please wait.');
  }

  let body;
  try {
    body = await /** @type {any} */ (c.req).json();
  } catch (e) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, 'Invalid JSON body.');
  }

  const endpoint = body && typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  const keys = body && body.keys && typeof body.keys === 'object' ? body.keys : {};
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys.auth === 'string' ? keys.auth.trim() : '';

  const isTestEnv = Boolean(
    (c.env && c.env.NODE_ENV === 'test') ||
    (typeof process !== 'undefined' && process.env && process.env.NODE_ENV === 'test')
  );
  const endpointCheck = validatePushEndpoint(endpoint, isTestEnv);
  if (!endpointCheck.ok) {
    return jsonError(c, endpointCheck.status, endpointCheck.status === 403 ? ERROR_CODES.FORBIDDEN : ERROR_CODES.VALIDATION_ERROR, endpointCheck.error);
  }
  if (!p256dh || !auth || p256dh.length > 256 || auth.length > 128) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, 'Valid push subscription keys are required.');
  }

  const countRow = await db.prepare(
    'SELECT COUNT(*) as c FROM push_subscriptions WHERE user_id = ? AND endpoint != ?'
  ).bind(user.id, endpoint).first();
  if (Number(countRow && countRow.c || 0) >= 10) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, 'Maximum of 10 push devices per account reached.');
  }

  const prefs = parsePrefs(body);
  const prefCols = PREF_COLUMNS.join(', ');
  const placeholders = PREF_COLUMNS.map(() => '?').join(', ');
  const prefUpserts = PREF_COLUMNS.map((k) => k + ' = excluded.' + k).join(', ');

  await db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, ${prefCols}, updated_at)
     VALUES (?, ?, ?, ?, ${placeholders}, CURRENT_TIMESTAMP)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       ${prefUpserts},
       updated_at = CURRENT_TIMESTAMP`
  ).bind(user.id, endpoint, p256dh, auth, ...PREF_COLUMNS.map((k) => prefs[k])).run();

  return c.json(Object.assign({ ok: true, subscribed: true }, prefsToJson(prefs)));
});

pushRouter.put('/preferences', requireAuth, async (c) => {
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  const user = c.get('user');
  if (!db || !user) return jsonError(c, 500, ERROR_CODES.INTERNAL_ERROR, 'Database unavailable.');

  let body;
  try {
    body = await /** @type {any} */ (c.req).json();
  } catch (e) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, 'Invalid JSON body.');
  }

  const prefs = parsePrefs(body);
  const prefSets = PREF_COLUMNS.map((k) => k + ' = ?').join(', ');
  await db.prepare(
    `UPDATE push_subscriptions SET ${prefSets}, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`
  ).bind(...PREF_COLUMNS.map((k) => prefs[k]), user.id).run();

  return c.json(Object.assign({ ok: true }, prefsToJson(prefs)));
});

pushRouter.delete('/subscribe', requireAuth, async (c) => {
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  const user = c.get('user');
  if (!db || !user) return jsonError(c, 500, ERROR_CODES.INTERNAL_ERROR, 'Database unavailable.');

  let endpoint = '';
  try {
    const body = await /** @type {any} */ (c.req).json();
    if (body && typeof body.endpoint === 'string') endpoint = body.endpoint.trim();
  } catch (e) { /* optional body */ }

  if (endpoint) {
    await db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').bind(user.id, endpoint).run();
    const remRow = await db.prepare('SELECT COUNT(*) as c FROM push_subscriptions WHERE user_id = ?').bind(user.id).first();
    const remaining = Number(remRow && remRow.c || 0);
    return c.json({ ok: true, subscribed: remaining > 0 });
  }
  await db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(user.id).run();
  return c.json({ ok: true, subscribed: false });
});
