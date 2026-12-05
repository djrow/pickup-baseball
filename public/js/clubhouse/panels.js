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
  var formatTime = UI.formatTime;
  var tClubhouse = UI.tClubhouse;
  var isClubhouseBpEnabled = UI.isClubhouseBpEnabled;
  var isMemberRole = UI.isMemberRole;
  var isModeratorUser = UI.isModeratorUser;
  var abbreviateMemberNames = UI.abbreviateMemberNames;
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
  var djState = {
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

  function formatDjSeconds(secs) {
    var s = Math.max(0, Math.round(Number(secs) || 0));
    var m = Math.floor(s / 60);
    var rem = s % 60;
    return m + ':' + (rem < 10 ? '0' : '') + rem;
  }

  function parseDjClipStart(val) {
    if (typeof val === 'string' && val.indexOf(':') !== -1) {
      var parts = val.trim().split(':');
      if (parts.length === 2) {
        var mins = parseInt(parts[0], 10);
        var secs = parseInt(parts[1], 10);
        if (!isNaN(mins) && !isNaN(secs) && mins >= 0 && secs >= 0) {
          return Math.min(3600, mins * 60 + secs);
        }
      }
    }
    var n = Number(val);
    if (!isFinite(n) || n < 0) return 0;
    return Math.min(3600, Math.round(n));
  }

  function parseBpWalkupSong(raw) {
    if (!raw) return null;
    var s = String(raw).trim();
    if (!s) return null;
    if (s.charAt(0) === '{') {
      try {
        var obj = JSON.parse(s);
        if (obj && typeof obj === 'object' && obj.label) {
          var rawStart = (obj.youtubeStart && Number(obj.youtubeStart) > DJ_DEEZER_MAX_START)
            ? parseDjClipStart(obj.youtubeStart)
            : parseDjClipStart(obj.clipStart);
          return {
            label: String(obj.label).slice(0, 140),
            trackName: obj.trackName ? String(obj.trackName).slice(0, 80) : '',
            artistName: obj.artistName ? String(obj.artistName).slice(0, 60) : '',
            deezerId: obj.deezerId ? String(obj.deezerId).replace(/\D/g, '').slice(0, 15) : '',
            previewUrl: typeof obj.previewUrl === 'string' && obj.previewUrl.indexOf('https://') === 0 ? obj.previewUrl : '',
            durationSec: Number(obj.durationSec) > 0 ? Math.min(3600, Math.round(Number(obj.durationSec))) : 0,
            clipStart: rawStart,
            youtubeId: typeof obj.youtubeId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(obj.youtubeId) ? obj.youtubeId : '',
            youtubeTitle: obj.youtubeTitle ? String(obj.youtubeTitle).slice(0, 100) : '',
            clipUrl: typeof obj.clipUrl === 'string' && obj.clipUrl.indexOf('/api/auth/walkup-clip/') === 0 ? obj.clipUrl : ''
          };
        }
      } catch (e) { /* fall through */ }
    }
    var api = root.API;
    var pastedYtId = api && typeof api.getYouTubeId === 'function' ? api.getYouTubeId(s) : null;
    if (pastedYtId) {
      var pastedStart = api && typeof api.getYouTubeStartSeconds === 'function' ? api.getYouTubeStartSeconds(s) : 0;
      return {
        label: s.slice(0, 140),
        trackName: 'YouTube Walk-Up Clip',
        artistName: '',
        deezerId: '',
        previewUrl: '',
        durationSec: 0,
        clipStart: pastedStart,
        youtubeId: pastedYtId,
        youtubeTitle: 'YouTube (' + pastedYtId + ')',
        clipUrl: ''
      };
    }
    return { label: s, trackName: s, artistName: '', deezerId: '', previewUrl: '', durationSec: 0, clipStart: 0, youtubeId: '', youtubeTitle: '', clipUrl: '' };
  }

  function syncDjBarUi(statusOverride) {
    var djBar = el('ch-bp-dj-bar');
    var nowEl = el('ch-bp-dj-now');
    var playBtn = el('btn-bp-dj-play');
    if (!djBar) return;
    if (!djState.lineup.length) {
      djBar.classList.add('hidden');
      return;
    }
    djBar.classList.remove('hidden');
    if (playBtn) {
      playBtn.textContent = djState.isPlaying ? '⏹' : '▶';
      playBtn.title = djState.isPlaying ? 'Stop walk-up clip' : ('Play ' + DJ_CLIP_DURATION + '-second walk-up clip');
    }
    if (nowEl) {
      if (statusOverride) {
        nowEl.textContent = statusOverride;
      } else {
        var entry = null;
        for (var i = 0; i < djState.lineup.length; i++) {
          if (djState.lineup[i].slot === djState.activeSlot) {
            entry = djState.lineup[i];
            break;
          }
        }
        if (!entry) entry = djState.lineup[0];
        if (entry) {
          var startSec = entry.song.clipStart || 0;
          var isYtRoute = Boolean(
            !entry.song.clipUrl &&
            (startSec > DJ_DEEZER_MAX_START || (entry.song.youtubeId && !entry.song.deezerId && !entry.song.previewUrl))
          );
          var clipLabel = entry.song.clipUrl
            ? ('Custom ' + DJ_CLIP_DURATION + 's')
            : ((isYtRoute ? 'YT ' : '') + formatDjSeconds(startSec) + '–' + formatDjSeconds(startSec + DJ_CLIP_DURATION));
          nowEl.textContent = (djState.isPlaying ? '♪ ' : '') + '#' + entry.slot + ' ' + entry.playerName + ' — ' +
            (entry.song.trackName || entry.song.label) + ' (' + clipLabel + ')';
        }
      }
    }
    var bpGrid = el('ch-bp-grid');
    if (bpGrid) {
      var btns = bpGrid.querySelectorAll('[data-bp-slot]');
      for (var k = 0; k < btns.length; k++) {
        var sNum = Number(btns[k].getAttribute('data-bp-slot'));
        var isActive = djState.isPlaying && djState.activeSlot === sNum;
        btns[k].classList.toggle('dj-playing', isActive);
        var badge = btns[k].querySelector('[data-bp-play-slot]');
        if (badge) badge.textContent = isActive ? '⏹' : '▶';
      }
    }
  }

  function stopAtBatDj() {
    djState.playSeq++;
    if (djState.stopTimer) {
      clearTimeout(djState.stopTimer);
      djState.stopTimer = null;
    }
    if (djState.audio) {
      try { djState.audio.pause(); } catch (e) { /* ignore */ }
    }
    if (djState.ytCtrl) {
      try { djState.ytCtrl.destroy(); } catch (e) { /* ignore */ }
      djState.ytCtrl = null;
    }
    var ytWrap = el('ch-bp-dj-yt-wrap');
    if (ytWrap) {
      ytWrap.innerHTML = '';
      ytWrap.classList.add('hidden');
    }
    djState.isPlaying = false;
    syncDjBarUi();
  }

  function resolveDjYoutubeCandidates(song) {
    var q = (song.trackName && song.artistName) ? (song.trackName + ' ' + song.artistName + ' official audio') : (song.label || '');
    if (!q) return Promise.resolve([]);
    var cacheKey = q + '|' + String(song.durationSec || 0);
    if (Array.isArray(djState.ytCache[cacheKey])) {
      return Promise.resolve(djState.ytCache[cacheKey]);
    }
    var url = '/api/auth/youtube-search?q=' + encodeURIComponent(q) + '&duration=' + encodeURIComponent(String(song.durationSec || 0));
    return Store.apiRequest('GET', url).then(function (res) {
      var list = (res && res.ok && res.data && Array.isArray(res.data.results)) ? res.data.results : [];
      djState.ytCache[cacheKey] = list;
      return list;
    }).catch(function () { return []; });
  }

  function playAtBatYoutube(entry, clipStart, seq, triedIds) {
    var ytWrap = el('ch-bp-dj-yt-wrap');
    var api = root.API;
    if (!ytWrap || !api || typeof api.mountYouTubeClipPlayer !== 'function') {
      djState.isPlaying = false;
      syncDjBarUi('YouTube player unavailable.');
      return;
    }

    var mountVideo = function (videoId) {
      if (seq !== djState.playSeq || !djState.isPlaying || djState.activeSlot !== entry.slot) return;
      if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        djState.isPlaying = false;
        syncDjBarUi('No playable YouTube match for #' + entry.slot + ' ' + entry.playerName);
        return;
      }

      if (djState.ytCtrl) {
        try { djState.ytCtrl.destroy(); } catch (e) { /* ignore */ }
        djState.ytCtrl = null;
      }

      ytWrap.classList.remove('hidden');
      syncDjBarUi('Loading #' + entry.slot + ' ' + entry.playerName + ' at ' + formatDjSeconds(clipStart) + '...');

      djState.ytCtrl = api.mountYouTubeClipPlayer(ytWrap, {
        videoId: videoId,
        startSec: clipStart,
        durationSec: DJ_CLIP_DURATION,
        height: 180,
        title: 'At-Bat DJ YouTube walk-up clip',
        onPlaying: function () {
          if (seq !== djState.playSeq) return;
          syncDjBarUi();
        },
        onEnded: function () {
          if (seq !== djState.playSeq) return;
          stopAtBatDj();
        },
        onError: function (code) {
          if (seq !== djState.playSeq) return;
          triedIds[videoId] = true;
          resolveDjYoutubeCandidates(entry.song).then(function (list) {
            if (seq !== djState.playSeq) return;
            var nextId = '';
            for (var i = 0; i < list.length; i++) {
              if (list[i] && list[i].videoId && !triedIds[list[i].videoId]) {
                nextId = list[i].videoId;
                break;
              }
            }
            if (nextId) {
              syncDjBarUi('Embed blocked (code ' + code + ') — trying next match...');
              mountVideo(nextId);
            } else {
              syncDjBarUi('YouTube blocked embed (code ' + code + ') — use link below');
            }
          });
        }
      });
    };

    if (entry.song.youtubeId && !triedIds[entry.song.youtubeId]) {
      mountVideo(entry.song.youtubeId);
      return;
    }

    syncDjBarUi('Finding YouTube match for #' + entry.slot + ' ' + entry.playerName + '...');
    resolveDjYoutubeCandidates(entry.song).then(function (list) {
      if (seq !== djState.playSeq) return;
      var firstId = '';
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].videoId && !triedIds[list[i].videoId]) {
          firstId = list[i].videoId;
          break;
        }
      }
      if (firstId) entry.song.youtubeId = firstId;
      mountVideo(firstId);
    });
  }

  function updateAtBatDjLineup(bpSignups) {
    var list = [];
    for (var i = 0; i < bpSignups.length; i++) {
      var row = bpSignups[i];
      var parsed = parseBpWalkupSong(row.walkup_song);
      if (parsed) {
        list.push({
          slot: Number(row.slot_number),
          playerName: (row.player_name || 'Batter').split(' ')[0],
          song: parsed
        });
      }
    }
    list.sort(function (a, b) { return a.slot - b.slot; });
    djState.lineup = list;
    if (!list.length) {
      djState.activeSlot = null;
      stopAtBatDj();
      return;
    }
    var found = false;
    for (var j = 0; j < list.length; j++) {
      if (list[j].slot === djState.activeSlot) {
        found = true;
        break;
      }
    }
    if (!found) {
      if (djState.isPlaying) stopAtBatDj();
      djState.activeSlot = list[0].slot;
    }
    syncDjBarUi();
  }

  function playBpSlotWalkup(slotNumber) {
    var entry = null;
    for (var i = 0; i < djState.lineup.length; i++) {
      if (djState.lineup[i].slot === Number(slotNumber)) {
        entry = djState.lineup[i];
        break;
      }
    }
    if (!entry) return;

    if (djState.isPlaying && djState.activeSlot === entry.slot) {
      stopAtBatDj();
      return;
    }

    stopAtBatDj();
    var seq = ++djState.playSeq;
    djState.activeSlot = entry.slot;
    djState.isPlaying = true;

    var clipStart = entry.song.clipStart || 0;

    // Priority 1: Custom uploaded Drive audio clip
    if (entry.song.clipUrl) {
      if (!djState.audio) {
        djState.audio = new Audio();
        djState.audio.preload = 'auto';
      }
      var playCustomClip = function () {
        if (seq !== djState.playSeq || !djState.audio || !djState.isPlaying || djState.activeSlot !== entry.slot) return;
        try { djState.audio.currentTime = 0; } catch (e) { /* ignore */ }
        var p = djState.audio.play();
        syncDjBarUi();
        if (djState.stopTimer) clearTimeout(djState.stopTimer);
        djState.stopTimer = setTimeout(function () {
          stopAtBatDj();
        }, DJ_CLIP_DURATION * 1000);
        if (p && typeof p.catch === 'function') {
          p.catch(function () {
            stopAtBatDj();
            syncDjBarUi('Playback blocked by browser autoplay policy.');
          });
        }
      };
      djState.audio.onended = function () { stopAtBatDj(); };
      djState.audio.onerror = function () {
        stopAtBatDj();
        syncDjBarUi('Unable to load uploaded clip.');
      };
      if (djState.audio.src.indexOf(entry.song.clipUrl) === -1) {
        djState.audio.src = entry.song.clipUrl;
        djState.audio.onloadedmetadata = function () {
          if (djState.audio) djState.audio.onloadedmetadata = null;
          playCustomClip();
        };
        djState.audio.load();
      } else {
        playCustomClip();
      }
      return;
    }

    // Priority 2: Past 20s or YouTube-only clip -> start YouTube player at the selected timestamp
    var isYoutubeOnly = Boolean(entry.song.youtubeId && !entry.song.deezerId && !entry.song.previewUrl);
    if (clipStart > DJ_DEEZER_MAX_START || isYoutubeOnly) {
      playAtBatYoutube(entry, clipStart, seq, {});
      return;
    }

    // Priority 3: Deezer / iTunes 30s preview 10-second clip (with automatic YouTube fallback)
    var cacheKey = entry.song.deezerId || entry.song.label;
    var cachedUrl = djState.previewCache[cacheKey] || entry.song.previewUrl || '';
    syncDjBarUi('Loading #' + entry.slot + ' ' + entry.playerName + '...');

    var urlPromise = cachedUrl
      ? Promise.resolve(cachedUrl)
      : (function () {
          var params = [];
          if (entry.song.deezerId) params.push('deezerId=' + encodeURIComponent(entry.song.deezerId));
          var q = (entry.song.trackName && entry.song.artistName) ? (entry.song.trackName + ' ' + entry.song.artistName) : entry.song.label;
          if (q) params.push('q=' + encodeURIComponent(q));
          return Store.apiRequest('GET', '/api/auth/music-preview?' + params.join('&')).then(function (res) {
            var u = (res && res.ok && res.data && typeof res.data.previewUrl === 'string' && res.data.previewUrl.indexOf('https://') === 0)
              ? res.data.previewUrl
              : '';
            if (u) djState.previewCache[cacheKey] = u;
            return u;
          }).catch(function () { return ''; });
        })();

    urlPromise.then(function (url) {
      if (seq !== djState.playSeq || !djState.isPlaying || djState.activeSlot !== entry.slot) return;
      if (!url) {
        playAtBatYoutube(entry, clipStart, seq, {});
        return;
      }
      if (!djState.audio) {
        djState.audio = new Audio();
        djState.audio.preload = 'auto';
      }
      var startSec = entry.song.clipStart || 0;
      var beginPlay = function () {
        if (seq !== djState.playSeq || !djState.audio || !djState.isPlaying || djState.activeSlot !== entry.slot) return;
        try { djState.audio.currentTime = startSec; } catch (e) { /* ignore */ }
        var p = djState.audio.play();
        syncDjBarUi();
        if (djState.stopTimer) clearTimeout(djState.stopTimer);
        djState.stopTimer = setTimeout(function () {
          stopAtBatDj();
        }, DJ_CLIP_DURATION * 1000);
        if (p && typeof p.catch === 'function') {
          p.catch(function () {
            stopAtBatDj();
            syncDjBarUi('Playback blocked by browser autoplay policy.');
          });
        }
      };

      djState.audio.onended = function () { stopAtBatDj(); };
      djState.audio.onerror = function () {
        if (seq !== djState.playSeq) return;
        playAtBatYoutube(entry, startSec, seq, {});
      };

      if (djState.audio.src !== url) {
        djState.audio.src = url;
        djState.audio.onloadedmetadata = function () {
          if (djState.audio) djState.audio.onloadedmetadata = null;
          beginPlay();
        };
        djState.audio.load();
      } else {
        beginPlay();
      }
    });
  }

  function stepAtBatDj(delta) {
    if (!djState.lineup.length) return;
    var idx = 0;
    for (var i = 0; i < djState.lineup.length; i++) {
      if (djState.lineup[i].slot === djState.activeSlot) {
        idx = i;
        break;
      }
    }
    var nextIdx = (idx + delta + djState.lineup.length) % djState.lineup.length;
    playBpSlotWalkup(djState.lineup[nextIdx].slot);
  }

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
          dateText = parsedDate.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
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

  function canManageBp(u) {
    var user = u || (Store && Store.state ? Store.state.user : null);
    return Boolean(
      isModeratorUser(user) ||
      (user && (user.role === 'organizer' || user.canManageEvents || user.can_manage_events))
    );
  }

  /** @type {{ selectedSong: any, searchTimer: any, lastQuery: string, ytMatches: Array<any>, ytSearchSeq: number }} */
  var bpModState = {
    selectedSong: null,
    searchTimer: null,
    lastQuery: '',
    ytMatches: [],
    ytSearchSeq: 0
  };

  function getBpSlotMapFromUpcoming() {
    var map = {};
    var rows = (uiState.upcomingData && Array.isArray(uiState.upcomingData.bp_signups)) ? uiState.upcomingData.bp_signups : [];
    for (var i = 0; i < rows.length; i++) {
      map[Number(rows[i].slot_number)] = rows[i];
    }
    return map;
  }

  function syncBpModClipHint() {
    var clipInput = el('bp-mod-clip-start');
    var hintEl = el('bp-mod-clip-hint');
    var ytWrap = el('bp-mod-yt-wrap');
    var clearSongBtn = el('btn-bp-mod-clear-song');
    var songInput = el('bp-mod-song-input');
    var hasSongText = Boolean(songInput && songInput.value && songInput.value.trim());
    if (clearSongBtn) clearSongBtn.classList.toggle('hidden', !hasSongText);
    var startSec = clipInput ? parseDjClipStart(clipInput.value) : 0;
    if (bpModState.selectedSong) {
      bpModState.selectedSong.clipStart = startSec;
    }
    var isYt = Boolean(
      startSec > DJ_DEEZER_MAX_START ||
      (bpModState.selectedSong && bpModState.selectedSong.youtubeId && !bpModState.selectedSong.deezerId && !bpModState.selectedSong.previewUrl)
    );
    if (hintEl) {
      if (!hasSongText) {
        hintEl.textContent = '0:00–0:20 uses 30s preview; past 0:20 plays YouTube clip at timestamp.';
      } else if (isYt) {
        hintEl.textContent = 'YouTube clip: ' + formatDjSeconds(startSec) + ' – ' + formatDjSeconds(startSec + DJ_CLIP_DURATION) + ' (' + DJ_CLIP_DURATION + 's)';
      } else {
        hintEl.textContent = '30s preview: ' + formatDjSeconds(startSec) + ' – ' + formatDjSeconds(startSec + DJ_CLIP_DURATION) + ' (' + DJ_CLIP_DURATION + 's)';
      }
    }
    if (ytWrap) {
      var showYt = Boolean(hasSongText && (isYt || (bpModState.selectedSong && bpModState.selectedSong.youtubeId) || bpModState.ytMatches.length > 0));
      ytWrap.classList.toggle('hidden', !showYt);
    }
  }

  function populateBpModYtSelect(matches, selectedVideoId) {
    var ytSelect = el('bp-mod-yt-select');
    if (!ytSelect) return;
    var list = Array.isArray(matches) ? matches : [];
    var html = '';
    var hasSelectedInList = false;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (!m || !m.videoId) continue;
      if (m.videoId === selectedVideoId) hasSelectedInList = true;
      var label = (m.title || m.videoId) + (m.durationText ? (' (' + m.durationText + ')') : '');
      html += '<option value="' + escapeHtml(m.videoId) + '"' + (m.videoId === selectedVideoId ? ' selected' : '') + '>' + escapeHtml(label) + '</option>';
    }
    if (selectedVideoId && !hasSelectedInList) {
      var curTitle = (bpModState.selectedSong && bpModState.selectedSong.youtubeTitle) ? bpModState.selectedSong.youtubeTitle : ('YouTube (' + selectedVideoId + ')');
      html = '<option value="' + escapeHtml(selectedVideoId) + '" selected>' + escapeHtml(curTitle) + '</option>' + html;
    }
    if (!html) {
      html = '<option value="">No YouTube match found (paste a YouTube URL above)</option>';
    }
    ytSelect.innerHTML = html;
  }

  function fetchBpModYtMatches(songObj) {
    var ytSelect = el('bp-mod-yt-select');
    if (!songObj || !songObj.label) return;
    var q = (songObj.trackName && songObj.artistName) ? (songObj.trackName + ' ' + songObj.artistName + ' official audio') : songObj.label;
    var api = root.API;
    if (!q || (api && typeof api.getYouTubeId === 'function' && api.getYouTubeId(q))) {
      populateBpModYtSelect([], songObj.youtubeId || '');
      syncBpModClipHint();
      return;
    }
    var seq = ++bpModState.ytSearchSeq;
    if (ytSelect) ytSelect.innerHTML = '<option value="">Searching YouTube matches...</option>';
    var url = '/api/auth/youtube-search?q=' + encodeURIComponent(q) + '&duration=' + encodeURIComponent(String(songObj.durationSec || 0));
    Store.apiRequest('GET', url).then(function (res) {
      if (seq !== bpModState.ytSearchSeq) return;
      var list = (res && res.ok && res.data && Array.isArray(res.data.results)) ? res.data.results : [];
      bpModState.ytMatches = list;
      if (!songObj.youtubeId && list.length > 0) {
        songObj.youtubeId = list[0].videoId;
        songObj.youtubeTitle = list[0].title || '';
      }
      populateBpModYtSelect(list, songObj.youtubeId || '');
      syncBpModClipHint();
    }).catch(function () {
      if (seq !== bpModState.ytSearchSeq) return;
      populateBpModYtSelect([], songObj.youtubeId || '');
      syncBpModClipHint();
    });
  }

  function hideBpModSongResults() {
    var listEl = el('bp-mod-song-results');
    if (!listEl) return;
    listEl.classList.add('hidden');
    listEl.innerHTML = '';
  }

  function populateBpModFieldsForSlot(slotNum) {
    var slotMap = getBpSlotMapFromUpcoming();
    var existing = slotMap[Number(slotNum)] || null;
    var titleEl = el('ch-bp-mod-modal-title');
    var memberSel = el('bp-mod-member');
    var nameInput = el('bp-mod-name');
    var songInput = el('bp-mod-song-input');
    var clipInput = el('bp-mod-clip-start');
    var removeBtn = el('btn-bp-mod-remove');
    var statusEl = el('ch-bp-mod-status');

    bpModState.selectedSong = null;
    bpModState.ytMatches = [];
    hideBpModSongResults();
    if (statusEl) statusEl.textContent = '';

    if (titleEl) {
      titleEl.textContent = existing ? ('✏️ Edit BP Slot #' + slotNum) : ('⚾ Add Batter to BP Slot #' + slotNum);
    }
    if (removeBtn) {
      removeBtn.classList.toggle('hidden', !existing);
    }
    if (memberSel) {
      memberSel.value = (existing && existing.user_id) ? String(existing.user_id) : '';
    }
    if (nameInput) {
      nameInput.value = existing ? (existing.player_name || '') : '';
    }
    var parsed = existing ? parseBpWalkupSong(existing.walkup_song) : null;
    bpModState.selectedSong = parsed;
    if (songInput) {
      songInput.value = parsed ? (parsed.label || '') : '';
    }
    if (clipInput) {
      clipInput.value = parsed ? formatDjSeconds(parsed.clipStart || 0) : '0:00';
    }
    populateBpModYtSelect([], parsed ? (parsed.youtubeId || '') : '');
    syncBpModClipHint();
    if (parsed && parsed.label) {
      fetchBpModYtMatches(parsed);
    }
  }

  function openBpModModal(preferredSlot, triggerEl) {
    if (!canManageBp(Store.state.user)) return;
    if (!uiState.upcomingData || !uiState.upcomingData.event) return;
    var modal = el('ch-bp-mod-modal');
    var slotSel = el('bp-mod-slot');
    var memberSel = el('bp-mod-member');
    var nameInput = el('bp-mod-name');
    if (!modal || !slotSel || !nameInput) return;

    var slotMap = getBpSlotMapFromUpcoming();
    var targetSlot = Number(preferredSlot || 0);
    if (!targetSlot || targetSlot < 1 || targetSlot > 28) {
      targetSlot = 1;
      for (var s = 1; s <= 28; s++) {
        if (!slotMap[s]) {
          targetSlot = s;
          break;
        }
      }
    }

    var slotHtml = '';
    for (var i = 1; i <= 28; i++) {
      var occ = slotMap[i];
      var occLbl = occ ? (' (' + (occ.player_name || 'Taken') + ')') : ' (Open)';
      slotHtml += '<option value="' + i + '"' + (i === targetSlot ? ' selected' : '') + '>Slot #' + i + escapeHtml(occLbl) + '</option>';
    }
    slotSel.innerHTML = slotHtml;
    slotSel.value = String(targetSlot);

    if (memberSel) {
      var seenIds = {};
      var candidateList = [];
      var storeMembers = Array.isArray(Store.state.members) ? Store.state.members : [];
      for (var mIdx = 0; mIdx < storeMembers.length; mIdx++) {
        var sm = storeMembers[mIdx];
        var sid = Number(sm && (sm.id || sm.user_id));
        if (sid > 0 && !seenIds[sid]) {
          seenIds[sid] = true;
          candidateList.push({ id: sid, name: sm.name || ('Member #' + sid) });
        }
      }
      var attendees = (uiState.upcomingData && Array.isArray(uiState.upcomingData.attendees)) ? uiState.upcomingData.attendees : [];
      for (var aIdx = 0; aIdx < attendees.length; aIdx++) {
        var att = attendees[aIdx];
        var aid = Number(att && att.user_id);
        if (aid > 0 && !seenIds[aid]) {
          seenIds[aid] = true;
          candidateList.push({ id: aid, name: att.name || ('Member #' + aid) });
        }
      }
      var mHtml = '<option value="">— Guest / Walk-In —</option>';
      for (var cIdx = 0; cIdx < candidateList.length; cIdx++) {
        mHtml += '<option value="' + candidateList[cIdx].id + '">' + escapeHtml(candidateList[cIdx].name) + '</option>';
      }
      memberSel.innerHTML = mHtml;
    }

    populateBpModFieldsForSlot(targetSlot);
    modal.classList.remove('hidden');
    if (typeof UI.trapModal === 'function') {
      UI.trapModal('ch-bp-mod-modal', triggerEl || document.activeElement, nameInput);
    }
  }

  function closeBpModModal() {
    var modal = el('ch-bp-mod-modal');
    if (modal) modal.classList.add('hidden');
    hideBpModSongResults();
    if (typeof UI.releaseModalTrap === 'function') {
      UI.releaseModalTrap('ch-bp-mod-modal');
    }
  }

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
    if (u) {
      var selfAvUrl = typeof UI.getAvatarUrlForUser === 'function' ? UI.getAvatarUrlForUser(u.id, u.avatarUrl || u.avatar_url || '') : '';
      var selfAvInner = (selfAvUrl && typeof UI.renderAvatarContentHtml === 'function')
        ? UI.renderAvatarContentHtml(selfAvUrl, selfDisplayName, (selfDisplayName || 'P').charAt(0).toUpperCase())
        : escapeHtml((selfDisplayName || 'P').charAt(0).toUpperCase());
      html += '<div style="padding:6px;border-bottom:1px solid var(--ch-border);display:flex;align-items:center;gap:8px;flex-wrap:wrap;">';
      html += '<span class="ch-member-avatar' + (selfAvUrl ? ' has-avatar' : '') + '">' + selfAvInner + '</span>';
      html += '<div style="min-width:0;flex:1;">';
      html += '<strong>' + escapeHtml(selfDisplayName) + ' (You)</strong> ';
      html += '<span class="ch-badge role-admin">' + escapeHtml(isMemberRole(u.role) ? 'member' : (u.role || 'member')) + '</span>';
      if (u.isModerator && u.role !== 'admin') {
        html += ' <span class="ch-badge role-mod">🛡️ Mod</span>';
      }
      if (u.chatMuted) {
        html += ' <span class="ch-badge badge-muted">🔇 Muted</span>';
      }
      html += '</div></div>';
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

      html += '<div style="padding:6px;border-bottom:1px solid var(--ch-border);display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">';
      html += '<div style="min-width:0;display:flex;align-items:center;gap:7px;flex-wrap:wrap;">';
      html += '<span class="ch-member-avatar' + (mAvUrl ? ' has-avatar' : '') + '">' + mAvInner + '</span>';
      html += '<span>' + escapeHtml(memberDisplayName) + '</span> ';
      if (isPlaying) {
        html += '<span class="ch-badge badge-sunday">⚾ Playing</span> ';
      }
      if (isMod) {
        html += '<span class="ch-badge role-mod">🛡️ Mod</span> ';
      }
      if (isChatMuted) {
        html += '<span class="ch-badge badge-muted">🔇 Muted</span> ';
      }
      if (isPeerBlocked) {
        html += '<span class="ch-badge badge-blocked">' + escapeHtml(tClubhouse('clubhouse.peer_block_badge', '🚫 Blocked')) + '</span> ';
      }
      html += '</div>';
      if (u && mId) {
        html += '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">';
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
    return Promise.all([
      Store.fetchModerationReports('all').catch(function () { return []; }),
      Store.fetchModerationUsers().catch(function () { return []; })
    ]).then(function (results) {
      uiState.modReports = results[0] || [];
      uiState.modUsers = results[1] || [];
      renderModerationPanel();
    });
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

    if (usersEl) {
      var mUsers = uiState.modUsers || [];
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
          if (!isSelf && !isTargetAdmin) {
            uHtml += '<div class="ch-mod-actions">';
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
            uHtml += '</div>';
          }
          uHtml += '</div>';
        }
        usersEl.innerHTML = uHtml;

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
    if (modRefreshReports) {
      modRefreshReports.addEventListener('click', function () { loadModerationPanel(); });
    }
    if (modRefreshUsers) {
      modRefreshUsers.addEventListener('click', function () { loadModerationPanel(); });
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
      });
    }
    if (modClearSongBtn) {
      modClearSongBtn.addEventListener('click', function () {
        bpModState.selectedSong = null;
        bpModState.ytMatches = [];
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
        if (secs > DJ_DEEZER_MAX_START && bpModState.selectedSong && !bpModState.ytMatches.length) {
          fetchBpModYtMatches(bpModState.selectedSong);
        }
      });
    }
    if (modYtSel) {
      modYtSel.addEventListener('change', function () {
        var vid = modYtSel.value || '';
        if (!bpModState.selectedSong && modSongInput && modSongInput.value.trim()) {
          bpModState.selectedSong = parseBpWalkupSong(modSongInput.value.trim());
        }
        if (bpModState.selectedSong) {
          bpModState.selectedSong.youtubeId = vid;
          var opt = modYtSel.options && modYtSel.selectedIndex >= 0 ? modYtSel.options[modYtSel.selectedIndex] : null;
          bpModState.selectedSong.youtubeTitle = opt ? (opt.textContent || '') : '';
        }
      });
    }
    if (modSongInput && modSongResults) {
      modSongInput.addEventListener('input', function () {
        var q = modSongInput.value.trim();
        var api = root.API;
        var directYtId = api && typeof api.getYouTubeId === 'function' ? api.getYouTubeId(q) : null;
        if (directYtId) {
          if (bpModState.searchTimer) clearTimeout(bpModState.searchTimer);
          hideBpModSongResults();
          var pastedStart = api && typeof api.getYouTubeStartSeconds === 'function' ? api.getYouTubeStartSeconds(q) : 0;
          bpModState.selectedSong = {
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
        if (bpModState.selectedSong && bpModState.selectedSong.label !== q) {
          bpModState.selectedSong = null;
          bpModState.ytMatches = [];
        }
        syncBpModClipHint();
        if (bpModState.searchTimer) clearTimeout(bpModState.searchTimer);
        if (q.length < 2) {
          hideBpModSongResults();
          return;
        }
        bpModState.searchTimer = setTimeout(function () {
          bpModState.lastQuery = q;
          modSongResults.innerHTML = '<div style="padding:7px 9px;font-size:11.5px;color:var(--ch-text-muted);">Searching songs...</div>';
          modSongResults.classList.remove('hidden');
          Store.apiRequest('GET', '/api/auth/music-search?q=' + encodeURIComponent(q)).then(function (res) {
            if (!modSongInput || modSongInput.value.trim() !== bpModState.lastQuery) return;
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
                  bpModState.selectedSong = {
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
                  fetchBpModYtMatches(bpModState.selectedSong);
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
          var chosen = (bpModState.selectedSong && bpModState.selectedSong.label === songRaw)
            ? Object.assign({}, bpModState.selectedSong)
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

  Object.assign(UI, {
    isClubhouseTurnConfigured: isClubhouseTurnConfigured,
    syncPrivacyRelayToggleUi: syncPrivacyRelayToggleUi,
    handleJoinVoiceLounge: handleJoinVoiceLounge,
    renderVoiceVideoTiles: renderVoiceVideoTiles,
    loadUpcomingEventCard: loadUpcomingEventCard,
    renderUpcomingEventCard: renderUpcomingEventCard,
    handleQuickRsvp: handleQuickRsvp,
    handleQuickBpSlot: handleQuickBpSlot,
    openBpModModal: openBpModModal,
    closeBpModModal: closeBpModModal,
    openOrCreateDmWithUser: openOrCreateDmWithUser,
    confirmAndTogglePeerBlock: confirmAndTogglePeerBlock,
    renderMembersDirectory: renderMembersDirectory,
    loadModerationPanel: loadModerationPanel,
    renderModerationPanel: renderModerationPanel,
    loadStorageStatusWidget: loadStorageStatusWidget,
    initPanelsDomEvents: initPanelsDomEvents
  });
})();
