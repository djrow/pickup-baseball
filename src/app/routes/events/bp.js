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
 * @fileoverview Batting practice (BP) slot order and default/event volunteer task routes.
 * @module routes/events/bp-duties
 */

import { Hono } from 'hono';
import {
  requireOrganizer,
  getClientIp,
  checkRateLimit,
  verifyTurnstileIfConfigured
} from '../../security.js';
import { purgePublicEdgeCache } from '../../edge-cache.js';
import { getRequireLoginSetting } from '../../schema.js';
import {
  canUserAccessEvent,
  parseAllowedEmails,
  rejectIfBattingPracticeDisabled,
  isViewerOrganizer,
  sanitizeBpSignupsForViewer
} from '../../policy.js';
import { AVATAR_EXPR, findAttendeeByManagementToken } from './helpers.js';

export const eventsBpRouter = /** @type {AppHono} */ (new Hono());

function isUniqueConstraintError(err) {
  const msg = String((err && (err.message || (err.cause && err.cause.message))) || '');
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg);
}

function bpSlotClaimedError(c, { slotNumber, occupantName, event, user, isOrganizer, status = 400 }) {
  const hideName = !user || (!isOrganizer && parseAllowedEmails(event && event.allowed_emails).length > 0);
  const error = !hideName && occupantName
    ? `Slot #${slotNumber} is already claimed by ${occupantName}. Please choose another slot.`
    : `Slot #${slotNumber} is already claimed. Please choose another slot.`;
  return c.json({ error }, status);
}

/**
 * Loads an existing batting practice signup row and verifies organizer, signed-in owner,
 * or guest `management_token` ownership before mutating it.
 */
async function authorizeBpSignupMutation(c, db, eventId, signupId, actionLabel) {
  if (!eventId || isNaN(eventId) || eventId <= 0 || !signupId || isNaN(signupId) || signupId <= 0) {
    return { errorResponse: c.json({ error: 'Invalid event or signup ID.' }, 400) };
  }
  const user = c.get('user');
  const event = await db.prepare('SELECT id, status, allowed_emails FROM events WHERE id = ?').bind(eventId).first();
  if (!event) {
    return { errorResponse: c.json({ error: 'Event not found.' }, 404) };
  }

  const isOrganizer = Boolean(user && (user.canManageEvents || user.isAdmin));
  if (!isOrganizer && !canUserAccessEvent(user, event)) {
    return {
      errorResponse: c.json({ error: 'Access denied: this pickup game is restricted to an invite list.', restricted: true }, user ? 403 : 401)
    };
  }
  if (event.status === 'rainout' || event.status === 'cancelled') {
    return {
      errorResponse: c.json({ error: 'Batting practice is unavailable because this game was called for rain or cancelled.' }, 400)
    };
  }

  const existing = await db.prepare('SELECT * FROM batting_practice_signups WHERE id = ? AND event_id = ?').bind(signupId, eventId).first();
  if (!existing) {
    return { errorResponse: c.json({ error: 'Batting practice signup not found.' }, 404) };
  }

  const isOwner = Boolean(user && existing.user_id && existing.user_id === user.id);

  const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
  const managementToken = body.management_token || c.req.query('token');
  let isGuestOwner = false;
  if (managementToken && existing.attendee_id) {
    const att = await findAttendeeByManagementToken(db, {
      attendeeId: existing.attendee_id,
      rawToken: String(managementToken),
      columns: 'id',
      userIdIsNull: true
    });
    if (att) isGuestOwner = true;
  }

  if (!isOrganizer && !isOwner && !isGuestOwner) {
    return { errorResponse: c.json({ error: `You are not authorized to ${actionLabel} this batting practice ${actionLabel === 'remove' ? 'signup' : 'slot'}.` }, 403) };
  }

  return { errorResponse: null, existing, body, event, user, isOrganizer };
}

eventsBpRouter.get('/:id/bp-order', async (c) => {
  const bpDisabled = rejectIfBattingPracticeDisabled(c);
  if (bpDisabled) return bpDisabled;
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const user = c.get('user');
    const db = c.env.DB;

    const event = await db.prepare('SELECT id, title, status, allowed_emails FROM events WHERE id = ?').bind(eventId).first();
    if (!event) return c.json({ error: 'Event not found.' }, 404);
    if (!user) {
      return c.json({ error: 'Sign in required to view the batting practice order.', restricted: true }, 401);
    }
    if (!canUserAccessEvent(user, event)) {
      return c.json({ error: 'Access denied: this pickup game is restricted to an invite list.', restricted: true }, 403);
    }

    const myAttendee = await db.prepare('SELECT id, name FROM attendees WHERE event_id = ? AND (user_id = ? OR email = ?)').bind(eventId, user.id, user.email).first();

    const { results: rows } = await db.prepare(`
      SELECT bp.id, bp.event_id, bp.user_id, bp.attendee_id, bp.slot_number,
        bp.player_name, bp.notes, bp.created_at,
        COALESCE(NULLIF(bp.walkup_song, ''), u.walkup_song) as walkup_song,
        COALESCE(a.roster_consent, 0) as roster_consent,
        COALESCE(u.roster_visibility, 0) as roster_visibility,
        COALESCE(u.profile_sharing, 0) as profile_sharing,
        ${AVATAR_EXPR} as avatar_url,
        u.role as user_role
      FROM batting_practice_signups bp
      LEFT JOIN users u ON bp.user_id = u.id
      LEFT JOIN attendees a ON bp.attendee_id = a.id
      WHERE bp.event_id = ?
      ORDER BY bp.slot_number ASC
    `).bind(eventId).all();

    const isOrganizer = isViewerOrganizer(user);
    const decorated = (rows || []).map(s => ({
      ...s,
      is_mine: Boolean(
        (user && s.user_id && s.user_id === user.id) ||
        (myAttendee && s.attendee_id && s.attendee_id === myAttendee.id) ||
        (myAttendee && s.player_name && myAttendee.name && String(s.player_name).trim().toLowerCase() === String(myAttendee.name).trim().toLowerCase())
      )
    }));
    const signups = sanitizeBpSignupsForViewer(decorated, {
      user,
      isOrganizer,
      myRsvp: myAttendee
    });

    return c.json({ event_id: eventId, bp_signups: signups });
  } catch (err) {
    console.error('[BP-Order] Error fetching batting practice order:', err);
    return c.json({ error: 'Failed to fetch batting practice order.' }, 500);
  }
});

eventsBpRouter.post('/:id/bp-order', async (c) => {
  const bpDisabled = rejectIfBattingPracticeDisabled(c);
  if (bpDisabled) return bpDisabled;
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId)) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const user = c.get('user');
    const db = c.env.DB;
    const clientIp = getClientIp(c);

    const bpLimit = await checkRateLimit(db, `bp:${clientIp}`, 30, 60, c.env);
    if (!bpLimit.allowed) {
      return c.json({ error: 'Too many batting practice requests. Please wait a minute and try again.' }, 429);
    }

    const event = await db.prepare('SELECT id, status, allowed_emails FROM events WHERE id = ?').bind(eventId).first();
    if (!event) return c.json({ error: 'Event not found.' }, 404);
    if (!canUserAccessEvent(user, event)) {
      return c.json({ error: 'Access denied: this pickup game is restricted to an invite list.', restricted: true }, user ? 403 : 401);
    }
    if (event.status === 'rainout' || event.status === 'cancelled') {
      return c.json({ error: 'Batting practice is unavailable because this game was called for rain or cancelled.' }, 400);
    }

    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    if (!user && !(await verifyTurnstileIfConfigured(c.env, body.cf_turnstile_response, clientIp))) {
      return c.json({ error: 'Bot verification failed. Please refresh and try again.' }, 403);
    }
    let playerName = String(body.player_name || (user ? user.name : '')).trim();
    let slotNumber = parseInt(body.slot_number, 10);
    const notes = String(body.notes || '').trim().slice(0, 200);
    const managementToken = body.management_token || c.req.query('token');
    let attendeeId = null;
    let targetBpUserId = user ? user.id : null;

    if (body.attendee_id && user && (user.canManageEvents || user.isAdmin)) {
      const requestedAttId = parseInt(body.attendee_id, 10);
      if (requestedAttId > 0) {
        const validAtt = await db.prepare('SELECT id, user_id FROM attendees WHERE id = ? AND event_id = ?').bind(requestedAttId, eventId).first();
        if (validAtt) {
          attendeeId = validAtt.id;
          targetBpUserId = validAtt.user_id ? Number(validAtt.user_id) : null;
        }
      }
    }

    if (!playerName) {
      return c.json({ error: 'Player name is required to sign up for batting practice.' }, 400);
    }
    playerName = playerName.slice(0, 100);

    if (!attendeeId) {
      let att = null;
      if (user) {
        att = await db.prepare('SELECT id, name FROM attendees WHERE event_id = ? AND (user_id = ? OR email = ?)').bind(eventId, user.id, user.email).first();
      } else if (managementToken) {
        att = await findAttendeeByManagementToken(db, {
          eventId,
          rawToken: String(managementToken),
          columns: 'id, name',
          userIdIsNull: true
        });
      }
      if (att) attendeeId = att.id;
    }

    const requireLogin = await getRequireLoginSetting(db, c.env);
    if (requireLogin && !user && !attendeeId) {
      return c.json({ error: 'Please sign in or RSVP first to claim a Batting Practice slot.' }, 401);
    }

    if (!user && !attendeeId) {
      const anonBpLimit = await checkRateLimit(db, `bp_anon:${eventId}:${clientIp}`, 3, 3600, c.env);
      if (!anonBpLimit.allowed) {
        return c.json({ error: 'Too many unauthenticated batting practice signups. Please sign in or RSVP first.' }, 429);
      }
    }

    const hasExplicitSlot = !isNaN(slotNumber) && slotNumber >= 1;
    if (hasExplicitSlot && slotNumber > 50) {
      return c.json({ error: 'Slot number cannot exceed 50.' }, 400);
    }

    const isOrganizer = Boolean(user && (user.canManageEvents || user.isAdmin));
    const maxAttempts = hasExplicitSlot ? 1 : 8;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const { results: existingSlots } = await db.prepare('SELECT id, slot_number, user_id, attendee_id, player_name FROM batting_practice_signups WHERE event_id = ?').bind(eventId).all();
      const existingList = existingSlots || [];

      if (attempt === 0 && !user && !attendeeId) {
        const normalizedTargetName = playerName.toLowerCase();
        const dupAnonSlot = existingList.find((s) => !s.user_id && !s.attendee_id && String(s.player_name || '').trim().toLowerCase() === normalizedTargetName);
        if (dupAnonSlot && (!hasExplicitSlot || dupAnonSlot.slot_number !== slotNumber)) {
          return c.json({ error: 'Please RSVP or sign in to claim or move a Batting Practice slot.' }, 401);
        }
      }

      let candidateSlot = slotNumber;
      if (!hasExplicitSlot) {
        const takenNums = new Set(existingList.map(s => s.slot_number));
        candidateSlot = 1;
        while (takenNums.has(candidateSlot)) candidateSlot++;
      }

      if (candidateSlot > 50) {
        return c.json({ error: 'Slot number cannot exceed 50.' }, 400);
      }

      const slotOccupant = existingList.find(s => s.slot_number === candidateSlot);
      const myCurrentSlot = existingList.find(s =>
        (user && !body.attendee_id && s.user_id && s.user_id === user.id) ||
        (attendeeId && s.attendee_id && s.attendee_id === attendeeId)
      );

      if (slotOccupant) {
        if (myCurrentSlot && slotOccupant.id === myCurrentSlot.id) {
          await db.prepare('UPDATE batting_practice_signups SET notes = ?, player_name = ? WHERE id = ?').bind(notes, playerName, slotOccupant.id).run();
          await purgePublicEdgeCache(c, { events: true, eventId });
          return c.json({ success: true, message: `Updated Batting Practice slot #${candidateSlot}!`, slot_number: candidateSlot });
        }
        return bpSlotClaimedError(c, {
          slotNumber: candidateSlot,
          occupantName: slotOccupant.player_name,
          event,
          user,
          isOrganizer,
          status: 400
        });
      }

      try {
        if (myCurrentSlot && !isOrganizer) {
          await db.prepare('UPDATE batting_practice_signups SET slot_number = ?, player_name = ?, notes = ? WHERE id = ?').bind(
            candidateSlot, playerName, notes, myCurrentSlot.id
          ).run();
          await purgePublicEdgeCache(c, { events: true, eventId });
          return c.json({ success: true, message: `Moved to Batting Practice slot #${candidateSlot}!`, slot_number: candidateSlot });
        }

        const ins = await db.prepare(`
          INSERT INTO batting_practice_signups (event_id, user_id, attendee_id, slot_number, player_name, notes)
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(eventId, targetBpUserId, attendeeId, candidateSlot, playerName, notes).run();

        await purgePublicEdgeCache(c, { events: true, eventId });
        return c.json({
          success: true,
          message: `Signed up for Batting Practice slot #${candidateSlot}!`,
          signup_id: ins.meta ? ins.meta.last_row_id : null,
          slot_number: candidateSlot
        });
      } catch (writeErr) {
        if (isUniqueConstraintError(writeErr)) {
          if (!hasExplicitSlot && attempt < maxAttempts - 1) {
            continue;
          }
          const winner = await db.prepare('SELECT player_name FROM batting_practice_signups WHERE event_id = ? AND slot_number = ?').bind(eventId, candidateSlot).first();
          return bpSlotClaimedError(c, {
            slotNumber: candidateSlot,
            occupantName: winner ? winner.player_name : '',
            event,
            user,
            isOrganizer,
            status: 409
          });
        }
        throw writeErr;
      }
    }

    return c.json({ error: 'All batting practice slots are currently busy. Please try again.' }, 409);
  } catch (err) {
    console.error('[BP-Order] Error saving BP signup:', err);
    return c.json({ error: 'Failed to sign up for batting practice.' }, 500);
  }
});

eventsBpRouter.put('/:id/bp-order/:signupId', async (c) => {
  const bpDisabled = rejectIfBattingPracticeDisabled(c);
  if (bpDisabled) return bpDisabled;
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    const signupId = parseInt(c.req.param('signupId'), 10);
    const db = c.env.DB;

    const authRes = await authorizeBpSignupMutation(c, db, eventId, signupId, 'update');
    if (authRes.errorResponse) return authRes.errorResponse;
    const { existing, body, event, user, isOrganizer } = authRes;

    const targetSlot = body.slot_number !== undefined ? parseInt(body.slot_number, 10) : existing.slot_number;
    const playerName = body.player_name ? String(body.player_name).trim().slice(0, 100) : existing.player_name;
    const notes = body.notes !== undefined ? String(body.notes).trim().slice(0, 200) : existing.notes;

    if (isNaN(targetSlot) || targetSlot < 1 || targetSlot > 50) {
      return c.json({ error: 'Invalid slot number.' }, 400);
    }

    if (targetSlot !== existing.slot_number) {
      const slotOccupant = await db.prepare('SELECT id, player_name FROM batting_practice_signups WHERE event_id = ? AND slot_number = ? AND id != ?').bind(eventId, targetSlot, signupId).first();
      if (slotOccupant) {
        return bpSlotClaimedError(c, {
          slotNumber: targetSlot,
          occupantName: slotOccupant.player_name,
          event,
          user,
          isOrganizer,
          status: 400
        });
      }
    }

    try {
      await db.prepare('UPDATE batting_practice_signups SET slot_number = ?, player_name = ?, notes = ? WHERE id = ?').bind(
        targetSlot, playerName, notes, signupId
      ).run();
    } catch (writeErr) {
      if (isUniqueConstraintError(writeErr)) {
        return bpSlotClaimedError(c, {
          slotNumber: targetSlot,
          occupantName: '',
          event,
          user,
          isOrganizer,
          status: 409
        });
      }
      throw writeErr;
    }

    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, message: `Batting practice slot updated to #${targetSlot}.`, slot_number: targetSlot });
  } catch (err) {
    console.error('[BP-Order] Error updating signup:', err);
    return c.json({ error: 'Failed to update batting practice slot.' }, 500);
  }
});

eventsBpRouter.delete('/:id/bp-order/:signupId', async (c) => {
  const bpDisabled = rejectIfBattingPracticeDisabled(c);
  if (bpDisabled) return bpDisabled;
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    const signupId = parseInt(c.req.param('signupId'), 10);
    const db = c.env.DB;

    const authRes = await authorizeBpSignupMutation(c, db, eventId, signupId, 'remove');
    if (authRes.errorResponse) return authRes.errorResponse;

    await db.prepare('DELETE FROM batting_practice_signups WHERE id = ?').bind(signupId).run();
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, message: `Removed from Batting Practice slot #${authRes.existing.slot_number}.` });
  } catch (err) {
    console.error('[BP-Order] Error deleting signup:', err);
    return c.json({ error: 'Failed to withdraw from batting practice order.' }, 500);
  }
});

eventsBpRouter.post('/:id/bp-order/clear', requireOrganizer, async (c) => {
  const bpDisabled = rejectIfBattingPracticeDisabled(c);
  if (bpDisabled) return bpDisabled;
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    await c.env.DB.prepare('DELETE FROM batting_practice_signups WHERE event_id = ?').bind(eventId).run();
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, message: 'Batting practice order cleared.' });
  } catch (err) {
    console.error('[BP-Order] Error clearing order:', err);
    return c.json({ error: 'Failed to clear batting practice order.' }, 500);
  }
});
