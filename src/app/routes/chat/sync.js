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
 * Clubhouse Bootstrap & High-Efficiency Delta Sync Routes
 * - GET /bootstrap — initial UI hydration (channels, voice, unread counts, directory, upcoming game)
 * - GET /sync — fast-path watermarked delta polling for messages, sync_events, voice & WebRTC signals
 */

import { Hono } from 'hono';
import { requireAuth, rejectIfClubhouseOptedOut, CANONICAL_MEMBER_ROLE } from '../../security.js';
import { canUserAccessEvent, isViewerOrganizer } from '../../policy.js';
import { resolveConfig } from '../../config.js';
import { pruneEphemeralChatRows } from '../../schema.js';
import { logEvent } from '../../errors.js';
import {
  abbreviateMemberNames,
  chunkArray,
  resolveChannel,
  isPublicGuestChannel,
  getAccessibleChannels,
  hydrateMessages,
  getBlockedUserIds
} from './helpers.js';

export const chatSyncRouter = /** @type {AppHono} */ (new Hono());

export const VOICE_TTL_SEC = 90;
let lastSyncPruneSec = 0;

chatSyncRouter.get('/bootstrap', requireAuth, async (c) => {
  const user = c.get('user');
  const chatDb = c.env && c.env.CHAT_DB;
  const baseballDb = c.env && (c.env.BASEBALL_DB || c.env.DB);

  if (!chatDb) {
    return c.json({ error: 'Chat database unavailable.' }, 500);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const isOptedIn = Boolean(user && (user.clubhouseOptedIn || user.clubhouse_opted_in === 1));

  const channels = isOptedIn
    ? await getAccessibleChannels(chatDb, user)
    : (await getAccessibleChannels(chatDb, user)).filter((ch) => isPublicGuestChannel(ch));
  const accessibleIds = new Set(channels.map((ch) => ch.id));

  let upcoming_game = null;
  if (baseballDb) {
    try {
      const cfg = resolveConfig(c.env);
      const { results: upcomingCandidates } = await baseballDb.prepare(`
        SELECT * FROM events
        WHERE (status IS NULL OR status NOT IN ('cancelled'))
          AND datetime(event_date) >= datetime('now', '-1 day')
        ORDER BY
          CASE WHEN ? = 1 AND (strftime('%w', event_date) = '0' OR title LIKE '%Sunday%') THEN 0 ELSE 1 END,
          event_date ASC
        LIMIT 20
      `).bind(cfg.FEATURE_SUNDAY_PRIORITY ? 1 : 0).all();
      const visibleEvent = (upcomingCandidates || []).find((ev) => canUserAccessEvent(user, ev)) || null;
      if (visibleEvent) {
        const isOrganizer = Boolean(user && (user.canManageEvents || user.isAdmin));
        const { allowed_emails, ...restEvent } = visibleEvent;
        upcoming_game = isOrganizer ? visibleEvent : restEvent;
      }
    } catch (e) {
      logEvent('warn', 'chat_bootstrap_upcoming_event_failed', { err: e });
    }
  }

  if (!isOptedIn) {
    return c.json({
      user,
      channels,
      voice_participants: [],
      unread_counts: {},
      members: [],
      muted_user_ids: [],
      blocked_user_ids: [],
      upcoming_game,
      last_message_id: 0,
      last_event_id: 0
    });
  }

  // Prune stale voice participants only when stale rows actually exist (avoids idle D1 writes)
  try {
    const staleVoice = await chatDb.prepare(
      'SELECT 1 FROM voice_participants WHERE heartbeat_at <= ? LIMIT 1'
    ).bind(nowSec - VOICE_TTL_SEC).first();
    if (staleVoice) {
      await chatDb.prepare('DELETE FROM voice_participants WHERE heartbeat_at <= ?').bind(nowSec - VOICE_TTL_SEC).run();
    }
  } catch (e) {
    /* best-effort stale voice participant prune */
  }

  // Active voice participants (<90s heartbeat)
  const { results: rawVoice } = await chatDb.prepare(
    'SELECT * FROM voice_participants WHERE heartbeat_at > ? AND user_id NOT IN (SELECT user_id FROM clubhouse_opted_out) ORDER BY heartbeat_at DESC'
  ).bind(nowSec - VOICE_TTL_SEC).all();
  const voice_participants = (rawVoice || []).filter((vp) => accessibleIds.has(vp.channel_id));

  // Unread counts per accessible channel (chunked for D1 100-param limit)
  const unread_counts = {};
  if (channels.length > 0) {
    try {
      const countMap = new Map();
      for (const chChunk of chunkArray(channels.map((ch) => ch.id), 80)) {
        const ph = chChunk.map(() => '?').join(',');
        const { results: unreadRows } = await chatDb.prepare(`
          SELECT m.channel_id, COUNT(*) as c
          FROM messages m
          LEFT JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ?
          WHERE m.channel_id IN (${ph})
            AND m.deleted_at IS NULL
            AND m.author_id NOT IN (SELECT user_id FROM clubhouse_opted_out)
            AND m.id > COALESCE(cm.last_read_message_id, 0)
          GROUP BY m.channel_id
        `).bind(user.id, ...chChunk).all();
        for (const r of (unreadRows || [])) {
          countMap.set(r.channel_id, r.c || 0);
        }
      }

      for (const ch of channels) {
        const cnt = countMap.get(ch.id) || 0;
        unread_counts[ch.id] = cnt;
        unread_counts[ch.slug] = cnt;
      }
    } catch (e) {
      logEvent('warn', 'chat_bootstrap_unread_counts_failed', { err: e });
    }
  }

  // Community member directory from BASEBALL_DB
  let members = [];
  if (baseballDb) {
    try {
      const { results: usersList } = await baseballDb.prepare(`
        SELECT id, name, role, is_admin, COALESCE(is_moderator, 0) as is_moderator,
               COALESCE(chat_muted, 0) as chat_muted, chat_muted_reason,
               machine_badge, field_badge, hero_credits,
               COALESCE(profile_sharing, 0) as profile_sharing,
               walkup_song,
               CASE
                 WHEN avatar_url LIKE 'data:%' THEN '/api/users/' || id || '/avatar?v=' || length(avatar_url)
                 ELSE COALESCE(avatar_url, '')
               END as avatar_url
        FROM users
        WHERE COALESCE(clubhouse_opted_in, 0) = 1
          AND NOT EXISTS (SELECT 1 FROM banned_emails b WHERE LOWER(b.email) = LOWER(users.email))
        ORDER BY CASE WHEN role = 'admin' OR is_admin = 1 THEN 1 WHEN is_moderator = 1 THEN 2 WHEN role = 'organizer' THEN 3 ELSE 4 END, name ASC
        LIMIT 200
      `).all();

      const memberIds = (usersList || []).map((u) => u.id);
      const cryptoRows = [];
      for (const idChunk of chunkArray(memberIds, 80)) {
        const ph = idChunk.map(() => '?').join(',');
        const cryptoRes = await chatDb.prepare(
          `SELECT user_id, status_text, key_version, key_rotated_at, (ecdh_public_key_jwk IS NOT NULL) as has_key FROM user_crypto_keys WHERE user_id IN (${ph})`
        ).bind(...idChunk).all();
        if (cryptoRes && Array.isArray(cryptoRes.results)) {
          cryptoRows.push(...cryptoRes.results);
        }
      }
      const cryptoMap = new Map(cryptoRows.map((r) => [r.user_id, r]));

      const isOrgViewer = isViewerOrganizer(user);
      const canSeeWalkupSongs = Boolean(isOrgViewer || user.isModerator || user.canModerateChat);
      const abbreviatedNames = abbreviateMemberNames(usersList || []);
      members = (usersList || []).map((u, idx) => {
        const ck = cryptoMap.get(u.id);
        const canSeeAvatar = Boolean(isOrgViewer || Number(u.id) === Number(user.id) || u.profile_sharing);
        return {
          id: u.id,
          name: abbreviatedNames[idx] || u.name,
          role: u.role || (u.is_admin ? 'admin' : CANONICAL_MEMBER_ROLE),
          isAdmin: Boolean(u.is_admin || u.role === 'admin'),
          isModerator: Boolean(u.is_moderator || u.is_admin || u.role === 'admin'),
          is_moderator: Boolean(u.is_moderator),
          chatMuted: Boolean(u.chat_muted),
          chat_muted: Boolean(u.chat_muted),
          chatMutedReason: u.chat_muted_reason || null,
          machineBadge: Boolean(u.machine_badge),
          fieldBadge: Boolean(u.field_badge),
          heroCredits: u.hero_credits || 0,
          avatarUrl: canSeeAvatar ? (u.avatar_url || '') : '',
          walkup_song: (canSeeWalkupSongs || Number(u.id) === Number(user.id)) ? (u.walkup_song || null) : null,
          hasKeys: Boolean(ck),
          key_version: ck ? Number(ck.key_version || 1) : null,
          keyVersion: ck ? Number(ck.key_version || 1) : null,
          key_rotated_at: ck ? (ck.key_rotated_at || null) : null,
          keyRotatedAt: ck ? (ck.key_rotated_at || null) : null,
          statusText: (ck && ck.status_text) || ''
        };
      });
    } catch (e) {
      logEvent('warn', 'chat_bootstrap_members_load_failed', { err: e });
    }
  }

  let muted_user_ids = [];
  try {
    const { results: muteRows } = await chatDb.prepare(
      'SELECT muted_user_id FROM user_mutes WHERE muter_user_id = ?'
    ).bind(user.id).all();
    muted_user_ids = (muteRows || []).map((r) => r.muted_user_id);
  } catch (e) {
    logEvent('warn', 'chat_bootstrap_mutes_load_failed', { err: e });
  }

  const blocked_user_ids = await getBlockedUserIds(chatDb, user.id);

  let last_message_id = 0;
  let last_event_id = 0;
  try {
    const maxMsgRow = await chatDb.prepare('SELECT MAX(id) as m FROM messages').first();
    const maxEvtRow = await chatDb.prepare('SELECT MAX(id) as m FROM sync_events').first();
    if (maxMsgRow && maxMsgRow.m) last_message_id = Number(maxMsgRow.m);
    if (maxEvtRow && maxEvtRow.m) last_event_id = Number(maxEvtRow.m);
  } catch (e) {
    logEvent('warn', 'chat_bootstrap_watermarks_failed', { err: e });
  }

  return c.json({
    user,
    channels,
    voice_participants,
    unread_counts,
    members,
    muted_user_ids,
    blocked_user_ids,
    upcoming_game,
    last_message_id,
    last_event_id
  });
});

chatSyncRouter.get('/sync', requireAuth, async (c) => {
  const user = c.get('user');
  const optResp = rejectIfClubhouseOptedOut(c, user);
  if (optResp) return optResp;
  const chatDb = c.env && c.env.CHAT_DB;
  if (!chatDb) {
    return c.json({ error: 'Chat database unavailable.' }, 500);
  }

  const rawSinceMsg = parseInt(c.req.query('since_msg_id') || '0', 10);
  const sinceMsgId = isNaN(rawSinceMsg) || rawSinceMsg < 0 ? 0 : rawSinceMsg;

  const rawSinceEvent = parseInt(c.req.query('since_event_id') || '0', 10);
  const sinceEventId = isNaN(rawSinceEvent) || rawSinceEvent < 0 ? 0 : rawSinceEvent;

  const rawSinceSignal = parseInt(c.req.query('since_signal_id') || '0', 10);
  const sinceSignalId = isNaN(rawSinceSignal) || rawSinceSignal < 0 ? 0 : rawSinceSignal;

  const channelFilterParam = c.req.query('channel_id');
  const nowSec = Math.floor(Date.now() / 1000);

  // Fast-path watermark check & ETag generation: 1 compact scalar query skips 6+ table queries on idle polls
  let etag = null;
  if (!channelFilterParam) {
    const watermark = await chatDb.prepare(`
      SELECT
        (SELECT COALESCE(MAX(id), 0) FROM messages) as max_msg_id,
        (SELECT COALESCE(MAX(id), 0) FROM sync_events) as max_event_id,
        (SELECT COALESCE(MAX(id), 0) FROM rtc_signals
          WHERE recipient_user_id = ? AND created_at > ? AND id > ?
            AND sender_user_id NOT IN (
              SELECT blocked_id FROM user_blocks WHERE blocker_id = ?
              UNION
              SELECT blocker_id FROM user_blocks WHERE blocked_id = ?
            )
        ) as max_sig_id,
        (SELECT COUNT(*) FROM voice_participants WHERE heartbeat_at > ?) as voice_count,
        (SELECT COALESCE(MAX(heartbeat_at), 0) FROM voice_participants WHERE heartbeat_at > ?) as max_voice_hb
    `).bind(user.id, nowSec - 60, sinceSignalId, user.id, user.id, nowSec - VOICE_TTL_SEC, nowSec - VOICE_TTL_SEC).first();

    const maxMsgId = Number((watermark && watermark.max_msg_id) || 0);
    const maxEvtId = Number((watermark && watermark.max_event_id) || 0);
    const maxSigId = Number((watermark && watermark.max_sig_id) || 0);
    const voiceCount = Number((watermark && watermark.voice_count) || 0);
    const maxVoiceHb = Number((watermark && watermark.max_voice_hb) || 0);

    etag = `W/"sync-${maxMsgId}-${maxEvtId}-${maxSigId}-${voiceCount}-${maxVoiceHb}"`;
    c.header('ETag', etag);
    c.header('Cache-Control', 'no-cache');

    const ifNoneMatch = c.req.header('If-None-Match');
    if (
      ifNoneMatch === etag &&
      maxMsgId <= sinceMsgId &&
      maxEvtId <= sinceEventId &&
      maxSigId <= 0
    ) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'no-cache'
        }
      });
    }

    if (
      maxMsgId <= sinceMsgId &&
      maxEvtId <= sinceEventId &&
      maxSigId <= 0 &&
      voiceCount === 0
    ) {
      return c.json({
        messages: [],
        events: [],
        rtc_signals: [],
        voice_participants: [],
        latest_msg_id: sinceMsgId,
        latest_event_id: sinceEventId
      });
    }
  }

  const accessibleChannels = await getAccessibleChannels(chatDb, user);
  let targetChannelIds = accessibleChannels.map((ch) => ch.id);

  if (channelFilterParam) {
    const resolved = await resolveChannel(chatDb, channelFilterParam);
    if (resolved && targetChannelIds.includes(resolved.id)) {
      targetChannelIds = [resolved.id];
    } else {
      targetChannelIds = [];
    }
  }

  let messages = [];
  let events = [];

  if (targetChannelIds.length > 0) {
    const rawMsgs = [];
    const rawEvents = [];
    for (const chChunk of chunkArray(targetChannelIds, 80)) {
      const placeholders = chChunk.map(() => '?').join(',');
      const { results: msgChunk } = await chatDb.prepare(
        `SELECT * FROM messages
         WHERE id > ? AND channel_id IN (${placeholders}) AND deleted_at IS NULL
           AND author_id NOT IN (SELECT user_id FROM clubhouse_opted_out)
         ORDER BY id ASC
         LIMIT 200`
      ).bind(sinceMsgId, ...chChunk).all();
      if (msgChunk && msgChunk.length) rawMsgs.push(...msgChunk);

      const { results: evtChunk } = await chatDb.prepare(
        `SELECT * FROM sync_events
         WHERE id > ? AND (channel_id = 0 OR channel_id IN (${placeholders}))
         ORDER BY id ASC
         LIMIT 200`
      ).bind(sinceEventId, ...chChunk).all();
      if (evtChunk && evtChunk.length) rawEvents.push(...evtChunk);
    }

    rawMsgs.sort((a, b) => Number(a.id) - Number(b.id));
    rawEvents.sort((a, b) => Number(a.id) - Number(b.id));
    const uniqueEvents = Array.from(new Map(rawEvents.map((e) => [e.id, e])).values()).slice(0, 200);
    messages = await hydrateMessages(chatDb, rawMsgs.slice(0, 200));
    events = uniqueEvents;
  }

  // Throttle background TTL pruning writes to at most once every 60s and only when expired rows exist
  if (nowSec - lastSyncPruneSec >= 60) {
    lastSyncPruneSec = nowSec;
    try {
      const staleSig = await chatDb.prepare('SELECT 1 FROM rtc_signals WHERE created_at <= ? LIMIT 1').bind(nowSec - 60).first();
      if (staleSig) {
        await chatDb.prepare('DELETE FROM rtc_signals WHERE created_at <= ?').bind(nowSec - 60).run();
      }
      const staleVp = await chatDb.prepare('SELECT 1 FROM voice_participants WHERE heartbeat_at <= ? LIMIT 1').bind(nowSec - VOICE_TTL_SEC).first();
      if (staleVp) {
        await chatDb.prepare('DELETE FROM voice_participants WHERE heartbeat_at <= ?').bind(nowSec - VOICE_TTL_SEC).run();
      }
      await pruneEphemeralChatRows(chatDb);
    } catch (e) {
      /* best-effort periodic TTL prune */
    }
  }

  const { results: rawSignals } = await chatDb.prepare(
    `SELECT * FROM rtc_signals
     WHERE recipient_user_id = ? AND created_at > ? AND id > ?
       AND sender_user_id NOT IN (
         SELECT blocked_id FROM user_blocks WHERE blocker_id = ?
         UNION
         SELECT blocker_id FROM user_blocks WHERE blocked_id = ?
       )
     ORDER BY id DESC
     LIMIT 100`
  ).bind(user.id, nowSec - 60, sinceSignalId, user.id, user.id).all();

  const rtc_signals = (rawSignals || []).slice().reverse();

  const { results: rawVoice } = await chatDb.prepare(
    'SELECT * FROM voice_participants WHERE heartbeat_at > ? AND user_id NOT IN (SELECT user_id FROM clubhouse_opted_out) ORDER BY heartbeat_at DESC'
  ).bind(nowSec - VOICE_TTL_SEC).all();

  const accessibleSet = new Set(accessibleChannels.map((ch) => ch.id));
  const voice_participants = (rawVoice || []).filter((vp) => accessibleSet.has(vp.channel_id));
  const blocked_user_ids = await getBlockedUserIds(chatDb, user.id);

  const latest_msg_id = messages.length > 0 ? messages[messages.length - 1].id : sinceMsgId;
  const latest_event_id = events.length > 0 ? events[events.length - 1].id : sinceEventId;

  if (!etag) {
    etag = `W/"sync-${channelFilterParam || 'all'}-${latest_msg_id}-${latest_event_id}-${rtc_signals.length}-${voice_participants.length}"`;
    c.header('ETag', etag);
  }
  c.header('Cache-Control', 'no-cache');

  return c.json({
    messages,
    events,
    rtc_signals,
    voice_participants,
    blocked_user_ids,
    latest_msg_id,
    latest_event_id
  });
});
