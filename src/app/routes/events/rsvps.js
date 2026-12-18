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
 * @fileoverview Event RSVP, waitlist promotion, attendee removal, and game comments routes.
 * @module routes/events/rsvps
 */

import { Hono } from 'hono';
import {
  generateToken,
  hashManagementToken,
  verifyManagementToken,
  MANAGEMENT_TOKEN_PREFIX,
  getClientIp,
  getSafePublicOrigin,
  checkRateLimit,
  verifyTurnstileIfConfigured,
  isValidEmailAddress,
  requireAuth,
  requireOrganizer,
  purgeUserSessionCache,
  verifyInviteToken
} from '../../security.js';
import { purgePublicEdgeCache } from '../../edge-cache.js';
import { getRequireLoginSetting } from '../../schema.js';
import {
  parseAllowedEmails,
  formatUnlockDateTime,
  getTaskTier,
  getDutyType,
  getDutyTier1Cap,
  getUserRollingShifts,
  canUserAccessEvent
} from '../../policy.js';
import { resolveConfig } from '../../config.js';
import { filterByPreference } from '../../mailer/preferences.js';
import { sendRsvpConfirmation, sendWaitlistConfirmation, sendRsvpEditLinkEmail } from '../../mailer.js';
import { ERROR_CODES, logEvent } from '../../errors.js';
import { CONSENT_TYPES, parseOptionalBoolean, recordConsentChange } from '../../consent.js';
import {
  GUEST_NO_EMAIL_SUFFIX,
  isDeliverableEmail,
  runBackground,
  promoteNextWaitlistedPlayer,
  findAttendeeByManagementToken
} from './helpers.js';

export const eventsRsvpsRouter = /** @type {AppHono} */ (new Hono());

/**
 * Reclaims a previously awarded <48h Backup Hero Credit only when the user actually
 * still holds a credit (>= 1). If the credit was already spent elsewhere, keeps
 * urgent_credit_awarded = 1 so the player cannot re-mint credits by toggling duties/RSVPs.
 */
async function reclaimUrgentHeroCredit(db, attendeeId, creditUserId) {
  const attRow = await db.prepare(
    'SELECT COALESCE(urgent_credit_awarded, 0) as urgent_credit_awarded FROM attendees WHERE id = ?'
  ).bind(attendeeId).first();
  if (!attRow || attRow.urgent_credit_awarded !== 1) {
    return { reclaimed: false, alreadySpent: false };
  }

  const decRes = await db.prepare(
    'UPDATE users SET hero_credits = hero_credits - 1 WHERE id = ? AND COALESCE(hero_credits, 0) >= 1'
  ).bind(creditUserId).run();
  if (!decRes.meta || decRes.meta.changes !== 1) {
    return { reclaimed: false, alreadySpent: true };
  }

  const clearFlag = await db.prepare(
    'UPDATE attendees SET urgent_credit_awarded = 0 WHERE id = ? AND COALESCE(urgent_credit_awarded, 0) = 1'
  ).bind(attendeeId).run();
  if (!clearFlag.meta || clearFlag.meta.changes !== 1) {
    // Concurrent call cleared the flag first; restore the deducted credit.
    await db.prepare('UPDATE users SET hero_credits = hero_credits + 1 WHERE id = ?').bind(creditUserId).run();
    return { reclaimed: false, alreadySpent: false };
  }

  return { reclaimed: true, alreadySpent: false };
}

eventsRsvpsRouter.post('/:id/rsvp', async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const user = c.get('user');
    const db = c.env.DB;

    const clientIp = getClientIp(c);
    const rsvpLimit = await checkRateLimit(db, `rsvp_ip:${clientIp}`, 15, 600, c.env);
    if (!rsvpLimit.allowed) {
      return c.json({ error: 'Too many RSVP requests. Please wait a few minutes and try again.' }, 429);
    }

    const event = await db.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    if (!event) {
      return c.json({ error: 'Event not found.' }, 404);
    }

    let {
      name, email, gear_bringing, duty_ids, redeem_hero_credit,
      management_token, invite_token, status, players_count, spectators_count,
      additional_guests, guest_names, cf_turnstile_response,
      bp_signup, bp_slot, resend_confirmation, send_confirmation_email,
      roster_consent, notify_emails
    } = await /** @type {any} */ (c.req).json();
    if (!management_token) {
      management_token = c.req.query('token');
    }
    const inviteTokenCandidate = invite_token || c.req.query('invite');
    status = status === 'declined' ? 'declined' : 'attending';

    let playersCount = 1;
    let spectatorsCount = 0;

    if (status === 'declined') {
      playersCount = 0;
      spectatorsCount = 0;
    } else if (players_count !== undefined || spectators_count !== undefined) {
      const parsedPlayers = players_count !== undefined ? parseInt(players_count, 10) : 0;
      const parsedSpectators = spectators_count !== undefined ? parseInt(spectators_count, 10) : 0;
      playersCount = isNaN(parsedPlayers) ? 0 : Math.max(0, Math.min(25, parsedPlayers));
      spectatorsCount = isNaN(parsedSpectators) ? 0 : Math.max(0, Math.min(25, parsedSpectators));

      if (playersCount === 0 && spectatorsCount === 0) {
        if (Array.isArray(duty_ids) && duty_ids.length > 0) {
          spectatorsCount = 1;
        } else {
          return c.json({ error: 'Please include at least 1 player, spectator, or volunteer task in your RSVP.' }, 400);
        }
      }
    } else {
      let legacyGuests = parseInt(additional_guests, 10);
      legacyGuests = isNaN(legacyGuests) || legacyGuests < 0 ? 0 : Math.min(20, legacyGuests);
      playersCount = 1 + legacyGuests;
    }

    const additionalGuests = status === 'declined' ? 0 : Math.max(0, playersCount - 1);
    const cleanGuestNames = status === 'declined' ? '' : String(guest_names || '').trim().slice(0, 500);

    if ((event.status === 'rainout' || event.status === 'cancelled') && status === 'attending') {
      return c.json({ error: 'RSVPs are closed because this game has been called for rain or cancelled.' }, 400);
    }

    if (!user && !(await verifyTurnstileIfConfigured(c.env, cf_turnstile_response, clientIp))) {
      return c.json({ error: 'Bot verification failed. Please refresh and try again.' }, 403);
    }

    const requireLogin = await getRequireLoginSetting(db, c.env);
    if (requireLogin && !user) {
      return c.json({ error: 'Sign-in required to RSVP. Please sign in or register before joining the roster.' }, 401);
    }

    let userId = user ? user.id : null;
    let isGuest = user ? 0 : 1;
    let hasEmail = false;

    if (user) {
      name = (name ? String(name).trim() : user.name).slice(0, 120);
      email = user.email;
      hasEmail = isDeliverableEmail(email);
    } else {
      if (!name || !String(name).trim()) return c.json({ error: 'Your name is required to RSVP.' }, 400);
      name = String(name).trim().slice(0, 120);
      const rawEmail = email != null ? String(email).trim().toLowerCase() : '';
      if (rawEmail !== '') {
        if (!isValidEmailAddress(rawEmail) || rawEmail.endsWith(GUEST_NO_EMAIL_SUFFIX)) {
          return c.json({ error: 'Please enter a valid email address or leave it blank.' }, 400);
        }
        email = rawEmail;
        hasEmail = true;
      } else {
        email = '';
        hasEmail = false;
      }
    }

    if (hasEmail) {
      const banRecord = await db.prepare('SELECT id FROM banned_emails WHERE LOWER(email) = LOWER(?)').bind(email).first();
      if (banRecord) {
        return c.json({ error: 'This email address has been restricted from registering.' }, 403);
      }
    }

    const registeredUser = (!user && hasEmail)
      ? await db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1').bind(email).first()
      : null;

    const cleanGear = String(gear_bringing || '').trim().slice(0, 300);
    const freshToken = generateToken();
    const freshTokenHash = await hashManagementToken(freshToken);
    let existingAttendee = null;
    if (!user && management_token) {
      existingAttendee = await findAttendeeByManagementToken(db, {
        eventId,
        rawToken: String(management_token)
      });
    }
    if (!existingAttendee && user) {
      existingAttendee = await db.prepare('SELECT * FROM attendees WHERE event_id = ? AND (user_id = ? OR email = ?)').bind(eventId, user.id, user.email).first();
    }
    if (!existingAttendee && hasEmail) {
      existingAttendee = await db.prepare('SELECT * FROM attendees WHERE event_id = ? AND email = ?').bind(eventId, email).first();
    }

    const hasValidInviteToken = Boolean(
      event.invite_enabled === 1 &&
      inviteTokenCandidate &&
      (await verifyInviteToken(c.env, Number(event.id), event.invite_version != null ? Number(event.invite_version) : 1, inviteTokenCandidate, db))
    );

    const allowedList = parseAllowedEmails(event.allowed_emails);
    if (allowedList.length > 0) {
      const isOrganizerUser = Boolean(user && user.canManageEvents);
      const isEmailAllowed = Boolean(user && hasEmail && allowedList.includes(email.toLowerCase()));
      const isExistingAttendee = Boolean(existingAttendee && existingAttendee.id && (user || management_token));

      if (!isOrganizerUser && !isEmailAllowed && !hasValidInviteToken && !isExistingAttendee) {
        if (!user) {
          return c.json({ error: 'RSVP for this game is restricted to invited players or a valid invite link. Please sign in or use a valid invite link.' }, 403);
        }
        return c.json({ error: 'RSVP for this game is restricted to invited player accounts. Please sign in with an invited account or use a valid invite link.' }, 403);
      }
    }
    if (registeredUser) {
      return c.json({ error: 'This email belongs to a registered account. Please sign in to RSVP.' }, 401);
    }
    const wasAttending = existingAttendee && existingAttendee.status === 'attending';
    const prevPlayersCount = existingAttendee
      ? (existingAttendee.players_count != null ? existingAttendee.players_count : (1 + (existingAttendee.additional_guests || 0)))
      : 0;

    let finalStatus = status;
    if (status === 'attending' && playersCount > 0 && event.max_players && Number(event.max_players) > 0) {
      const activeRow = existingAttendee
        ? await db.prepare(`
            SELECT COALESCE(SUM(COALESCE(players_count, 1 + COALESCE(additional_guests, 0))), 0) as total
            FROM attendees WHERE event_id = ? AND status = 'attending' AND id != ?
          `).bind(eventId, existingAttendee.id).first()
        : await db.prepare(`
            SELECT COALESCE(SUM(COALESCE(players_count, 1 + COALESCE(additional_guests, 0))), 0) as total
            FROM attendees WHERE event_id = ? AND status = 'attending'
          `).bind(eventId).first();
      if (Number(activeRow ? activeRow.total : 0) + playersCount > Number(event.max_players)) {
        finalStatus = 'waitlist';
      }
    }

    const cfg = resolveConfig(c.env);
    const certifiedShiftsEnabled = cfg.FEATURE_CERTIFIED_SHIFTS;
    const battingPracticeEnabled = cfg.FEATURE_BATTING_PRACTICE;

    const tierInfo = certifiedShiftsEnabled
      ? getTaskTier(String(event.event_date || ''))
      : { tier: 'open', isUnlocked: true, unlockAt: null };
    if (status === 'attending' && Array.isArray(duty_ids) && duty_ids.length > 0) {
      if (certifiedShiftsEnabled && !tierInfo.isUnlocked) {
        return c.json({
          error: `Volunteer tasks for this game are locked until ${formatUnlockDateTime(tierInfo.unlockAt)} (12 weeks before first pitch).`
        }, 400);
      }

      const attendeeUser = user
        ? await db.prepare('SELECT id, machine_badge, field_badge, hero_credits FROM users WHERE id = ?').bind(user.id).first()
        : null;

      const preExistingDutyRows = existingAttendee
        ? (await db.prepare('SELECT duty_id FROM duty_assignments WHERE attendee_id = ?').bind(existingAttendee.id).all()).results
        : [];
      const preExistingDutyIds = new Set((preExistingDutyRows || []).map((r) => Number(r.duty_id)));
      const uniquePreDutyIds = [...new Set(duty_ids.map((d) => parseInt(d, 10)).filter((n) => !isNaN(n) && n > 0))];

      let creditsNeeded = 0;
      const dutyCapCache = {};
      const rollingShiftsCache = {};
      for (const dId of uniquePreDutyIds) {
        const duty = await db.prepare('SELECT * FROM event_duties WHERE id = ? AND event_id = ?').bind(dId, eventId).first();
        if (!duty) continue;
        const dType = getDutyType(duty, { certifiedShiftsEnabled });
        if (dType.isPaid) {
          if (!attendeeUser) {
            return c.json({ error: `To select '${duty.title}', you must first complete training (${dType.badgeName}) and sign in.` }, 400);
          }
          const hasBadge = dType.type === 'machine' ? Boolean(attendeeUser.machine_badge) : Boolean(attendeeUser.field_badge);
          if (!hasBadge) {
            return c.json({ error: `Selecting '${duty.title}' requires the ${dType.badgeName}. Contact an administrator to be certified.` }, 400);
          }
          if (tierInfo.tier === 'tier1' && !preExistingDutyIds.has(dId)) {
            if (dutyCapCache[dType.type] === undefined) {
              dutyCapCache[dType.type] = await getDutyTier1Cap(db, dType.type);
            }
            if (rollingShiftsCache[dType.type] === undefined) {
              rollingShiftsCache[dType.type] = await getUserRollingShifts(db, Number(attendeeUser.id), dType.type, String(event.event_date || ''), eventId);
            }
            const cap = dutyCapCache[dType.type];
            const userShifts = rollingShiftsCache[dType.type];
            if (userShifts >= cap) {
              if (!redeem_hero_credit) {
                return c.json({
                  error: `Tier 1 rolling 3-month fair-share cap reached (${cap} shifts). You have ${attendeeUser.hero_credits || 0} Backup Hero Credit(s). Check 'Redeem 1 Backup Hero Credit' to claim this shift early.`
                }, 400);
              }
              if (Number(attendeeUser.hero_credits || 0) < 1) {
                return c.json({ error: `Tier 1 fair-share cap reached (${cap} shifts) and you do not have any Backup Hero Credits available.` }, 400);
              }
              creditsNeeded += 1;
            }
          }
        }
      }
      if (creditsNeeded > 0 && Number(attendeeUser.hero_credits || 0) < creditsNeeded) {
        return c.json({ error: `Insufficient Backup Hero Credits. You need ${creditsNeeded} credit(s) but have ${attendeeUser.hero_credits || 0}.` }, 400);
      }
    }

    const shouldRotateClaimToken = Boolean(
      existingAttendee &&
      user &&
      user.id &&
      (!existingAttendee.user_id || existingAttendee.user_id !== user.id)
    );
    let storedTokenHash = freshTokenHash;
    let responseToken;
    let emailToken = '';

    if (!existingAttendee) {
      storedTokenHash = freshTokenHash;
      responseToken = freshToken;
      emailToken = freshToken;
    } else if (shouldRotateClaimToken || !existingAttendee.management_token) {
      storedTokenHash = freshTokenHash;
      responseToken = freshToken;
      emailToken = freshToken;
    } else {
      const existingRaw = String(existingAttendee.management_token);
      storedTokenHash = existingRaw.startsWith(MANAGEMENT_TOKEN_PREFIX)
        ? existingRaw
        : await hashManagementToken(existingRaw);
      responseToken = undefined;
      if (!user && management_token) {
        emailToken = String(management_token).trim();
      }
    }

    const storedEmail = hasEmail
      ? email
      : (existingAttendee ? existingAttendee.email : `guest-${freshToken}${GUEST_NO_EMAIL_SUFFIX}`);

    if (!hasEmail && storedEmail) {
      const storedBanRecord = await db.prepare('SELECT id FROM banned_emails WHERE LOWER(email) = LOWER(?)').bind(storedEmail).first();
      if (storedBanRecord) {
        return c.json({ error: 'This email address has been restricted from registering.' }, 403);
      }
    }

    const parsedRosterConsent = !user ? parseOptionalBoolean(roster_consent) : undefined;
    const parsedNotifyEmails = !user ? parseOptionalBoolean(notify_emails) : undefined;
    let nextRosterConsent = 0;
    let nextNotifyEmails = 0;
    const visitorConsentTransitions = [];

    let attendeeId;
    if (existingAttendee) {
      if (!user && (!existingAttendee.management_token || !(await verifyManagementToken(management_token, existingAttendee.management_token)))) {
        return c.json({ error: 'Invalid or missing management token for this RSVP. Please use your confirmation link or sign in.' }, 403);
      }
      if (!user && existingAttendee.user_id) {
        return c.json({ error: 'This RSVP is linked to a registered account. Please sign in to modify it.' }, 401);
      }
      if (!user) {
        userId = existingAttendee.user_id;
        isGuest = existingAttendee.is_guest;
      }
      if (hasEmail && existingAttendee.email !== storedEmail) {
        const collidingAttendee = await db.prepare('SELECT id FROM attendees WHERE event_id = ? AND email = ? AND id != ?').bind(eventId, storedEmail, existingAttendee.id).first();
        if (collidingAttendee) {
          return c.json({ error: 'An RSVP with this email address already exists for this game.' }, 409);
        }
      }

      if (!user) {
        const prevRosterConsent = existingAttendee.roster_consent ? 1 : 0;
        const prevNotifyEmails = existingAttendee.notify_emails ? 1 : 0;
        nextRosterConsent = parsedRosterConsent !== undefined ? (parsedRosterConsent ? 1 : 0) : prevRosterConsent;
        nextNotifyEmails = parsedNotifyEmails !== undefined ? (parsedNotifyEmails ? 1 : 0) : prevNotifyEmails;
        if (nextRosterConsent !== prevRosterConsent) {
          visitorConsentTransitions.push({ consentType: CONSENT_TYPES.ROSTER_CONSENT, granted: Boolean(nextRosterConsent) });
        }
        if (nextNotifyEmails !== prevNotifyEmails) {
          visitorConsentTransitions.push({ consentType: CONSENT_TYPES.VISITOR_NOTIFY_EMAILS, granted: Boolean(nextNotifyEmails) });
        }
      }

      attendeeId = existingAttendee.id;
      await db.prepare(`
        UPDATE attendees
        SET name = ?, email = ?, status = ?, gear_bringing = ?, players_count = ?, spectators_count = ?, additional_guests = ?, guest_names = ?, user_id = COALESCE(?, user_id), is_guest = ?, management_token = ?, notify_emails = ?, roster_consent = ?
        WHERE id = ?
      `).bind(name, storedEmail, finalStatus, cleanGear, playersCount, spectatorsCount, additionalGuests, cleanGuestNames, userId, isGuest, storedTokenHash, nextNotifyEmails, nextRosterConsent, attendeeId).run();
    } else {
      if (!user) {
        nextRosterConsent = parsedRosterConsent === true ? 1 : 0;
        nextNotifyEmails = parsedNotifyEmails === true ? 1 : 0;
        if (nextRosterConsent === 1) {
          visitorConsentTransitions.push({ consentType: CONSENT_TYPES.ROSTER_CONSENT, granted: true });
        }
        if (nextNotifyEmails === 1) {
          visitorConsentTransitions.push({ consentType: CONSENT_TYPES.VISITOR_NOTIFY_EMAILS, granted: true });
        }
      }

      const ins = await db.prepare(`
        INSERT INTO attendees (event_id, user_id, name, email, is_guest, status, gear_bringing, players_count, spectators_count, additional_guests, guest_names, management_token, notify_emails, roster_consent)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(eventId, userId, name, storedEmail, isGuest, finalStatus, cleanGear, playersCount, spectatorsCount, additionalGuests, cleanGuestNames, freshTokenHash, nextNotifyEmails, nextRosterConsent).run();
      attendeeId = ins.meta.last_row_id;
    }

    if (!user && visitorConsentTransitions.length > 0) {
      const consentEmail = isDeliverableEmail(storedEmail) ? storedEmail : null;
      for (const tr of visitorConsentTransitions) {
        await recordConsentChange(db, {
          subjectType: 'visitor',
          subjectEmail: consentEmail,
          consentType: tr.consentType,
          granted: tr.granted
        }, c.env);
      }
    }

    if (finalStatus === 'attending' && playersCount > 0 && event.max_players && Number(event.max_players) > 0 && (!wasAttending || playersCount > Number(prevPlayersCount))) {
      // Atomic post-insert tie-breaker using monotonic id prevents concurrent new inserts from double-demoting each other;
      // existing attendees re-attending or increasing party size must check total active capacity across all rows.
      const demoteRes = await db.prepare(`
        UPDATE attendees
        SET status = 'waitlist'
        WHERE id = ?
          AND status = 'attending'
          AND (
            SELECT COALESCE(SUM(COALESCE(players_count, 1 + COALESCE(additional_guests, 0))), 0)
            FROM attendees
            WHERE event_id = ? AND status = 'attending' AND (? = 1 OR id <= ?)
          ) > ?
      `).bind(attendeeId, eventId, existingAttendee ? 1 : 0, attendeeId, event.max_players).run();
      if (demoteRes.meta && demoteRes.meta.changes === 1) {
        finalStatus = 'waitlist';
      }
    }

    const assignedDutyNames = [];
    let heroCreditEarned = false;
    let heroCreditRedeemed = false;
    let creditsRedeemedCount = 0;
    const hoursUntilEvent = (new Date(String(event.event_date || '')).getTime() - Date.now()) / (3600 * 1000);
    const isUrgentWindow = hoursUntilEvent > 0 && hoursUntilEvent < 48;

    const { results: pRows } = await db.prepare(`
      SELECT da.duty_id, ed.title, ed.required_badge
      FROM duty_assignments da
      JOIN event_duties ed ON ed.id = da.duty_id
      WHERE da.attendee_id = ?
    `).bind(attendeeId).all();
    const prevDuties = (pRows || []).map(r => r.duty_id);
    const prevHadPaidDuty = (pRows || []).some(r => getDutyType(r, { certifiedShiftsEnabled }).isPaid);
    const creditUserId = (user && user.id) || (existingAttendee && existingAttendee.user_id) || null;
    let newHasPaidDuty = false;

    if (finalStatus === 'attending' && Array.isArray(duty_ids)) {
      const uniqueDutyIds = [...new Set(duty_ids.map((d) => parseInt(d, 10)).filter((n) => !isNaN(n) && n > 0))];
      const { results: eventDuties } = await db.prepare(`
        SELECT d.*,
          (
            SELECT COUNT(*) FROM duty_assignments da
            JOIN attendees a ON da.attendee_id = a.id
            WHERE da.duty_id = d.id AND a.status = 'attending' AND a.id != ?
          ) as taken_count
        FROM event_duties d
        WHERE d.event_id = ?
      `).bind(attendeeId, eventId).all();

      const dutyById = new Map((eventDuties || []).map((d) => [Number(d.id), d]));
      const dutiesToAssign = [];
      let creditsRequired = 0;

      for (const dId of uniqueDutyIds) {
        const duty = dutyById.get(dId);
        if (!duty) continue;
        if (Number(duty.taken_count || 0) < Number(duty.slots_needed || 0)) {
          let needsCredit = false;
          const dType = getDutyType(duty, { certifiedShiftsEnabled });
          if (dType.isPaid && user && user.id && tierInfo.tier === 'tier1' && redeem_hero_credit && !prevDuties.includes(dId)) {
            const cap = await getDutyTier1Cap(db, dType.type);
            const shifts = await getUserRollingShifts(db, user.id, dType.type, String(event.event_date || ''), eventId);
            if (shifts >= cap) {
              needsCredit = true;
              creditsRequired += 1;
            }
          }
          dutiesToAssign.push({ duty, dId, dType, needsCredit });
        }
      }

      const willHavePaidDuty = dutiesToAssign.some((item) => item.dType.isPaid);
      if (prevHadPaidDuty && !willHavePaidDuty && hoursUntilEvent > 0 && wasAttending && creditUserId) {
        const creditState = await db.prepare(
          `SELECT COALESCE(a.urgent_credit_awarded, 0) as urgent_credit_awarded,
                  COALESCE(u.hero_credits, 0) as hero_credits
           FROM attendees a
           JOIN users u ON u.id = ?
           WHERE a.id = ?`
        ).bind(creditUserId, attendeeId).first();
        if (creditState && creditState.urgent_credit_awarded === 1 && Number(creditState.hero_credits) < 1) {
          return c.json({
            error: 'You already redeemed the Backup Hero Credit earned from this shift. Contact an organizer if you need to drop your shift.'
          }, 400);
        }
      }

      if (creditsRequired > 0 && user && user.id) {
        const decRes = await db.prepare(
          'UPDATE users SET hero_credits = hero_credits - ? WHERE id = ? AND hero_credits >= ?'
        ).bind(creditsRequired, user.id, creditsRequired).run();
        if (!decRes.meta || decRes.meta.changes !== 1) {
          return c.json({ error: `Insufficient Backup Hero Credits. You need ${creditsRequired} credit(s).` }, 400);
        }
      }

      await db.prepare('DELETE FROM duty_assignments WHERE attendee_id = ?').bind(attendeeId).run();
      let creditsConsumed = 0;

      for (const item of dutiesToAssign) {
        const insDuty = await db.prepare(`
          INSERT OR IGNORE INTO duty_assignments (duty_id, attendee_id)
          SELECT ?, ?
          WHERE (
            SELECT COUNT(*) FROM duty_assignments da
            JOIN attendees a ON da.attendee_id = a.id
            WHERE da.duty_id = ? AND a.status = 'attending' AND a.id != ?
          ) < (SELECT slots_needed FROM event_duties WHERE id = ?)
        `).bind(item.dId, attendeeId, item.dId, attendeeId, item.dId).run();

        if (insDuty.meta && insDuty.meta.changes === 1) {
          assignedDutyNames.push(item.duty.title);
          if (item.dType.isPaid) {
            newHasPaidDuty = true;
          }
          if (item.needsCredit) {
            heroCreditRedeemed = true;
            creditsRedeemedCount += 1;
            creditsConsumed += 1;
          }
        }
      }

      const unusedCredits = creditsRequired - creditsConsumed;
      if (unusedCredits > 0 && user && user.id) {
        await db.prepare('UPDATE users SET hero_credits = hero_credits + ? WHERE id = ?').bind(unusedCredits, user.id).run();
      }

      if (isUrgentWindow && !prevHadPaidDuty && newHasPaidDuty && user && creditUserId && Number(user.id) === Number(creditUserId)) {
        const awardFlagRes = await db.prepare(
          'UPDATE attendees SET urgent_credit_awarded = 1 WHERE id = ? AND COALESCE(urgent_credit_awarded, 0) = 0'
        ).bind(attendeeId).run();
        if (awardFlagRes.meta && awardFlagRes.meta.changes === 1) {
          await db.prepare('UPDATE users SET hero_credits = hero_credits + 1 WHERE id = ?').bind(creditUserId).run();
          heroCreditEarned = true;
        }
      }

      if (prevHadPaidDuty && !newHasPaidDuty && hoursUntilEvent > 0 && wasAttending && creditUserId) {
        await reclaimUrgentHeroCredit(db, attendeeId, creditUserId);
      }
    } else if (finalStatus !== 'attending') {
      if (prevHadPaidDuty && hoursUntilEvent > 0 && wasAttending && creditUserId) {
        await reclaimUrgentHeroCredit(db, attendeeId, creditUserId);
      }
      await db.prepare('DELETE FROM duty_assignments WHERE attendee_id = ?').bind(attendeeId).run();
      await db.prepare('DELETE FROM batting_practice_signups WHERE event_id = ? AND (attendee_id = ? OR (user_id IS NOT NULL AND user_id = ?))').bind(eventId, attendeeId, userId).run();
    }

    const origin = getSafePublicOrigin(c);
    if (wasAttending && (status === 'declined' || finalStatus === 'waitlist' || prevPlayersCount > playersCount)) {
      await promoteNextWaitlistedPlayer(c, origin, eventId);
    }

    if (finalStatus === 'waitlist') {
      const posRow = await db.prepare(`
        SELECT COUNT(*) as count FROM attendees
        WHERE event_id = ? AND status = 'waitlist'
          AND (created_at < (SELECT created_at FROM attendees WHERE id = ?) OR (created_at = (SELECT created_at FROM attendees WHERE id = ?) AND id <= ?))
      `).bind(eventId, attendeeId, attendeeId, attendeeId).first();
      const waitlistPos = posRow ? posRow.count : 1;

      if (hasEmail && isDeliverableEmail(storedEmail)) {
        runBackground(c, sendWaitlistConfirmation(c.env, origin, {
          email: storedEmail, name, event, waitlistPosition: waitlistPos,
          playersCount, spectatorsCount, managementToken: emailToken
        }).catch(e => console.error('[Waitlist Email Error]:', e)));
      }

      await purgePublicEdgeCache(c, { events: true, eventId });
      const curUser = c.get('user');
      if (curUser && curUser.id) await purgeUserSessionCache(c.env.DB, curUser.id);

      return c.json({
        success: true,
        status: 'waitlist',
        waitlistPosition: waitlistPos,
        playersCount,
        spectatorsCount,
        ...(responseToken ? { managementToken: responseToken } : {}),
        message: hasEmail
          ? `The playing roster is full (${event.max_players} players), so your group is #${waitlistPos} on the player waitlist! If a spot opens up, you will be automatically promoted and notified immediately.`
          : `The playing roster is full (${event.max_players} players), so your group is #${waitlistPos} on the player waitlist!`
      });
    }

    if (finalStatus === 'attending') {
      // Skip duplicate confirmation emails when editing an existing attending RSVP unless resend is requested
      let shouldSendEmail = hasEmail && isDeliverableEmail(storedEmail) && (send_confirmation_email !== false) && (!wasAttending || Boolean(resend_confirmation));
      const confirmUser = c.get('user');
      if (shouldSendEmail) {
        let visitorNotifyVal = 1;
        if (!confirmUser && parsedNotifyEmails === false) {
          visitorNotifyVal = 0;
        }
        const allowed = await filterByPreference(db, [{
          user_id: confirmUser && confirmUser.id ? confirmUser.id : null,
          email: storedEmail,
          notify_emails: visitorNotifyVal
        }], 'notify_rsvp_confirm');
        if (allowed.length === 0) shouldSendEmail = false;
      }
      if (shouldSendEmail) {
        runBackground(c, sendRsvpConfirmation(c.env, origin, {
          email: storedEmail, name, event,
          dutyName: assignedDutyNames.join(', '),
          gearBringing: cleanGear,
          playersCount, spectatorsCount,
          guestNames: cleanGuestNames,
          managementToken: emailToken
        }).catch(e => console.error('[RSVP Email Error]:', e)));
      }

      const emailSuffix = shouldSendEmail
        ? ` Confirmation sent to ${storedEmail}.`
        : '';
      let confirmMsg = shouldSendEmail
        ? `You're confirmed! A confirmation email has been sent to ${storedEmail}.`
        : (wasAttending ? 'Your RSVP has been updated!' : `You're confirmed!`);
      if (playersCount > 0 && spectatorsCount > 0) {
        confirmMsg = `RSVP ${wasAttending ? 'updated' : 'confirmed'} (${playersCount} ${playersCount === 1 ? 'player' : 'players'}, ${spectatorsCount} ${spectatorsCount === 1 ? 'spectator' : 'spectators'})!${emailSuffix}`;
      } else if (playersCount === 0 && spectatorsCount > 0) {
        const label = assignedDutyNames.length > 0
          ? (spectatorsCount === 1 ? 'volunteer' : 'volunteers/spectators')
          : (spectatorsCount === 1 ? 'spectator' : 'spectators');
        confirmMsg = `RSVP ${wasAttending ? 'updated' : 'confirmed'} (${spectatorsCount} ${label})!${emailSuffix}`;
      }
      if (heroCreditEarned) confirmMsg += ' 🛡️ Short-notice urgent shift cover (<48 hrs): +1 Backup Hero Credit awarded!';
      if (heroCreditRedeemed) confirmMsg += creditsRedeemedCount > 1 ? ` 🛡️ ${creditsRedeemedCount} Backup Hero Credits redeemed for Tier 1 early access.` : ' 🛡️ 1 Backup Hero Credit redeemed for Tier 1 early access.';

      if (battingPracticeEnabled && bp_signup && playersCount > 0) {
        try {
          const existingBp = await db.prepare('SELECT id, slot_number FROM batting_practice_signups WHERE event_id = ? AND (attendee_id = ? OR (user_id IS NOT NULL AND user_id = ?))').bind(eventId, attendeeId, userId).first();
          if (!existingBp) {
            const { results: taken } = await db.prepare('SELECT slot_number FROM batting_practice_signups WHERE event_id = ?').bind(eventId).all();
            const takenSet = new Set((taken || []).map(r => r.slot_number));
            let targetSlot = bp_slot ? parseInt(bp_slot, 10) : 1;
            if (isNaN(targetSlot) || targetSlot < 1 || targetSlot > 200 || takenSet.has(targetSlot)) {
              targetSlot = 1;
              while (takenSet.has(targetSlot) && targetSlot <= 200) targetSlot++;
            }
            if (targetSlot <= 200) {
              await db.prepare('INSERT INTO batting_practice_signups (event_id, user_id, attendee_id, slot_number, player_name, notes) VALUES (?, ?, ?, ?, ?, ?)').bind(
                eventId, userId, attendeeId, targetSlot, name, ''
              ).run();
              confirmMsg += ` ⚾ Reserved Batting Practice slot #${targetSlot}!`;
            }
          }
        } catch (bpErr) {
          console.warn('[BP-RSVP] Auto-signup error:', bpErr);
        }
      }

      await purgePublicEdgeCache(c, { events: true, eventId });
      const curUser = c.get('user');
      if (curUser && curUser.id) await purgeUserSessionCache(c.env.DB, curUser.id);

      return c.json({
        success: true,
        status: 'attending',
        playersCount,
        spectatorsCount,
        ...(responseToken ? { managementToken: responseToken } : {}),
        message: confirmMsg
      });
    }

    await purgePublicEdgeCache(c, { events: true, eventId });
    const curUser = c.get('user');
    if (curUser && curUser.id) await purgeUserSessionCache(c.env.DB, curUser.id);

    return c.json({
      success: true,
      status: 'declined',
      playersCount: 0,
      spectatorsCount: 0,
      ...(responseToken ? { managementToken: responseToken } : {}),
      message: 'Your RSVP has been cancelled.'
    });
  } catch (err) {
    console.error('[RSVP] Error updating RSVP:', err);
    return c.json({ error: 'Failed to record RSVP.' }, 500);
  }
});

eventsRsvpsRouter.post('/:id/rsvp/edit-link', async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }

    const db = c.env.DB;
    const user = c.get('user');
    const clientIp = getClientIp(c);
    const ipLimit = await checkRateLimit(db, `rsvp_edit_link_ip:${clientIp}`, 10, 600, c.env);
    if (!ipLimit.allowed) {
      return c.json({ error: 'Too many edit link requests. Please wait a few minutes and try again.' }, 429);
    }

    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    if (!user && !(await verifyTurnstileIfConfigured(c.env, body.cf_turnstile_response, clientIp))) {
      return c.json({ error: 'Bot verification failed. Please refresh and try again.' }, 403);
    }

    const cleanEmail = body.email != null ? String(body.email).trim().toLowerCase() : '';
    if (!isValidEmailAddress(cleanEmail) || cleanEmail.endsWith(GUEST_NO_EMAIL_SUFFIX)) {
      return c.json({ error: 'Please enter a valid email address.' }, 400);
    }

    const emailLimit = await checkRateLimit(db, `rsvp_edit_link_email:${eventId}:${cleanEmail}`, 3, 600, c.env);
    if (!emailLimit.allowed) {
      return c.json({ error: 'Too many edit link requests for this email. Please check your inbox or wait 10 minutes.' }, 429);
    }

    const event = await db.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    if (!event) {
      return c.json({ error: 'Event not found.' }, 404);
    }

    const genericMessage = 'If an RSVP with that email exists for this event, a fresh edit link has been sent.';
    const banRecord = await db.prepare('SELECT id FROM banned_emails WHERE LOWER(email) = LOWER(?)').bind(cleanEmail).first();
    if (banRecord) {
      return c.json({ success: true, message: genericMessage });
    }

    const attendee = await db.prepare(
      'SELECT id, user_id, name, email FROM attendees WHERE event_id = ? AND LOWER(email) = LOWER(?) LIMIT 1'
    ).bind(eventId, cleanEmail).first();

    const attendeeEmail = attendee && attendee.email ? String(attendee.email) : '';
    if (attendee && attendee.user_id == null && isDeliverableEmail(attendeeEmail)) {
      const freshToken = generateToken();
      const freshTokenHash = await hashManagementToken(freshToken);
      const upd = await db.prepare(
        'UPDATE attendees SET management_token = ? WHERE id = ? AND event_id = ? AND user_id IS NULL'
      ).bind(freshTokenHash, attendee.id, eventId).run();

      if (upd.meta && upd.meta.changes === 1) {
        const origin = getSafePublicOrigin(c);
        try {
          await sendRsvpEditLinkEmail(c.env, origin, {
            email: attendeeEmail,
            name: attendee.name ? String(attendee.name) : '',
            event,
            managementToken: freshToken
          });
        } catch (mailErr) {
          logEvent('error', 'rsvp_edit_link_email_failed', {
            code: ERROR_CODES.MAIL_ERROR,
            eventId,
            msg: mailErr && mailErr.message ? mailErr.message : 'Failed to dispatch RSVP edit link email'
          });
        }
      }
    }

    return c.json({ success: true, message: genericMessage });
  } catch (err) {
    console.error('[RSVP] Error issuing fresh edit link:', err);
    return c.json({ error: 'Failed to process edit link request.' }, 500);
  }
});

eventsRsvpsRouter.post('/:id/comments', requireAuth, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const user = c.get('user');
    const db = c.env.DB;

    const clientIp = getClientIp(c);
    const commentLimit = await checkRateLimit(db, `comment_ip:${clientIp}`, 10, 600, c.env);
    if (!commentLimit.allowed) {
      return c.json({ error: 'Too many comments posted recently. Please wait a few minutes.' }, 429);
    }

    const event = await db.prepare('SELECT id, allowed_emails FROM events WHERE id = ?').bind(eventId).first();
    if (!event) return c.json({ error: 'Event not found.' }, 404);
    if (!canUserAccessEvent(user, event)) {
      return c.json({ error: 'This event is restricted to invited players.' }, 403);
    }

    const { content } = await /** @type {any} */ (c.req).json();
    const cleanComment = String(content || '').trim();
    if (!cleanComment) {
      return c.json({ error: 'Comment message cannot be empty.' }, 400);
    }
    if (cleanComment.length > 2000) {
      return c.json({ error: 'Comment message must not exceed 2000 characters.' }, 400);
    }

    const name = user.name;
    const email = user.email;
    const userId = user.id;

    if (email) {
      const banRecord = await db.prepare('SELECT id FROM banned_emails WHERE LOWER(email) = LOWER(?)').bind(email).first();
      if (banRecord) return c.json({ error: 'This email address has been restricted.' }, 403);
    }

    const ins = await db.prepare(
      'INSERT INTO comments (event_id, user_id, author_name, author_email, content) VALUES (?, ?, ?, ?, ?)'
    ).bind(eventId, userId, name, email || 'member', cleanComment.slice(0, 2000)).run();

    const newComment = await db.prepare(
      'SELECT id, event_id, user_id, author_name, content, created_at FROM comments WHERE id = ?'
    ).bind(ins.meta.last_row_id).first();

    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, comment: newComment });
  } catch (err) {
    console.error('[Comments] Error posting comment:', err);
    return c.json({ error: 'Failed to post comment.' }, 500);
  }
});

eventsRsvpsRouter.delete('/:id/comments/:commentId', requireAuth, async (c) => {
  const user = c.get('user');
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    const commentId = parseInt(c.req.param('commentId'), 10);
    if (isNaN(eventId) || isNaN(commentId) || eventId <= 0 || commentId <= 0) {
      return c.json({ error: 'Invalid event or comment ID.' }, 400);
    }
    const existing = await c.env.DB.prepare('SELECT id, user_id FROM comments WHERE id = ? AND event_id = ?').bind(commentId, eventId).first();
    if (!existing) return c.json({ error: 'Comment not found.' }, 404);
    if (!user.canManageEvents && Number(existing.user_id) !== Number(user.id)) {
      return c.json({ error: 'Access denied.' }, 403);
    }
    await c.env.DB.prepare('DELETE FROM comments WHERE id = ? AND event_id = ?').bind(commentId, eventId).run();
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, message: 'Comment deleted.' });
  } catch (err) {
    console.error('[Comments] Error deleting comment:', err);
    return c.json({ error: 'Failed to delete comment.' }, 500);
  }
});

eventsRsvpsRouter.delete('/:id/attendees/:attendeeId', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    const attendeeId = parseInt(c.req.param('attendeeId'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0 || !attendeeId || isNaN(attendeeId) || attendeeId <= 0) {
      return c.json({ error: 'Invalid event or attendee ID.' }, 400);
    }
    const existing = await c.env.DB.prepare('SELECT status, user_id FROM attendees WHERE id = ? AND event_id = ?').bind(attendeeId, eventId).first();
    if (!existing) {
      return c.json({ error: 'Attendee not found.' }, 404);
    }
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM duty_assignments WHERE attendee_id = ?').bind(attendeeId),
      c.env.DB.prepare('DELETE FROM batting_practice_signups WHERE event_id = ? AND (attendee_id = ? OR (user_id IS NOT NULL AND user_id = ?))').bind(eventId, attendeeId, existing.user_id),
      c.env.DB.prepare('DELETE FROM attendees WHERE id = ? AND event_id = ?').bind(attendeeId, eventId)
    ]);
    if (existing.status === 'attending') {
      await promoteNextWaitlistedPlayer(c, getSafePublicOrigin(c), eventId);
    }
    await purgePublicEdgeCache(c, { events: true, eventId });
    if (existing && existing.user_id) await purgeUserSessionCache(c.env.DB, Number(existing.user_id));
    return c.json({ success: true, message: 'Attendee removed from roster.' });
  } catch (err) {
    console.error('[RSVP] Error removing attendee:', err);
    return c.json({ error: 'Failed to remove attendee.' }, 500);
  }
});
