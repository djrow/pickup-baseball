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
 * @fileoverview Core event routes: listing, attendee candidates, detail view, and CRUD.
 * @module routes/events/core
 */

import { Hono } from 'hono';
import {
  sanitizeHttpUrl,
  requireOrganizer,
  requireAdmin,
  getSafePublicOrigin,
  generateInviteToken,
  verifyInviteToken
} from '../../security.js';
import { extractGoogleDriveFileId } from '../media-helpers.js';
import { purgePublicEdgeCache } from '../../edge-cache.js';
import { getDefaultDuties } from '../../schema.js';
import { deleteGDriveFile, isGDriveConfigured } from '../../gdrive.js';
import { r2StorageAdapter } from '../../storage/index.js';
import {
  parseAllowedEmails,
  canUserAccessEvent,
  formatUnlockDateTime,
  getTaskTier,
  getDutyType,
  getUserRollingShifts,
  normalizeDutyFlags,
  isViewerOrganizer,
  sanitizeAttendeesForViewer,
  sanitizeCommentsForViewer,
  sanitizeBpSignupsForViewer,
  sanitizeDutyAssignedPlayers
} from '../../policy.js';
import { logEvent } from '../../errors.js';
import { resolveConfig } from '../../config.js';
import {
  AVATAR_EXPR,
  ATTENDEE_DETAIL_COLUMNS,
  isDeliverableEmail,
  prepareAttendeeByManagementToken
} from './helpers.js';

export const eventsCoreRouter = /** @type {AppHono} */ (new Hono());

eventsCoreRouter.get('/', async (c) => {
  try {
    const filter = c.req.query('filter');
    const user = c.get('user');
    const nowIso = new Date().toISOString();

    let query = `
      SELECT e.*,
        COALESCE(att_agg.attendee_count, 0) as attendee_count,
        COALESCE(att_agg.spectator_count, 0) as spectator_count,
        COALESCE(duty_agg.duty_count, 0) as duty_count
      FROM events e
      LEFT JOIN (
        SELECT event_id,
          COALESCE(SUM(COALESCE(players_count, 1 + COALESCE(additional_guests, 0))), 0) as attendee_count,
          COALESCE(SUM(COALESCE(spectators_count, 0)), 0) as spectator_count
        FROM attendees
        WHERE status = 'attending'
        GROUP BY event_id
      ) att_agg ON att_agg.event_id = e.id
      LEFT JOIN (
        SELECT event_id, COUNT(*) as duty_count
        FROM event_duties
        GROUP BY event_id
      ) duty_agg ON duty_agg.event_id = e.id
      WHERE e.status IN ('active', 'rainout')
    `;
    const params = [];
    if (filter === 'past') {
      query += ' AND e.event_date < ?';
      params.push(nowIso);
    } else if (filter !== 'all') {
      query += " AND e.event_date >= date('now', '-1 day')";
    }
    query += filter === 'past' ? ' ORDER BY e.event_date DESC LIMIT 200' : ' ORDER BY e.event_date ASC LIMIT 200';

    const stmt = c.env.DB.prepare(query);
    const { results: events } = params.length > 0 ? await stmt.bind(...params).all() : await stmt.all();

    const isOrganizer = Boolean(user && (user.canManageEvents || user.isAdmin));
    const visibleEvents = (events || []).filter(ev => canUserAccessEvent(user, ev));

    if (user && visibleEvents.length > 0) {
      const { results: userRsvps } = await c.env.DB.prepare(
        'SELECT event_id, status, gear_bringing, players_count, spectators_count FROM attendees WHERE user_id = ?'
      ).bind(user.id).all();
      const rsvpMap = new Map((userRsvps || []).map(r => [r.event_id, r]));
      visibleEvents.forEach(ev => { ev.my_rsvp = rsvpMap.get(ev.id) || null; });
    }

    visibleEvents.forEach(ev => {
      const allowed = parseAllowedEmails(ev.allowed_emails);
      ev.is_restricted = allowed.length > 0;
      ev.allowed_emails_list = isOrganizer ? allowed : [];
      if (!isOrganizer) {
        delete ev.allowed_emails;
      }
    });

    if (user) {
      c.header('Cache-Control', 'no-store');
    }
    return c.json({ events: visibleEvents, user: user || null, synced_at: nowIso });
  } catch (err) {
    console.error('[Events] Error listing events:', err);
    return c.json({ error: 'Failed to fetch events.' }, 500);
  }
});

eventsCoreRouter.get('/attendee-candidates', requireOrganizer, async (c) => {
  try {
    const { results: users } = await c.env.DB.prepare('SELECT id, name, email FROM users ORDER BY name ASC LIMIT 500').all();
    return c.json({ users: users || [] });
  } catch (err) {
    console.error('[Events] Error fetching candidate attendees:', err);
    return c.json({ error: 'Failed to fetch candidate accounts.' }, 500);
  }
});

eventsCoreRouter.get('/:id', async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const token = c.req.query('token');
    const user = c.get('user');
    const db = c.env.DB;

    const batchStmts = [
      db.prepare('SELECT * FROM events WHERE id = ?').bind(eventId),
      db.prepare(`
        SELECT d.*,
          COALESCE((
            SELECT json_group_array(json_object(
              'attendee_id', a.id,
              'user_id', a.user_id,
              'name', a.name,
              'email', a.email,
              'roster_consent', COALESCE(a.roster_consent, 0),
              'roster_visibility', COALESCE(u.roster_visibility, 0)
            ))
            FROM duty_assignments da
            JOIN attendees a ON da.attendee_id = a.id
            LEFT JOIN users u ON a.user_id = u.id
            WHERE da.duty_id = d.id AND a.status = 'attending'
          ), '[]') as assigned_players
        FROM event_duties d
        WHERE d.event_id = ?
        ORDER BY d.sort_order ASC, d.id ASC
      `).bind(eventId),
      db.prepare(`
        SELECT a.id, a.user_id, a.name, a.email, a.status, a.gear_bringing, a.notes,
          COALESCE(a.players_count, 1 + COALESCE(a.additional_guests, 0)) as players_count,
          COALESCE(a.spectators_count, 0) as spectators_count,
          a.additional_guests, a.guest_names, a.is_guest, a.created_at,
          COALESCE(a.roster_consent, 0) as roster_consent,
          a.paper_waiver_at, a.paper_waiver_by,
          u.bio,
          COALESCE(
            CASE
              WHEN u.waiver_status = 'digital' THEN 'digital'
              WHEN (SELECT 1 FROM waivers w WHERE w.email = a.email AND COALESCE(w.status, 'active') != 'quarantined' LIMIT 1) IS NOT NULL THEN 'digital'
              WHEN a.paper_waiver_at IS NOT NULL OR u.waiver_status = 'paper' THEN 'paper'
              ELSE 'none'
            END,
            'none'
          ) as waiver_status,
          COALESCE(u.roster_visibility, 0) as roster_visibility,
          COALESCE(u.profile_sharing, 0) as profile_sharing,
          ${AVATAR_EXPR} as avatar_url,
          (
            SELECT group_concat(d.title, ', ')
            FROM duty_assignments da
            JOIN event_duties d ON da.duty_id = d.id
            WHERE da.attendee_id = a.id
          ) as duties_assigned
        FROM attendees a
        LEFT JOIN users u ON a.user_id = u.id
        WHERE a.event_id = ? AND a.status = 'attending'
        ORDER BY a.created_at ASC
      `).bind(eventId),
      db.prepare(`
        SELECT a.id, a.user_id, a.name, a.email, a.status, a.gear_bringing, a.notes,
          COALESCE(a.players_count, 1 + COALESCE(a.additional_guests, 0)) as players_count,
          COALESCE(a.spectators_count, 0) as spectators_count,
          a.additional_guests, a.guest_names, a.is_guest, a.created_at,
          COALESCE(a.roster_consent, 0) as roster_consent,
          a.paper_waiver_at, a.paper_waiver_by,
          u.bio,
          COALESCE(
            CASE
              WHEN u.waiver_status = 'digital' THEN 'digital'
              WHEN (SELECT 1 FROM waivers w WHERE w.email = a.email AND COALESCE(w.status, 'active') != 'quarantined' LIMIT 1) IS NOT NULL THEN 'digital'
              WHEN a.paper_waiver_at IS NOT NULL OR u.waiver_status = 'paper' THEN 'paper'
              ELSE 'none'
            END,
            'none'
          ) as waiver_status,
          COALESCE(u.roster_visibility, 0) as roster_visibility,
          COALESCE(u.profile_sharing, 0) as profile_sharing,
          ${AVATAR_EXPR} as avatar_url
        FROM attendees a
        LEFT JOIN users u ON a.user_id = u.id
        WHERE a.event_id = ? AND a.status = 'waitlist'
        ORDER BY a.created_at ASC, a.id ASC
      `).bind(eventId),
      db.prepare(`
        SELECT c.id, c.author_name, c.content, c.created_at, c.user_id,
          COALESCE(u.roster_visibility, 0) as roster_visibility,
          COALESCE(u.profile_sharing, 0) as profile_sharing,
          ${AVATAR_EXPR} as avatar_url,
          u.bio
        FROM comments c
        LEFT JOIN users u ON c.user_id = u.id
        WHERE c.event_id = ?
        ORDER BY c.created_at ASC
      `).bind(eventId),
      db.prepare(`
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
      `).bind(eventId)
    ];

    let myRsvpIndex = -1;
    if (user) {
      myRsvpIndex = batchStmts.length;
      batchStmts.push(
        db.prepare(`
          SELECT a.id, a.event_id, a.user_id, a.name, a.email, a.status, a.gear_bringing,
            COALESCE(a.players_count, 1 + COALESCE(a.additional_guests, 0)) as players_count,
            COALESCE(a.spectators_count, 0) as spectators_count,
            a.additional_guests, a.guest_names,
            COALESCE(a.notify_emails, 0) as notify_emails,
            COALESCE(a.roster_consent, 0) as roster_consent,
            a.paper_waiver_at, a.paper_waiver_by,
            COALESCE(
              CASE
                WHEN u.waiver_status = 'digital' THEN 'digital'
                WHEN (SELECT 1 FROM waivers w WHERE w.email = a.email AND COALESCE(w.status, 'active') != 'quarantined' LIMIT 1) IS NOT NULL THEN 'digital'
                WHEN a.paper_waiver_at IS NOT NULL OR u.waiver_status = 'paper' THEN 'paper'
                ELSE 'none'
              END,
              'none'
            ) as waiver_status,
            COALESCE(u.machine_badge, 0) as machine_badge,
            COALESCE(u.field_badge, 0) as field_badge,
            COALESCE(u.hero_credits, 0) as hero_credits,
            (SELECT json_group_array(duty_id) FROM duty_assignments WHERE attendee_id = a.id) as duty_ids
          FROM attendees a
          LEFT JOIN users u ON a.user_id = u.id
          WHERE a.event_id = ? AND (a.user_id = ? OR a.email = ?)
        `).bind(eventId, user.id, user.email)
      );
    } else if (token) {
      const tokenStmt = await prepareAttendeeByManagementToken(db, {
        eventId,
        rawToken: token,
        columns: ATTENDEE_DETAIL_COLUMNS,
        userIdIsNull: true
      });
      if (tokenStmt) {
        myRsvpIndex = batchStmts.length;
        batchStmts.push(tokenStmt);
      }
    }

    const cfg = resolveConfig(c.env);
    const certifiedShiftsEnabled = cfg.FEATURE_CERTIFIED_SHIFTS;
    const battingPracticeEnabled = cfg.FEATURE_BATTING_PRACTICE;

    const settingsIndex = batchStmts.length;
    batchStmts.push(
      db.prepare("SELECT key, value FROM app_settings WHERE key = 'require_login_to_rsvp'")
    );

    let capsIndex = -1;
    if (certifiedShiftsEnabled) {
      capsIndex = batchStmts.length;
      batchStmts.push(
        db.prepare(`
          SELECT 
            COUNT(CASE WHEN machine_badge = 1 THEN 1 END) as machine_count,
            COUNT(CASE WHEN field_badge = 1 THEN 1 END) as field_count
          FROM users
        `)
      );
    }

    const navIndex = batchStmts.length;
    batchStmts.push(
      db.prepare(`
        SELECT id, title, event_date, status, allowed_emails
        FROM events
        WHERE status IN ('active', 'rainout')
        ORDER BY event_date DESC, id DESC
        LIMIT 500
      `)
    );

    const batchRes = await db.batch(batchStmts);
    /** @type {Record<string, any>|null} */
    const event = (batchRes[0].results && batchRes[0].results[0]) || null;
    if (!event) {
      return c.json({ error: 'Event not found.' }, 404);
    }

    /** @type {Record<string, any>|null} */
    let myRsvp = (myRsvpIndex >= 0 && batchRes[myRsvpIndex] && batchRes[myRsvpIndex].results && /** @type {Record<string, any>} */ (batchRes[myRsvpIndex].results[0])) || null;
    if (myRsvp) {
      if (myRsvp.email && !isDeliverableEmail(myRsvp.email)) {
        myRsvp.email = '';
      }
      try {
        const parsedDutyIds = JSON.parse(myRsvp.duty_ids || '[]');
        myRsvp.duty_ids = Array.isArray(parsedDutyIds) ? parsedDutyIds.filter((n) => n != null) : [];
      } catch (e) {
        myRsvp.duty_ids = [];
      }
    }

    const earlyAllowedList = parseAllowedEmails(event.allowed_emails);
    const rawInviteQuery = c.req.query('invite');
    const hasValidInvite = Boolean(
      event.invite_enabled === 1 &&
      rawInviteQuery &&
      (await verifyInviteToken(c.env, event.id, event.invite_version != null ? event.invite_version : 1, rawInviteQuery, db))
    );
    const hasAttendeeAccess = Boolean(myRsvp && myRsvp.id);

    if (earlyAllowedList.length > 0 && !canUserAccessEvent(user, earlyAllowedList) && !hasValidInvite && !hasAttendeeAccess) {
      if (!user) {
        return c.json({
          error: 'This pickup game is restricted to an invite list. Please log in with an invited account or use a valid invite link to view game details.',
          restricted: true
        }, 401);
      }
      return c.json({
        error: 'Access denied: this pickup game is restricted to an invite list.',
        restricted: true
      }, 403);
    }
    /** @type {Array<Record<string, any>>} */
    const duties = (batchRes[1].results || []).map(/** @param {Record<string, any>} d */ d => ({
      ...d,
      assigned_players: JSON.parse(d.assigned_players || '[]')
    }));

    /** @type {Array<Record<string, any>>} */
    const attendees = batchRes[2].results || [];
    /** @type {Array<Record<string, any>>} */
    const waitlist = batchRes[3].results || [];
    /** @type {Array<Record<string, any>>} */
    const comments = batchRes[4].results || [];
    /** @type {Array<Record<string, any>>} */
    const bpSignups = batchRes[5].results || [];

    const isOrganizer = isViewerOrganizer(user);
    const canViewRoster = Boolean(user || (myRsvp && myRsvp.id));
    const tierInfo = certifiedShiftsEnabled
      ? getTaskTier(event.event_date)
      : { tier: 'open', isUnlocked: true, unlockAt: null };

    /** @type {{ value?: string }|null} */
    const settingsRow = (settingsIndex >= 0 && batchRes[settingsIndex] && batchRes[settingsIndex].results && /** @type {{ value?: string }} */ (batchRes[settingsIndex].results[0])) || null;
    const requireLogin = settingsRow ? (settingsRow.value === 'true') : (c.env && c.env.NODE_ENV === 'test' ? false : true);

    let machineCap = 2;
    let fieldCap = 2;
    if (capsIndex >= 0 && batchRes[capsIndex] && batchRes[capsIndex].results && batchRes[capsIndex].results[0]) {
      /** @type {{ machine_count?: number, field_count?: number }} */
      const counts = batchRes[capsIndex].results[0];
      const mCount = Math.max(1, Number(counts.machine_count) || 0);
      const fCount = Math.max(1, Number(counts.field_count) || 0);
      machineCap = Math.max(1, Math.floor(12 / mCount));
      fieldCap = Math.max(1, Math.floor(12 / fCount));
    }

    let viewerUser = null;
    if (user) {
      viewerUser = {
        id: user.id,
        machine_badge: user.machine_badge || 0,
        field_badge: user.field_badge || 0,
        hero_credits: user.hero_credits || 0
      };
    } else if (myRsvp && myRsvp.user_id) {
      viewerUser = {
        id: myRsvp.user_id,
        machine_badge: myRsvp.machine_badge || 0,
        field_badge: myRsvp.field_badge || 0,
        hero_credits: myRsvp.hero_credits || 0
      };
    }

    if (myRsvp && viewerUser) {
      myRsvp.hero_credits = viewerUser.hero_credits || 0;
      myRsvp.machine_badge = viewerUser.machine_badge || 0;
      myRsvp.field_badge = viewerUser.field_badge || 0;
    }

    const hoursUntilEvent = (new Date(event.event_date).getTime() - Date.now()) / (3600 * 1000);
    const isUrgentCoverWindow = certifiedShiftsEnabled && hoursUntilEvent > 0 && hoursUntilEvent < 48;

    if (myRsvp && viewerUser) {
      myRsvp.hero_credits = viewerUser.hero_credits || 0;
      myRsvp.machine_badge = viewerUser.machine_badge || 0;
      myRsvp.field_badge = viewerUser.field_badge || 0;
    }

    const [viewerMachineShifts, viewerFieldShifts] = (certifiedShiftsEnabled && viewerUser)
      ? await Promise.all([
          getUserRollingShifts(db, viewerUser.id, 'machine', event.event_date, event.id),
          getUserRollingShifts(db, viewerUser.id, 'field', event.event_date, event.id)
        ])
      : [0, 0];

    const sanitizedDuties = duties.map(d => {
      const dType = getDutyType(d, { certifiedShiftsEnabled });
      let userHasBadge = false;
      let isEligible = true;
      let ineligibilityReason = null;
      let canUseHeroCredit = false;
      let tier1Cap = null;
      let userCurrentShifts = 0;

      if (certifiedShiftsEnabled && !tierInfo.isUnlocked) {
        isEligible = false;
        ineligibilityReason = `Tasks locked until ${formatUnlockDateTime(tierInfo.unlockAt)}`;
      } else if (dType.isPaid) {
        tier1Cap = dType.type === 'machine' ? machineCap : fieldCap;
        if (viewerUser) {
          userHasBadge = dType.type === 'machine' ? Boolean(viewerUser.machine_badge) : Boolean(viewerUser.field_badge);
          if (!userHasBadge) {
            isEligible = false;
            ineligibilityReason = `Requires ${dType.badgeName}`;
          } else {
            userCurrentShifts = dType.type === 'machine' ? viewerMachineShifts : viewerFieldShifts;
            if (tierInfo.tier === 'tier1' && userCurrentShifts >= tier1Cap) {
              if ((viewerUser.hero_credits || 0) >= 1) {
                isEligible = true;
                canUseHeroCredit = true;
                ineligibilityReason = `Tier 1 cap reached (${tier1Cap} shifts). Redeem 1 Backup Hero Credit to select early.`;
              } else {
                isEligible = false;
                ineligibilityReason = `Tier 1 cap reached (${tier1Cap} shifts). Opens in Tier 2 (6 weeks before game) or requires 1 Backup Hero Credit.`;
              }
            }
          }
        } else {
          isEligible = false;
          ineligibilityReason = 'To select this task you must first complete training';
        }
      }

      return {
        ...d,
        assigned_players: sanitizeDutyAssignedPlayers(d.assigned_players || [], {
          user,
          isOrganizer,
          myRsvp
        }),
        duty_type: dType.type,
        is_paid: dType.isPaid,
        requires_badge: dType.requiredBadge,
        badge_name: dType.badgeName,
        user_has_badge: userHasBadge,
        is_eligible: isEligible,
        ineligibility_reason: ineligibilityReason,
        can_use_hero_credit: canUseHeroCredit,
        tier1_cap: tier1Cap,
        user_current_shifts: userCurrentShifts,
        is_urgent_cover: isUrgentCoverWindow && dType.isPaid
      };
    });

    const allowedList = parseAllowedEmails(event.allowed_emails);
    const isRestricted = allowedList.length > 0;
    let isAllowedToRsvp = true;
    if (isRestricted) {
      if (user && user.canManageEvents) isAllowedToRsvp = true;
      else if (user && user.email && allowedList.includes(user.email.toLowerCase())) isAllowedToRsvp = true;
      else if (hasValidInvite) isAllowedToRsvp = true;
      else if (myRsvp && myRsvp.id) isAllowedToRsvp = true;
      else isAllowedToRsvp = false;
    }

    let organizerInviteToken = null;
    let organizerInviteUrl = null;
    if (isOrganizer && isRestricted) {
      organizerInviteToken = await generateInviteToken(c.env, event.id, event.invite_version != null ? event.invite_version : 1, db);
      const publicOrigin = getSafePublicOrigin(c);
      organizerInviteUrl = `${publicOrigin}/event.html?id=${event.id}&invite=${organizerInviteToken}`;
    }

    const totalConfirmedPlayers = attendees.reduce((sum, a) => sum + (a.players_count != null ? a.players_count : (1 + (a.additional_guests || 0))), 0);
    const totalConfirmedSpectators = attendees.reduce((sum, a) => sum + (a.spectators_count || 0), 0);
    const totalWaitlistPlayers = waitlist.reduce((sum, w) => sum + (w.players_count != null ? w.players_count : (1 + (w.additional_guests || 0))), 0);

    const decoratedBpSignups = battingPracticeEnabled
      ? bpSignups.map(s => ({
          ...s,
          is_mine: Boolean(
            (user && s.user_id && s.user_id === user.id) ||
            (myRsvp && s.attendee_id && s.attendee_id === myRsvp.id) ||
            (myRsvp && s.player_name && myRsvp.name && s.player_name.trim().toLowerCase() === myRsvp.name.trim().toLowerCase())
          )
        }))
      : [];

    /** @type {Record<string, any>} */
    const safeEventObj = {
      ...event,
      allowed_emails_list: isOrganizer ? allowedList : [],
      is_restricted: isRestricted,
      is_allowed_to_rsvp: isAllowedToRsvp,
      invite_enabled: event.invite_enabled ? 1 : 0,
      invite_version: event.invite_version != null ? event.invite_version : 1,
      invite_token: organizerInviteToken,
      invite_url: organizerInviteUrl,
      task_unlock_at: tierInfo.unlockAt,
      task_tier: tierInfo.tier,
      is_tasks_unlocked: tierInfo.isUnlocked,
      hours_until_event: hoursUntilEvent
    };
    if (!isOrganizer) {
      delete safeEventObj.allowed_emails;
      delete safeEventObj.invite_token;
      delete safeEventObj.invite_url;
    }

    const canViewBpOrder = Boolean(battingPracticeEnabled && user && canUserAccessEvent(user, earlyAllowedList));
    const visibleBpSignups = canViewBpOrder
      ? sanitizeBpSignupsForViewer(decoratedBpSignups, { user, isOrganizer, myRsvp })
      : [];

    const rawVisibleAttendees = !canViewRoster
      ? []
      : (user ? attendees : attendees.filter(a => myRsvp && a.id === myRsvp.id));
    const rawVisibleWaitlist = !canViewRoster
      ? []
      : (user ? waitlist : waitlist.filter(w => myRsvp && w.id === myRsvp.id));

    const visibleAttendees = sanitizeAttendeesForViewer(rawVisibleAttendees, { user, isOrganizer, myRsvp });
    const visibleWaitlist = sanitizeAttendeesForViewer(rawVisibleWaitlist, { user, isOrganizer, myRsvp });
    const visibleComments = sanitizeCommentsForViewer(comments, { user, isOrganizer });

    // Compute access-scoped Previous / Next chronological events for this viewer
    /** @type {Array<Record<string, any>>} */
    const rawNavEvents = (batchRes[navIndex] && batchRes[navIndex].results) || [];
    const currentTs = new Date(event.event_date).getTime();
    let prevEventNav = null;
    let nextEventNav = null;
    for (let ni = 0; ni < rawNavEvents.length; ni++) {
      const row = rawNavEvents[ni];
      if (!row || row.id === event.id) continue;
      if (!canUserAccessEvent(user, row)) continue;
      const rowTs = new Date(row.event_date).getTime();
      const isBefore = (!isNaN(currentTs) && !isNaN(rowTs))
        ? (rowTs < currentTs || (rowTs === currentTs && row.id < event.id))
        : (String(row.event_date) < String(event.event_date) || (row.event_date === event.event_date && row.id < event.id));
      const navEntry = {
        id: row.id,
        title: row.title,
        event_date: row.event_date,
        status: row.status
      };
      if (isBefore) {
        if (!prevEventNav) {
          prevEventNav = navEntry;
          break;
        }
      } else {
        nextEventNav = navEntry;
      }
    }

    return c.json({
      event: safeEventObj,
      navigation: {
        previous: prevEventNav,
        next: nextEventNav
      },
      duties: sanitizedDuties,
      attendees: visibleAttendees,
      waitlist: visibleWaitlist,
      comments: visibleComments,
      bp_signups: visibleBpSignups,
      bpCount: battingPracticeEnabled ? bpSignups.length : 0,
      canViewBpOrder,
      myRsvp,
      canViewRoster,
      totalAttendees: totalConfirmedPlayers,
      totalSpectators: totalConfirmedSpectators,
      totalHeadcount: totalConfirmedPlayers + totalConfirmedSpectators,
      totalWaitlist: totalWaitlistPlayers,
      user: user || null,
      require_login_to_rsvp: requireLogin,
      requireLogin: requireLogin
    });
  } catch (err) {
    console.error('[Events] Error fetching event details:', err);
    return c.json({ error: 'Failed to fetch event details.' }, 500);
  }
});

eventsCoreRouter.post('/', requireOrganizer, async (c) => {
  const user = c.get('user');
  try {
    const {
      title, description, location, location_url,
      event_date, max_players, use_default_duties,
      custom_duties, allowed_emails, auto_reminders
    } = await /** @type {any} */ (c.req).json();

    if (!title || !String(title).trim() || !location || !String(location).trim() || !event_date) {
      return c.json({ error: 'Title, location, and event date/time are required.' }, 400);
    }
    if (isNaN(new Date(event_date).getTime())) {
      return c.json({ error: 'A valid event date/time is required.' }, 400);
    }

    const safeLocUrl = sanitizeHttpUrl(location_url);
    if (safeLocUrl === null) {
      return c.json({ error: 'Map link must be a valid http:// or https:// URL.' }, 400);
    }

    let dutiesToInsert = [];
    if (use_default_duties || !custom_duties || custom_duties.length === 0) {
      dutiesToInsert = await getDefaultDuties(c.env.DB, c.env);
    } else if (Array.isArray(custom_duties)) {
      if (custom_duties.length > 25) {
        return c.json({ error: 'Cannot create more than 25 volunteer tasks per event.' }, 400);
      }
      for (const d of custom_duties) {
        if (!d || !d.title || !String(d.title).trim()) {
          return c.json({ error: 'All custom duties must have a non-empty title.' }, 400);
        }
        if (normalizeDutyFlags(d).invalidBadge) {
          return c.json({ error: `Invalid required_badge on duty '${String(d.title).trim()}'. Must be 'machine', 'field', or null.` }, 400);
        }
      }
      dutiesToInsert = custom_duties;
    } else {
      dutiesToInsert = await getDefaultDuties(c.env.DB, c.env);
    }

    const allowedList = parseAllowedEmails(allowed_emails);
    const allowedEmailsJson = allowedList.length > 0 ? JSON.stringify(allowedList) : null;
    const autoRemindersVal = (auto_reminders === false || auto_reminders === 0 || auto_reminders === '0' || auto_reminders === 'false') ? 0 : 1;

    let parsedMaxPlayers = null;
    if (max_players !== undefined && max_players !== null && max_players !== '') {
      parsedMaxPlayers = parseInt(max_players, 10);
      if (isNaN(parsedMaxPlayers) || parsedMaxPlayers < 1) {
        return c.json({ error: 'max_players must be a positive integer.' }, 400);
      }
    }

    const insertEventRes = await c.env.DB.prepare(`
      INSERT INTO events (title, description, location, location_url, event_date, max_players, allowed_emails, auto_reminders, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      String(title).trim().slice(0, 150),
      String(description || '').trim().slice(0, 2000),
      String(location).trim().slice(0, 200),
      safeLocUrl,
      event_date,
      parsedMaxPlayers,
      allowedEmailsJson,
      autoRemindersVal,
      user.id
    ).run();

    const eventId = insertEventRes.meta.last_row_id;

    if (dutiesToInsert.length > 0) {
      await c.env.DB.batch(dutiesToInsert.map((d, idx) => {
        const flags = normalizeDutyFlags(d);
        return c.env.DB.prepare(
          'INSERT INTO event_duties (event_id, title, description, slots_needed, sort_order, grants_coordinator, required_badge) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).bind(
          eventId,
          String(d.title).trim().slice(0, 120),
          String(d.description || '').trim().slice(0, 300),
          Math.min(50, Math.max(1, parseInt(d.slots_needed || 1, 10) || 1)),
          d.sort_order !== undefined ? parseInt(d.sort_order, 10) : idx,
          flags.grantsCoordinator,
          flags.requiredBadge
        );
      }));
    }

    const newEvent = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, eventId, event: newEvent, message: 'Event created successfully.' });
  } catch (err) {
    console.error('[Events] Error creating event:', err);
    return c.json({ error: 'Failed to create event.' }, 500);
  }
});

eventsCoreRouter.put('/:id', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const { title, description, location, location_url, event_date, max_players, actual_attendance, status, allowed_emails, invite_enabled, auto_reminders } = await /** @type {any} */ (c.req).json();

    const existingEvent = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    if (!existingEvent) {
      return c.json({ error: 'Event not found.' }, 404);
    }

    if (title !== undefined && (!title || !String(title).trim())) {
      return c.json({ error: 'Event title cannot be empty.' }, 400);
    }
    if (location !== undefined && (!location || !String(location).trim())) {
      return c.json({ error: 'Event location cannot be empty.' }, 400);
    }
    if (event_date !== undefined && event_date !== null && isNaN(new Date(event_date).getTime())) {
      return c.json({ error: 'A valid event date/time is required.' }, 400);
    }
    if (status !== undefined && status !== null && !['active', 'rainout', 'cancelled', 'completed'].includes(String(status))) {
      return c.json({ error: 'Invalid event status.' }, 400);
    }

    let safeLocUrl = null;
    if (location_url !== undefined) {
      safeLocUrl = sanitizeHttpUrl(location_url);
      if (safeLocUrl === null) {
        return c.json({ error: 'Map link must be a valid http:// or https:// URL.' }, 400);
      }
    }

    let newMaxPlayers = existingEvent.max_players;
    if (max_players !== undefined) {
      if (max_players === null || max_players === '') {
        newMaxPlayers = null;
      } else {
        const parsedMax = parseInt(max_players, 10);
        if (isNaN(parsedMax) || parsedMax < 1) {
          return c.json({ error: 'max_players must be a positive integer.' }, 400);
        }
        newMaxPlayers = parsedMax;
      }
    }

    const newActualAttendance = actual_attendance === undefined
      ? existingEvent.actual_attendance
      : (actual_attendance === null || actual_attendance === '' ? null : (isNaN(parseInt(actual_attendance, 10)) || parseInt(actual_attendance, 10) < 0 ? null : parseInt(actual_attendance, 10)));

    let newAllowedEmails = existingEvent.allowed_emails;
    if (allowed_emails !== undefined) {
      if (allowed_emails === null || allowed_emails === '') {
        newAllowedEmails = null;
      } else {
        const list = parseAllowedEmails(allowed_emails);
        newAllowedEmails = list.length > 0 ? JSON.stringify(list) : null;
      }
    }

    const newInviteEnabled = invite_enabled !== undefined
      ? (invite_enabled ? 1 : 0)
      : existingEvent.invite_enabled;

    const newAutoReminders = auto_reminders !== undefined
      ? ((auto_reminders === false || auto_reminders === 0 || auto_reminders === '0' || auto_reminders === 'false') ? 0 : 1)
      : (existingEvent.auto_reminders !== undefined && existingEvent.auto_reminders !== null ? existingEvent.auto_reminders : 1);

    const dateChanged = Boolean(
      event_date !== undefined &&
      event_date !== null &&
      new Date(String(event_date)).getTime() !== new Date(String(existingEvent.event_date)).getTime()
    );

    await c.env.DB.prepare(`
      UPDATE events
      SET title = COALESCE(?, title),
          description = COALESCE(?, description),
          location = COALESCE(?, location),
          location_url = COALESCE(?, location_url),
          event_date = COALESCE(?, event_date),
          max_players = ?,
          actual_attendance = ?,
          allowed_emails = ?,
          invite_enabled = ?,
          auto_reminders = ?,
          status = COALESCE(?, status),
          reminder_sent = CASE WHEN ? = 1 THEN 0 ELSE reminder_sent END
      WHERE id = ?
    `).bind(
      title !== undefined ? String(title).trim().slice(0, 150) : null,
      description !== undefined ? String(description).trim().slice(0, 2000) : null,
      location !== undefined ? String(location).trim().slice(0, 200) : null,
      location_url !== undefined ? safeLocUrl : null,
      event_date || null,
      newMaxPlayers,
      newActualAttendance,
      newAllowedEmails,
      newInviteEnabled,
      newAutoReminders,
      status || null,
      dateChanged ? 1 : 0,
      eventId
    ).run();

    if (dateChanged) {
      await c.env.DB.prepare('UPDATE attendees SET reminder_sent_at = NULL WHERE event_id = ?').bind(eventId).run();
    }

    const oldMax = existingEvent.max_players !== null && existingEvent.max_players !== undefined ? Number(existingEvent.max_players) : null;
    const numericNewMax = newMaxPlayers !== null && newMaxPlayers !== undefined ? Number(newMaxPlayers) : null;
    if (numericNewMax === null || (oldMax !== null && numericNewMax > oldMax)) {
      const { promoteNextWaitlistedPlayer } = await import('./helpers.js');
      const origin = getSafePublicOrigin(c);
      const maxPromotions = numericNewMax === null ? 50 : Math.max(1, numericNewMax - oldMax);
      for (let i = 0; i < maxPromotions; i++) {
        const promoted = await promoteNextWaitlistedPlayer(c, origin, eventId);
        if (!promoted) break;
      }
    }

    const updated = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, event: updated, message: 'Event updated.' });
  } catch (err) {
    console.error('[Events] Error updating event:', err);
    return c.json({ error: 'Failed to update event.' }, 500);
  }
});

eventsCoreRouter.delete('/:id', requireAdmin, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const existing = await c.env.DB.prepare('SELECT id, allowed_emails FROM events WHERE id = ?').bind(eventId).first();
    if (!existing) {
      return c.json({ error: 'Event not found.' }, 404);
    }
    const isInviteRestricted = parseAllowedEmails(existing.allowed_emails).length > 0;
    const res = await c.env.DB.prepare('DELETE FROM events WHERE id = ?').bind(eventId).run();
    if (res.meta.changes === 0) {
      return c.json({ error: 'Event not found.' }, 404);
    }
    if (isInviteRestricted) {
      // Prevent orphaned media/posts from reverting to public visibility once the invite list is gone.
      const { results: privMediaRows } = await c.env.DB.prepare(
        'SELECT id, r2_key, file_url, original_url, storage_provider FROM media_items WHERE event_id = ?'
      ).bind(eventId).all();
      await c.env.DB.prepare('DELETE FROM posts WHERE event_id = ?').bind(eventId).run();
      await c.env.DB.prepare('DELETE FROM media_items WHERE event_id = ?').bind(eventId).run();
      for (const m of (privMediaRows || [])) {
        if (m.r2_key) {
          const otherR2 = await c.env.DB.prepare('SELECT 1 FROM media_items WHERE r2_key = ? LIMIT 1').bind(m.r2_key).first();
          let chatR2 = null;
          if (c.env && c.env.CHAT_DB) {
            chatR2 = await c.env.CHAT_DB.prepare('SELECT 1 FROM chat_attachments WHERE r2_key = ? LIMIT 1').bind(m.r2_key).first().catch(() => null);
          }
          if (!otherR2 && !chatR2) {
            await r2StorageAdapter.deleteObject(c.env, { objectKey: String(m.r2_key) }).catch(() => {});
          }
        }
        if (isGDriveConfigured(c.env)) {
          const driveId = extractGoogleDriveFileId(m.file_url || m.original_url || '');
          if (driveId) {
            await deleteGDriveFile(c.env, driveId).catch(() => {});
          }
        }
      }
      if (c.env && c.env.CHAT_DB && privMediaRows && privMediaRows.length > 0) {
        for (const m of privMediaRows) {
          try {
            await c.env.CHAT_DB.prepare('UPDATE chat_attachments SET promoted_media_id = NULL WHERE promoted_media_id = ?').bind(m.id).run();
          } catch (e) {
            logEvent('warn', 'chat_attachment_unpromote_failed', { mediaId: m.id, err: e });
          }
        }
      }
    } else {
      await c.env.DB.prepare('UPDATE posts SET event_id = NULL WHERE event_id = ?').bind(eventId).run();
      await c.env.DB.prepare('UPDATE media_items SET event_id = NULL WHERE event_id = ?').bind(eventId).run();
    }
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, message: 'Event deleted.' });
  } catch (err) {
    console.error('[Events] Error deleting event:', err);
    return c.json({ error: 'Failed to delete event.' }, 500);
  }
});
