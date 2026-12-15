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
 * @fileoverview Pickup Baseball Clubhouse — WebRTC Voice Controls & Grid, Upcoming Event Card, Members Directory, Peer Block & Moderation Panel (`clubhouse/panels.js`).
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 *
 * TABLE OF CONTENTS:
 * 1. TURN Privacy Relay Toggle State & Voice Lounge Join/Grid (`syncPrivacyRelayToggleUi`, `handleJoinVoiceLounge`, `renderVoiceVideoTiles`)
 * 2. Embedded Upcoming Event Card, Quick RSVP & 28-Slot Batting Practice Grid (`loadUpcomingEventCard`, `renderUpcomingEventCard`)
 * 3. Members Directory, 1:1 DM Creation & Peer Block Controls (`renderMembersDirectory`, `confirmAndTogglePeerBlock`)
 * 4. Moderator Reports, Blanket Mutes & Storage Status Panel (`loadModerationPanel`, `renderModerationPanel`, `loadStorageStatusWidget`)
 * 5. Right Context Panel & Voice Bar DOM Event Wiring
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;

  var Store = root.ClubhouseStore = root.ClubhouseStore || /** @type {any} */ ({ state: {} });
  /** @type {any} */
  var UI = Store._ui = Store._ui || {};
  var uiState = UI.uiState;

  var el = UI.el;
  var escapeHtml = UI.escapeHtml;
  var tClubhouse = UI.tClubhouse;
  var isClubhouseBpEnabled = UI.isClubhouseBpEnabled;
  var showPeerBlockedFeedback = UI.showPeerBlockedFeedback;
  var handlePeerActionError = UI.handlePeerActionError;

  function isClubhouseTurnConfigured() {
    var RtcEngine = root.ClubhouseRTC;
    if (uiState.publicConfig && typeof uiState.publicConfig.turnConfigured === 'boolean') {
      if (uiState.publicConfig.turnConfigured) return true;
    }
    if (RtcEngine && typeof RtcEngine.isTurnConfigured === 'function') {
      return Boolean(RtcEngine.isTurnConfigured());
    }
    return false;
  }

  function syncPrivacyRelayToggleUi() {
    var RtcEngine = root.ClubhouseRTC;
    var relayCheckbox = el('ch-privacy-relay-toggle');
    if (!relayCheckbox) return;
    var turnConfigured = isClubhouseTurnConfigured();
    var u = Store && Store.state ? Store.state.user : null;
    var userWantsRelay = Boolean(u && (u.privacyRelayMode || u.privacy_relay_mode));

    var noteEl = el('ch-privacy-relay-turn-note');
    if (!noteEl && typeof document !== 'undefined' && relayCheckbox.parentNode) {
      noteEl = document.createElement('div');
      noteEl.id = 'ch-privacy-relay-turn-note';
      noteEl.style.cssText = 'font-size:11.5px;margin-top:-8px;margin-bottom:12px;';
      if (relayCheckbox.parentNode.parentNode && typeof relayCheckbox.parentNode.parentNode.insertBefore === 'function') {
        relayCheckbox.parentNode.parentNode.insertBefore(noteEl, relayCheckbox.parentNode.nextSibling || null);
      } else if (typeof relayCheckbox.parentNode.appendChild === 'function') {
        relayCheckbox.parentNode.appendChild(noteEl);
      }
    }

    if (!turnConfigured) {
      relayCheckbox.checked = false;
      relayCheckbox.disabled = true;
      if (typeof relayCheckbox.setAttribute === 'function') {
        relayCheckbox.setAttribute('aria-disabled', 'true');
      }
      var unavailMsg = tClubhouse(
        'rtc_turn_unavailable_note',
        'Unavailable: No TURN privacy relay server is configured on this deployment.'
      );
      relayCheckbox.title = unavailMsg;
      if (noteEl) {
        noteEl.textContent = unavailMsg;
        if (noteEl.style) noteEl.style.color = '#fbbf24';
        if (noteEl.classList && typeof noteEl.classList.remove === 'function') {
          noteEl.classList.remove('hidden');
        }
      }
      if (RtcEngine && RtcEngine.state) {
        RtcEngine.state.privacyRelayMode = false;
      }
    } else {
      relayCheckbox.disabled = false;
      if (typeof relayCheckbox.removeAttribute === 'function') {
        relayCheckbox.removeAttribute('aria-disabled');
      }
      relayCheckbox.checked = userWantsRelay;
      var availMsg = tClubhouse(
        'rtc_turn_available_note',
        'TURN privacy relay server is configured and ready.'
      );
      relayCheckbox.title = availMsg;
      if (noteEl) {
        noteEl.textContent = availMsg;
        if (noteEl.style) noteEl.style.color = 'var(--ch-text-secondary)';
        if (noteEl.classList && typeof noteEl.classList.remove === 'function') {
          noteEl.classList.remove('hidden');
        }
      }
      if (RtcEngine && RtcEngine.state) {
        RtcEngine.state.privacyRelayMode = relayCheckbox.checked;
      }
    }
  }

  function handleJoinVoiceLounge(channelId) {
    var RtcEngine = root.ClubhouseRTC;
    var userId = Store.state.user ? Store.state.user.id : undefined;
    return RtcEngine.joinVoiceChannel(channelId, userId).then(function (data) {
      var mediaStage = el('ch-media-stage');
      if (mediaStage) mediaStage.classList.remove('hidden');
      if (data && Array.isArray(data.participants)) {
        Store.state.voiceParticipants = data.participants;
        if (typeof UI.renderChannelSidebar === 'function') UI.renderChannelSidebar();
        renderVoiceVideoTiles();
      }
      return data;
    }).catch(function (err) {
      if (err && err.code === 'PEER_BLOCKED') {
        showPeerBlockedFeedback(err.message || tClubhouse('clubhouse.peer_blocked_voice_notice', '🚫 Voice calls are blocked between you and this member.'));
      } else {
        handlePeerActionError(err, 'Unable to join voice lounge.');
      }
      return null;
    });
  }

  function renderVoiceVideoTiles() {
    var RtcEngine = root.ClubhouseRTC;
    var grid = el('ch-video-grid');
    var stage = el('ch-media-stage');
    var voiceBar = el('ch-voice-status-bar');
    var voiceBarName = el('ch-voice-status-name');
    var hasActiveVoice = Boolean(RtcEngine && RtcEngine.state && RtcEngine.state.activeChannelId);
    if (voiceBar) {
      voiceBar.classList.toggle('hidden', !hasActiveVoice);
      if (hasActiveVoice && voiceBarName && typeof UI.findChannelInStore === 'function') {
        var activeCh = UI.findChannelInStore(RtcEngine.state.activeChannelId);
        voiceBarName.textContent = (activeCh && activeCh.name) ? activeCh.name : 'Voice Lounge';
      }
    }
    if (!grid || !stage || !RtcEngine || !RtcEngine.state) return;

    if (!RtcEngine.state.activeChannelId) {
      var existingViewerOff = el('ch-screen-viewer');
      if (existingViewerOff && existingViewerOff.parentNode) existingViewerOff.parentNode.removeChild(existingViewerOff);
      stage.classList.add('hidden');
      grid.innerHTML = '';
      return;
    }

    stage.classList.remove('hidden');
    var myUserId = (Store.state.user && Store.state.user.id) ? Number(Store.state.user.id) : (RtcEngine.state.userId ? Number(RtcEngine.state.userId) : null);
    var participants = Store.state.voiceParticipants || [];
    var html = '';
    for (var i = 0; i < participants.length; i++) {
      var p = participants[i];
      if (Number(p.channel_id) !== Number(RtcEngine.state.activeChannelId)) continue;
      var isSpeaking = RtcEngine.state.speakingUsers && RtcEngine.state.speakingUsers[p.user_id];
      var isLocalScreen = Boolean(myUserId && Number(p.user_id) === myUserId && RtcEngine.state.screenSharing);
      var pAvatar = typeof UI.getAvatarUrlForUser === 'function' ? UI.getAvatarUrlForUser(p.user_id, p.avatar_url || p.avatarUrl || '') : '';
      var pAvatarInner = (pAvatar && typeof UI.renderAvatarContentHtml === 'function')
        ? UI.renderAvatarContentHtml(pAvatar, p.user_name || 'Player', (p.user_name || 'P').charAt(0).toUpperCase())
        : escapeHtml((p.user_name || 'P').charAt(0).toUpperCase());
      html += '<div class="ch-video-tile' + (isSpeaking ? ' speaking' : '') + '" id="rtc-tile-' + p.user_id + '">';
      html += '<div class="ch-user-avatar' + (pAvatar ? ' has-avatar' : '') + '" style="margin-bottom:6px;">' + pAvatarInner + '</div>';
      html += '<div style="font-size:12.5px;font-weight:700;">' + escapeHtml(p.user_name) + '</div>';
      if (p.screen_sharing || isLocalScreen) {
        html += '<span class="ch-screen-pill" style="margin-top:4px;">Sharing Screen</span>';
      }
      html += '<video id="rtc-video-' + p.user_id + '" autoplay playsinline style="max-width:100%;max-height:140px;border-radius:6px;display:none;margin-top:4px;"></video>';
      html += '</div>';
    }
    grid.innerHTML = html;

    var peerIds = Object.keys(uiState.remoteStreams);
    /** @type {MediaStream|null} */
    var activeScreenStream = null;
    var activeScreenOwnerId = null;
    var isLocalScreenActive = false;

    for (var s = 0; s < peerIds.length; s++) {
      var pid = peerIds[s];
      var vidEl = /** @type {HTMLVideoElement|null} */ (el('rtc-video-' + pid));
      var rStream = uiState.remoteStreams[pid];
      if (vidEl && rStream) {
        try {
          vidEl.srcObject = rStream;
          vidEl.muted = Boolean((Store.isUserMutedByMe && Store.isUserMutedByMe(pid)) || (Store.isPeerBlockedByMe && Store.isPeerBlockedByMe(pid)));
          vidEl.style.display = 'block';
        } catch (e) { /* ignore video element srcObject attachment failure */ }
      }
      if (!activeScreenStream && rStream && typeof rStream.getVideoTracks === 'function' && rStream.getVideoTracks().length > 0) {
        activeScreenStream = rStream;
        activeScreenOwnerId = pid;
      }
    }

    if (myUserId && RtcEngine.state.screenSharing && RtcEngine.state.localScreenStream) {
      var myVidEl = /** @type {HTMLVideoElement|null} */ (el('rtc-video-' + myUserId));
      if (myVidEl) {
        try {
          myVidEl.srcObject = RtcEngine.state.localScreenStream;
          myVidEl.muted = true;
          myVidEl.style.display = 'block';
        } catch (e) { /* ignore local video element srcObject attachment failure */ }
      }
      if (!activeScreenStream) {
        activeScreenStream = RtcEngine.state.localScreenStream;
        activeScreenOwnerId = myUserId;
        isLocalScreenActive = true;
      }
    }

    var viewer = el('ch-screen-viewer');
    if (activeScreenStream) {
      var sharerName = isLocalScreenActive ? 'You' : 'Teammate';
      if (!isLocalScreenActive && activeScreenOwnerId !== null) {
        for (var k = 0; k < participants.length; k++) {
          if (String(participants[k].user_id) === String(activeScreenOwnerId) && participants[k].user_name) {
            sharerName = participants[k].user_name;
            break;
          }
        }
      }
      if (!viewer) {
        viewer = document.createElement('div');
        viewer.id = 'ch-screen-viewer';
        viewer.className = 'ch-screen-viewer';
        stage.insertBefore(viewer, grid);
      }
      viewer.innerHTML =
        '<div class="ch-screen-viewer-header">' +
          '<span>🖥️ ' + escapeHtml(sharerName) + (isLocalScreenActive ? ' are sharing your screen' : ' is sharing their screen') + '</span>' +
          '<div class="ch-screen-viewer-actions">' +
            '<button type="button" class="btn btn-outline btn-xs" id="btn-screen-fullscreen" style="padding:2px 8px;font-size:11.5px;">⛶ Fullscreen</button>' +
            (isLocalScreenActive ? '<button type="button" class="btn btn-outline btn-xs" id="btn-screen-stop" style="padding:2px 8px;font-size:11.5px;color:#fca5a5;border-color:rgba(252,165,165,0.5);">⏹ Stop Sharing</button>' : '') +
          '</div>' +
        '</div>' +
        '<video id="ch-screen-video" class="ch-screen-video" autoplay playsinline></video>';

      var screenVid = /** @type {HTMLVideoElement|null} */ (el('ch-screen-video'));
      if (screenVid) {
        try {
          screenVid.srcObject = activeScreenStream;
          screenVid.muted = isLocalScreenActive || Boolean((Store.isUserMutedByMe && Store.isUserMutedByMe(activeScreenOwnerId)) || (Store.isPeerBlockedByMe && Store.isPeerBlockedByMe(activeScreenOwnerId)));
        } catch (e) { /* ignore screen viewer srcObject failure */ }
      }
      var fsBtn = el('btn-screen-fullscreen');
      if (fsBtn && screenVid) {
        fsBtn.addEventListener('click', function () {
          if (screenVid && typeof screenVid.requestFullscreen === 'function') {
            screenVid.requestFullscreen().catch(function () {});
          }
        });
      }
      var stopBtn = el('btn-screen-stop');
      if (stopBtn) {
        stopBtn.addEventListener('click', function () {
          RtcEngine.toggleScreenShare().then(function () {
            renderVoiceVideoTiles();
          });
        });
      }
    } else if (viewer && viewer.parentNode) {
      viewer.parentNode.removeChild(viewer);
    }
  }

  var DJ_CLIP_DURATION = 10;
  var DJ_DEEZER_MAX_START = 30 - DJ_CLIP_DURATION;

  /** @type {{ lineup: Array<any>, activeSlot: number | null, isPlaying: boolean, audio: HTMLAudioElement | null, ytCtrl: { seekTo: (s: number, d?: number) => void, destroy: () => void } | null, stopTimer: any, previewCache: Record<string, string>, ytCache: Record<string, Array<{ videoId: string, title?: string, durationSec?: number }>>, playSeq: number }} */
  var djState = UI.djState = UI.djState || {
    lineup: [],
    activeSlot: null,
    isPlaying: false,
    audio: null,
    ytCtrl: null,
    stopTimer: null,
    previewCache: {},
    ytCache: {},
    playSeq: 0
  };

  var updateAtBatDjLineup = function (b) { return UI.updateAtBatDjLineup(b); };
  var parseBpWalkupSong = function (r) { return UI.parseBpWalkupSong(r); };
  var parseDjClipStart = function (v) { return UI.parseDjClipStart(v); };
  var formatDjSeconds = function (s) { return UI.formatDjSeconds(s); };
  var populateBpModFieldsForSlot = function (n) { return UI.populateBpModFieldsForSlot(n); };
  var hideBpModSongResults = function () { return UI.hideBpModSongResults(); };
  var populateBpModYtSelect = function (m, s) { return UI.populateBpModYtSelect(m, s); };
  var fetchBpModYtMatches = function (o) { return UI.fetchBpModYtMatches(o); };
  var syncBpModClipHint = function () { return UI.syncBpModClipHint(); };
  var playBpSlotWalkup = function (s) { return UI.playBpSlotWalkup(s); };
  var stepAtBatDj = function (d) { return UI.stepAtBatDj(d); };
  var canManageBp = function (u) { return UI.canManageBp(u); };
  var openBpModModal = function (p, t) { return UI.openBpModModal(p, t); };
  var closeBpModModal = function () { return UI.closeBpModModal(); };
  var loadModerationPanel = function () { return UI.loadModerationPanel(); };
  function loadUpcomingEventCard() {
    Store.apiRequest('GET', '/api/baseball/upcoming').then(function (res) {
      if (!res.ok || !res.data) return;
      uiState.upcomingData = res.data;
      renderUpcomingEventCard(res.data);
    });
  }

  function renderUpcomingEventCard(data) {
    var detailsEl = el('ch-sunday-details');
    var statusPill = el('ch-sunday-status-pill');
    var guestNoticeEl = el('ch-sunday-guest-notice');
    var rsvpGroupEl = el('ch-quick-rsvp-group');
    var bpCardEl = el('ch-bp-card');
    var dutiesCardEl = el('ch-duties-card');
    var checklistCardEl = el('ch-facilitator-checklist-card');
    var syncChanBtn = el('btn-sync-game-channel');
    var bpGrid = el('ch-bp-grid');
    var bpCountLabel = el('ch-bp-count-label');
    var dutiesEl = el('ch-duties-list');
    var yesBtn = el('btn-quick-rsvp-yes');
    var noBtn = el('btn-quick-rsvp-no');

    if (!detailsEl) return;
    var isLoggedIn = Boolean(Store.state.user);
    var ev = data ? data.event : null;

    if (!ev) {
      detailsEl.textContent = 'No upcoming public game scheduled yet.';
      if (guestNoticeEl) guestNoticeEl.classList.add('hidden');
      if (rsvpGroupEl) rsvpGroupEl.classList.toggle('hidden', !isLoggedIn);
      if (bpCardEl) bpCardEl.classList.toggle('hidden', !isLoggedIn || !isClubhouseBpEnabled());
      if (dutiesCardEl) dutiesCardEl.classList.toggle('hidden', !isLoggedIn);
      if (checklistCardEl) checklistCardEl.classList.toggle('hidden', !isLoggedIn);
      if (bpGrid) bpGrid.innerHTML = '';
      return;
    }

    if (statusPill) {
      statusPill.textContent = (ev.status || 'active').toUpperCase();
    }

    var attendees = Array.isArray(data.attendees) ? data.attendees : [];
    var totalPlayers = typeof data.total_players === 'number' ? data.total_players : 0;
    var myStatus = null;
    var currentUserId = Store.state.user ? Number(Store.state.user.id) : 0;

    if (attendees.length > 0) {
      totalPlayers = 0;
      for (var i = 0; i < attendees.length; i++) {
        totalPlayers += Number(attendees[i].players_count || 1);
        if (currentUserId && Number(attendees[i].user_id) === currentUserId) {
          myStatus = attendees[i].status;
        }
      }
    }

    var dateText = '';
    if (ev.event_date) {
      try {
        var parsedDate = new Date(ev.event_date);
        if (!isNaN(parsedDate.getTime())) {
          dateText = parsedDate.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles', timeZoneName: 'short' });
        }
      } catch (e) { /* fallback to empty dateText */ }
    }

    detailsEl.innerHTML =
      '<div style="font-weight:700;font-size:14px;color:var(--ch-text-primary);margin-bottom:4px;">' + escapeHtml(ev.title) + '</div>' +
      (dateText ? ('<div style="font-size:12px;color:var(--ch-text-secondary);margin-bottom:2px;">📅 ' + escapeHtml(dateText) + '</div>') : '') +
      '<div style="font-size:12px;color:var(--ch-text-secondary);">📍 ' + escapeHtml(ev.location || 'Bushrod Park Field 1') + '</div>' +
      '<div style="font-size:12px;color:var(--ch-text-secondary);margin-top:2px;">👥 <strong>' + totalPlayers + '</strong> / ' + (ev.max_players || 30) + ' Players Confirmed</div>';

    if (!isLoggedIn) {
      if (rsvpGroupEl) rsvpGroupEl.classList.add('hidden');
      if (bpCardEl) bpCardEl.classList.add('hidden');
      if (dutiesCardEl) dutiesCardEl.classList.add('hidden');
      if (checklistCardEl) checklistCardEl.classList.add('hidden');
      if (syncChanBtn) syncChanBtn.classList.add('hidden');
      if (guestNoticeEl) {
        guestNoticeEl.classList.remove('hidden');
        guestNoticeEl.innerHTML = isClubhouseBpEnabled()
          ? '🔒 <a href="/login.html" style="color:var(--ch-gold);text-decoration:underline;font-weight:700;">Sign in</a> to RSVP, claim Batting Practice slots, and view volunteer crew names.'
          : '🔒 <a href="/login.html" style="color:var(--ch-gold);text-decoration:underline;font-weight:700;">Sign in</a> to RSVP and view volunteer crew names.';
      }
      return;
    }

    var bpEnabled = isClubhouseBpEnabled();
    if (guestNoticeEl) guestNoticeEl.classList.add('hidden');
    if (rsvpGroupEl) rsvpGroupEl.classList.remove('hidden');
    if (bpCardEl) bpCardEl.classList.toggle('hidden', !bpEnabled);
    if (dutiesCardEl) dutiesCardEl.classList.remove('hidden');
    if (checklistCardEl) checklistCardEl.classList.remove('hidden');
    if (syncChanBtn) syncChanBtn.classList.remove('hidden');

    if (yesBtn) yesBtn.className = 'ch-rsvp-btn attending' + (myStatus === 'attending' ? ' active' : '');
    if (noBtn) noBtn.className = 'ch-rsvp-btn declined' + (myStatus === 'declined' ? ' active' : '');

    // Render 28-Slot Batting Practice Grid & At-Bat DJ Player
    var bpSignups = bpEnabled && Array.isArray(data.bp_signups) ? data.bp_signups : [];
    var slotMap = {};
    for (var b = 0; b < bpSignups.length; b++) {
      slotMap[Number(bpSignups[b].slot_number)] = bpSignups[b];
    }
    if (bpCountLabel) {
      bpCountLabel.textContent = bpSignups.length + '/28';
    }
    var isBpMod = canManageBp(Store.state.user);
    var modAddBtn = el('btn-bp-mod-add');
    if (modAddBtn) {
      modAddBtn.classList.toggle('hidden', !bpEnabled || !isBpMod);
    }
    updateAtBatDjLineup(bpEnabled ? bpSignups : []);
    if (bpGrid && bpEnabled) {
      var gridHtml = '';
      for (var s = 1; s <= 28; s++) {
        var taken = slotMap[s];
        var isMine = taken && currentUserId && Number(taken.user_id) === currentUserId;
        var isDjPlaying = djState.activeSlot === s && djState.isPlaying;
        var cls = 'ch-bp-slot' + (isMine ? ' mine' : (taken ? ' taken' : '')) + (isDjPlaying ? ' dj-playing' : '');
        var parsedSong = taken ? parseBpWalkupSong(taken.walkup_song) : null;
        var walkupShort = parsedSong ? (parsedSong.trackName || parsedSong.label) : '';
        var walkupFull = parsedSong ? parsedSong.label : '';
        var nameLine = taken ? ('#' + s + ' ' + (taken.player_name || '').split(' ')[0]) : ('#' + s + ' Open');
        var actionBadges = '';
        if (parsedSong) {
          actionBadges += '<span class="ch-bp-slot-play" data-bp-play-slot="' + s + '" title="Play ' + DJ_CLIP_DURATION + 's walk-up clip">' + (isDjPlaying ? '⏹' : '▶') + '</span>';
        }
        if (isBpMod && taken) {
          actionBadges += '<span class="ch-bp-slot-edit" data-bp-edit-slot="' + s + '" title="Edit batter or walk-up song">✏️</span>';
        }
        var innerHtml = '<span class="ch-bp-slot-name">' + escapeHtml(nameLine) + '</span>' +
          (walkupShort ? '<span class="ch-bp-slot-song">🎵 ' + escapeHtml(walkupShort) + '</span>' : '') +
          (actionBadges ? '<span class="ch-bp-slot-actions-row">' + actionBadges + '</span>' : '');
        var titleText = taken
          ? (taken.player_name + (walkupFull ? (' • 🎵 ' + walkupFull) : '') + (isBpMod ? ' (Click ✏️ to edit)' : ''))
          : ('Claim Slot #' + s);
        gridHtml += '<button type="button" class="' + cls + '" data-bp-slot="' + s + '" title="' + escapeHtml(titleText) + '">' + innerHtml + '</button>';
      }
      bpGrid.innerHTML = gridHtml;

      var playBadges = bpGrid.querySelectorAll('[data-bp-play-slot]');
      for (var p = 0; p < playBadges.length; p++) {
        playBadges[p].addEventListener('click', function (evClick) {
          evClick.stopPropagation();
          var playSlot = Number(this.getAttribute('data-bp-play-slot'));
          playBpSlotWalkup(playSlot);
        });
      }

      var editBadges = bpGrid.querySelectorAll('[data-bp-edit-slot]');
      for (var eb = 0; eb < editBadges.length; eb++) {
        editBadges[eb].addEventListener('click', function (evClick) {
          evClick.stopPropagation();
          var editSlot = Number(this.getAttribute('data-bp-edit-slot'));
          openBpModModal(editSlot, this);
        });
      }

      var slotBtns = bpGrid.querySelectorAll('[data-bp-slot]');
      for (var k = 0; k < slotBtns.length; k++) {
        slotBtns[k].addEventListener('click', function () {
          var slotNum = Number(this.getAttribute('data-bp-slot'));
          if (isBpMod && slotMap[slotNum]) {
            openBpModModal(slotNum, this);
            return;
          }
          handleQuickBpSlot(ev.id, slotNum);
        });
      }
    }

    // Render Volunteer Duties
    if (dutiesEl) {
      var duties = Array.isArray(data.duties) ? data.duties : [];
      if (duties.length === 0) {
        dutiesEl.textContent = 'Standard field duties configured.';
      } else {
        var dHtml = '';
        for (var d = 0; d < duties.length; d++) {
          var duty = duties[d];
          var assigned = Array.isArray(duty.assigned_players)
            ? duty.assigned_players
            : (Array.isArray(duty.assignments) ? duty.assignments : []);
          var names = [];
          for (var a = 0; a < assigned.length; a++) {
            names.push(assigned[a].name);
          }
          dHtml += '<div style="margin-bottom:5px;"><strong>' + escapeHtml(duty.title) + ':</strong> ' +
            (names.length > 0 ? '<span style="color:var(--ch-green);">' + escapeHtml(names.join(', ')) + '</span>' : '<span style="color:var(--ch-text-muted);">Open (' + (duty.slots_needed || 1) + ')</span>') +
            '</div>';
        }
        dutiesEl.innerHTML = dHtml;
      }
    }
  }

  function handleQuickRsvp(status) {
    if (!uiState.upcomingData || !uiState.upcomingData.event) return;
    var eventId = uiState.upcomingData.event.id;
    Store.apiRequest('POST', '/api/baseball/events/' + encodeURIComponent(eventId) + '/quick-rsvp', {
      status: status
    }).then(function (res) {
      if (res.ok) {
        loadUpcomingEventCard();
      }
    });
  }

  function handleQuickBpSlot(eventId, slotNumber) {
    Store.apiRequest('POST', '/api/baseball/events/' + encodeURIComponent(eventId) + '/quick-bp', {
      slot_number: slotNumber
    }).then(function () {
      loadUpcomingEventCard();
    });
  }

  function initPanelsDomEvents() {
    var RtcEngine = root.ClubhouseRTC;

    // Facilitator checklist persistence in localStorage
    var facCard = el('ch-facilitator-checklist-card');
    if (facCard) {
      var checks = facCard.querySelectorAll('input[type="checkbox"][data-check]');
      for (var cIdx = 0; cIdx < checks.length; cIdx++) {
        (function (checkbox) {
          var key = 'clubhouse_fac_check_' + checkbox.getAttribute('data-check');
          try {
            checkbox.checked = localStorage.getItem(key) === '1';
          } catch (e) { /* localStorage unavailable */ }
          checkbox.addEventListener('change', function () {
            try {
              localStorage.setItem(key, checkbox.checked ? '1' : '0');
            } catch (e) { /* localStorage unavailable */ }
          });
        })(/** @type {HTMLInputElement} */ (checks[cIdx]));
      }
    }

    var modRefreshReports = el('btn-mod-refresh-reports');
    var modRefreshUsers = el('btn-mod-refresh-users');
    var modRefreshWalkup = el('btn-mod-refresh-walkup');
    var modWalkupSearch = el('ch-mod-walkup-search');
    var modWalkupStop = el('btn-mod-walkup-stop');
    if (modRefreshReports) {
      modRefreshReports.addEventListener('click', function () { loadModerationPanel(); });
    }
    if (modRefreshUsers) {
      modRefreshUsers.addEventListener('click', function () { loadModerationPanel(); });
    }
    if (modRefreshWalkup) {
      modRefreshWalkup.addEventListener('click', function () { loadModerationPanel(); });
    }
    if (modWalkupSearch) {
      modWalkupSearch.addEventListener('input', function () {
        if (typeof UI.renderModWalkupRoster === 'function') UI.renderModWalkupRoster();
      });
    }
    if (modWalkupStop) {
      modWalkupStop.addEventListener('click', function () {
        if (typeof UI.stopMemberWalkup === 'function') UI.stopMemberWalkup('');
      });
    }

    // Quick RSVP buttons
    var rsvpYes = el('btn-quick-rsvp-yes');
    var rsvpNo = el('btn-quick-rsvp-no');
    if (rsvpYes) rsvpYes.addEventListener('click', function () { handleQuickRsvp('attending'); });
    if (rsvpNo) rsvpNo.addEventListener('click', function () { handleQuickRsvp('declined'); });

    // Sync game channel button
    var syncChanBtn = el('btn-sync-game-channel');
    if (syncChanBtn) {
      syncChanBtn.addEventListener('click', function () {
        if (!uiState.upcomingData || !uiState.upcomingData.event) return;
        Store.apiRequest('POST', '/api/baseball/events/' + encodeURIComponent(uiState.upcomingData.event.id) + '/sync-channel', {}).then(function (res) {
          if (res.ok) {
            Store.bootstrap();
          }
        });
      });
    }

    // Facilitator Balanced Team-Split Helper
    var splitBtn = el('btn-split-teams');
    var postSplitBtn = el('btn-post-team-split');
    var splitOut = el('ch-team-split-output');
    var lastSplitMessage = '';
    if (splitBtn && splitOut) {
      splitBtn.addEventListener('click', function () {
        var attendees = (uiState.upcomingData && Array.isArray(uiState.upcomingData.attendees)) ? uiState.upcomingData.attendees : [];
        var playing = [];
        for (var i = 0; i < attendees.length; i++) {
          if (attendees[i] && attendees[i].status === 'attending' && attendees[i].name) {
            playing.push(String(attendees[i].name).trim());
          }
        }
        if (playing.length < 2) {
          splitOut.textContent = 'Need at least 2 confirmed players to split teams.';
          splitOut.classList.remove('hidden');
          if (postSplitBtn) postSplitBtn.classList.add('hidden');
          return;
        }
        // Fisher-Yates shuffle
        for (var j = playing.length - 1; j > 0; j--) {
          var k = Math.floor(Math.random() * (j + 1));
          var tmp = playing[j];
          playing[j] = playing[k];
          playing[k] = tmp;
        }
        var teamA = [];
        var teamB = [];
        for (var p = 0; p < playing.length; p++) {
          if (p % 2 === 0) teamA.push(playing[p]);
          else teamB.push(playing[p]);
        }
        lastSplitMessage = '⚾ Sandlot Team Split (' + playing.length + ' players)\n🟢 Team Green (' + teamA.length + '): ' + teamA.join(', ') + '\n🟠 Team Orange (' + teamB.length + '): ' + teamB.join(', ');
        splitOut.innerHTML = '<div><strong>🟢 Team Green (' + teamA.length + '):</strong> ' + escapeHtml(teamA.join(', ')) + '</div>' +
          '<div style="margin-top:4px;"><strong>🟠 Team Orange (' + teamB.length + '):</strong> ' + escapeHtml(teamB.join(', ')) + '</div>';
        splitOut.classList.remove('hidden');
        if (postSplitBtn) postSplitBtn.classList.remove('hidden');
      });
    }
    if (postSplitBtn) {
      postSplitBtn.addEventListener('click', function () {
        if (!lastSplitMessage || !uiState.activeChannelId || typeof Store.sendMessage !== 'function') return;
        postSplitBtn.disabled = true;
        Store.sendMessage(uiState.activeChannelId, { content: lastSplitMessage }).then(function () {
          if (typeof window !== 'undefined' && window.PBFDialog && typeof window.PBFDialog.toast === 'function') {
            window.PBFDialog.toast('Posted team split to channel!', { type: 'success' });
          }
        }).catch(function () {}).finally(function () {
          postSplitBtn.disabled = false;
        });
      });
    }

    // Voice controls
    var muteBtn = el('btn-voice-mute');
    var deafenBtn = el('btn-voice-deafen');
    var screenBtn = el('btn-voice-screen');
    var leaveBtn = el('btn-voice-leave');

    if (muteBtn) {
      muteBtn.addEventListener('click', function () {
        if (!RtcEngine || !RtcEngine.state) return;
        var nextMuted = !RtcEngine.state.muted;
        muteBtn.classList.toggle('active-danger', nextMuted);
        RtcEngine.updateVoiceState({ muted: nextMuted });
      });
    }
    if (deafenBtn) {
      deafenBtn.addEventListener('click', function () {
        if (!RtcEngine || !RtcEngine.state) return;
        var nextDeaf = !RtcEngine.state.deafened;
        deafenBtn.classList.toggle('active-danger', nextDeaf);
        RtcEngine.updateVoiceState({ deafened: nextDeaf });
      });
    }
    if (screenBtn) {
      screenBtn.addEventListener('click', function () {
        if (!RtcEngine) return;
        RtcEngine.toggleScreenShare().then(function () {
          renderVoiceVideoTiles();
        });
      });
    }
    if (leaveBtn) {
      leaveBtn.addEventListener('click', function () {
        if (!RtcEngine) return;
        RtcEngine.leaveVoiceChannel().then(function () {
          renderVoiceVideoTiles();
          Store.pollDeltaSync();
        });
      });
    }

    var djPrevBtn = el('btn-bp-dj-prev');
    var djPlayBtn = el('btn-bp-dj-play');
    var djNextBtn = el('btn-bp-dj-next');
    if (djPrevBtn) {
      djPrevBtn.addEventListener('click', function () { stepAtBatDj(-1); });
    }
    if (djNextBtn) {
      djNextBtn.addEventListener('click', function () { stepAtBatDj(1); });
    }
    if (djPlayBtn) {
      djPlayBtn.addEventListener('click', function () {
        if (!djState.lineup.length) return;
        var targetSlot = djState.activeSlot != null ? djState.activeSlot : djState.lineup[0].slot;
        playBpSlotWalkup(targetSlot);
      });
    }

    // Mod / Organizer BP Batter & Walk-Up Song Modal wiring
    var modAddBtn = el('btn-bp-mod-add');
    var modModal = el('ch-bp-mod-modal');
    var modCloseBtn = el('btn-close-bp-mod-modal');
    var modCancelBtn = el('btn-cancel-bp-mod-modal');
    var modForm = el('ch-bp-mod-form');
    var modSlotSel = el('bp-mod-slot');
    var modMemberSel = el('bp-mod-member');
    var modNameInput = el('bp-mod-name');
    var modSongInput = el('bp-mod-song-input');
    var modSongResults = el('bp-mod-song-results');
    var modClearSongBtn = el('btn-bp-mod-clear-song');
    var modClipInput = el('bp-mod-clip-start');
    var modYtSel = el('bp-mod-yt-select');
    var modRemoveBtn = el('btn-bp-mod-remove');

    if (modAddBtn) {
      modAddBtn.addEventListener('click', function () { openBpModModal(0, this); });
    }
    if (modCloseBtn) modCloseBtn.addEventListener('click', closeBpModModal);
    if (modCancelBtn) modCancelBtn.addEventListener('click', closeBpModModal);
    if (modModal) {
      modModal.addEventListener('click', function (evClick) {
        if (evClick.target === modModal) closeBpModModal();
      });
    }
    if (modSlotSel) {
      modSlotSel.addEventListener('change', function () {
        populateBpModFieldsForSlot(Number(modSlotSel.value || 1));
      });
    }
    if (modMemberSel) {
      modMemberSel.addEventListener('change', function () {
        var selectedOpt = modMemberSel.options && modMemberSel.selectedIndex >= 0 ? modMemberSel.options[modMemberSel.selectedIndex] : null;
        if (modMemberSel.value && selectedOpt && modNameInput) {
          modNameInput.value = selectedOpt.textContent || '';
        }
        var chosenId = Number(modMemberSel.value || 0);
        if (chosenId > 0 && modSongInput && !modSongInput.value.trim()) {
          var matchedMember = null;
          var membersList = Array.isArray(Store.state.members) ? Store.state.members : [];
          for (var mi = 0; mi < membersList.length; mi++) {
            if (Number(membersList[mi].id || membersList[mi].user_id) === chosenId) {
              matchedMember = membersList[mi];
              break;
            }
          }
          var rawSong = matchedMember && matchedMember.walkup_song ? matchedMember.walkup_song : '';
          if (!rawSong && Array.isArray(uiState.modWalkupRoster)) {
            for (var ri = 0; ri < uiState.modWalkupRoster.length; ri++) {
              if (Number(uiState.modWalkupRoster[ri].id) === chosenId && uiState.modWalkupRoster[ri].walkup_song) {
                rawSong = uiState.modWalkupRoster[ri].walkup_song;
                break;
              }
            }
          }
          var parsedMemberSong = parseBpWalkupSong(rawSong);
          if (parsedMemberSong) {
            UI.bpModState.selectedSong = parsedMemberSong;
            modSongInput.value = parsedMemberSong.label || '';
            if (modClipInput) modClipInput.value = formatDjSeconds(parsedMemberSong.clipStart || 0);
            populateBpModYtSelect([], parsedMemberSong.youtubeId || '');
            syncBpModClipHint();
            if (parsedMemberSong.clipStart > DJ_DEEZER_MAX_START || parsedMemberSong.youtubeId) {
              fetchBpModYtMatches(parsedMemberSong);
            }
          }
        }
      });
    }
    if (modClearSongBtn) {
      modClearSongBtn.addEventListener('click', function () {
        UI.bpModState.selectedSong = null;
        UI.bpModState.ytMatches = [];
        if (modSongInput) modSongInput.value = '';
        if (modClipInput) modClipInput.value = '0:00';
        hideBpModSongResults();
        populateBpModYtSelect([], '');
        syncBpModClipHint();
      });
    }
    if (modClipInput) {
      modClipInput.addEventListener('input', syncBpModClipHint);
      modClipInput.addEventListener('change', function () {
        var secs = parseDjClipStart(modClipInput.value);
        modClipInput.value = formatDjSeconds(secs);
        syncBpModClipHint();
        if (secs > DJ_DEEZER_MAX_START && UI.bpModState.selectedSong && !UI.bpModState.ytMatches.length) {
          fetchBpModYtMatches(UI.bpModState.selectedSong);
        }
      });
    }
    if (modYtSel) {
      modYtSel.addEventListener('change', function () {
        var vid = modYtSel.value || '';
        if (!UI.bpModState.selectedSong && modSongInput && modSongInput.value.trim()) {
          UI.bpModState.selectedSong = parseBpWalkupSong(modSongInput.value.trim());
        }
        if (UI.bpModState.selectedSong) {
          UI.bpModState.selectedSong.youtubeId = vid;
          var opt = modYtSel.options && modYtSel.selectedIndex >= 0 ? modYtSel.options[modYtSel.selectedIndex] : null;
          UI.bpModState.selectedSong.youtubeTitle = opt ? (opt.textContent || '') : '';
        }
      });
    }
    if (modSongInput && modSongResults) {
      modSongInput.addEventListener('input', function () {
        var q = modSongInput.value.trim();
        var api = root.API;
        var directYtId = api && typeof api.getYouTubeId === 'function' ? api.getYouTubeId(q) : null;
        if (directYtId) {
          if (UI.bpModState.searchTimer) clearTimeout(UI.bpModState.searchTimer);
          hideBpModSongResults();
          var pastedStart = api && typeof api.getYouTubeStartSeconds === 'function' ? api.getYouTubeStartSeconds(q) : 0;
          UI.bpModState.selectedSong = {
            label: q.slice(0, 140),
            trackName: 'YouTube Walk-Up Clip',
            artistName: '',
            deezerId: '',
            previewUrl: '',
            durationSec: Math.max(240, pastedStart + DJ_CLIP_DURATION),
            clipStart: pastedStart,
            youtubeId: directYtId,
            youtubeTitle: 'YouTube (' + directYtId + ')',
            clipUrl: ''
          };
          if (modClipInput && pastedStart > 0) modClipInput.value = formatDjSeconds(pastedStart);
          populateBpModYtSelect([], directYtId);
          syncBpModClipHint();
          return;
        }
        if (UI.bpModState.selectedSong && UI.bpModState.selectedSong.label !== q) {
          UI.bpModState.selectedSong = null;
          UI.bpModState.ytMatches = [];
        }
        syncBpModClipHint();
        if (UI.bpModState.searchTimer) clearTimeout(UI.bpModState.searchTimer);
        if (q.length < 2) {
          hideBpModSongResults();
          return;
        }
        UI.bpModState.searchTimer = setTimeout(function () {
          UI.bpModState.lastQuery = q;
          modSongResults.innerHTML = '<div style="padding:7px 9px;font-size:11.5px;color:var(--ch-text-muted);">Searching songs...</div>';
          modSongResults.classList.remove('hidden');
          Store.apiRequest('GET', '/api/auth/music-search?q=' + encodeURIComponent(q)).then(function (res) {
            if (!modSongInput || modSongInput.value.trim() !== UI.bpModState.lastQuery) return;
            var items = (res && res.ok && res.data && Array.isArray(res.data.results)) ? res.data.results : [];
            if (!items.length) {
              modSongResults.innerHTML = '<div style="padding:7px 9px;font-size:11.5px;color:var(--ch-text-muted);">No matches — you can still save this text or paste a YouTube link.</div>';
              return;
            }
            modSongResults.innerHTML = '';
            for (var idx = 0; idx < items.length; idx++) {
              (function (item) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'ch-bp-song-option';
                if (item.artworkUrl) {
                  var thumb = document.createElement('img');
                  thumb.src = item.artworkUrl;
                  thumb.alt = '';
                  thumb.style.cssText = 'width:32px;height:32px;border-radius:4px;object-fit:cover;flex-shrink:0;';
                  btn.appendChild(thumb);
                }
                var txt = document.createElement('div');
                txt.style.cssText = 'flex:1;min-width:0;';
                var t1 = document.createElement('div');
                t1.style.cssText = 'font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
                t1.textContent = item.trackName || item.label || '';
                txt.appendChild(t1);
                if (item.artistName) {
                  var t2 = document.createElement('div');
                  t2.style.cssText = 'font-size:11px;color:var(--ch-text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
                  t2.textContent = item.artistName + (item.albumName ? (' • ' + item.albumName) : '');
                  txt.appendChild(t2);
                }
                btn.appendChild(txt);
                btn.addEventListener('click', function () {
                  modSongInput.value = item.label || '';
                  UI.bpModState.selectedSong = {
                    label: item.label || '',
                    trackName: item.trackName || '',
                    artistName: item.artistName || '',
                    albumName: item.albumName || '',
                    releaseYear: item.releaseYear || '',
                    artworkUrl: item.artworkUrl || '',
                    deezerId: item.deezerId || '',
                    previewUrl: item.previewUrl || '',
                    durationSec: Number(item.durationSec) > 0 ? Math.round(Number(item.durationSec)) : 0,
                    clipStart: modClipInput ? parseDjClipStart(modClipInput.value) : 0,
                    youtubeId: '',
                    youtubeTitle: '',
                    clipUrl: ''
                  };
                  hideBpModSongResults();
                  syncBpModClipHint();
                  fetchBpModYtMatches(UI.bpModState.selectedSong);
                });
                modSongResults.appendChild(btn);
              })(items[idx]);
            }
          }).catch(function () { hideBpModSongResults(); });
        }, 280);
      });
    }
    if (modRemoveBtn) {
      modRemoveBtn.addEventListener('click', function () {
        if (!uiState.upcomingData || !uiState.upcomingData.event || !modSlotSel) return;
        var slotNum = Number(modSlotSel.value || 0);
        if (!slotNum) return;
        modRemoveBtn.disabled = true;
        Store.apiRequest('POST', '/api/baseball/events/' + encodeURIComponent(uiState.upcomingData.event.id) + '/quick-bp', {
          action: 'release',
          slot_number: slotNum
        }).then(function (res) {
          modRemoveBtn.disabled = false;
          if (!res.ok) {
            var st = el('ch-bp-mod-status');
            if (st) st.textContent = (res.data && res.data.error) || 'Failed to remove BP slot.';
            return;
          }
          closeBpModModal();
          loadUpcomingEventCard();
        }).catch(function () {
          modRemoveBtn.disabled = false;
        });
      });
    }
    if (modForm) {
      modForm.addEventListener('submit', function (evSub) {
        evSub.preventDefault();
        if (!uiState.upcomingData || !uiState.upcomingData.event) return;
        var statusEl = el('ch-bp-mod-status');
        var saveBtn = el('btn-save-bp-mod');
        var slotNum = modSlotSel ? Number(modSlotSel.value || 1) : 1;
        var playerName = modNameInput ? modNameInput.value.trim() : '';
        var targetUserId = (modMemberSel && modMemberSel.value) ? Number(modMemberSel.value) : null;
        var songRaw = modSongInput ? modSongInput.value.trim() : '';
        var clipStart = modClipInput ? parseDjClipStart(modClipInput.value) : 0;

        if (!playerName) {
          if (statusEl) statusEl.textContent = 'Please enter a batter name.';
          return;
        }

        var walkupSongPayload = '';
        if (songRaw) {
          var chosen = (UI.bpModState.selectedSong && UI.bpModState.selectedSong.label === songRaw)
            ? Object.assign({}, UI.bpModState.selectedSong)
            : parseBpWalkupSong(songRaw);
          if (chosen) {
            chosen.clipStart = clipStart;
            if (modYtSel && modYtSel.value && /^[A-Za-z0-9_-]{11}$/.test(modYtSel.value)) {
              chosen.youtubeId = modYtSel.value;
            }
            var toSave = {
              label: chosen.label || songRaw,
              trackName: chosen.trackName || '',
              artistName: chosen.artistName || '',
              albumName: chosen.albumName || '',
              releaseYear: chosen.releaseYear || '',
              artworkUrl: chosen.artworkUrl || '',
              deezerId: chosen.deezerId || '',
              durationSec: Number(chosen.durationSec) > 0 ? Math.min(3600, Math.round(Number(chosen.durationSec))) : 0,
              clipStart: clipStart,
              youtubeId: chosen.youtubeId || '',
              youtubeTitle: chosen.youtubeTitle ? String(chosen.youtubeTitle).slice(0, 100) : '',
              clipUrl: chosen.clipUrl || ''
            };
            if (!toSave.deezerId && chosen.previewUrl) {
              toSave.previewUrl = chosen.previewUrl;
            }
            walkupSongPayload = JSON.stringify(toSave);
          } else {
            walkupSongPayload = songRaw;
          }
        }

        if (statusEl) statusEl.textContent = '';
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving...';
        }

        Store.apiRequest('POST', '/api/baseball/events/' + encodeURIComponent(uiState.upcomingData.event.id) + '/quick-bp', {
          action: 'mod_assign',
          slot_number: slotNum,
          player_name: playerName,
          target_user_id: targetUserId,
          walkup_song: walkupSongPayload
        }).then(function (res) {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save Batter';
          }
          if (!res.ok) {
            if (statusEl) statusEl.textContent = (res.data && res.data.error) || 'Failed to save batter.';
            return;
          }
          closeBpModModal();
          loadUpcomingEventCard();
        }).catch(function () {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save Batter';
          }
          if (statusEl) statusEl.textContent = 'Network error saving batter.';
        });
      });
    }
  }

  UI.loadUpcomingEventCard = loadUpcomingEventCard;
  UI.renderUpcomingEventCard = renderUpcomingEventCard;
  UI.renderVoiceVideoTiles = renderVoiceVideoTiles;
  UI.syncPrivacyRelayToggleUi = syncPrivacyRelayToggleUi;
  UI.isClubhouseTurnConfigured = isClubhouseTurnConfigured;
  UI.handleJoinVoiceLounge = handleJoinVoiceLounge;
  UI.initPanelsDomEvents = initPanelsDomEvents;
})();
