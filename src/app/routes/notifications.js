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
 * Public one-click unsubscribe (RFC 8058). No sign-in required; HMAC-token authorized.
 */
import { Hono } from 'hono';
import { verifyUnsubscribeToken, applyUnsubscribe } from '../mailer/preferences.js';
import { escapeHtml } from '../security.js';

export const notificationsRouter = /** @type {AppHono} */ (new Hono());

notificationsRouter.get('/unsubscribe', async (c) => {
  const token = c.req.query('token') || '';
  const subject = await verifyUnsubscribeToken(c.env, token);
  if (!subject) return c.json({ error: 'Invalid or tampered unsubscribe token.' }, 400);
  const safeToken = escapeHtml(token);
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Unsubscribe</title></head><body><h1>Confirm Unsubscribe</h1><p>Click below to opt out of these email notifications.</p><form method="POST" action="/api/notifications/unsubscribe"><input type="hidden" name="token" value="${safeToken}"><button type="submit">Confirm Unsubscribe</button></form></body></html>`;
  return c.html(html, 200, { 'Cache-Control': 'no-store' });
});

notificationsRouter.post('/unsubscribe', async (c) => {
  let token = c.req.query('token') || '';
  if (!token) {
    try {
      const form = await c.req.parseBody();
      token = (form && form.token) ? String(form.token) : '';
    } catch (_e) { /* ignore */ }
  }
  const subject = await verifyUnsubscribeToken(c.env, token);
  if (!subject) return c.json({ error: 'Invalid or tampered unsubscribe token.' }, 400);
  await applyUnsubscribe(c.env.DB, c.env, subject);
  return c.json({ success: true, preference: subject.pref, message: 'You have been unsubscribed.' });
});
