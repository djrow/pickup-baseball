// @ts-check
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
 * @fileoverview Pickup Baseball Clubhouse — Message Stream, Reactions, Encrypted Attachments, Threads, Composer & GIF Picker (`clubhouse/messages.js`).
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 *
 * TABLE OF CONTENTS:
 * 1. Message Text & GIF Token Rendering, Author Badges & Reaction Grouping
 * 2. Encrypted Attachment Rendering & Blob Hydration
 * 3. Peer Block Message Collapsing & Message Card Builder (`buildMessageCardHtml`)
 * 4. Stream Delegation & Incremental Stream Rendering (`renderMessageStream`)
 * 5. Thread Drawer & Replies (`openThreadDrawer`, `loadThreadReplies`)
 * 6. File Upload Pipeline, GIF Picker & Drive Import (`handleFileUpload`, `openGifPicker`, `handleImportGifUrl`)
 * 7. Composer & GIF Picker DOM Event Wiring
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;

  var Store = root.ClubhouseStore = root.ClubhouseStore || /** @type {any} */ ({ state: {} });
  /** @type {any} */
  var UI = Store._ui = Store._ui || {};
  var uiState = UI.uiState;

  /** @type {any} */
  /** @type {HTMLElement | null} */

  /** @type {(id: string) => any} */
  var el = UI.el;
  var escapeHtml = UI.escapeHtml;
  var formatTime = UI.formatTime;
  var tClubhouse = UI.tClubhouse;
  var findChannelInStore = UI.findChannelInStore;
  var isAnnouncementChannel = UI.isAnnouncementChannel;
  var isModeratorUser = UI.isModeratorUser;

  function highlightMentionsInEscapedText(escapedText) {
    var out = String(escapedText || '');
    if (!out || out.indexOf('@') === -1) return out;
    out = out.replace(/(^|[\s(>])(@(?:channel|everyone|here))(?![\w])/gi, '$1<span class="ch-mention-pill ch-mention-everyone">$2</span>');
    var members = (Store.state && Array.isArray(Store.state.members)) ? Store.state.members : [];
    var names = [];
    for (var i = 0; i < members.length; i++) {
      var rawName = members[i] && members[i].name ? String(members[i].name).trim() : '';
      if (rawName) names.push(escapeHtml(rawName));
    }
    names.sort(function (a, b) { return b.length - a.length; });
    for (var j = 0; j < names.length; j++) {
      var escName = names[j].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      var re = new RegExp('(^|[\\s(>])(@' + escName + ')(?![\\w<])', 'gi');
      out = out.replace(re, '$1<span class="ch-mention-pill">$2</span>');
    }
    return out;
  }

  function renderMessageTextWithGifs(str) {
    var text = String(str || '');
    var tokenRe = /(\[\[gif:(\/(?:gifs\/[a-zA-Z0-9._-]+|api\/gifs\/[a-zA-Z0-9_-]+\/stream))(?:\|([^\]\r\n]{0,120}))?\]\])/g;
    var out = '';
    var lastIdx = 0;
    var match;
    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > lastIdx) {
        out += highlightMentionsInEscapedText(escapeHtml(text.slice(lastIdx, match.index)));
      }
      var gifPath = match[2];
      var gifTitle = (match[3] || 'GIF').trim() || 'GIF';
      out += '<div class="ch-gif-embed">';
      out += '<img src="' + escapeHtml(gifPath) + '" alt="' + escapeHtml(gifTitle) + '" loading="lazy" />';
      if (gifTitle && gifTitle !== 'GIF') {
        out += '<div class="ch-gif-embed-caption">' + escapeHtml(gifTitle) + '</div>';
      }
      out += '</div>';
      lastIdx = tokenRe.lastIndex;
    }
    if (lastIdx < text.length) {
      out += highlightMentionsInEscapedText(escapeHtml(text.slice(lastIdx)));
    }
    return out;
  }

  function renderAuthorBadges(msg) {
    var badges = {};
    try {
      badges = typeof msg.author_badges === 'string' ? JSON.parse(msg.author_badges) : (msg.author_badges || {});
    } catch (e) { /* ignore malformed author_badges JSON */ }

    var html = '';
    if (msg.author_role === 'admin') {
      html += '<span class="ch-badge role-admin">Admin</span>';
    } else if (msg.author_role === 'organizer') {
      html += '<span class="ch-badge role-organizer">Organizer</span>';
    }
    if (badges.isGameFacilitator || badges.is_game_facilitator || badges.facilitator) {
      html += '<span class="ch-badge role-organizer">📋 Facilitator</span>';
    }
    if (badges.playingSunday || badges.playing_sunday) {
      html += '<span class="ch-badge badge-sunday">⚾ Playing Sunday</span>';
    }
    if (UI.isClubhouseCertifiedShiftsEnabled && UI.isClubhouseCertifiedShiftsEnabled()) {
      if (badges.machineBadge || badges.machine_badge || badges.machine) {
        html += '<span class="ch-badge">⚡ Machine</span>';
      }
      if (badges.fieldBadge || badges.field_badge || badges.field) {
        html += '<span class="ch-badge">🌾 Field Crew</span>';
      }
    }
    return html;
  }

  function groupReactions(rawReactions, myUserId) {
    if (!Array.isArray(rawReactions) || rawReactions.length === 0) return [];
    var byEmoji = {};
    var order = [];
    for (var i = 0; i < rawReactions.length; i++) {
      var r = rawReactions[i];
      if (!r || !r.emoji) continue;
      if (!byEmoji[r.emoji]) {
        byEmoji[r.emoji] = { emoji: r.emoji, count: 0, users: [], mine: false };
        order.push(r.emoji);
      }
      byEmoji[r.emoji].count += Number(r.count || 1);
      if (r.user_name) byEmoji[r.emoji].users.push(r.user_name);
      if (myUserId && Number(r.user_id) === Number(myUserId)) byEmoji[r.emoji].mine = true;
    }
    var grouped = [];
    for (var j = 0; j < order.length; j++) {
      grouped.push(byEmoji[order[j]]);
    }
    return grouped;
  }

  function renderAttachmentItem(att) {
    var streamUrl = '/api/attachments/' + encodeURIComponent(att.id) + '/stream';
    var mime = String(att.mime_type || '').toLowerCase();
    var isEncryptedAtt = Boolean(att.is_encrypted && att.iv);
    var activeIsDm = Boolean(uiState.activeChannel && (uiState.activeChannel.channel_type === 'dm' || uiState.activeChannel.channel_type === 'group_dm'));
    var requiresE2ee = Boolean(Store.requiresE2eeChannel && Store.requiresE2eeChannel(uiState.activeChannel));
    var html = '<div class="ch-attachment-card">';

    if (isEncryptedAtt) {
      if (mime.indexOf('image/') === 0) {
        html += '<img data-e2ee-att-id="' + escapeHtml(att.id) + '" alt="' + escapeHtml(att.file_name) + '" style="min-height:48px;background:rgba(0,0,0,0.2);" />';
      } else if (mime.indexOf('video/') === 0) {
        html += '<video controls preload="metadata" data-e2ee-att-id="' + escapeHtml(att.id) + '"></video>';
      } else if (mime.indexOf('audio/') === 0) {
        html += '<audio controls preload="metadata" data-e2ee-att-id="' + escapeHtml(att.id) + '"></audio>';
      } else {
        html += '<a href="#decrypting" data-e2ee-att-id="' + escapeHtml(att.id) + '" download="' + escapeHtml(att.file_name) + '" rel="noopener noreferrer" style="color:var(--ch-accent);">🔒 ' + escapeHtml(att.file_name) + ' (Decrypting...)</a>';
      }
    } else if (requiresE2ee) {
      html += '<span class="ch-e2ee-locked-text" style="color:var(--ch-text-muted,#9aa5b4);font-size:0.85em;">🔒 Plaintext attachment blocked on encrypted channel (' + escapeHtml(att.file_name || 'file') + ')</span>';
    } else if (mime.indexOf('image/') === 0) {
      html += '<img src="' + escapeHtml(streamUrl) + '" alt="' + escapeHtml(att.file_name) + '" loading="lazy" />';
    } else if (mime.indexOf('video/') === 0) {
      html += '<video controls preload="metadata" src="' + escapeHtml(streamUrl) + '"></video>';
    } else if (mime.indexOf('audio/') === 0) {
      html += '<audio controls preload="metadata" src="' + escapeHtml(streamUrl) + '"></audio>';
    } else {
      html += '<a href="' + escapeHtml(streamUrl) + '" target="_blank" rel="noopener noreferrer" download="' + escapeHtml(att.file_name) + '" style="color:var(--ch-accent);">📄 ' + escapeHtml(att.file_name) + '</a>';
    }

    html += '<div class="ch-attachment-footer">';
    html += '<span>' + escapeHtml(att.file_name) + (isEncryptedAtt ? ' 🔒' : '') + '</span>';

    var u = Store.state.user;
    if (u && (u.role === 'admin' || u.isAdmin) && !isEncryptedAtt && !activeIsDm) {
      if (att.promoted_media_id) {
        html += '<span class="ch-badge badge-sunday">✓ In Gallery (#' + att.promoted_media_id + ')</span>';
      } else {
        html += '<button type="button" class="ch-promote-btn" data-promote-id="' + escapeHtml(att.id) + '" data-promote-name="' + escapeHtml(att.file_name) + '">⭐ Send to Public Gallery</button>';
      }
    }
    html += '</div></div>';
    return html;
  }

  function hydrateEncryptedAttachments(streamEl, msgs, channelId) {
    if (!streamEl || !Array.isArray(msgs) || typeof Store.decryptAttachmentToBlobUrl !== 'function') return;
    var attMap = {};
    for (var i = 0; i < msgs.length; i++) {
      var atts = Array.isArray(msgs[i].attachments) ? msgs[i].attachments : [];
      for (var j = 0; j < atts.length; j++) {
        if (atts[j] && atts[j].is_encrypted && atts[j].iv) {
          attMap[String(atts[j].id)] = atts[j];
        }
      }
    }
    var targets = streamEl.querySelectorAll('[data-e2ee-att-id]');
    for (var t = 0; t < targets.length; t++) {
      (function (node) {
        var attId = node.getAttribute('data-e2ee-att-id');
        var attObj = attMap[String(attId)];
        if (!attObj) return;
        Store.decryptAttachmentToBlobUrl(attObj, channelId).then(function (blobUrl) {
          if (!blobUrl) return;
          if (node.tagName === 'A') {
            node.setAttribute('href', blobUrl);
            node.textContent = '🔒 ' + (attObj.file_name || 'Download file');
          } else {
            node.setAttribute('src', blobUrl);
          }
        }).catch(function () {
          if (node.tagName === 'A') {
            node.textContent = '🔒 Locked attachment — unlock E2EE Vault';
          }
        });
      })(targets[t]);
    }
  }

  function promoteAttachmentToGallery(attachmentId, defaultTitle) {
    Store.apiRequest('POST', '/api/attachments/' + encodeURIComponent(attachmentId) + '/promote-to-gallery', {
      title: defaultTitle,
      caption: 'Promoted from Pickup Baseball Clubhouse'
    }).then(function (res) {
      if (res.ok) {
        Store.fetchChannelMessages(uiState.activeChannelId);
      }
    });
  }

  var closeReactionDrawer = function (r) { return UI.closeReactionDrawer(r); };
  var bindMessageStreamDelegation = function (s) { return UI.bindMessageStreamDelegation(s); };
  function isSystemNoticeMsg(msg) {
    if (!msg) return false;
    if (msg.message_type === 'system' || msg.is_system) return true;
    if (msg.metadata && typeof msg.metadata === 'object' && (msg.metadata.is_system || msg.metadata.audit_type === 'key_rotated')) {
      return true;
    }
    return false;
  }

  function getSafeMessageDisplayContent(msg) {
    if (!msg) return '';
    if (isSystemNoticeMsg(msg)) {
      return msg.decrypted_content || msg.content || '';
    }
    var ch = null;
    for (var i = 0; i < Store.state.channels.length; i++) {
      if (Number(Store.state.channels[i].id) === Number(msg.channel_id || uiState.activeChannelId)) {
        ch = Store.state.channels[i];
        break;
      }
    }
    if (ch && Store.requiresE2eeChannel && Store.requiresE2eeChannel(ch)) {
      if (msg.is_e2ee_decrypted || msg.is_e2ee_locked) {
        return msg.decrypted_content || '';
      }
      return '🔒 Encrypted message — unlock your E2EE Key Vault to decrypt.';
    }
    return msg.decrypted_content || msg.content || '';
  }

  function shouldCollapseMessageForPeerBlock(msg, channel) {
    if (!msg || !msg.author_id) return false;
    if (isSystemNoticeMsg(msg)) return false;
    if (msg.is_hidden || msg.hidden_at) return false;
    var ch = channel || findChannelInStore(msg.channel_id || uiState.activeChannelId) || uiState.activeChannel;
    if (isAnnouncementChannel(ch)) return false;
    if (!Store || typeof Store.isPeerBlockedByMe !== 'function' || !Store.isPeerBlockedByMe(msg.author_id)) {
      return false;
    }
    if (uiState.revealedBlockedMsgIds && uiState.revealedBlockedMsgIds[msg.id]) {
      return false;
    }
    return true;
  }

  function buildBlockedStubInnerHtml(msg, isMod, isReply) {
    var key = isReply ? 'clubhouse.peer_blocked_reply_stub' : 'clubhouse.peer_blocked_msg_stub';
    var fallback = isReply
      ? '🚫 Reply from blocked member {name} hidden.'
      : '🚫 Message from blocked member {name} hidden from your view.';
    var templateHtml = escapeHtml(tClubhouse(key, fallback));
    var textHtml = templateHtml.replace(/\{name\}/g, '<strong>' + escapeHtml(msg.author_name || 'Member') + '</strong>');
    var html = '<div class="ch-msg-muted-stub ch-msg-blocked-stub">';
    html += '<span>' + textHtml + '</span>';
    html += '<span style="display:flex;gap:6px;flex-wrap:wrap;">';
    html += '<button type="button" class="ch-thread-btn" data-reveal-blocked-msg="' + msg.id + '">' + escapeHtml(tClubhouse('clubhouse.peer_blocked_show_once', 'Show once')) + '</button>';
    html += '<button type="button" class="ch-thread-btn" data-unblock-peer="' + msg.author_id + '" data-unblock-peer-name="' + escapeHtml(msg.author_name || 'Member') + '">' + escapeHtml(tClubhouse('clubhouse.peer_blocked_unblock_short', 'Unblock')) + '</button>';
    if (isMod && !isReply) {
      html += '<button type="button" class="ch-thread-btn" data-hide-msg="' + msg.id + '" title="Hide message for a stated reason">🙈 Hide</button>';
    }
    html += '</span></div>';
    return html;
  }

  function buildMessageCardHtml(msg, currentUser, isMod) {
    var html = '';
    var isHiddenByMod = Boolean(msg.is_hidden || msg.hidden_at);
    var isSystemMsg = isSystemNoticeMsg(msg);
    var msgChannel = findChannelInStore(msg.channel_id || uiState.activeChannelId) || uiState.activeChannel;
    var isBlockedAuthor = shouldCollapseMessageForPeerBlock(msg, msgChannel);
    var isMutedAuthor = Boolean(!isSystemMsg && !isHiddenByMod && msg.author_id && Store.isUserMutedByMe && Store.isUserMutedByMe(msg.author_id) && !uiState.revealedMutedMsgIds[msg.id]);
    var displayContent = getSafeMessageDisplayContent(msg);
    var initial = isSystemMsg ? '🛡️' : (msg.author_name || 'P').charAt(0).toUpperCase();
    var attachments = (!isHiddenByMod && Array.isArray(msg.attachments)) ? msg.attachments : [];
    var reactions = (!isHiddenByMod) ? groupReactions(msg.reactions, currentUser && currentUser.id) : [];
    var isAuthor = Boolean(!isSystemMsg && currentUser && Number(msg.author_id) === Number(currentUser.id));
    var canDeleteMsg = Boolean(!isSystemMsg && (isAuthor || isMod || (currentUser && currentUser.role === 'organizer')));

    if (isSystemMsg && !isHiddenByMod) {
      if (typeof UI.buildSystemAuditCardHtml === 'function') {
        return UI.buildSystemAuditCardHtml(msg, displayContent);
      }
      html += '<article class="ch-msg-card ch-msg-system-audit" data-msg-id="' + msg.id + '" data-audit-type="' + escapeHtml((msg.metadata && msg.metadata.audit_type) || 'system') + '">';
      html += '<div class="ch-msg-avatar" title="' + escapeHtml(tClubhouse('clubhouse.audit_notice_title', 'Server Security Audit Notice')) + '">🛡️</div>';
      html += '<div class="ch-msg-body">';
      html += '<div class="ch-msg-header">';
      html += '<span class="ch-msg-author">' + escapeHtml(tClubhouse('clubhouse.audit_sender_name', 'Clubhouse Security Audit')) + '</span>';
      html += '<span class="ch-badge role-organizer">' + escapeHtml(tClubhouse('clubhouse.audit_verified_badge', '🔐 Server Verified')) + '</span>';
      html += '<span class="ch-msg-time">' + escapeHtml(formatTime(msg.created_at)) + '</span>';
      html += '</div>';
      html += '<div class="ch-msg-content" style="color:#fde68a;">' + escapeHtml(displayContent) + '</div>';
      html += '</div></article>';
      return html;
    }

    if (isBlockedAuthor) {
      html += '<article class="ch-msg-card" data-msg-id="' + msg.id + '">';
      html += '<div class="ch-msg-body">' + buildBlockedStubInnerHtml(msg, isMod, false) + '</div></article>';
      return html;
    }

    if (isMutedAuthor) {
      html += '<article class="ch-msg-card" data-msg-id="' + msg.id + '">';
      html += '<div class="ch-msg-body"><div class="ch-msg-muted-stub">';
      html += '<span>🔇 Message from muted user <strong>' + escapeHtml(msg.author_name) + '</strong> hidden from your view.</span>';
      html += '<span style="display:flex;gap:6px;">';
      html += '<button type="button" class="ch-thread-btn" data-reveal-muted-msg="' + msg.id + '">Show once</button>';
      html += '<button type="button" class="ch-thread-btn" data-unmute-user="' + msg.author_id + '">Unmute</button>';
      html += '</span></div></div></article>';
      return html;
    }

    var isMentioned = false;
    if (currentUser && !isHiddenByMod && displayContent) {
      var myFull = String(currentUser.name || '').trim();
      var myFirst = myFull ? myFull.split(/\s+/)[0] : '';
      var myAbbrev = '';
      var dirMembers = (Store.state && Array.isArray(Store.state.members)) ? Store.state.members : [];
      for (var dmIdx = 0; dmIdx < dirMembers.length; dmIdx++) {
        if (dirMembers[dmIdx] && Number(dirMembers[dmIdx].id) === Number(currentUser.id) && dirMembers[dmIdx].name) {
          myAbbrev = String(dirMembers[dmIdx].name).trim();
          break;
        }
      }
      var lowerBody = String(displayContent).toLowerCase();
      var isDmChannel = Boolean(msgChannel && (msgChannel.channel_type === 'dm' || msgChannel.channel_type === 'group_dm'));
      if ((myFull && lowerBody.indexOf('@' + myFull.toLowerCase()) !== -1) ||
          (myAbbrev && lowerBody.indexOf('@' + myAbbrev.toLowerCase()) !== -1) ||
          (myFirst && myFirst.length >= 2 && new RegExp('@' + myFirst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w])').test(lowerBody)) ||
          (!isDmChannel && /@(channel|everyone|here)(?![\w])/.test(lowerBody))) {
        isMentioned = true;
      }
    }

    var authorAvatarUrl = (!isSystemMsg && typeof UI.getAvatarUrlForUser === 'function')
      ? UI.getAvatarUrlForUser(msg.author_id, msg.author_avatar_url || msg.avatar_url || '')
      : '';
    var avatarInner = (authorAvatarUrl && typeof UI.renderAvatarContentHtml === 'function')
      ? UI.renderAvatarContentHtml(authorAvatarUrl, msg.author_name || 'Player', initial)
      : escapeHtml(initial);

    var drawerOpen = Boolean(!isHiddenByMod && currentUser && String(uiState.rxDrawerMsgId || '') === String(msg.id));
    html += '<article class="ch-msg-card' + (isMentioned ? ' ch-msg-mentioned' : '') + (drawerOpen ? ' rx-open' : '') + '" data-msg-id="' + msg.id + '">';
    html += '<div class="ch-msg-avatar' + (authorAvatarUrl ? ' has-avatar' : '') + '">' + avatarInner + '</div>';
    html += '<div class="ch-msg-body">';
    html += '<div class="ch-msg-header">';
    html += '<span class="ch-msg-author">' + escapeHtml(msg.author_name) + '</span>';
    html += renderAuthorBadges(msg);
    html += '<span class="ch-msg-time">' + escapeHtml(formatTime(msg.created_at)) + '</span>';
    if (msg.edited_at && !isHiddenByMod) {
      html += '<span class="ch-msg-time">(edited)</span>';
    }
    html += '</div>';

    if (isHiddenByMod) {
      html += '<div class="ch-msg-hidden-notice">';
      html += '⚠️ <strong>Message hidden by ' + escapeHtml(msg.hidden_by_name || 'Moderator') + '</strong>';
      if (msg.hidden_reason) {
        html += ' — Reason: ' + escapeHtml(msg.hidden_reason);
      }
      html += '</div>';
    } else {
      html += '<div class="ch-msg-content">' + renderMessageTextWithGifs(displayContent) + '</div>';
    }

    if (attachments.length > 0) {
      html += '<div class="ch-attachments-list">';
      for (var a = 0; a < attachments.length; a++) {
        html += renderAttachmentItem(attachments[a]);
      }
      html += '</div>';
    }

    var replyCount = Number(msg.reply_count || 0);
    var hasBottomReactions = !isHiddenByMod && reactions.length > 0;
    if (hasBottomReactions || replyCount > 0) {
      html += '<div class="ch-msg-Reactions-row">';
      if (hasBottomReactions) {
        for (var r = 0; r < reactions.length; r++) {
          var rx = reactions[r];
          var rxCount = Number(rx.count || 1);
          var tooltip = rx.users && rx.users.length ? rx.users.join(', ') : rx.emoji;
          var rxAriaLabel = 'React ' + rx.emoji + (rxCount >= 2 ? (' (' + rxCount + ')') : '');
          html += '<button type="button" class="ch-reaction-pill' + (rx.mine ? ' active' : '') + '" title="' + escapeHtml(tooltip) + '" aria-pressed="' + (rx.mine ? 'true' : 'false') + '" aria-label="' + escapeHtml(rxAriaLabel) + '" data-rx-msg="' + msg.id + '" data-rx-emoji="' + escapeHtml(rx.emoji) + '">';
          html += '<span class="ch-rx-emoji">' + escapeHtml(rx.emoji) + '</span>';
          if (rxCount >= 2) {
            html += '<span class="ch-rx-count">' + rxCount + '</span>';
          }
          html += '</button>';
        }
      }
      if (replyCount > 0) {
        html += '<button type="button" class="ch-thread-btn ch-thread-count-btn" data-thread-msg="' + msg.id + '">💬 ' + replyCount + (replyCount === 1 ? ' Reply' : ' Replies') + '</button>';
      }
      html += '</div>';
    }

    var actionsHtml = '';
    if (!isHiddenByMod && currentUser) {
      actionsHtml += '<button type="button" class="ch-msg-action-btn ch-rx-toggle' + (drawerOpen ? ' open' : '') + '" data-rx-toggle="' + msg.id + '" aria-expanded="' + (drawerOpen ? 'true' : 'false') + '" aria-haspopup="dialog" aria-controls="ch-rx-popover" aria-label="Add reaction" title="Add reaction">😊+</button>';
    }
    if (currentUser) {
      actionsHtml += '<button type="button" class="ch-msg-action-btn" data-thread-msg="' + msg.id + '" aria-label="Reply in Thread" title="Reply in Thread">💬</button>';
    }
    if (isAuthor && !isHiddenByMod) {
      actionsHtml += '<button type="button" class="ch-msg-action-btn" data-edit-msg="' + msg.id + '" aria-label="Edit message" title="Edit message">✏️</button>';
    }
    if (isMod) {
      if (isHiddenByMod) {
        actionsHtml += '<button type="button" class="ch-msg-action-btn" data-unhide-msg="' + msg.id + '" aria-label="Restore hidden message" title="Restore hidden message">👁️</button>';
      } else {
        actionsHtml += '<button type="button" class="ch-msg-action-btn" data-hide-msg="' + msg.id + '" aria-label="Hide message for a stated reason" title="Hide message for a stated reason">🙈</button>';
      }
    }
    if (!isAuthor && currentUser) {
      actionsHtml += '<button type="button" class="ch-msg-action-btn" data-report-msg="' + msg.id + '" data-report-author="' + escapeHtml(msg.author_name) + '" aria-label="Report message for a stated reason" title="Report message for a stated reason">🚩</button>';
      if (msg.author_id && !isSystemMsg) {
        var authorBlocked = Boolean(Store.isPeerBlockedByMe && Store.isPeerBlockedByMe(msg.author_id));
        var blockTitle = authorBlocked
          ? tClubhouse('clubhouse.peer_unblock_title', 'Unblock this member')
          : tClubhouse('clubhouse.peer_block_title', 'Block this member (hides their shared-channel messages and prevents 1:1 DMs and voice)');
        actionsHtml += '<button type="button" class="ch-msg-action-btn" data-peer-block-uid="' + msg.author_id + '" data-peer-block-name="' + escapeHtml(msg.author_name || 'Member') + '" data-peer-block-active="' + (authorBlocked ? '1' : '0') + '" aria-label="' + escapeHtml(blockTitle) + '" title="' + escapeHtml(blockTitle) + '">' + (authorBlocked ? '🔓' : '🚫') + '</button>';
      }
      if (isMod && msg.author_id) {
        actionsHtml += '<button type="button" class="ch-msg-action-btn" data-mod-mute-uid="' + msg.author_id + '" data-mod-mute-name="' + escapeHtml(msg.author_name) + '" aria-label="Blanket-mute this user in Clubhouse" title="Blanket-mute this user in Clubhouse">🔇</button>';
      }
    }
    if (canDeleteMsg) {
      actionsHtml += '<button type="button" class="ch-msg-action-btn ch-msg-action-danger" data-delete-msg="' + msg.id + '" aria-label="Delete message" title="Delete message">🗑️</button>';
    }

    html += '</div>';
    if (actionsHtml) {
      html += '<div class="ch-msg-actions" role="toolbar" aria-label="Message actions">' + actionsHtml + '</div>';
    }
    html += '</article>';
    return html;
  }

  function renderMessageStream(options) {
    var streamEl = el('ch-message-stream');
    if (!streamEl) return;
    bindMessageStreamDelegation(streamEl);

    var chId = Number(uiState.activeChannelId);
    var activeCh = findChannelInStore(chId) || uiState.activeChannel;
    var allMsgs = Store.state.messagesByChannel[chId] || [];
    var query = (uiState.searchQuery || '').toLowerCase().trim();

    var filtered = [];
    for (var i = 0; i < allMsgs.length; i++) {
      var m = allMsgs[i];
      if (m.parent_message_id) continue;
      if (query) {
        if (shouldCollapseMessageForPeerBlock(m, activeCh)) continue;
        var text = String(m.decrypted_content || m.content || '');
        if (text.toLowerCase().indexOf(query) === -1 && String(m.author_name || '').toLowerCase().indexOf(query) === -1) {
          continue;
        }
      }
      filtered.push(m);
    }

    if (filtered.length === 0) {
      streamEl._renderedChId = chId;
      streamEl._renderedQuery = query;
      streamEl._renderedCount = 0;
      var emptyText = !Store.state.user
        ? (chId ? '📢 No public announcements posted yet. Sign in to join community chat and Direct Messages!' : '🔒 Sign in to view Clubhouse channels and direct messages.')
        : 'No messages yet in this channel. Say hello to the sandlot crew! ⚾';
      streamEl.innerHTML = '<div style="text-align:center;color:var(--ch-text-muted);padding:40px 20px;">' + emptyText + '</div>';
      return;
    }

    var currentUser = Store.state.user;
    var isMod = isModeratorUser(currentUser);
    var appendOnly = Boolean(options && options.appendOnly);
    var existingNodes = streamEl.querySelectorAll('article[data-msg-id]');

    if (
      appendOnly &&
      !query &&
      streamEl._renderedChId === chId &&
      streamEl._renderedQuery === '' &&
      existingNodes.length > 0 &&
      existingNodes.length < filtered.length &&
      Number(existingNodes[existingNodes.length - 1].getAttribute('data-msg-id')) === Number(filtered[existingNodes.length - 1].id)
    ) {
      var appendedMsgs = filtered.slice(existingNodes.length);
      var appendHtml = '';
      for (var k = 0; k < appendedMsgs.length; k++) {
        appendHtml += buildMessageCardHtml(appendedMsgs[k], currentUser, isMod);
      }
      streamEl.insertAdjacentHTML('beforeend', appendHtml);
      streamEl._renderedCount = filtered.length;
      streamEl.scrollTop = streamEl.scrollHeight;
      hydrateEncryptedAttachments(streamEl, appendedMsgs, chId);
      return;
    }

    var preserveScroll = Boolean(options && options.preserveScroll);
    var prevScrollTop = streamEl.scrollTop;
    if (uiState.rxDrawerMsgId) {
      closeReactionDrawer(false);
    }

    var html = '';
    for (var j = 0; j < filtered.length; j++) {
      html += buildMessageCardHtml(filtered[j], currentUser, isMod);
    }

    streamEl._renderedChId = chId;
    streamEl._renderedQuery = query;
    streamEl._renderedCount = filtered.length;
    streamEl.innerHTML = html;
    streamEl.scrollTop = preserveScroll ? prevScrollTop : streamEl.scrollHeight;
    hydrateEncryptedAttachments(streamEl, filtered, chId);
  }

  function openThreadDrawer(parentMessageId) {
    var chId = Number(uiState.activeChannelId);
    var list = Store.state.messagesByChannel[chId] || [];
    var rootMsg = null;
    for (var i = 0; i < list.length; i++) {
      if (Number(list[i].id) === Number(parentMessageId)) {
        rootMsg = list[i];
        break;
      }
    }
    uiState.activeThreadRoot = rootMsg || { id: parentMessageId, content: 'Thread #' + parentMessageId };
    UI.switchContextTab('thread');
    if (UI.isNarrowViewport(960)) {
      UI.openMobileContext(null);
    }

    var previewEl = el('ch-thread-root-preview');
    if (previewEl && uiState.activeThreadRoot) {
      previewEl.innerHTML = '<strong>' + escapeHtml(uiState.activeThreadRoot.author_name || 'Player') + ':</strong> ' +
        renderMessageTextWithGifs(getSafeMessageDisplayContent(uiState.activeThreadRoot));
    }

    loadThreadReplies(parentMessageId);
  }

  function loadThreadReplies(parentMessageId) {
    var container = el('ch-thread-messages');
    if (!container || !uiState.activeChannelId) return;

    if (!container._threadBlockDelegationBound && typeof container.addEventListener === 'function') {
      container._threadBlockDelegationBound = true;
      container.addEventListener('click', function (ev) {
        var btn = ev.target && typeof (/** @type {Element} */ (ev.target)).closest === 'function' ? /** @type {Element} */ (ev.target).closest('button') : null;
        if (!btn || !container.contains(btn)) return;
        if (btn.hasAttribute('data-reveal-blocked-msg')) {
          uiState.revealedBlockedMsgIds[Number(btn.getAttribute('data-reveal-blocked-msg'))] = true;
          loadThreadReplies(parentMessageId);
        } else if (btn.hasAttribute('data-unblock-peer') && typeof UI.confirmAndTogglePeerBlock === 'function') {
          UI.confirmAndTogglePeerBlock(
            Number(btn.getAttribute('data-unblock-peer')),
            btn.getAttribute('data-unblock-peer-name') || 'Member'
          );
        }
      });
    }

    var activeCh = findChannelInStore(uiState.activeChannelId) || uiState.activeChannel;
    var isMod = isModeratorUser(Store.state.user);

    Store.fetchChannelMessages(uiState.activeChannelId, { parentId: parentMessageId }).then(function (rows) {
      var replies = [];
      for (var k = 0; k < (rows || []).length; k++) {
        if (Number(rows[k].id) !== Number(parentMessageId)) {
          replies.push(rows[k]);
        }
      }
      if (replies.length === 0) {
        container.innerHTML = '<div style="font-size:12px;color:var(--ch-text-muted);">No replies yet. Start the thread below!</div>';
        return;
      }
      var html = '';
      for (var i = 0; i < replies.length; i++) {
        var r = replies[i];
        if (shouldCollapseMessageForPeerBlock(r, activeCh)) {
          html += '<div style="margin-bottom:6px;">' + buildBlockedStubInnerHtml(r, isMod, true) + '</div>';
          continue;
        }
        if (Store.isUserMutedByMe && Store.isUserMutedByMe(r.author_id)) {
          html += '<div class="ch-msg-muted-stub" style="margin-bottom:6px;">🔇 Reply from muted user ' + escapeHtml(r.author_name) + ' hidden.</div>';
          continue;
        }
        html += '<div class="ch-widget-card" style="margin-bottom:6px;padding:8px;">';
        html += '<div style="font-size:12px;font-weight:700;color:#fff;">' + escapeHtml(r.author_name) + ' <span style="font-weight:400;color:var(--ch-text-muted);">' + escapeHtml(formatTime(r.created_at)) + '</span></div>';
        if (r.is_hidden || r.hidden_at) {
          html += '<div class="ch-msg-hidden-notice" style="margin-top:4px;">⚠️ Hidden by ' + escapeHtml(r.hidden_by_name || 'Moderator') + (r.hidden_reason ? ': ' + escapeHtml(r.hidden_reason) : '') + '</div>';
        } else {
          html += '<div style="font-size:13px;margin-top:3px;">' + renderMessageTextWithGifs(getSafeMessageDisplayContent(r)) + '</div>';
        }
        html += '</div>';
      }
      container.innerHTML = html;
    });
  }

  UI.renderMessageStream = renderMessageStream;
  UI.buildMessageCardHtml = buildMessageCardHtml;
  UI.shouldCollapseMessageForPeerBlock = shouldCollapseMessageForPeerBlock;
  UI.openThreadDrawer = openThreadDrawer;
  UI.loadThreadReplies = loadThreadReplies;
  UI.promoteAttachmentToGallery = promoteAttachmentToGallery;
})();
