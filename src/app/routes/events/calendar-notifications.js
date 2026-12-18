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
 * @fileoverview iCalendar feeds, reminders, rainout/reopen notifications, and invite links for `/api/events`.
 * @module routes/events/calendar-notifications
 */

import { Hono } from 'hono';
import { CURRENT_APP_VERSION } from '../../version.js';
import {
  requireOrganizer,
  requireAdmin,
  resolveUserByCalendarToken,
  ensureUserCalendarToken,
  constantTimeEqual,
  getSafePublicOrigin,
  generateInviteToken
} from '../../security.js';
import { purgePublicEdgeCache } from '../../edge-cache.js';
import {
  pruneEphemeralBaseballRows,
  pruneEphemeralChatRows
} from '../../schema.js';
import { canUserAccessEvent } from '../../policy.js';
import { buildCalendarIcs } from '../../feeds.js';
import { sendRainoutEmail, sendReopenEmail } from '../../mailer.js';
import { ERROR_CODES, jsonError } from '../../errors.js';
import { resolveConfig, PRESET_PICKUP_BASEBALL } from '../../config.js';
import {
  sendRemindersForEventD1,
  processUpcomingEventRemindersD1,
  notifyConfirmedAttendees
} from './helpers.js';

export const eventsCalendarNotificationsRouter = /** @type {AppHono} */ (new Hono());

function buildCalendarSlug(cfg, baseballSlug, genericFallback) {
  if (cfg.COMMUNITY_PRESET === PRESET_PICKUP_BASEBALL) {
    return baseballSlug;
  }
  return cfg.COMMUNITY_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || genericFallback;
}

function createIcsResponse(icsContent, filename, forceDownload = false) {
  const dispositionType = forceDownload ? 'attachment' : 'inline';
  return new Response(icsContent, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `${dispositionType}; filename="${filename}"`,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      'X-App-Version': CURRENT_APP_VERSION
    }
  });
}

async function resolveIcsViewer(c) {
  const rawToken = c.req.query('cal_token');
  if (rawToken !== undefined && String(rawToken).trim() !== '') {
    const tokenUser = await resolveUserByCalendarToken(c.env.DB, String(rawToken).trim());
    if (!tokenUser) {
      return {
        errorResponse: c.text('Invalid or revoked calendar subscription token.', 401),
        viewerUser: null
      };
    }
    return { errorResponse: null, viewerUser: tokenUser };
  }
  const viewerUser = c.get('user') || null;
  if (viewerUser && !viewerUser.calendar_token && !viewerUser.calendarToken && viewerUser.id && c.env && c.env.DB) {
    try {
      const freshToken = await ensureUserCalendarToken(c.env.DB, viewerUser.id, null);
      if (freshToken) {
        viewerUser.calendar_token = freshToken;
        viewerUser.calendarToken = freshToken;
      }
    } catch (e) {
      /* ignore calendar token mint error */
    }
  }
  return { errorResponse: null, viewerUser };
}

eventsCalendarNotificationsRouter.get('/calendar.ics', async (c) => {
  try {
    const { errorResponse, viewerUser } = await resolveIcsViewer(c);
    if (errorResponse) return errorResponse;

    const { results: allEvents } = await c.env.DB.prepare(
      "SELECT * FROM events WHERE status IN ('active', 'rainout') ORDER BY event_date ASC LIMIT 500"
    ).all();
    const origin = getSafePublicOrigin(c);
    const cfg = resolveConfig(c.env);
    const ics = buildCalendarIcs(allEvents || [], origin, { viewerUser, env: c.env });
    const forceDownload = c.req.query('download') === '1';
    const fileSlug = buildCalendarSlug(cfg, 'pickup-baseball', 'community');

    return createIcsResponse(ics, `${fileSlug}-schedule.ics`, forceDownload);
  } catch (err) {
    console.error('[Events] Error generating live calendar.ics feed:', err);
    return c.text('Failed to generate calendar feed.', 500);
  }
});

eventsCalendarNotificationsRouter.get('/:id/calendar.ics', async (c) => {
  const eventId = parseInt(c.req.param('id'), 10);
  if (isNaN(eventId) || eventId <= 0) {
    return c.text('Invalid event ID.', 400);
  }

  try {
    const { errorResponse, viewerUser } = await resolveIcsViewer(c);
    if (errorResponse) return errorResponse;

    const ev = await c.env.DB.prepare(
      "SELECT * FROM events WHERE id = ? AND status IN ('active', 'rainout')"
    ).bind(eventId).first();
    if (!ev || !canUserAccessEvent(viewerUser, ev)) {
      return c.text('Event not found.', 404);
    }

    const origin = getSafePublicOrigin(c);
    const cfg = resolveConfig(c.env);
    const baseTitle = ev.title || cfg.COMMUNITY_NAME;
    const ics = buildCalendarIcs([ev], origin, {
      viewerUser,
      env: c.env,
      calendarName: baseTitle,
      calendarDesc: `Live updates for ${baseTitle} (${origin}/event.html?id=${ev.id})`
    });
    const forceDownload = c.req.query('download') === '1';
    const fileSlug = buildCalendarSlug(cfg, 'pickup-baseball-game', 'community-event');

    return createIcsResponse(ics, `${fileSlug}-${ev.id}.ics`, forceDownload);
  } catch (err) {
    console.error('[Events] Error generating single-game calendar.ics feed:', err);
    return c.text('Failed to generate game calendar feed.', 500);
  }
});

eventsCalendarNotificationsRouter.all('/reminders/check', async (c) => {
  const user = c.get('user');
  const cronSecret = (c.env && (c.env.CRON_SECRET || c.env.REMINDERS_SECRET)) || '';
  const authHeader = c.req.header('Authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerSecret = c.req.header('X-Cron-Secret') || '';
  const hasValidSecret = Boolean(
    cronSecret && (
      (bearerToken && constantTimeEqual(bearerToken, cronSecret)) ||
      (headerSecret && constantTimeEqual(headerSecret, cronSecret))
    )
  );
  const isAuthorizedManager = Boolean(user && (user.canManageEvents || user.isAdmin));

  if (!hasValidSecret && !isAuthorizedManager) {
    return c.json({ error: user ? 'Organizer or administrator privileges required.' : 'Authentication required.' }, user ? 403 : 401);
  }
  if (c.req.method !== 'POST') {
    return c.json({ error: 'Method not allowed. Use POST to trigger reminder dispatch.' }, 405);
  }

  try {
    const origin = getSafePublicOrigin(c);
    const result = await processUpcomingEventRemindersD1(c.env.DB, c.env, origin);
    const processed = typeof result === 'object' && result !== null ? result.processed : result;
    const sent = typeof result === 'object' && result !== null ? result.sent : undefined;
    const remaining = typeof result === 'object' && result !== null ? result.remaining : undefined;
    const quotaPaused = typeof result === 'object' && result !== null ? result.quotaPaused : undefined;

    // Prune expired rate_limits, sessions, and 24h abandoned pending uploads
    if (c.env && c.env.DB) {
      await pruneEphemeralBaseballRows(c.env.DB, Date.now(), { force: true });
    }
    if (c.env && c.env.CHAT_DB) {
      await pruneEphemeralChatRows(c.env.CHAT_DB, Date.now(), { force: true });
    }

    return c.json({
      success: true,
      processed,
      ...(sent !== undefined ? { sent } : {}),
      ...(remaining !== undefined ? { remaining } : {}),
      ...(quotaPaused !== undefined ? { quotaPaused } : {}),
      message: 'Reminder check executed.'
    });
  } catch (err) {
    console.error('[Reminders] Error checking reminders:', err);
    return c.json({ error: 'Failed to process reminders.' }, 500);
  }
});

eventsCalendarNotificationsRouter.post('/:id/send-reminders', requireAdmin, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    if (!event) return c.json({ error: 'Event not found.' }, 404);

    await sendRemindersForEventD1(c.env.DB, c.env, getSafePublicOrigin(c), event);
    return c.json({ success: true, message: 'Reminders have been sent to all confirmed attendees.' });
  } catch (err) {
    return jsonError(c, 500, ERROR_CODES.MAIL_ERROR, 'Failed to send reminders.');
  }
});

eventsCalendarNotificationsRouter.post('/:id/rainout', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    if (!event) return c.json({ error: 'Event not found.' }, 404);

    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    const cleanNote = body.note ? String(body.note).trim() : null;
    const shouldEmail = Boolean(body.sendEmail);

    await c.env.DB.prepare(`
      UPDATE events
      SET status = 'rainout',
          rainout_note = ?,
          rainout_at = CURRENT_TIMESTAMP,
          rainout_email_sent = CASE WHEN ? = 1 THEN 1 ELSE rainout_email_sent END
      WHERE id = ?
    `).bind(cleanNote, shouldEmail ? 1 : 0, eventId).run();

    if (shouldEmail) {
      await notifyConfirmedAttendees(c, event, cleanNote, sendRainoutEmail, { actionType: 'rainout' });
    }
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, message: 'Game has been marked as rained out.' });
  } catch (err) {
    console.error('[Events] Error marking rainout:', err);
    return c.json({ error: 'Failed to mark game as rained out.' }, 500);
  }
});

eventsCalendarNotificationsRouter.post('/:id/reopen', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    if (!event) return c.json({ error: 'Event not found.' }, 404);

    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    const cleanNote = body.note ? String(body.note).trim() : null;

    await c.env.DB.prepare(
      "UPDATE events SET status = 'active', rainout_note = NULL, rainout_at = NULL, rainout_email_sent = 0 WHERE id = ?"
    ).bind(eventId).run();

    if (body.sendEmail) {
      await notifyConfirmedAttendees(c, event, cleanNote, sendReopenEmail, { actionType: 'reopen' });
    }
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, message: 'Game has been reopened and is back on!' });
  } catch (err) {
    console.error('[Events] Error reopening event:', err);
    return c.json({ error: 'Failed to reopen game.' }, 500);
  }
});

eventsCalendarNotificationsRouter.post('/:id/send-rainout-email', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    if (!event) return c.json({ error: 'Event not found.' }, 404);

    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    const cleanNote = body.note !== undefined ? (body.note ? String(body.note).trim() : null) : (event.rainout_note ? String(event.rainout_note) : null);

    const result = await notifyConfirmedAttendees(c, event, cleanNote, sendRainoutEmail, { actionType: 'rainout' });
    await c.env.DB.prepare('UPDATE events SET rainout_email_sent = 1 WHERE id = ?').bind(eventId).run();

    return c.json({
      success: true,
      sent: result.sent,
      remaining: result.remaining,
      quotaPaused: result.quotaPaused,
      message: 'Rainout email sent to confirmed attendees.'
    });
  } catch (err) {
    return jsonError(c, 500, ERROR_CODES.MAIL_ERROR, 'Failed to send rainout email.');
  }
});

eventsCalendarNotificationsRouter.post('/:id/notifications/resume', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    if (!event) return c.json({ error: 'Event not found.' }, 404);

    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    const actionType = body.actionType || (event.status === 'rainout' ? 'rainout' : 'reopen');
    const note = body.note !== undefined ? (body.note ? String(body.note).trim() : null) : (event.rainout_note ? String(event.rainout_note) : null);
    const limit = body.limit !== undefined ? Math.min(200, Math.max(1, parseInt(body.limit, 10) || 100)) : 100;

    const emailFn = actionType === 'rainout' ? sendRainoutEmail : sendReopenEmail;
    const result = await notifyConfirmedAttendees(c, event, note, emailFn, {
      actionType,
      limit
    });

    return c.json({
      success: true,
      sent: result.sent,
      remaining: result.remaining,
      quotaPaused: result.quotaPaused,
      message: result.remaining === 0 ? 'All attendee notices delivered.' : 'Attendee notice batch dispatched.'
    });
  } catch (err) {
    console.error('[Events] Error resuming notifications:', err);
    return jsonError(c, 500, ERROR_CODES.MAIL_ERROR, 'Failed to resume notifications.');
  }
});

eventsCalendarNotificationsRouter.get('/:id/invite', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const event = await c.env.DB.prepare('SELECT id, allowed_emails, invite_enabled, invite_version FROM events WHERE id = ?').bind(eventId).first();
    if (!event) {
      return c.json({ error: 'Event not found.' }, 404);
    }

    const version = event.invite_version != null ? Number(event.invite_version) : 1;
    const inviteToken = await generateInviteToken(c.env, Number(event.id), version, c.env.DB);
    const origin = getSafePublicOrigin(c);
    const inviteUrl = `${origin}/event.html?id=${event.id}&invite=${inviteToken}`;

    return c.json({
      success: true,
      invite_enabled: event.invite_enabled ? 1 : 0,
      invite_version: version,
      invite_token: inviteToken,
      invite_url: inviteUrl
    });
  } catch (err) {
    console.error('[Events] Error fetching invite token:', err);
    return c.json({ error: 'Failed to fetch invite link.' }, 500);
  }
});

eventsCalendarNotificationsRouter.post('/:id/invite/toggle', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const event = await c.env.DB.prepare('SELECT id, invite_enabled, invite_version FROM events WHERE id = ?').bind(eventId).first();
    if (!event) {
      return c.json({ error: 'Event not found.' }, 404);
    }

    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    const newEnabled = body.enabled !== undefined
      ? (body.enabled ? 1 : 0)
      : (event.invite_enabled ? 0 : 1);

    await c.env.DB.prepare('UPDATE events SET invite_enabled = ? WHERE id = ?').bind(newEnabled, eventId).run();

    const version = event.invite_version != null ? Number(event.invite_version) : 1;
    const inviteToken = await generateInviteToken(c.env, Number(event.id), version, c.env.DB);
    const origin = getSafePublicOrigin(c);
    const inviteUrl = `${origin}/event.html?id=${event.id}&invite=${inviteToken}`;

    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({
      success: true,
      invite_enabled: newEnabled,
      invite_version: version,
      invite_token: inviteToken,
      invite_url: inviteUrl,
      message: newEnabled === 1 ? 'Invite link enabled.' : 'Invite link disabled.'
    });
  } catch (err) {
    console.error('[Events] Error toggling invite link:', err);
    return c.json({ error: 'Failed to toggle invite link.' }, 500);
  }
});

eventsCalendarNotificationsRouter.post('/:id/invite/rotate', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const event = await c.env.DB.prepare('SELECT id, invite_enabled, invite_version FROM events WHERE id = ?').bind(eventId).first();
    if (!event) {
      return c.json({ error: 'Event not found.' }, 404);
    }

    const nextVersion = (event.invite_version != null ? Number(event.invite_version) : 1) + 1;
    await c.env.DB.prepare('UPDATE events SET invite_version = ?, invite_enabled = 1 WHERE id = ?').bind(nextVersion, eventId).run();

    const inviteToken = await generateInviteToken(c.env, Number(event.id), nextVersion, c.env.DB);
    const origin = getSafePublicOrigin(c);
    const inviteUrl = `${origin}/event.html?id=${event.id}&invite=${inviteToken}`;

    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({
      success: true,
      invite_enabled: 1,
      invite_version: nextVersion,
      invite_token: inviteToken,
      invite_url: inviteUrl,
      message: 'Invite link rotated successfully. Previous link has been invalidated.'
    });
  } catch (err) {
    console.error('[Events] Error rotating invite link:', err);
    return c.json({ error: 'Failed to rotate invite link.' }, 500);
  }
});

