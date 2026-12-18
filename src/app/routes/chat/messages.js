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
 * Clubhouse Messages, Read Watermarks, Reactions & Message Hiding Routes
 * - GET /channels/:id/messages, POST /channels/:id/read, POST /channels/:id/messages
 * - PATCH /messages/:id, DELETE /messages/:id, POST /messages/:id/reactions
 * - POST|PATCH /messages/:id/hide, POST /messages/:id/unhide
 */

import { Hono } from 'hono';
import {
  requireAuth,
  requireModerator,
  rejectIfChatMuted,
  rejectIfClubhouseOptedOut,
  checkRateLimit,
  normalizeMemberRole
} from '../../security.js';
import { logEvent } from '../../errors.js';
import { schedulePush, dispatchMessagePush, dispatchReactionPush, dispatchModerationPush } from '../../push-sender.js';
import {
  abbreviateMemberNames,
  resolveChannel,
  isPrivateEncryptedBoard,
  isPublicGuestChannel,
  canUserAccessChannel,
  hydrateMessages,
  rejectIfDmPeerBlocked
} from './helpers.js';

export const chatMessagesRouter = /** @type {AppHono} */ (new Hono());

async function formatMessagesResponse(c, user, chatDb, rows, channel) {
  const hydrated = await hydrateMessages(chatDb, rows || []);
  if (user) {
    return c.json({ messages: hydrated, channel });
  }
  const abbr = abbreviateMemberNames(hydrated.map((m) => ({ user_id: m.author_id, name: m.author_name })));
  const sanitized = hydrated.map((m, idx) => ({
    ...m,
    author_name: abbr[idx] || m.author_name,
    reactions: (m.reactions || []).map((r) => ({ ...r, user_name: '' }))
  }));
  return c.json({ messages: sanitized, channel });
}

chatMessagesRouter.get('/channels/:id/messages', async (c) => {
  const user = c.get('user');
  const chatDb = c.env && c.env.CHAT_DB;
  if (!chatDb) return c.json({ error: 'Chat database unavailable.' }, 500);

  const channel = await resolveChannel(chatDb, c.req.param('id'));
  if (!user) {
    if (!channel || !isPublicGuestChannel(channel)) {
      return c.json({ error: 'Authentication required. Please sign in.' }, 401);
    }
  } else {
    if (!channel) {
      return c.json({ error: 'Channel not found.' }, 404);
    }
    if (!isPublicGuestChannel(channel)) {
      const optResp = rejectIfClubhouseOptedOut(c, user);
      if (optResp) return optResp;
    }
    if (!(await canUserAccessChannel(chatDb, user, channel, 'read'))) {
      return c.json({ error: 'Access denied: insufficient permissions to read this channel.' }, 403);
    }
  }

  const beforeIdParam = c.req.query('before_id');
  const parentIdParam = c.req.query('parent_message_id') || c.req.query('parent_id');
  const rawLimit = parseInt(c.req.query('limit') || '50', 10);
  const limit = isNaN(rawLimit) ? 50 : Math.min(200, Math.max(1, rawLimit));

  if (beforeIdParam !== undefined && beforeIdParam !== '') {
    const beforeId = parseInt(beforeIdParam, 10);
    if (!isNaN(beforeId) && beforeId <= 0) {
      return c.json({ messages: [], channel });
    }
    if (!isNaN(beforeId) && beforeId > 0) {
      const { results: rows } = await chatDb.prepare(`
        SELECT * FROM (
          SELECT * FROM messages
          WHERE channel_id = ? AND id < ? AND deleted_at IS NULL
            AND author_id NOT IN (SELECT user_id FROM clubhouse_opted_out)
          ORDER BY id DESC
          LIMIT ?
        ) ORDER BY id ASC
      `).bind(channel.id, beforeId, limit).all();

      return formatMessagesResponse(c, user, chatDb, rows, channel);
    }
  }

  if (parentIdParam !== undefined && parentIdParam !== '') {
    const parentId = parseInt(parentIdParam, 10);
    if (isNaN(parentId) || parentId <= 0) {
      return c.json({ messages: [], channel });
    }
    const { results: rows } = await chatDb.prepare(`
      SELECT * FROM messages
      WHERE channel_id = ? AND (id = ? OR parent_message_id = ?) AND deleted_at IS NULL
        AND author_id NOT IN (SELECT user_id FROM clubhouse_opted_out)
      ORDER BY id ASC
      LIMIT ?
    `).bind(channel.id, parentId, parentId, limit).all();

    return formatMessagesResponse(c, user, chatDb, rows, channel);
  }

  const { results: rows } = await chatDb.prepare(`
    SELECT * FROM (
      SELECT * FROM messages
      WHERE channel_id = ? AND deleted_at IS NULL
        AND author_id NOT IN (SELECT user_id FROM clubhouse_opted_out)
      ORDER BY id DESC
      LIMIT ?
    ) ORDER BY id ASC
  `).bind(channel.id, limit).all();

  return formatMessagesResponse(c, user, chatDb, rows, channel);
});

chatMessagesRouter.post('/channels/:id/read', requireAuth, async (c) => {
  const user = c.get('user');
  const optResp = rejectIfClubhouseOptedOut(c, user);
  if (optResp) return optResp;
  const chatDb = c.env && c.env.CHAT_DB;
  if (!chatDb) return c.json({ error: 'Chat database unavailable.' }, 500);

  const channel = await resolveChannel(chatDb, c.req.param('id'));
  if (!channel) {
    return c.json({ error: 'Channel not found.' }, 404);
  }
  if (!(await canUserAccessChannel(chatDb, user, channel, 'read'))) {
    return c.json({ error: 'Access denied: insufficient permissions to read this channel.' }, 403);
  }

  const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
  let targetMsgId = parseInt(body.last_read_message_id || '0', 10);
  if (isNaN(targetMsgId) || targetMsgId <= 0) {
    const latestRow = await chatDb.prepare(
      'SELECT COALESCE(MAX(id), 0) as max_id FROM messages WHERE channel_id = ? AND deleted_at IS NULL'
    ).bind(channel.id).first();
    targetMsgId = Number((latestRow && latestRow.max_id) || 0);
  }

  if (targetMsgId > 0) {
    await chatDb.prepare(`
      INSERT INTO channel_members (channel_id, user_id, last_read_message_id)
      VALUES (?, ?, ?)
      ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read_message_id = MAX(last_read_message_id, ?)
    `).bind(channel.id, user.id, targetMsgId, targetMsgId).run();
  }

  return c.json({
    success: true,
    channel_id: channel.id,
    last_read_message_id: targetMsgId
  });
});

chatMessagesRouter.post('/channels/:id/messages', requireAuth, async (c) => {
  const user = c.get('user');
  const optResp = rejectIfClubhouseOptedOut(c, user);
  if (optResp) return optResp;
  const mutedResp = rejectIfChatMuted(c, user);
  if (mutedResp) return mutedResp;
  const chatDb = c.env && c.env.CHAT_DB;
  if (!chatDb) return c.json({ error: 'Chat database unavailable.' }, 500);

  const channel = await resolveChannel(chatDb, c.req.param('id'));
  if (!channel) {
    return c.json({ error: 'Channel not found.' }, 404);
  }

  if (!(await canUserAccessChannel(chatDb, user, channel, 'write'))) {
    return c.json({ error: 'Access denied: insufficient permissions to post in this channel.' }, 403);
  }
  const blockResp = await rejectIfDmPeerBlocked(c, chatDb, channel, user.id);
  if (blockResp) return blockResp;

  const msgRate = await checkRateLimit(chatDb, `chat_msgs:${user.id}`, 30, 60, c.env, {
    table: 'chat_rate_limits',
    failClosed: true,
    enforceInTest: true
  });
  if (!msgRate.allowed) {
    c.header('Retry-After', String(msgRate.retryAfter || 60));
    return c.json({
      error: 'Too many messages (rate limit exceeded: max 30 messages per 60 seconds). Please slow down.'
    }, 429);
  }

  const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content && (!Array.isArray(body.attachment_ids) || body.attachment_ids.length === 0)) {
    return c.json({ error: 'Message content or attachment is required.' }, 400);
  }
  if (content.length > 16384) {
    return c.json({ error: 'Message exceeds maximum length of 16,384 characters.' }, 400);
  }

  const parentMessageId = body.parent_message_id ? parseInt(body.parent_message_id, 10) : null;
  if (parentMessageId) {
    const parentMsg = await chatDb.prepare(
      'SELECT id, channel_id FROM messages WHERE id = ? AND deleted_at IS NULL'
    ).bind(parentMessageId).first();
    if (!parentMsg || parentMsg.channel_id !== channel.id) {
      return c.json({ error: 'Parent message not found in this channel.' }, 404);
    }
  }

  const rawIv = body.iv !== undefined ? body.iv : body.encryption_iv;
  const iv = rawIv ? String(rawIv).trim() : null;
  if (iv && iv.length > 128) {
    return c.json({ error: 'encryption_iv exceeds maximum allowed size (128 chars).' }, 400);
  }
  const requiresE2eeChannel = channel.channel_type === 'dm' || channel.channel_type === 'group_dm' || isPrivateEncryptedBoard(channel);
  if (requiresE2eeChannel && !iv) {
    return c.json({ error: 'Direct messages and private boards must be end-to-end encrypted (missing encryption_iv).' }, 400);
  }
  const keyEpoch = body.key_epoch !== undefined ? parseInt(body.key_epoch, 10) : 1;
  if (isNaN(keyEpoch) || keyEpoch < 1) {
    return c.json({ error: 'Invalid key_epoch.' }, 400);
  }
  if (requiresE2eeChannel) {
    const maxEpRow = await chatDb.prepare(
      'SELECT MAX(key_epoch) as max_epoch FROM channel_key_shares WHERE channel_id = ?'
    ).bind(channel.id).first();
    const currentMaxEpoch = (maxEpRow && maxEpRow.max_epoch) ? Number(maxEpRow.max_epoch) : 0;
    if (currentMaxEpoch > 0 && keyEpoch < currentMaxEpoch) {
      return c.json({
        error: `Message must be encrypted with the latest channel key epoch (${currentMaxEpoch}).`,
        code: 'STALE_KEY_EPOCH'
      }, 409);
    }
    if ((currentMaxEpoch > 0 && keyEpoch > currentMaxEpoch) || (currentMaxEpoch === 0 && keyEpoch > 1)) {
      return c.json({
        error: `Invalid key_epoch: channel key epoch ${keyEpoch} does not exist.`,
        code: 'UNKNOWN_KEY_EPOCH'
      }, 400);
    }
  }
  if (body.is_system !== undefined || body.audit_type !== undefined) {
    return c.json({ error: 'System and audit message flags are reserved for server-generated notices.' }, 400);
  }
  const requestedType = String(body.message_type || 'text').trim().toLowerCase();
  if (requestedType === 'system' || requestedType === 'audit' || requestedType === 'key_rotated') {
    return c.json({ error: 'System and audit message types cannot be submitted by clients.' }, 403);
  }
  const allowedMessageTypes = new Set(['text', 'poll', 'image', 'video', 'file']);
  const messageType = allowedMessageTypes.has(requestedType) ? requestedType : 'text';
  let metadataJson = null;
  if (body.metadata_json !== undefined && body.metadata_json !== null) {
    let parsedMeta;
    if (typeof body.metadata_json === 'string') {
      if (body.metadata_json.length > 4096) {
        return c.json({ error: 'metadata_json exceeds maximum allowed size (4 KB).' }, 400);
      }
      try {
        parsedMeta = JSON.parse(body.metadata_json);
      } catch (e) {
        return c.json({ error: 'Invalid metadata_json format.' }, 400);
      }
    } else if (typeof body.metadata_json === 'object') {
      parsedMeta = body.metadata_json;
    } else {
      return c.json({ error: 'Invalid metadata_json format.' }, 400);
    }
    if (
      parsedMeta &&
      typeof parsedMeta === 'object' &&
      (parsedMeta.audit_type !== undefined || parsedMeta.is_system !== undefined || parsedMeta.key_rotated !== undefined)
    ) {
      return c.json({ error: 'Reserved system/audit metadata fields are not allowed.' }, 400);
    }
    metadataJson = JSON.stringify(parsedMeta);
    if (metadataJson.length > 4096) {
      return c.json({ error: 'metadata_json exceeds maximum allowed size (4 KB).' }, 400);
    }
  }

  const authorRole = normalizeMemberRole(user.role);
  const authorBadges = JSON.stringify({
    machine: Boolean(user.machineBadge),
    machineBadge: Boolean(user.machineBadge),
    field: Boolean(user.fieldBadge),
    fieldBadge: Boolean(user.fieldBadge),
    playingSunday: Boolean(user.playingSunday),
    facilitator: Boolean(user.isGameFacilitator),
    isGameFacilitator: Boolean(user.isGameFacilitator),
    role: authorRole
  });

  const insRes = await chatDb.prepare(`
    INSERT INTO messages (
      channel_id, parent_message_id, author_id, author_name, author_role,
      author_badges, content, iv, key_epoch, message_type, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    channel.id,
    parentMessageId,
    user.id,
    user.name,
    authorRole,
    authorBadges,
    content || '[media]',
    iv,
    keyEpoch,
    messageType,
    metadataJson
  ).run();

  const newMsgId = insRes.meta.last_row_id;

  if (parentMessageId) {
    await chatDb.prepare(
      'UPDATE messages SET reply_count = reply_count + 1 WHERE id = ?'
    ).bind(parentMessageId).run();
  }

  if (Array.isArray(body.attachment_ids) && body.attachment_ids.length > 0) {
    const attIds = body.attachment_ids.slice(0, 20).map((attId) => String(attId));
    await chatDb.batch(attIds.map((attId) =>
      chatDb.prepare(
        'UPDATE chat_attachments SET message_id = ? WHERE id = ? AND uploader_id = ? AND channel_id = ? AND message_id IS NULL'
      ).bind(newMsgId, attId, user.id, channel.id)
    ));
  }

  try {
    await chatDb.prepare(`
      INSERT INTO channel_members (channel_id, user_id, last_read_message_id)
      VALUES (?, ?, ?)
      ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read_message_id = MAX(last_read_message_id, ?)
    `).bind(channel.id, user.id, newMsgId, newMsgId).run();
  } catch (e) {
    logEvent('warn', 'chat_read_watermark_update_failed', { channelId: channel.id, err: e });
  }

  if (channel.channel_type === 'dm' || channel.channel_type === 'group_dm') {
    try {
      const hiddenRow = await chatDb.prepare(`
        SELECT 1 FROM channel_members cm
        WHERE cm.channel_id = ?
          AND COALESCE(cm.hidden, 0) = 1
          AND cm.user_id NOT IN (SELECT muter_user_id FROM user_mutes WHERE muted_user_id = ?)
          AND cm.user_id NOT IN (SELECT blocker_id FROM user_blocks WHERE blocked_id = ?)
        LIMIT 1
      `).bind(channel.id, user.id, user.id).first();
      if (hiddenRow) {
        await chatDb.prepare(`
          UPDATE channel_members
          SET hidden = 0
          WHERE channel_id = ?
            AND COALESCE(hidden, 0) = 1
            AND user_id NOT IN (SELECT muter_user_id FROM user_mutes WHERE muted_user_id = ?)
            AND user_id NOT IN (SELECT blocker_id FROM user_blocks WHERE blocked_id = ?)
        `).bind(channel.id, user.id, user.id).run();
        const { results: dmMemRows } = await chatDb.prepare(
          'SELECT user_id FROM channel_members WHERE channel_id = ? AND COALESCE(hidden, 0) = 0'
        ).bind(channel.id).all();
        const memberIds = Array.from(new Set([
          ...(dmMemRows || []).map((r) => r.user_id),
          user.id
        ]));
        await chatDb.prepare(`
          INSERT INTO sync_events (channel_id, event_type, target_id, payload_json, created_at)
          VALUES (?, 'channel_create', ?, ?, ?)
        `).bind(
          channel.id,
          channel.id,
          JSON.stringify({ ...channel, member_ids: memberIds }),
          Math.floor(Date.now() / 1000)
        ).run();
      }
    } catch (e) {
      logEvent('warn', 'chat_dm_reopen_sync_failed', { channelId: channel.id, err: e });
    }
  }

  const createdRow = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(newMsgId).first();
  const [hydrated] = await hydrateMessages(chatDb, [createdRow]);

  const mentionIds = Array.isArray(body.mention_user_ids)
    ? body.mention_user_ids.map((n) => parseInt(n, 10)).filter((n) => Number.isInteger(n) && n > 0).slice(0, 20)
    : [];
  schedulePush(c, () => dispatchMessagePush(c.env, {
    channel,
    message: createdRow,
    author: user,
    mentionIds,
    mentionEveryone: body.mention_everyone === true
  }));

  return c.json({
    ...hydrated,
    success: true,
    message: hydrated
  }, 201);
});

chatMessagesRouter.patch('/messages/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const optResp = rejectIfClubhouseOptedOut(c, user);
  if (optResp) return optResp;
  const mutedResp = rejectIfChatMuted(c, user);
  if (mutedResp) return mutedResp;
  const chatDb = c.env && c.env.CHAT_DB;
  if (!chatDb) return c.json({ error: 'Chat database unavailable.' }, 500);

  const msgId = parseInt(c.req.param('id'), 10);
  if (!msgId || isNaN(msgId)) {
    return c.json({ error: 'Invalid message ID.' }, 400);
  }

  const existing = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(msgId).first();
  if (!existing || existing.deleted_at) {
    return c.json({ error: 'Message not found.' }, 404);
  }
  if (existing.hidden_at) {
    return c.json({ error: 'Moderated/hidden messages cannot be edited.' }, 403);
  }
  if (existing.message_type === 'system') {
    return c.json({ error: 'System audit notices cannot be edited.' }, 403);
  }

  const msgChannel = await resolveChannel(chatDb, String(existing.channel_id || ''));
  if (!msgChannel || !(await canUserAccessChannel(chatDb, user, msgChannel, 'write'))) {
    return c.json({ error: 'Access denied: insufficient permissions to edit messages in this board.' }, 403);
  }
  const blockResp = await rejectIfDmPeerBlocked(c, chatDb, msgChannel, user.id);
  if (blockResp) return blockResp;

  const isDmMsg = Boolean(msgChannel && (msgChannel.channel_type === 'dm' || msgChannel.channel_type === 'group_dm'));
  const isPrivateMsg = isPrivateEncryptedBoard(msgChannel);

  if (existing.author_id !== user.id) {
    return c.json({ error: 'Access denied: only the message author can edit this message.' }, 403);
  }

  const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
  const newContent = typeof body.content === 'string' ? body.content.trim() : '';
  if (!newContent) {
    return c.json({ error: 'Updated content is required.' }, 400);
  }
  if (newContent.length > 16384) {
    return c.json({ error: 'Updated message content exceeds maximum length (16 KB).' }, 400);
  }

  const rawEditIvInput = body.iv !== undefined ? body.iv : body.encryption_iv;
  const rawEditIv = (rawEditIvInput !== undefined && rawEditIvInput !== null) ? String(rawEditIvInput).trim() : rawEditIvInput;
  if ((isDmMsg || isPrivateMsg) && !rawEditIv) {
    return c.json({ error: 'Direct message and private board edits must remain end-to-end encrypted (missing encryption_iv).' }, 400);
  }
  if (rawEditIv && String(rawEditIv).length > 128) {
    return c.json({ error: 'encryption_iv exceeds maximum allowed size (128 chars).' }, 400);
  }
  const newIv = rawEditIv !== undefined ? rawEditIv : existing.iv;
  const editKeyEpoch = body.key_epoch !== undefined ? parseInt(body.key_epoch, 10) : Number(existing.key_epoch || 1);
  if (isNaN(editKeyEpoch) || editKeyEpoch < 1) {
    return c.json({ error: 'Invalid key_epoch.' }, 400);
  }
  if (isDmMsg || isPrivateMsg) {
    const maxEpRow = await chatDb.prepare(
      'SELECT MAX(key_epoch) as max_epoch FROM channel_key_shares WHERE channel_id = ?'
    ).bind(existing.channel_id).first();
    const currentMaxEpoch = (maxEpRow && maxEpRow.max_epoch) ? Number(maxEpRow.max_epoch) : 0;
    if (currentMaxEpoch > 0 && editKeyEpoch < currentMaxEpoch) {
      return c.json({ error: `Message edit must use the latest channel key epoch (${currentMaxEpoch}).`, code: 'STALE_KEY_EPOCH' }, 409);
    }
    if ((currentMaxEpoch > 0 && editKeyEpoch > currentMaxEpoch) || (currentMaxEpoch === 0 && editKeyEpoch > 1)) {
      return c.json({ error: `Invalid key_epoch: channel key epoch ${editKeyEpoch} does not exist.`, code: 'UNKNOWN_KEY_EPOCH' }, 400);
    }
  }
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);

  await chatDb.prepare(
    'UPDATE messages SET content = ?, iv = ?, key_epoch = ?, edited_at = ? WHERE id = ?'
  ).bind(newContent, newIv, editKeyEpoch, nowIso, msgId).run();

  await chatDb.prepare(`
    INSERT INTO sync_events (channel_id, event_type, target_id, payload_json, created_at)
    VALUES (?, 'message_edit', ?, ?, ?)
  `).bind(
    existing.channel_id,
    msgId,
    JSON.stringify({ id: msgId, content: newContent, iv: newIv, encryption_iv: newIv, key_epoch: editKeyEpoch, edited_at: nowIso }),
    nowSec
  ).run();

  const updated = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(msgId).first();
  const [sanitizedUpdated] = await hydrateMessages(chatDb, [updated]);
  return c.json({
    success: true,
    id: msgId,
    content: newContent,
    edited_at: nowIso,
    message: sanitizedUpdated
  });
});

chatMessagesRouter.delete('/messages/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const optResp = rejectIfClubhouseOptedOut(c, user);
  if (optResp) return optResp;
  const chatDb = c.env && c.env.CHAT_DB;
  if (!chatDb) return c.json({ error: 'Chat database unavailable.' }, 500);

  const msgId = parseInt(c.req.param('id'), 10);
  if (!msgId || isNaN(msgId)) {
    return c.json({ error: 'Invalid message ID.' }, 400);
  }

  const existing = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(msgId).first();
  if (!existing || existing.deleted_at) {
    return c.json({ error: 'Message not found.' }, 404);
  }

  const msgChannel = await resolveChannel(chatDb, String(existing.channel_id || ''));
  if (!msgChannel || !(await canUserAccessChannel(chatDb, user, msgChannel, 'read'))) {
    return c.json({ error: 'Access denied: insufficient permissions to moderate this board.' }, 403);
  }

  if (existing.author_id !== user.id) {
    const mutedResp = rejectIfChatMuted(c, user);
    if (mutedResp) return mutedResp;
    const isDmMsg = msgChannel.channel_type === 'dm' || msgChannel.channel_type === 'group_dm';
    const isAdminOnlyBoard = msgChannel.min_role_write === 'admin';
    const targetIsAdminAuthor = existing.author_role === 'admin';
    if (!user.isAdmin && !user.isModerator && !user.canModerateChat) {
      return c.json({ error: 'Access denied: insufficient permissions to delete this message.' }, 403);
    }
    if (!user.isAdmin && (isDmMsg || isAdminOnlyBoard || targetIsAdminAuthor)) {
      return c.json({ error: 'Access denied: only administrators may delete messages in DMs, admin boards, or admin announcements.' }, 403);
    }
  }

  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);

  await chatDb.prepare(
    "UPDATE messages SET deleted_at = ?, content = '[deleted]' WHERE id = ?"
  ).bind(nowIso, msgId).run();

  if (existing.parent_message_id) {
    await chatDb.prepare(
      'UPDATE messages SET reply_count = MAX(0, reply_count - 1) WHERE id = ?'
    ).bind(existing.parent_message_id).run();
  }

  await chatDb.prepare(`
    INSERT INTO sync_events (channel_id, event_type, target_id, payload_json, created_at)
    VALUES (?, 'message_delete', ?, ?, ?)
  `).bind(
    existing.channel_id,
    msgId,
    JSON.stringify({ id: msgId, deleted_at: nowIso }),
    nowSec
  ).run();

  return c.json({
    success: true,
    id: msgId,
    deleted_at: nowIso
  });
});

chatMessagesRouter.post('/messages/:id/reactions', requireAuth, async (c) => {
  const user = c.get('user');
  const optResp = rejectIfClubhouseOptedOut(c, user);
  if (optResp) return optResp;
  const mutedResp = rejectIfChatMuted(c, user);
  if (mutedResp) return mutedResp;
  const chatDb = c.env && c.env.CHAT_DB;
  if (!chatDb) return c.json({ error: 'Chat database unavailable.' }, 500);

  const msgId = parseInt(c.req.param('id'), 10);
  if (!msgId || isNaN(msgId)) {
    return c.json({ error: 'Invalid message ID.' }, 400);
  }

  const existingMsg = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(msgId).first();
  if (!existingMsg || existingMsg.deleted_at) {
    return c.json({ error: 'Message not found.' }, 404);
  }

  const channel = await resolveChannel(chatDb, String(existingMsg.channel_id || ''));
  if (!channel || !(await canUserAccessChannel(chatDb, user, channel, 'read'))) {
    return c.json({ error: 'Access denied.' }, 403);
  }
  const blockResp = await rejectIfDmPeerBlocked(c, chatDb, channel, user.id);
  if (blockResp) return blockResp;

  const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
  const emoji = typeof body.emoji === 'string' ? body.emoji.trim() : '';
  if (!emoji || emoji.length > 16) {
    return c.json({ error: 'Valid emoji is required.' }, 400);
  }

  const rxRate = await checkRateLimit(chatDb, `chat_rx:${user.id}`, 60, 60, c.env, {
    table: 'chat_rate_limits',
    failClosed: false,
    enforceInTest: true
  });
  if (!rxRate.allowed) {
    return c.json({ error: 'Too many reaction updates. Please wait a moment.' }, 429);
  }
  const nowSec = Math.floor(Date.now() / 1000);

  const existingRx = await chatDb.prepare(
    'SELECT id FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?'
  ).bind(msgId, user.id, emoji).first();

  if (!existingRx) {
    const emojiExistsOnMsg = await chatDb.prepare(
      'SELECT 1 FROM message_reactions WHERE message_id = ? AND emoji = ? LIMIT 1'
    ).bind(msgId, emoji).first();
    if (!emojiExistsOnMsg) {
      const cntRow = await chatDb.prepare(
        'SELECT COUNT(DISTINCT emoji) as cnt FROM message_reactions WHERE message_id = ?'
      ).bind(msgId).first();
      if (cntRow && Number(cntRow.cnt) >= 20) {
        return c.json({ error: 'Maximum number of distinct emoji reactions reached for this message.' }, 400);
      }
    }
  }

  if (existingRx) {
    await chatDb.prepare('DELETE FROM message_reactions WHERE id = ?').bind(existingRx.id).run();
    await chatDb.prepare(`
      INSERT INTO sync_events (channel_id, event_type, target_id, payload_json, created_at)
      VALUES (?, 'reaction_remove', ?, ?, ?)
    `).bind(
      existingMsg.channel_id,
      msgId,
      JSON.stringify({ message_id: msgId, user_id: user.id, user_name: user.name, emoji }),
      nowSec
    ).run();
  } else {
    await chatDb.prepare(`
      INSERT INTO message_reactions (message_id, channel_id, user_id, user_name, emoji)
      VALUES (?, ?, ?, ?, ?)
    `).bind(msgId, existingMsg.channel_id, user.id, user.name, emoji).run();

    await chatDb.prepare(`
      INSERT INTO sync_events (channel_id, event_type, target_id, payload_json, created_at)
      VALUES (?, 'reaction_add', ?, ?, ?)
    `).bind(
      existingMsg.channel_id,
      msgId,
      JSON.stringify({ message_id: msgId, user_id: user.id, user_name: user.name, emoji }),
      nowSec
    ).run();
  }

  if (!existingRx) {
    schedulePush(c, () => dispatchReactionPush(c.env, { channel, message: existingMsg, actor: user, emoji }));
  }

  const { results: updatedReactions } = await chatDb.prepare(
    'SELECT * FROM message_reactions WHERE message_id = ? AND user_id NOT IN (SELECT user_id FROM clubhouse_opted_out) ORDER BY id ASC'
  ).bind(msgId).all();

  return c.json({
    success: true,
    action: existingRx ? 'removed' : 'added',
    message_id: msgId,
    emoji,
    reactions: updatedReactions || []
  });
});

async function hideMessageHandler(c) {
  const user = c.get('user');
  const optResp = rejectIfClubhouseOptedOut(c, user);
  if (optResp) return optResp;
  const mutedResp = rejectIfChatMuted(c, user);
  if (mutedResp) return mutedResp;
  const chatDb = c.env && c.env.CHAT_DB;
  if (!chatDb) return c.json({ error: 'Chat database unavailable.' }, 500);

  const msgId = parseInt(c.req.param('id'), 10);
  if (!msgId || isNaN(msgId)) {
    return c.json({ error: 'Invalid message ID.' }, 400);
  }

  const existing = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(msgId).first();
  if (!existing || existing.deleted_at) {
    return c.json({ error: 'Message not found.' }, 404);
  }

  const msgChannel = await resolveChannel(chatDb, String(existing.channel_id || ''));
  if (!msgChannel || !(await canUserAccessChannel(chatDb, user, msgChannel, 'read'))) {
    return c.json({ error: 'Access denied: insufficient permissions to moderate this board.' }, 403);
  }
  if (!user.isAdmin) {
    if (existing.author_role === 'admin' || msgChannel.min_role_write === 'admin') {
      return c.json({ error: 'Access denied: only administrators may hide administrator messages or admin-board notices.' }, 403);
    }
    const isDmMsg = msgChannel.channel_type === 'dm' || msgChannel.channel_type === 'group_dm';
    if (isDmMsg) {
      const openReport = await chatDb.prepare(
        "SELECT 1 FROM chat_reports WHERE target_message_id = ? AND status = 'open' LIMIT 1"
      ).bind(msgId).first();
      if (!openReport) {
        return c.json({ error: 'Access denied: DM messages can only be hidden by an administrator or pursuant to an open report.' }, 403);
      }
    }
  }

  const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 300) {
    return c.json({ error: 'A stated reason (3–300 characters) is required to hide a message.' }, 400);
  }

  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);

  await chatDb.prepare(`
    UPDATE messages
    SET original_content = COALESCE(original_content, content),
        original_iv = COALESCE(original_iv, iv),
        content = '[Message hidden by moderator]',
        iv = NULL,
        hidden_at = COALESCE(hidden_at, ?),
        hidden_by = ?,
        hidden_by_name = ?,
        hidden_reason = ?
    WHERE id = ?
  `).bind(nowIso, user.id, user.name, reason, msgId).run();
  schedulePush(c, () => dispatchModerationPush(c.env, { kind: 'hidden', actorId: user.id, targetUserId: existing.author_id }));

  await chatDb.prepare(`
    INSERT INTO sync_events (channel_id, event_type, target_id, payload_json, created_at)
    VALUES (?, 'message_hide', ?, ?, ?)
  `).bind(
    existing.channel_id,
    msgId,
    JSON.stringify({
      id: msgId,
      hidden_at: nowIso,
      hidden_by: user.id,
      hidden_by_name: user.name,
      hidden_reason: reason
    }),
    nowSec
  ).run();

  const updated = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(msgId).first();
  const [hydrated] = await hydrateMessages(chatDb, [updated]);

  return c.json({
    success: true,
    id: msgId,
    hidden_reason: reason,
    hidden_at: updated.hidden_at,
    message: hydrated
  });
}

chatMessagesRouter.post('/messages/:id/hide', requireModerator, hideMessageHandler);
chatMessagesRouter.patch('/messages/:id/hide', requireModerator, hideMessageHandler);

chatMessagesRouter.post('/messages/:id/unhide', requireModerator, async (c) => {
  const user = c.get('user');
  const optResp = rejectIfClubhouseOptedOut(c, user);
  if (optResp) return optResp;
  const mutedResp = rejectIfChatMuted(c, user);
  if (mutedResp) return mutedResp;
  const chatDb = c.env && c.env.CHAT_DB;
  if (!chatDb) return c.json({ error: 'Chat database unavailable.' }, 500);

  const msgId = parseInt(c.req.param('id'), 10);
  if (!msgId || isNaN(msgId)) {
    return c.json({ error: 'Invalid message ID.' }, 400);
  }

  const existing = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(msgId).first();
  if (!existing || existing.deleted_at) {
    return c.json({ error: 'Message not found.' }, 404);
  }

  const msgChannel = await resolveChannel(chatDb, String(existing.channel_id || ''));
  if (!msgChannel || !(await canUserAccessChannel(chatDb, user, msgChannel, 'read'))) {
    return c.json({ error: 'Access denied: insufficient permissions to moderate this board.' }, 403);
  }
  if (!user.isAdmin) {
    if (existing.author_role === 'admin' || msgChannel.min_role_write === 'admin') {
      return c.json({ error: 'Access denied: only administrators may unhide administrator messages or admin-board notices.' }, 403);
    }
    const isDmMsg = msgChannel.channel_type === 'dm' || msgChannel.channel_type === 'group_dm';
    if (isDmMsg) {
      const openReport = await chatDb.prepare(
        "SELECT 1 FROM chat_reports WHERE target_message_id = ? LIMIT 1"
      ).bind(msgId).first();
      if (!openReport) {
        return c.json({ error: 'Access denied: DM messages can only be moderated by an administrator or pursuant to a report.' }, 403);
      }
    }
  }
  if (!existing.hidden_at) {
    return c.json({ error: 'Message is not hidden.' }, 400);
  }

  const restoredContent = existing.original_content || existing.content;
  const restoredIv = existing.original_iv || null;
  const nowSec = Math.floor(Date.now() / 1000);

  await chatDb.prepare(`
    UPDATE messages
    SET content = ?,
        iv = ?,
        hidden_at = NULL,
        hidden_by = NULL,
        hidden_by_name = NULL,
        hidden_reason = NULL,
        original_content = NULL,
        original_iv = NULL
    WHERE id = ?
  `).bind(restoredContent, restoredIv, msgId).run();

  const updated = await chatDb.prepare('SELECT * FROM messages WHERE id = ?').bind(msgId).first();
  const [hydrated] = await hydrateMessages(chatDb, [updated]);

  await chatDb.prepare(`
    INSERT INTO sync_events (channel_id, event_type, target_id, payload_json, created_at)
    VALUES (?, 'message_unhide', ?, ?, ?)
  `).bind(
    existing.channel_id,
    msgId,
    JSON.stringify({ id: msgId, message: hydrated }),
    nowSec
  ).run();

  return c.json({ success: true, id: msgId, message: hydrated });
});
