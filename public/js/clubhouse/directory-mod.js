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
 * @fileoverview Pickup Baseball Clubhouse — Members Directory, Peer Block, Moderation & Storage Status.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;
  var Store = root.ClubhouseStore = root.ClubhouseStore || /** @type {any} */ ({ state: {} });
  /** @type {any} */
  var UI = Store._ui = Store._ui || {};
  var uiState = UI.uiState = UI.uiState || {};

  var el = UI.el;
  var escapeHtml = UI.escapeHtml;
  var showPeerBlockedFeedback = function (m) { return UI.showPeerBlockedFeedback(m); };
  var renderVoiceVideoTiles = function () { return UI.renderVoiceVideoTiles(); };
  var abbreviateMemberNames = function (r) { return UI.abbreviateMemberNames(r); };
  var isMemberRole = function (r) { return UI.isMemberRole(r); };
  var formatTime = function (i) { return UI.formatTime(i); };
  var tClubhouse = UI.tClubhouse;
  var isModeratorUser = function (u) { return UI.isModeratorUser(u); };
  var handlePeerActionError = function (e, m) { return UI.handlePeerActionError(e, m); };
  var isWalkupSongsEnabled = function () {
    return typeof UI.isClubhouseWalkupSongsEnabled === 'function' ? UI.isClubhouseWalkupSongsEnabled() : true;
  };
  var parseBpWalkupSong = function (r) {
    return typeof UI.parseBpWalkupSong === 'function' ? UI.parseBpWalkupSong(r) : null;
  };
  var formatDjSeconds = function (s) {
    return typeof UI.formatDjSeconds === 'function' ? UI.formatDjSeconds(s) : '0:00';
  };

  function openOrCreateDmWithUser(targetUserId, targetUserName) {
    if (!Store.state.user) return Promise.resolve(null);
    if (Store.isPeerBlockedByMe && Store.isPeerBlockedByMe(targetUserId)) {
      showPeerBlockedFeedback(tClubhouse('clubhouse.peer_blocked_dm_self', 'Unblock this member to start or send a 1:1 Direct Message.'));
      return Promise.resolve(null);
    }
    return Store.createChannel({
      name: 'DM: ' + (targetUserName || 'Player'),
      category: 'Direct Messages',
      channel_type: 'dm',
      dm_user_id: Number(targetUserId),
      is_encrypted: true
    }).then(function (ch) {
      if (ch && ch.id) {
        if (typeof UI.renderChannelSidebar === 'function') UI.renderChannelSidebar();
        if (typeof UI.selectTextChannel === 'function') UI.selectTextChannel(ch.id);
      }
      return ch;
    }).catch(function (err) {
      if (err && err.code === 'PEER_BLOCKED') {
        showPeerBlockedFeedback(err.message || tClubhouse('clubhouse.peer_blocked_dm_notice', '🚫 Direct messages are blocked between you and this member.'));
      } else {
        handlePeerActionError(err, 'Unable to open Direct Message.');
      }
      return null;
    });
  }

  function confirmAndTogglePeerBlock(targetUserId, targetUserName) {
    var uid = Number(targetUserId);
    if (!uid || !Store || !Store.state || !Store.state.user) return Promise.resolve(false);
    if (Number(Store.state.user.id) === uid) return Promise.resolve(false);
    var uname = targetUserName || ('Member #' + uid);
    var currentlyBlocked = Boolean(Store.isPeerBlockedByMe && Store.isPeerBlockedByMe(uid));
    var title = currentlyBlocked
      ? tClubhouse('clubhouse.peer_unblock_confirm_title', '🔓 Unblock Member')
      : tClubhouse('clubhouse.peer_block_confirm_title', '🚫 Block Member');
    var confirmMsg = currentlyBlocked
      ? tClubhouse(
          'clubhouse.peer_unblock_confirm_msg',
          'Unblock {name}? You will be able to exchange 1:1 Direct Messages and voice calls again, and their shared-channel messages will be visible.',
          { name: uname }
        )
      : tClubhouse(
          'clubhouse.peer_block_confirm_msg',
          'Block {name}? This prevents 1:1 Direct Messages and voice calls between you two, and hides their messages in shared channels and group DMs for you. Announcement boards and Moderator actions are not affected.',
          { name: uname }
        );
    var confirmLabel = currentlyBlocked
      ? tClubhouse('clubhouse.peer_unblock_btn_confirm', 'Unblock Member')
      : tClubhouse('clubhouse.peer_block_btn_confirm', 'Block Member');

    var confirmPromise = (typeof window !== 'undefined' && window.PBFDialog && typeof window.PBFDialog.confirm === 'function')
      ? window.PBFDialog.confirm(confirmMsg, { title: title, danger: !currentlyBlocked, confirmLabel: confirmLabel })
      : Promise.resolve(true);

    return confirmPromise.then(function (confirmed) {
      if (!confirmed) return false;
      var op = currentlyBlocked ? Store.unblockPeer(uid) : Store.blockPeer(uid);
      return Promise.resolve(op).then(function () {
        renderMembersDirectory();
        if (typeof UI.renderMessageStream === 'function') UI.renderMessageStream(null);
        renderVoiceVideoTiles();
        if (typeof UI.refreshDmE2eeNotice === 'function') UI.refreshDmE2eeNotice(null);
        if (uiState.activeThreadRoot && typeof UI.loadThreadReplies === 'function') {
          UI.loadThreadReplies(uiState.activeThreadRoot.id);
        }
        if (typeof window !== 'undefined' && window.PBFDialog && typeof window.PBFDialog.toast === 'function') {
          window.PBFDialog.toast(
            currentlyBlocked
              ? tClubhouse('clubhouse.peer_unblock_success', '{name} has been unblocked.', { name: uname })
              : tClubhouse('clubhouse.peer_block_success', '{name} has been blocked.', { name: uname }),
            { type: 'success' }
          );
        }
        return true;
      }).catch(function (err) {
        handlePeerActionError(err, tClubhouse('clubhouse.peer_block_error', 'Unable to update block status.'));
        return false;
      });
    });
  }

  function renderMembersDirectory() {
    var dirEl = el('ch-members-directory');
    if (!dirEl) return;
    var u = Store.state.user;
    if (!u) {
      dirEl.innerHTML = '<div style="color:var(--ch-text-muted);font-size:12.5px;">🔒 Sign in to view Clubhouse members.</div>';
      return;
    }
    var hasBootstrapMembers = Array.isArray(Store.state.members) && Store.state.members.length > 0;
    var members = hasBootstrapMembers
      ? Store.state.members
      : ((uiState.upcomingData && Array.isArray(uiState.upcomingData.attendees)) ? uiState.upcomingData.attendees : []);

    var sundayUserIds = {};
    var attendees = (uiState.upcomingData && Array.isArray(uiState.upcomingData.attendees)) ? uiState.upcomingData.attendees : [];
    for (var s = 0; s < attendees.length; s++) {
      if (attendees[s].status === 'attending' && attendees[s].user_id) {
        sundayUserIds[Number(attendees[s].user_id)] = true;
      }
    }

    var selfDisplayName = '';
    var memberNames = [];
    if (hasBootstrapMembers) {
      for (var k = 0; k < members.length; k++) {
        var mkId = Number(members[k].id || members[k].user_id);
        if (mkId === Number(u.id)) {
          selfDisplayName = members[k].name;
        }
        memberNames.push(members[k].name);
      }
      if (!selfDisplayName) {
        selfDisplayName = abbreviateMemberNames([u].concat(members))[0];
      }
    } else {
      var abbrList = abbreviateMemberNames([u].concat(members));
      selfDisplayName = abbrList[0];
      for (var aIdx = 0; aIdx < members.length; aIdx++) {
        memberNames.push(abbrList[aIdx + 1]);
      }
    }

    var html = '';
    var canPlayMemberWalkups = Boolean(
      isWalkupSongsEnabled() &&
      u && (isModeratorUser(u) || u.role === 'organizer' || u.canManageEvents || u.can_manage_events)
    );
    var activeWalkupKey = typeof UI.getActiveMemberWalkupKey === 'function' ? UI.getActiveMemberWalkupKey() : null;
    /** @type {Record<string, { name: string, raw: string }>} */
    var dirWalkupMap = {};
    if (u) {
      var selfAvUrl = typeof UI.getAvatarUrlForUser === 'function' ? UI.getAvatarUrlForUser(u.id, u.avatarUrl || u.avatar_url || '') : '';
      var selfAvInner = (selfAvUrl && typeof UI.renderAvatarContentHtml === 'function')
        ? UI.renderAvatarContentHtml(selfAvUrl, selfDisplayName, (selfDisplayName || 'P').charAt(0).toUpperCase())
        : escapeHtml((selfDisplayName || 'P').charAt(0).toUpperCase());
      var selfRawWalkup = u.walkup_song || u.walkupSong || '';
      var selfParsedWalkup = canPlayMemberWalkups ? parseBpWalkupSong(selfRawWalkup) : null;
      var selfKey = 'dir-' + u.id;
      if (selfParsedWalkup) dirWalkupMap[selfKey] = { name: selfDisplayName, raw: selfRawWalkup };
      html += '<div class="ch-member-row ch-member-row-self">';
      html += '<div class="ch-member-row-main">';
      html += '<span class="ch-member-avatar' + (selfAvUrl ? ' has-avatar' : '') + '">' + selfAvInner + '</span>';
      html += '<strong class="ch-member-name">' + escapeHtml(selfDisplayName) + ' (You)</strong>';
      html += '<span class="ch-badge role-admin">' + escapeHtml(isMemberRole(u.role) ? 'member' : (u.role || 'member')) + '</span>';
      if (u.isModerator && u.role !== 'admin') {
        html += '<span class="ch-badge role-mod">🛡️ Mod</span>';
      }
      if (u.chatMuted) {
        html += '<span class="ch-badge badge-muted">🔇 Muted</span>';
      }
      html += '</div>';
      if (selfParsedWalkup) {
        var selfPlaying = activeWalkupKey === selfKey;
        var selfTip = 'Play walk-up song: ' + (selfParsedWalkup.trackName || selfParsedWalkup.label) + ' (' + formatDjSeconds(selfParsedWalkup.clipStart || 0) + ')';
        html += '<div class="ch-member-actions"><button type="button" class="ch-thread-btn" data-walkup-play-key="' + selfKey + '" data-walkup-compact="1" title="' + escapeHtml(selfTip) + '">' + (selfPlaying ? '⏹ 🎵' : '▶ 🎵') + '</button></div>';
      }
      html += '</div>';
    }
    for (var i = 0; i < members.length; i++) {
      var m = members[i];
      var mId = Number(m.id || m.user_id);
      if (u && mId === Number(u.id)) continue;
      var memberDisplayName = memberNames[i] || m.name || 'Player';
      var mAvUrl = typeof UI.getAvatarUrlForUser === 'function' ? UI.getAvatarUrlForUser(mId, m.avatarUrl || m.avatar_url || '') : '';
      var mAvInner = (mAvUrl && typeof UI.renderAvatarContentHtml === 'function')
        ? UI.renderAvatarContentHtml(mAvUrl, memberDisplayName, (memberDisplayName || 'P').charAt(0).toUpperCase())
        : escapeHtml((memberDisplayName || 'P').charAt(0).toUpperCase());
      var isPlaying = Boolean(sundayUserIds[mId] || m.status === 'attending');
      var isMod = Boolean(m.isModerator || m.is_moderator || m.role === 'admin');
      var isChatMuted = Boolean(m.chatMuted || m.chat_muted);
      var isPersonallyMuted = Boolean(mId && Store.isUserMutedByMe && Store.isUserMutedByMe(mId));
      var isPeerBlocked = Boolean(mId && Store.isPeerBlockedByMe && Store.isPeerBlockedByMe(mId));

      html += '<div class="ch-member-row">';
      html += '<div class="ch-member-row-main">';
      html += '<span class="ch-member-avatar' + (mAvUrl ? ' has-avatar' : '') + '">' + mAvInner + '</span>';
      html += '<span class="ch-member-name">' + escapeHtml(memberDisplayName) + '</span>';
      if (isPlaying) {
        html += '<span class="ch-badge badge-sunday">⚾ Playing</span>';
      }
      if (isMod) {
        html += '<span class="ch-badge role-mod">🛡️ Mod</span>';
      }
      if (isChatMuted) {
        html += '<span class="ch-badge badge-muted">🔇 Muted</span>';
      }
      if (isPeerBlocked) {
        html += '<span class="ch-badge badge-blocked">' + escapeHtml(tClubhouse('clubhouse.peer_block_badge', '🚫 Blocked')) + '</span>';
      }
      html += '</div>';
      if (u && mId) {
        var memberRawWalkup = m.walkup_song || '';
        var memberParsedWalkup = canPlayMemberWalkups ? parseBpWalkupSong(memberRawWalkup) : null;
        var memberKey = 'dir-' + mId;
        if (memberParsedWalkup) dirWalkupMap[memberKey] = { name: memberDisplayName, raw: memberRawWalkup };
        html += '<div class="ch-member-actions">';
        if (memberParsedWalkup) {
          var isMemberPlaying = activeWalkupKey === memberKey;
          var memberTip = 'Play walk-up song: ' + (memberParsedWalkup.trackName || memberParsedWalkup.label) + ' (' + formatDjSeconds(memberParsedWalkup.clipStart || 0) + ')';
          html += '<button type="button" class="ch-thread-btn" data-walkup-play-key="' + memberKey + '" data-walkup-compact="1" title="' + escapeHtml(memberTip) + '">' + (isMemberPlaying ? '⏹ 🎵' : '▶ 🎵') + '</button>';
        }
        html += '<button type="button" class="ch-thread-btn" data-dm-uid="' + mId + '" data-dm-name="' + escapeHtml(memberDisplayName) + '" title="' + escapeHtml(isPeerBlocked ? tClubhouse('clubhouse.peer_blocked_dm_self', 'Unblock this member to start or send a 1:1 Direct Message.') : 'Direct Message') + '">💬 DM</button>';
        html += '<button type="button" class="ch-thread-btn" data-personal-mute-uid="' + mId + '" data-personal-mute-active="' + (isPersonallyMuted ? '1' : '0') + '" title="Mute/Unmute this player in Clubhouse only">' + (isPersonallyMuted ? '🔊 Unmute' : '🔇 Mute') + '</button>';
        html += '<button type="button" class="ch-thread-btn" data-peer-block-uid="' + mId + '" data-peer-block-name="' + escapeHtml(memberDisplayName) + '" data-peer-block-active="' + (isPeerBlocked ? '1' : '0') + '" title="' + escapeHtml(isPeerBlocked ? tClubhouse('clubhouse.peer_unblock_title', 'Unblock this member') : tClubhouse('clubhouse.peer_block_title', 'Block this member (hides their shared-channel messages and prevents 1:1 DMs and voice)')) + '">' + escapeHtml(isPeerBlocked ? tClubhouse('clubhouse.peer_unblock_btn', '🔓 Unblock') : tClubhouse('clubhouse.peer_block_btn', '🚫 Block')) + '</button>';
        html += '<button type="button" class="ch-thread-btn" data-report-uid="' + mId + '" data-report-uname="' + escapeHtml(memberDisplayName) + '" title="Report User to Moderators">🚩 Report</button>';
        html += '</div>';
      }
      html += '</div>';
    }
    dirEl.innerHTML = html || '<div>No active roster members loaded.</div>';

    var dmBtns = dirEl.querySelectorAll('[data-dm-uid]');
    for (var d = 0; d < dmBtns.length; d++) {
      dmBtns[d].addEventListener('click', function () {
        var uid = Number(this.getAttribute('data-dm-uid'));
        var uname = this.getAttribute('data-dm-name') || 'Player';
        openOrCreateDmWithUser(uid, uname);
      });
    }

    var dirPlayBtns = dirEl.querySelectorAll('[data-walkup-play-key]');
    for (var dp = 0; dp < dirPlayBtns.length; dp++) {
      dirPlayBtns[dp].addEventListener('click', function () {
        var key = this.getAttribute('data-walkup-play-key') || '';
        var entry = dirWalkupMap[key];
        if (entry && typeof UI.playMemberWalkupSong === 'function') {
          UI.playMemberWalkupSong(key, entry.name, entry.raw);
        }
      });
    }

    var pMuteBtns = dirEl.querySelectorAll('[data-personal-mute-uid]');
    for (var pm = 0; pm < pMuteBtns.length; pm++) {
      pMuteBtns[pm].addEventListener('click', function () {
        var uid = Number(this.getAttribute('data-personal-mute-uid'));
        var active = this.getAttribute('data-personal-mute-active') === '1';
        var op = active ? Store.unmuteUserPersonal(uid) : Store.muteUserPersonal(uid);
        Promise.resolve(op).then(function () {
          renderMembersDirectory();
          if (typeof UI.renderMessageStream === 'function') UI.renderMessageStream(null);
          renderVoiceVideoTiles();
        }).catch(function () {});
      });
    }

    var blockBtns = dirEl.querySelectorAll('[data-peer-block-uid]');
    for (var pb = 0; pb < blockBtns.length; pb++) {
      blockBtns[pb].addEventListener('click', function () {
        var uid = Number(this.getAttribute('data-peer-block-uid'));
        var uname = this.getAttribute('data-peer-block-name') || 'Member';
        confirmAndTogglePeerBlock(uid, uname);
      });
    }

    var repBtns = dirEl.querySelectorAll('[data-report-uid]');
    for (var rp = 0; rp < repBtns.length; rp++) {
      repBtns[rp].addEventListener('click', function () {
        var uid = Number(this.getAttribute('data-report-uid'));
        var uname = this.getAttribute('data-report-uname') || 'Player';
        UI.openReasonModal({
          title: '🚩 Report User: ' + uname,
          desc: 'Reports go to Clubhouse Moderators and Admins. Reporting does not remove anyone from pickup baseball games.',
          submitLabel: 'Submit Report',
          onConfirm: function (reason) {
            return Store.submitReport({
              target_type: 'user',
              reported_user_id: uid,
              reason: reason
            });
          }
        }, this);
      });
    }
  }

  function loadModerationPanel() {
    if (!isModeratorUser(null)) return Promise.resolve();
    var walkupPromise = (isWalkupSongsEnabled() && typeof Store.fetchModerationWalkupRoster === 'function')
      ? Store.fetchModerationWalkupRoster().catch(function () { return []; })
      : Promise.resolve([]);
    return Promise.all([
      Store.fetchModerationReports('all').catch(function () { return []; }),
      Store.fetchModerationUsers().catch(function () { return []; }),
      walkupPromise
    ]).then(function (results) {
      uiState.modReports = results[0] || [];
      uiState.modUsers = results[1] || [];
      uiState.modWalkupRoster = results[2] || [];
      renderModerationPanel();
    });
  }

  function renderModWalkupRoster() {
    var cardEl = el('ch-mod-walkup-card');
    var listEl = el('ch-mod-walkup-list');
    var searchEl = /** @type {HTMLInputElement|null} */ (el('ch-mod-walkup-search'));
    if (!cardEl || !listEl) return;
    if (!isWalkupSongsEnabled()) {
      cardEl.style.display = 'none';
      return;
    }
    cardEl.style.display = '';
    var roster = Array.isArray(uiState.modWalkupRoster) ? uiState.modWalkupRoster : [];
    var query = (searchEl && searchEl.value) ? searchEl.value.trim().toLowerCase() : '';
    var filtered = roster;
    if (query) {
      filtered = roster.filter(function (row) {
        var parsed = parseBpWalkupSong(row.walkup_song);
        var nameStr = String(row.name || '').toLowerCase();
        var songStr = parsed ? String(parsed.label || parsed.trackName || '').toLowerCase() : '';
        return nameStr.indexOf(query) !== -1 || songStr.indexOf(query) !== -1;
      });
    }
    if (!roster.length) {
      listEl.innerHTML = '<div style="color:var(--ch-text-muted);font-size:12px;">No members have a walk-up song saved yet.</div>';
      return;
    }
    if (!filtered.length) {
      listEl.innerHTML = '<div style="color:var(--ch-text-muted);font-size:12px;">No walk-up songs match "' + escapeHtml(query) + '".</div>';
      return;
    }
    var activeKey = typeof UI.getActiveMemberWalkupKey === 'function' ? UI.getActiveMemberWalkupKey() : null;
    /** @type {Record<string, { name: string, raw: string }>} */
    var rosterMap = {};
    var wHtml = '';
    for (var i = 0; i < filtered.length; i++) {
      var item = filtered[i];
      var parsedItem = parseBpWalkupSong(item.walkup_song);
      if (!parsedItem) continue;
      var key = 'mod-roster-' + item.id;
      rosterMap[key] = { name: item.name || 'Member', raw: item.walkup_song };
      var isPlaying = activeKey === key;
      var startLbl = formatDjSeconds(parsedItem.clipStart || 0);
      var songTitle = parsedItem.trackName || parsedItem.label;
      wHtml += '<div class="ch-mod-item">';
      wHtml += '<div class="ch-mod-item-hdr" style="gap:6px;">';
      wHtml += '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;"><strong>' + escapeHtml(item.name || 'Member') + '</strong>' +
        (item.is_offline ? ' <span class="ch-badge" style="font-size:10px;">Offline</span>' : '') + '</span>';
      wHtml += '<button type="button" class="ch-thread-btn" data-walkup-play-key="' + key + '" style="flex-shrink:0;">' + (isPlaying ? '⏹ Stop' : '▶ Play') + '</button>';
      wHtml += '</div>';
      wHtml += '<div class="ch-mod-meta" title="' + escapeHtml(parsedItem.label) + '">🎵 ' + escapeHtml(songTitle) +
        (parsedItem.artistName ? (' — ' + escapeHtml(parsedItem.artistName)) : '') +
        ' • Start ' + escapeHtml(startLbl) + '</div>';
      wHtml += '</div>';
    }
    listEl.innerHTML = wHtml || '<div style="color:var(--ch-text-muted);font-size:12px;">No playable walk-up songs found.</div>';

    var playBtns = listEl.querySelectorAll('[data-walkup-play-key]');
    for (var b = 0; b < playBtns.length; b++) {
      playBtns[b].addEventListener('click', function () {
        var k = this.getAttribute('data-walkup-play-key') || '';
        var target = rosterMap[k];
        if (target && typeof UI.playMemberWalkupSong === 'function') {
          UI.playMemberWalkupSong(k, target.name, target.raw);
        }
      });
    }
  }

  function renderModerationPanel() {
    if (!isModeratorUser(null)) return;
    var reportsEl = el('ch-mod-reports-list');
    var usersEl = el('ch-mod-users-list');
    var me = Store.state.user;
    var isAdmin = Boolean(me && (me.isAdmin || me.role === 'admin'));

    if (reportsEl) {
      var reports = uiState.modReports || [];
      if (reports.length === 0) {
        reportsEl.innerHTML = '<div style="color:var(--ch-text-muted);">No reports submitted yet.</div>';
      } else {
        var rHtml = '';
        for (var i = 0; i < reports.length; i++) {
          var r = reports[i];
          var isOpen = (r.status || 'open') === 'open';
          var repUserId = r.target_user_id || r.reported_user_id;
          var repUserName = r.target_user_name || r.reported_user_name || ('User #' + repUserId);
          var repMsgId = r.target_message_id || r.message_id;
          var repMsgHidden = Boolean(r.message_hidden || r.message_hidden_at);
          rHtml += '<div class="ch-mod-item">';
          rHtml += '<div class="ch-mod-item-hdr">';
          rHtml += '<span>' + escapeHtml(r.target_type === 'message' ? '💬 Message' : '👤 User') + ': ' + escapeHtml(repUserName) + '</span>';
          rHtml += '<span class="ch-badge ' + (isOpen ? 'badge-muted' : 'badge-sunday') + '">' + escapeHtml(r.status || 'open') + '</span>';
          rHtml += '</div>';
          rHtml += '<div class="ch-mod-meta">By ' + escapeHtml(r.reporter_name || 'Player') + (r.created_at ? (' • ' + escapeHtml(formatTime(r.created_at))) : '') + '</div>';
          rHtml += '<div class="ch-mod-reason">Reason: ' + escapeHtml(r.reason || '') + '</div>';
          if (repMsgId) {
            rHtml += '<div class="ch-mod-meta">Message #' + repMsgId + (repMsgHidden ? ' (already hidden)' : '') + (r.message_preview ? (' — "' + escapeHtml(r.message_preview) + '"') : '') + '</div>';
          }
          if (isOpen) {
            rHtml += '<div class="ch-mod-actions">';
            if (repMsgId && !repMsgHidden) {
              rHtml += '<button type="button" class="ch-thread-btn" data-mod-hide-msg="' + repMsgId + '" data-mod-report-id="' + r.id + '">🙈 Hide Msg</button>';
            }
            if (repUserId) {
              rHtml += '<button type="button" class="ch-thread-btn" data-mod-mute-uid="' + repUserId + '" data-mod-mute-uname="' + escapeHtml(repUserName || 'Player') + '">🔇 Mute User</button>';
            }
            rHtml += '<button type="button" class="ch-thread-btn" data-mod-resolve-id="' + r.id + '" data-mod-status="resolved">✓ Resolve</button>';
            rHtml += '<button type="button" class="ch-thread-btn" data-mod-resolve-id="' + r.id + '" data-mod-status="dismissed">✕ Dismiss</button>';
            rHtml += '</div>';
          }
          rHtml += '</div>';
        }
        reportsEl.innerHTML = rHtml;

        var hideBtns = reportsEl.querySelectorAll('[data-mod-hide-msg]');
        for (var hb = 0; hb < hideBtns.length; hb++) {
          hideBtns[hb].addEventListener('click', function () {
            var mid = Number(this.getAttribute('data-mod-hide-msg'));
            var rid = Number(this.getAttribute('data-mod-report-id'));
            UI.openReasonModal({
              title: '🙈 Hide Reported Message #' + mid,
              desc: 'Provide a clear moderation reason shown to viewers.',
              submitLabel: 'Hide Message',
              onConfirm: function (reason) {
                return Store.hideMessage(mid, reason).then(function () {
                  return Store.resolveReport(rid, 'resolved', 'Message hidden: ' + reason);
                }).then(function () {
                  return loadModerationPanel();
                });
              }
            }, this);
          });
        }

        var muteBtns = reportsEl.querySelectorAll('[data-mod-mute-uid]');
        for (var mb = 0; mb < muteBtns.length; mb++) {
          muteBtns[mb].addEventListener('click', function () {
            var uid = Number(this.getAttribute('data-mod-mute-uid'));
            var uname = this.getAttribute('data-mod-mute-uname') || 'Player';
            UI.openReasonModal({
              title: '🔇 Blanket-Mute ' + uname,
              desc: 'Blocks Clubhouse messaging, reactions, uploads, DMs, and voice. Does not block pickup baseball RSVPs.',
              submitLabel: 'Blanket Mute',
              onConfirm: function (reason) {
                return Store.setUserGlobalMute(uid, true, reason).then(function () {
                  return loadModerationPanel();
                });
              }
            }, this);
          });
        }

        var resBtns = reportsEl.querySelectorAll('[data-mod-resolve-id]');
        for (var rb = 0; rb < resBtns.length; rb++) {
          resBtns[rb].addEventListener('click', function () {
            var rid = Number(this.getAttribute('data-mod-resolve-id'));
            var st = this.getAttribute('data-mod-status') || 'resolved';
            Store.resolveReport(rid, st, '').then(function () {
              loadModerationPanel();
            }).catch(function () {});
          });
        }
      }
    }

    renderModWalkupRoster();

    if (usersEl) {
      var mUsers = uiState.modUsers || [];
      var activeModKey = typeof UI.getActiveMemberWalkupKey === 'function' ? UI.getActiveMemberWalkupKey() : null;
      var showModWalkupBtns = isWalkupSongsEnabled();
      /** @type {Record<string, { name: string, raw: string }>} */
      var modUserWalkupMap = {};
      if (mUsers.length === 0) {
        usersEl.innerHTML = '<div style="color:var(--ch-text-muted);">No Clubhouse users loaded.</div>';
      } else {
        var uHtml = '';
        for (var j = 0; j < mUsers.length; j++) {
          var mu = mUsers[j];
          var isTargetAdmin = mu.role === 'admin';
          var isTargetMod = Boolean(mu.is_moderator || mu.isModerator || isTargetAdmin);
          var isTargetMuted = Boolean(mu.chat_muted || mu.chatMuted);
          var isSelf = me && Number(me.id) === Number(mu.id);
          var muParsedSong = showModWalkupBtns ? parseBpWalkupSong(mu.walkup_song) : null;
          var muWalkupKey = 'mod-user-' + mu.id;
          if (muParsedSong) modUserWalkupMap[muWalkupKey] = { name: mu.name || 'Player', raw: mu.walkup_song };

          uHtml += '<div class="ch-mod-item">';
          uHtml += '<div class="ch-mod-item-hdr">';
          uHtml += '<span>' + escapeHtml(mu.name || 'Player') + '</span>';
          uHtml += '<span>';
          if (isTargetAdmin) uHtml += '<span class="ch-badge role-admin">Admin</span> ';
          else if (isTargetMod) uHtml += '<span class="ch-badge role-mod">🛡️ Mod</span> ';
          if (isTargetMuted) uHtml += '<span class="ch-badge badge-muted">🔇 Muted</span>';
          uHtml += '</span>';
          uHtml += '</div>';
          if (isTargetMuted && (mu.chat_muted_reason || mu.chatMutedReason)) {
            uHtml += '<div class="ch-mod-meta">Mute reason: ' + escapeHtml(mu.chat_muted_reason || mu.chatMutedReason) + '</div>';
          }
          if ((!isSelf && !isTargetAdmin) || muParsedSong) {
            uHtml += '<div class="ch-mod-actions">';
            if (muParsedSong) {
              var muPlaying = activeModKey === muWalkupKey;
              var muTip = 'Play walk-up song: ' + (muParsedSong.trackName || muParsedSong.label) + ' (' + formatDjSeconds(muParsedSong.clipStart || 0) + ')';
              uHtml += '<button type="button" class="ch-thread-btn" data-walkup-play-key="' + muWalkupKey + '" data-walkup-compact="1" title="' + escapeHtml(muTip) + '">' + (muPlaying ? '⏹ 🎵' : '▶ 🎵') + '</button>';
            }
            if (!isSelf && !isTargetAdmin) {
              if (isAdmin || !isTargetMod) {
                if (isTargetMuted) {
                  uHtml += '<button type="button" class="ch-thread-btn" data-user-unmute-id="' + mu.id + '">🔊 Unmute</button>';
                } else {
                  uHtml += '<button type="button" class="ch-thread-btn" data-user-mute-id="' + mu.id + '" data-user-mute-name="' + escapeHtml(mu.name || 'Player') + '">🔇 Blanket Mute</button>';
                }
              }
              if (isAdmin) {
                uHtml += '<button type="button" class="ch-thread-btn" data-user-mod-toggle="' + mu.id + '" data-user-mod-next="' + (mu.is_moderator ? '0' : '1') + '">' + (mu.is_moderator ? 'Revoke 🛡️ Mod' : '🛡️ Grant Mod') + '</button>';
              }
            }
            uHtml += '</div>';
          }
          uHtml += '</div>';
        }
        usersEl.innerHTML = uHtml;

        var uWalkupBtns = usersEl.querySelectorAll('[data-walkup-play-key]');
        for (var uw = 0; uw < uWalkupBtns.length; uw++) {
          uWalkupBtns[uw].addEventListener('click', function () {
            var k = this.getAttribute('data-walkup-play-key') || '';
            var target = modUserWalkupMap[k];
            if (target && typeof UI.playMemberWalkupSong === 'function') {
              UI.playMemberWalkupSong(k, target.name, target.raw);
            }
          });
        }

        var uMuteBtns = usersEl.querySelectorAll('[data-user-mute-id]');
        for (var um = 0; um < uMuteBtns.length; um++) {
          uMuteBtns[um].addEventListener('click', function () {
            var uid = Number(this.getAttribute('data-user-mute-id'));
            var uname = this.getAttribute('data-user-mute-name') || 'Player';
            UI.openReasonModal({
              title: '🔇 Blanket-Mute ' + uname,
              desc: 'Blocks Clubhouse messages, reactions, uploads, DMs, and voice. Pickup baseball RSVPs remain unaffected.',
              submitLabel: 'Blanket Mute',
              onConfirm: function (reason) {
                return Store.setUserGlobalMute(uid, true, reason).then(function () {
                  renderMembersDirectory();
                  return loadModerationPanel();
                });
              }
            }, this);
          });
        }

        var uUnmuteBtns = usersEl.querySelectorAll('[data-user-unmute-id]');
        for (var uu = 0; uu < uUnmuteBtns.length; uu++) {
          uUnmuteBtns[uu].addEventListener('click', function () {
            var uid = Number(this.getAttribute('data-user-unmute-id'));
            Store.setUserGlobalMute(uid, false, '').then(function () {
              renderMembersDirectory();
              return loadModerationPanel();
            }).catch(function () {});
          });
        }

        var modToggleBtns = usersEl.querySelectorAll('[data-user-mod-toggle]');
        for (var mt = 0; mt < modToggleBtns.length; mt++) {
          modToggleBtns[mt].addEventListener('click', function () {
            var uid = Number(this.getAttribute('data-user-mod-toggle'));
            var nextMod = this.getAttribute('data-user-mod-next') === '1';
            Store.setUserModerator(uid, nextMod).then(function () {
              return loadModerationPanel();
            }).catch(function () {});
          });
        }
      }
    }
  }

  function loadStorageStatusWidget() {
    var badgeEl = el('ch-storage-provider-badge');
    var textEl = el('ch-storage-quota-text');
    var u = Store.state.user;
    if (!u || !(u.role === 'admin' || u.isAdmin)) return;

    Store.apiRequest('GET', '/api/admin/storage-status').then(function (res) {
      if (!res.ok || !res.data) return;
      var d = res.data;
      if (badgeEl) {
        badgeEl.textContent = d.storageProvider === 'gdrive' ? 'PBF Shared Drive' : 'Local Dev Fallback';
      }
      if (textEl) {
        var attCount = (d.chatDb && d.chatDb.attachments !== undefined)
          ? d.chatDb.attachments
          : (d.attachments ? d.attachments.completed_count : 0);
        textEl.textContent = 'Completed Attachments: ' + attCount + ' • Storage: PBF Shared Drive';
      }
    });
  }


  UI.openOrCreateDmWithUser = openOrCreateDmWithUser;
  UI.confirmAndTogglePeerBlock = confirmAndTogglePeerBlock;
  UI.renderMembersDirectory = renderMembersDirectory;
  UI.loadModerationPanel = loadModerationPanel;
  UI.renderModerationPanel = renderModerationPanel;
  UI.renderModWalkupRoster = renderModWalkupRoster;
  UI.loadStorageStatusWidget = loadStorageStatusWidget;
})();
