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
 * @fileoverview Admin Dashboard — Member Directory, Role & Certified Shift Badge Toggles, Backup Hero Credits,
 * Liability Waiver & Quarantined Waiver Legal-Defense Vault, Chat Mutes, Email Bans, Email Suppressions,
 * App Security Settings, and Dismissible Admin Setup Health Checklist Card (`admin/users-moderation.js`).
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 *
 * TABLE OF CONTENTS:
 * 1. Dismissible Admin Setup Health Checklist Card (`setupAdminSetupHealthCard`)
 * 2. Member Directory, Account Role, Certified Shift Badges, Backup Hero Credits, Liability Waiver & Chat Mute Controls (`setupAdminUserManagement`)
 * 3. Visitor RSVP Policy, Apps Script Storage, Banned Emails, Email Suppressions & Quarantined Waiver Vault (`setupAdminSecurity`)
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;

  var API = root.API = root.API || /** @type {any} */ ({});
  /** @type {any} */
  var AdminUI = API._adminUi = API._adminUi || {};
  var state = AdminUI.state = AdminUI.state || /** @type {any} */ ({});

  function el(id) {
    return typeof document !== 'undefined' ? /** @type {any} */ (document.getElementById(id)) : null;
  }

  function isAdminCertifiedShiftsEnabled() {
    if (typeof AdminUI.isAdminCertifiedShiftsEnabled === 'function') {
      return AdminUI.isAdminCertifiedShiftsEnabled();
    }
    return API.isFeatureEnabled('certifiedShifts', state.adminPublicConfig);
  }

  function isAdminWalkupSongsEnabled() {
    if (typeof AdminUI.isAdminWalkupSongsEnabled === 'function') {
      return AdminUI.isAdminWalkupSongsEnabled();
    }
    return API.isFeatureEnabled('walkupSongs', state.adminPublicConfig);
  }

  var ADMIN_WALKUP_CLIP_DURATION = 10;
  var ADMIN_WALKUP_DEEZER_MAX_START = 30 - ADMIN_WALKUP_CLIP_DURATION;

  function formatWalkupSeconds(secs) {
    var s = Math.max(0, Math.round(Number(secs) || 0));
    var m = Math.floor(s / 60);
    var rem = s % 60;
    return m + ':' + (rem < 10 ? '0' : '') + rem;
  }

  function parseWalkupClipStart(val) {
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

  function parseAdminWalkupSong(raw) {
    if (!raw) return null;
    var s = String(raw).trim();
    if (!s) return null;
    if (s.charAt(0) === '{') {
      try {
        var obj = JSON.parse(s);
        if (obj && typeof obj === 'object' && obj.label) {
          var rawStart = (obj.youtubeStart && Number(obj.youtubeStart) > ADMIN_WALKUP_DEEZER_MAX_START)
            ? parseWalkupClipStart(obj.youtubeStart)
            : parseWalkupClipStart(obj.clipStart);
          return {
            label: String(obj.label).slice(0, 140),
            trackName: obj.trackName ? String(obj.trackName).slice(0, 80) : '',
            artistName: obj.artistName ? String(obj.artistName).slice(0, 60) : '',
            albumName: obj.albumName ? String(obj.albumName).slice(0, 80) : '',
            releaseYear: obj.releaseYear ? String(obj.releaseYear).slice(0, 4) : '',
            artworkUrl: typeof obj.artworkUrl === 'string' && obj.artworkUrl.indexOf('https://') === 0 ? obj.artworkUrl.slice(0, 300) : '',
            deezerId: obj.deezerId ? String(obj.deezerId).replace(/\D/g, '').slice(0, 15) : '',
            previewUrl: typeof obj.previewUrl === 'string' && obj.previewUrl.indexOf('https://') === 0 ? obj.previewUrl.slice(0, 400) : '',
            durationSec: Number(obj.durationSec) > 0 ? Math.min(3600, Math.round(Number(obj.durationSec))) : 0,
            clipStart: rawStart,
            youtubeId: typeof obj.youtubeId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(obj.youtubeId) ? obj.youtubeId : '',
            youtubeTitle: obj.youtubeTitle ? String(obj.youtubeTitle).slice(0, 100) : '',
            clipUrl: typeof obj.clipUrl === 'string' && obj.clipUrl.indexOf('/api/auth/walkup-clip/') === 0 ? obj.clipUrl.slice(0, 200) : ''
          };
        }
      } catch (e) { /* fall through */ }
    }
    var pastedYtId = typeof API.getYouTubeId === 'function' ? API.getYouTubeId(s) : null;
    if (pastedYtId) {
      var pastedStart = typeof API.getYouTubeStartSeconds === 'function' ? API.getYouTubeStartSeconds(s) : 0;
      return {
        label: s.slice(0, 140),
        trackName: 'YouTube Walk-Up Clip',
        artistName: '',
        albumName: '',
        releaseYear: '',
        artworkUrl: '',
        deezerId: '',
        previewUrl: '',
        durationSec: Math.max(240, pastedStart + ADMIN_WALKUP_CLIP_DURATION),
        clipStart: pastedStart,
        youtubeId: pastedYtId,
        youtubeTitle: 'YouTube (' + pastedYtId + ')',
        clipUrl: ''
      };
    }
    return {
      label: s.slice(0, 140),
      trackName: s.slice(0, 80),
      artistName: '',
      albumName: '',
      releaseYear: '',
      artworkUrl: '',
      deezerId: '',
      previewUrl: '',
      durationSec: 0,
      clipStart: 0,
      youtubeId: '',
      youtubeTitle: '',
      clipUrl: ''
    };
  }

  function serializeAdminWalkupSong(selectedSong, rawText, startText, selectedYtId, selectedYtTitle) {
    var cleanText = String(rawText || '').trim();
    if (!cleanText) return '';
    var clipStart = parseWalkupClipStart(startText);
    var chosen = (selectedSong && selectedSong.label === cleanText)
      ? Object.assign({}, selectedSong)
      : parseAdminWalkupSong(cleanText);
    if (!chosen) return cleanText.slice(0, 200);
    chosen.clipStart = clipStart;
    if (selectedYtId && /^[A-Za-z0-9_-]{11}$/.test(selectedYtId)) {
      chosen.youtubeId = selectedYtId;
      if (selectedYtTitle) chosen.youtubeTitle = String(selectedYtTitle).slice(0, 100);
    }
    var hasStructured = Boolean(
      chosen.deezerId || chosen.previewUrl || chosen.youtubeId || chosen.clipUrl || chosen.clipStart > 0 || chosen.artistName
    );
    if (!hasStructured) {
      return cleanText.slice(0, 200);
    }
    /** @type {Record<string, any>} */
    var out = {
      label: chosen.label || cleanText.slice(0, 140),
      trackName: chosen.trackName || '',
      artistName: chosen.artistName || '',
      albumName: chosen.albumName || '',
      releaseYear: chosen.releaseYear || '',
      artworkUrl: chosen.artworkUrl || '',
      deezerId: chosen.deezerId || '',
      durationSec: Number(chosen.durationSec) || 0,
      clipStart: clipStart,
      youtubeId: chosen.youtubeId || '',
      youtubeTitle: chosen.youtubeTitle || '',
      clipUrl: chosen.clipUrl || ''
    };
    if (!out.deezerId && chosen.previewUrl) {
      out.previewUrl = chosen.previewUrl;
    }
    return JSON.stringify(out);
  }

  var SETUP_HEALTH_DISMISS_KEY = 'pbf_setup_health_dismissed';

  async function setupAdminSetupHealthCard() {
    var card = el('admin-setup-health-card');
    var listEl = el('admin-setup-health-list');
    var descEl = el('admin-setup-health-desc');
    var dismissBtn = el('btn-dismiss-setup-health');
    if (!card || !listEl) return;

    try {
      if (localStorage.getItem(SETUP_HEALTH_DISMISS_KEY) === '1') {
        card.style.display = 'none';
        return;
      }
    } catch (e) { /* ignore storage errors */ }

    if (dismissBtn && !dismissBtn.dataset.boundSetupHealthDismiss) {
      dismissBtn.dataset.boundSetupHealthDismiss = '1';
      dismissBtn.addEventListener('click', function () {
        try {
          localStorage.setItem(SETUP_HEALTH_DISMISS_KEY, '1');
        } catch (e) { /* ignore storage errors */ }
        card.style.display = 'none';
      });
    }

    try {
      var res = await fetch('/api/auth/admin/setup-health', { credentials: 'include', cache: 'no-store' });
      if (!res.ok) return;
      var data = await res.json();
      if (!data || !Array.isArray(data.items)) return;

      var okBadgeText = API.t('admin.setup_health_status_ok', '✓ Configured');
      var warnBadgeText = API.t('admin.setup_health_status_missing', '⚠️ Missing');

      if (descEl) {
        if (data.healthy) {
          descEl.textContent = API.t('admin.setup_health_all_ok', 'All production secrets and bindings are configured.');
        } else {
          descEl.textContent = API.t(
            'admin.setup_health_desc',
            'Production secret & adapter checklist for your community instance (run npm run setup or see SELF_HOST.md).'
          );
        }
      }

      listEl.innerHTML = data.items.map(function (item) {
        var configured = Boolean(item.configured);
        var badgeClass = configured ? 'badge badge-green' : 'badge badge-orange';
        var statusText = configured ? okBadgeText : warnBadgeText;
        var extraInfo = item.provider
          ? ' (' + API.escapeHtml(String(item.provider)) + ')'
          : (item.mailProvider ? ' (' + API.escapeHtml(String(item.mailProvider)) + ')' : '');
        return '<div class="setup-health-item" data-setup-key="' + API.escapeHtml(String(item.key)) + '" style="display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2, #f8faf9);">' +
          '<code style="font-size: 0.82rem; font-weight: 700;">' + API.escapeHtml(String(item.key)) + extraInfo + '</code>' +
          '<span class="' + badgeClass + '" style="font-size: 0.75rem;">' + API.escapeHtml(statusText) + '</span>' +
        '</div>';
      }).join('');

      card.style.display = 'block';
    } catch (e) {
      /* non-blocking setup health check */
    }
  }

  // =============================================================================
  // Member Directory, Account Roles, Certified Shift Badges & Backup Hero Credits
  // =============================================================================
  function setupAdminUserManagement(currentUser) {
    var section = el('admin-user-mgmt-section');
    if (!section) return;
    section.style.display = 'block';

    var alertBox = el('admin-user-mgmt-alert');
    var tableBody = el('admin-users-table-body');
    var refreshBtn = el('admin-refresh-users-btn');
    var searchInput = /** @type {HTMLInputElement|null} */ (el('admin-user-search-input'));
    var countDisplay = el('admin-user-count-display');

    /** @type {any[]} */
    var cachedUsers = [];
    /** @type {{ activeKey: string | null, isPlaying: boolean, audio: HTMLAudioElement | null, ytCtrl: any, stopTimer: any, previewCache: Record<string, string>, ytCache: Record<string, any[]>, playSeq: number }} */
    var walkupPlayer = {
      activeKey: null,
      isPlaying: false,
      audio: null,
      ytCtrl: null,
      stopTimer: null,
      previewCache: {},
      ytCache: {},
      playSeq: 0
    };

    function syncAdminWalkupPlayerUi(statusText) {
      var bar = el('admin-walkup-player-bar');
      var nowEl = el('admin-walkup-player-now');
      if (bar) {
        bar.style.display = (walkupPlayer.isPlaying || Boolean(statusText)) ? 'block' : 'none';
      }
      if (nowEl && statusText) {
        nowEl.textContent = statusText;
      }
      if (tableBody) {
        tableBody.querySelectorAll('.btn-admin-play-walkup').forEach(function (btn) {
          var key = btn.getAttribute('data-walkup-key') || '';
          var active = walkupPlayer.isPlaying && walkupPlayer.activeKey === key;
          btn.textContent = active ? '⏹' : '▶';
          btn.setAttribute('title', active ? 'Stop walk-up clip' : 'Play 10-second walk-up clip');
        });
      }
      var previewButtons = [
        ['btn-admin-new-user-walkup-preview', 'create-form-preview'],
        ['btn-admin-edit-walkup-preview', 'edit-panel-preview']
      ];
      previewButtons.forEach(function (pair) {
        var pBtn = el(pair[0]);
        if (!pBtn) return;
        var isActive = walkupPlayer.isPlaying && walkupPlayer.activeKey === pair[1];
        pBtn.textContent = isActive ? '⏹ Stop' : '▶ Test';
        pBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      });
    }

    function stopAdminWalkupPlayer(keepBarText) {
      walkupPlayer.playSeq++;
      if (walkupPlayer.stopTimer) {
        clearTimeout(walkupPlayer.stopTimer);
        walkupPlayer.stopTimer = null;
      }
      if (walkupPlayer.audio) {
        walkupPlayer.audio.onloadedmetadata = null;
        walkupPlayer.audio.onended = null;
        walkupPlayer.audio.onerror = null;
        try { walkupPlayer.audio.pause(); } catch (e) { /* ignore */ }
      }
      if (walkupPlayer.ytCtrl) {
        try { walkupPlayer.ytCtrl.destroy(); } catch (e) { /* ignore */ }
        walkupPlayer.ytCtrl = null;
      }
      var ytWrap = el('admin-walkup-yt-wrap');
      if (ytWrap) {
        ytWrap.innerHTML = '';
        ytWrap.style.display = 'none';
      }
      walkupPlayer.isPlaying = false;
      walkupPlayer.activeKey = null;
      syncAdminWalkupPlayerUi(keepBarText || '');
    }

    function resolveAdminYoutubeMatches(songObj) {
      var q = (songObj.trackName && songObj.artistName)
        ? (songObj.trackName + ' ' + songObj.artistName + ' official audio')
        : (songObj.label || '');
      if (!q) return Promise.resolve([]);
      var cacheKey = q + '|' + String(songObj.durationSec || 0);
      if (Array.isArray(walkupPlayer.ytCache[cacheKey])) {
        return Promise.resolve(walkupPlayer.ytCache[cacheKey]);
      }
      if (typeof API.searchWalkupYoutube !== 'function') return Promise.resolve([]);
      return API.searchWalkupYoutube(q, songObj.durationSec || 0).then(function (data) {
        var list = (data && Array.isArray(data.results)) ? data.results : [];
        walkupPlayer.ytCache[cacheKey] = list;
        return list;
      }).catch(function () { return []; });
    }

    function playAdminWalkupYoutube(playerKey, displayName, songObj, clipStart, seq, triedIds) {
      var ytWrap = el('admin-walkup-yt-wrap');
      if (!ytWrap || typeof API.mountYouTubeClipPlayer !== 'function') {
        stopAdminWalkupPlayer('YouTube player unavailable.');
        return;
      }

      var mountVideo = function (videoId) {
        if (seq !== walkupPlayer.playSeq || !walkupPlayer.isPlaying || walkupPlayer.activeKey !== playerKey) return;
        if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
          stopAdminWalkupPlayer('No playable YouTube match for ' + displayName + '.');
          return;
        }
        ytWrap.style.display = 'block';
        var label = songObj.trackName || songObj.label || 'Walk-Up Song';
        syncAdminWalkupPlayerUi('♪ ' + displayName + ' — ' + label + ' (YT ' + formatWalkupSeconds(clipStart) + '–' + formatWalkupSeconds(clipStart + ADMIN_WALKUP_CLIP_DURATION) + ')');
        var ytCallbacks = {
          onEnded: function () {
            if (seq !== walkupPlayer.playSeq) return;
            stopAdminWalkupPlayer('');
          },
          onError: function (code) {
            if (seq !== walkupPlayer.playSeq) return;
            triedIds[videoId] = true;
            resolveAdminYoutubeMatches(songObj).then(function (list) {
              if (seq !== walkupPlayer.playSeq) return;
              var nextId = '';
              for (var i = 0; i < list.length; i++) {
                if (list[i] && list[i].videoId && !triedIds[list[i].videoId]) {
                  nextId = list[i].videoId;
                  break;
                }
              }
              if (nextId) {
                syncAdminWalkupPlayerUi('Embed blocked (code ' + code + ') — trying next YouTube match...');
                mountVideo(nextId);
              } else {
                syncAdminWalkupPlayerUi('YouTube blocked embed (code ' + code + ') — use the link below.');
              }
            });
          }
        };
        if (walkupPlayer.ytCtrl && typeof walkupPlayer.ytCtrl.loadVideo === 'function') {
          walkupPlayer.ytCtrl.loadVideo(videoId, clipStart, ADMIN_WALKUP_CLIP_DURATION, ytCallbacks);
          return;
        }
        if (walkupPlayer.ytCtrl) {
          try { walkupPlayer.ytCtrl.destroy(); } catch (e) { /* ignore */ }
          walkupPlayer.ytCtrl = null;
        }
        walkupPlayer.ytCtrl = API.mountYouTubeClipPlayer(ytWrap, {
          videoId: videoId,
          startSec: clipStart,
          durationSec: ADMIN_WALKUP_CLIP_DURATION,
          height: 180,
          title: 'Admin Walk-Up Song Preview',
          onEnded: ytCallbacks.onEnded,
          onError: ytCallbacks.onError
        });
      };

      if (songObj.youtubeId && !triedIds[songObj.youtubeId]) {
        mountVideo(songObj.youtubeId);
        return;
      }
      syncAdminWalkupPlayerUi('Finding YouTube match for ' + displayName + '...');
      resolveAdminYoutubeMatches(songObj).then(function (list) {
        if (seq !== walkupPlayer.playSeq) return;
        var firstId = '';
        for (var i = 0; i < list.length; i++) {
          if (list[i] && list[i].videoId && !triedIds[list[i].videoId]) {
            firstId = list[i].videoId;
            break;
          }
        }
        if (firstId) songObj.youtubeId = firstId;
        mountVideo(firstId);
      });
    }

    function playAdminWalkupSong(playerKey, displayName, songObj) {
      if (!songObj || !songObj.label) return;
      if (walkupPlayer.isPlaying && walkupPlayer.activeKey === playerKey) {
        stopAdminWalkupPlayer('');
        return;
      }
      stopAdminWalkupPlayer('');
      var seq = ++walkupPlayer.playSeq;
      walkupPlayer.activeKey = playerKey;
      walkupPlayer.isPlaying = true;
      if (!walkupPlayer.audio) {
        walkupPlayer.audio = new Audio();
        walkupPlayer.audio.preload = 'auto';
      }

      var clipStart = parseWalkupClipStart(songObj.clipStart);
      var trackLabel = songObj.trackName || songObj.label;

      if (songObj.clipUrl) {
        var beginClip = function () {
          if (seq !== walkupPlayer.playSeq || !walkupPlayer.audio || !walkupPlayer.isPlaying) return;
          try { walkupPlayer.audio.currentTime = 0; } catch (e) { /* ignore */ }
          var p = walkupPlayer.audio.play();
          syncAdminWalkupPlayerUi('♪ ' + displayName + ' — ' + trackLabel + ' (Custom ' + ADMIN_WALKUP_CLIP_DURATION + 's)');
          if (walkupPlayer.stopTimer) clearTimeout(walkupPlayer.stopTimer);
          walkupPlayer.stopTimer = setTimeout(function () { stopAdminWalkupPlayer(''); }, ADMIN_WALKUP_CLIP_DURATION * 1000);
          if (p && typeof p.catch === 'function') {
            p.catch(function () { stopAdminWalkupPlayer('Playback blocked by browser autoplay policy.'); });
          }
        };
        walkupPlayer.audio.onended = function () { stopAdminWalkupPlayer(''); };
        walkupPlayer.audio.onerror = function () { stopAdminWalkupPlayer('Unable to load uploaded walk-up clip.'); };
        if (walkupPlayer.audio.src.indexOf(songObj.clipUrl) !== -1 && walkupPlayer.audio.readyState >= 1) {
          beginClip();
        } else {
          walkupPlayer.audio.src = songObj.clipUrl;
          beginClip();
        }
        return;
      }

      var isYoutubeOnly = Boolean(songObj.youtubeId && !songObj.deezerId && !songObj.previewUrl);
      if (clipStart > ADMIN_WALKUP_DEEZER_MAX_START || isYoutubeOnly) {
        playAdminWalkupYoutube(playerKey, displayName, songObj, clipStart, seq, {});
        return;
      }

      var cacheKey = songObj.deezerId || songObj.label;
      var cachedUrl = walkupPlayer.previewCache[cacheKey] || songObj.previewUrl || '';
      syncAdminWalkupPlayerUi('Loading ' + displayName + ' — ' + trackLabel + '...');

      var urlPromise = cachedUrl
        ? Promise.resolve(cachedUrl)
        : (typeof API.getWalkupMusicPreview === 'function'
            ? API.getWalkupMusicPreview({
                deezerId: songObj.deezerId || '',
                q: (songObj.trackName && songObj.artistName) ? (songObj.trackName + ' ' + songObj.artistName) : songObj.label
              }).then(function (data) {
                var u = (data && typeof data.previewUrl === 'string' && data.previewUrl.indexOf('https://') === 0) ? data.previewUrl : '';
                if (u) walkupPlayer.previewCache[cacheKey] = u;
                return u;
              }).catch(function () { return ''; })
            : Promise.resolve(''));

      urlPromise.then(function (url) {
        if (seq !== walkupPlayer.playSeq || !walkupPlayer.isPlaying || walkupPlayer.activeKey !== playerKey) return;
        if (!url) {
          playAdminWalkupYoutube(playerKey, displayName, songObj, clipStart, seq, {});
          return;
        }
        if (!walkupPlayer.audio) {
          walkupPlayer.audio = new Audio();
          walkupPlayer.audio.preload = 'auto';
        }
        var beginPreview = function () {
          if (seq !== walkupPlayer.playSeq || !walkupPlayer.audio || !walkupPlayer.isPlaying) return;
          try { walkupPlayer.audio.currentTime = clipStart; } catch (e) { /* ignore */ }
          var p = walkupPlayer.audio.play();
          syncAdminWalkupPlayerUi('♪ ' + displayName + ' — ' + trackLabel + ' (' + formatWalkupSeconds(clipStart) + '–' + formatWalkupSeconds(clipStart + ADMIN_WALKUP_CLIP_DURATION) + ')');
          if (walkupPlayer.stopTimer) clearTimeout(walkupPlayer.stopTimer);
          walkupPlayer.stopTimer = setTimeout(function () { stopAdminWalkupPlayer(''); }, ADMIN_WALKUP_CLIP_DURATION * 1000);
          if (p && typeof p.catch === 'function') {
            p.catch(function () { stopAdminWalkupPlayer('Playback blocked by browser autoplay policy.'); });
          }
        };
        walkupPlayer.audio.onended = function () { stopAdminWalkupPlayer(''); };
        walkupPlayer.audio.onerror = function () {
          if (seq !== walkupPlayer.playSeq) return;
          playAdminWalkupYoutube(playerKey, displayName, songObj, clipStart, seq, {});
        };
        if (walkupPlayer.audio.src === url && walkupPlayer.audio.readyState >= 1) {
          beginPreview();
        } else {
          walkupPlayer.audio.src = url;
          if (clipStart === 0) {
            beginPreview();
          } else {
            walkupPlayer.audio.onloadedmetadata = function () {
              if (walkupPlayer.audio) walkupPlayer.audio.onloadedmetadata = null;
              beginPreview();
            };
            walkupPlayer.audio.load();
          }
        }
      });
    }

    var stopWalkupBtn = el('btn-admin-walkup-stop');
    if (stopWalkupBtn && !stopWalkupBtn.dataset.boundWalkupStop) {
      stopWalkupBtn.dataset.boundWalkupStop = '1';
      stopWalkupBtn.addEventListener('click', function () {
        stopAdminWalkupPlayer('');
      });
    }

    function createWalkupPickerController(cfg) {
      var songInput = /** @type {HTMLInputElement|null} */ (el(cfg.songInputId));
      var resultsEl = el(cfg.resultsId);
      var startInput = /** @type {HTMLInputElement|null} */ (el(cfg.startInputId));
      var hintEl = el(cfg.hintId);
      var clearBtn = el(cfg.clearBtnId);
      var previewBtn = el(cfg.previewBtnId);
      var ytWrap = el(cfg.ytWrapId);
      var ytSelect = /** @type {HTMLSelectElement|null} */ (el(cfg.ytSelectId));

      /** @type {{ selectedSong: any, ytMatches: any[], searchTimer: any, searchSeq: number, lastQuery: string, ytSeq: number }} */
      var pState = {
        selectedSong: null,
        ytMatches: [],
        searchTimer: null,
        searchSeq: 0,
        lastQuery: '',
        ytSeq: 0
      };

      function hideResults() {
        if (!resultsEl) return;
        resultsEl.style.display = 'none';
        resultsEl.innerHTML = '';
      }

      function populateYtSelect(matches, selectedVideoId) {
        if (!ytSelect) return;
        var list = Array.isArray(matches) ? matches : [];
        var html = '';
        var hasSelected = false;
        for (var i = 0; i < list.length; i++) {
          var m = list[i];
          if (!m || !m.videoId) continue;
          if (m.videoId === selectedVideoId) hasSelected = true;
          var lbl = (m.title || m.videoId) + (m.durationText ? (' (' + m.durationText + ')') : '');
          html += '<option value="' + API.escapeHtml(m.videoId) + '"' + (m.videoId === selectedVideoId ? ' selected' : '') + '>' + API.escapeHtml(lbl) + '</option>';
        }
        if (selectedVideoId && !hasSelected) {
          var curTitle = (pState.selectedSong && pState.selectedSong.youtubeTitle) ? pState.selectedSong.youtubeTitle : ('YouTube (' + selectedVideoId + ')');
          html = '<option value="' + API.escapeHtml(selectedVideoId) + '" selected>' + API.escapeHtml(curTitle) + '</option>' + html;
        }
        if (!html) {
          html = '<option value="">No YouTube match found (paste a YouTube URL above)</option>';
        }
        ytSelect.innerHTML = html;
      }

      function syncHint() {
        var hasSongText = Boolean(songInput && songInput.value && songInput.value.trim());
        if (clearBtn) clearBtn.style.display = hasSongText ? 'inline-block' : 'none';
        if (previewBtn) previewBtn.disabled = !hasSongText;
        var startSec = startInput ? parseWalkupClipStart(startInput.value) : 0;
        if (pState.selectedSong) pState.selectedSong.clipStart = startSec;
        var isYt = Boolean(
          startSec > ADMIN_WALKUP_DEEZER_MAX_START ||
          (pState.selectedSong && pState.selectedSong.youtubeId && !pState.selectedSong.deezerId && !pState.selectedSong.previewUrl)
        );
        if (hintEl) {
          if (!hasSongText) {
            hintEl.textContent = '0:00–0:20 uses 30s preview; past 0:20 plays YouTube clip at timestamp.';
          } else if (isYt) {
            hintEl.textContent = 'YouTube clip: ' + formatWalkupSeconds(startSec) + ' – ' + formatWalkupSeconds(startSec + ADMIN_WALKUP_CLIP_DURATION) + ' (' + ADMIN_WALKUP_CLIP_DURATION + 's)';
          } else {
            hintEl.textContent = '30s preview: ' + formatWalkupSeconds(startSec) + ' – ' + formatWalkupSeconds(startSec + ADMIN_WALKUP_CLIP_DURATION) + ' (' + ADMIN_WALKUP_CLIP_DURATION + 's)';
          }
        }
        if (ytWrap) {
          var showYt = Boolean(hasSongText && (isYt || (pState.selectedSong && pState.selectedSong.youtubeId) || pState.ytMatches.length > 0));
          ytWrap.style.display = showYt ? 'block' : 'none';
        }
      }

      function fetchYtMatches(songObj) {
        if (!songObj || !songObj.label || typeof API.searchWalkupYoutube !== 'function') return;
        var q = (songObj.trackName && songObj.artistName) ? (songObj.trackName + ' ' + songObj.artistName + ' official audio') : songObj.label;
        if (!q || (typeof API.getYouTubeId === 'function' && API.getYouTubeId(q))) {
          populateYtSelect([], songObj.youtubeId || '');
          syncHint();
          return;
        }
        var seq = ++pState.ytSeq;
        if (ytSelect) ytSelect.innerHTML = '<option value="">Searching YouTube matches...</option>';
        API.searchWalkupYoutube(q, songObj.durationSec || 0).then(function (data) {
          if (seq !== pState.ytSeq) return;
          var list = (data && Array.isArray(data.results)) ? data.results : [];
          pState.ytMatches = list;
          if (!songObj.youtubeId && list.length > 0) {
            songObj.youtubeId = list[0].videoId;
            songObj.youtubeTitle = list[0].title || '';
          }
          populateYtSelect(list, songObj.youtubeId || '');
          syncHint();
        }).catch(function () {
          if (seq !== pState.ytSeq) return;
          populateYtSelect([], songObj.youtubeId || '');
          syncHint();
        });
      }

      function reset() {
        pState.selectedSong = null;
        pState.ytMatches = [];
        pState.lastQuery = '';
        pState.searchSeq++;
        pState.ytSeq++;
        if (pState.searchTimer) clearTimeout(pState.searchTimer);
        if (songInput) songInput.value = '';
        if (startInput) startInput.value = '0:00';
        hideResults();
        populateYtSelect([], '');
        syncHint();
      }

      function loadFromRaw(rawWalkup) {
        var parsed = parseAdminWalkupSong(rawWalkup);
        pState.selectedSong = parsed;
        pState.ytMatches = [];
        pState.searchSeq++;
        pState.ytSeq++;
        if (pState.searchTimer) clearTimeout(pState.searchTimer);
        hideResults();
        if (songInput) songInput.value = parsed ? (parsed.label || '') : '';
        if (startInput) startInput.value = parsed ? formatWalkupSeconds(parsed.clipStart || 0) : '0:00';
        populateYtSelect([], parsed ? (parsed.youtubeId || '') : '');
        syncHint();
        if (parsed && parsed.label && (parsed.clipStart > ADMIN_WALKUP_DEEZER_MAX_START || parsed.youtubeId)) {
          fetchYtMatches(parsed);
        }
      }

      function getSerialized() {
        var rawText = songInput ? songInput.value : '';
        var startText = startInput ? startInput.value : '0:00';
        var ytVal = ytSelect ? ytSelect.value : '';
        var ytOpt = (ytSelect && ytSelect.options && ytSelect.selectedIndex >= 0) ? ytSelect.options[ytSelect.selectedIndex] : null;
        var ytTitle = ytOpt ? (ytOpt.textContent || '') : '';
        return serializeAdminWalkupSong(pState.selectedSong, rawText, startText, ytVal, ytTitle);
      }

      function getCurrentSongObject() {
        var serialized = getSerialized();
        var parsed = parseAdminWalkupSong(serialized);
        if (parsed && pState.selectedSong && songInput && pState.selectedSong.label === songInput.value.trim()) {
          if (!parsed.previewUrl && pState.selectedSong.previewUrl) {
            parsed.previewUrl = pState.selectedSong.previewUrl;
          }
        }
        return parsed;
      }

      if (clearBtn) {
        clearBtn.addEventListener('click', reset);
      }

      if (startInput) {
        startInput.addEventListener('input', syncHint);
        startInput.addEventListener('change', function () {
          var secs = parseWalkupClipStart(startInput.value);
          startInput.value = formatWalkupSeconds(secs);
          syncHint();
          if (secs > ADMIN_WALKUP_DEEZER_MAX_START) {
            if (!pState.selectedSong && songInput && songInput.value.trim()) {
              pState.selectedSong = parseAdminWalkupSong(songInput.value.trim());
            }
            if (pState.selectedSong && !pState.ytMatches.length) {
              fetchYtMatches(pState.selectedSong);
            }
          }
        });
      }

      if (ytSelect) {
        ytSelect.addEventListener('change', function () {
          var vid = ytSelect.value || '';
          if (!pState.selectedSong && songInput && songInput.value.trim()) {
            pState.selectedSong = parseAdminWalkupSong(songInput.value.trim());
          }
          if (pState.selectedSong) {
            pState.selectedSong.youtubeId = vid;
            var opt = ytSelect.options && ytSelect.selectedIndex >= 0 ? ytSelect.options[ytSelect.selectedIndex] : null;
            pState.selectedSong.youtubeTitle = opt ? (opt.textContent || '') : '';
          }
        });
      }

      if (previewBtn) {
        previewBtn.addEventListener('click', function () {
          var songObj = getCurrentSongObject();
          if (!songObj) return;
          var labelName = typeof cfg.getPreviewLabel === 'function' ? cfg.getPreviewLabel() : 'Preview';
          playAdminWalkupSong(cfg.previewKey, labelName, songObj);
        });
      }

      if (songInput && resultsEl) {
        songInput.addEventListener('input', function () {
          var q = songInput.value.trim();
          var directYtId = typeof API.getYouTubeId === 'function' ? API.getYouTubeId(q) : null;
          if (directYtId) {
            if (pState.searchTimer) clearTimeout(pState.searchTimer);
            pState.searchSeq++;
            hideResults();
            var pastedStart = typeof API.getYouTubeStartSeconds === 'function' ? API.getYouTubeStartSeconds(q) : 0;
            pState.selectedSong = {
              label: q.slice(0, 140),
              trackName: 'YouTube Walk-Up Clip',
              artistName: '',
              albumName: '',
              releaseYear: '',
              artworkUrl: '',
              deezerId: '',
              previewUrl: '',
              durationSec: Math.max(240, pastedStart + ADMIN_WALKUP_CLIP_DURATION),
              clipStart: pastedStart,
              youtubeId: directYtId,
              youtubeTitle: 'YouTube (' + directYtId + ')',
              clipUrl: ''
            };
            if (startInput && pastedStart > 0) {
              startInput.value = formatWalkupSeconds(pastedStart);
            }
            populateYtSelect([], directYtId);
            syncHint();
            return;
          }

          if (pState.selectedSong && pState.selectedSong.label !== q) {
            pState.selectedSong = null;
            pState.ytMatches = [];
          }
          syncHint();
          if (pState.searchTimer) clearTimeout(pState.searchTimer);
          if (q.length < 2 || typeof API.searchWalkupMusic !== 'function') {
            pState.searchSeq++;
            hideResults();
            return;
          }
          var reqSeq = ++pState.searchSeq;
          pState.searchTimer = setTimeout(function () {
            if (reqSeq !== pState.searchSeq) return;
            pState.lastQuery = q;
            resultsEl.innerHTML = '<div style="padding: 7px 10px; font-size: 0.8rem; color: var(--text-muted);">Searching songs...</div>';
            resultsEl.style.display = 'block';
            API.searchWalkupMusic(q).then(function (data) {
              if (reqSeq !== pState.searchSeq || !songInput || songInput.value.trim() !== pState.lastQuery) return;
              var items = (data && Array.isArray(data.results)) ? data.results : [];
              if (!items.length) {
                resultsEl.innerHTML = '<div style="padding: 7px 10px; font-size: 0.8rem; color: var(--text-muted);">No matches — you can still save this text or paste a YouTube URL.</div>';
                return;
              }
              resultsEl.innerHTML = '';
              items.forEach(function (item) {
                var rowBtn = document.createElement('button');
                rowBtn.type = 'button';
                rowBtn.style.cssText = 'display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; padding: 7px 10px; border: none; border-bottom: 1px solid var(--border); background: transparent; cursor: pointer; font-size: 0.82rem; color: var(--text-main);';
                rowBtn.innerHTML =
                  (item.artworkUrl ? '<img src="' + API.escapeHtml(item.artworkUrl) + '" alt="" style="width: 28px; height: 28px; border-radius: 4px; object-fit: cover; flex-shrink: 0;">' : '') +
                  '<span style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;"><strong>' + API.escapeHtml(item.trackName || item.label) + '</strong>' +
                  (item.artistName ? ' — <span style="color: var(--text-muted);">' + API.escapeHtml(item.artistName) + '</span>' : '') + '</span>';
                rowBtn.addEventListener('click', function () {
                  var currentStart = startInput ? parseWalkupClipStart(startInput.value) : 0;
                  pState.selectedSong = {
                    label: item.label || ((item.trackName || '') + (item.artistName ? (' — ' + item.artistName) : '')),
                    trackName: item.trackName || '',
                    artistName: item.artistName || '',
                    albumName: item.albumName || '',
                    releaseYear: item.releaseYear || '',
                    artworkUrl: item.artworkUrl || '',
                    deezerId: item.deezerId || '',
                    previewUrl: item.previewUrl || '',
                    durationSec: Number(item.durationSec) || 0,
                    clipStart: currentStart,
                    youtubeId: '',
                    youtubeTitle: '',
                    clipUrl: ''
                  };
                  pState.ytMatches = [];
                  songInput.value = pState.selectedSong.label;
                  hideResults();
                  syncHint();
                  fetchYtMatches(pState.selectedSong);
                });
                resultsEl.appendChild(rowBtn);
              });
            }).catch(function () {
              resultsEl.innerHTML = '<div style="padding: 7px 10px; font-size: 0.8rem; color: var(--text-muted);">Unable to search songs right now — you can still save text or paste a YouTube URL.</div>';
              resultsEl.style.display = 'block';
            });
          }, 260);
        });
        if (!songInput.dataset.boundOutsideClick) {
          songInput.dataset.boundOutsideClick = '1';
          document.addEventListener('click', function (ev) {
            var target = /** @type {Node|null} */ (ev.target);
            if (target && !songInput.contains(target) && !resultsEl.contains(target)) {
              hideResults();
            }
          });
        }
      }

      return {
        reset: reset,
        loadFromRaw: loadFromRaw,
        getSerialized: getSerialized,
        syncHint: syncHint
      };
    }

    var createWalkupPicker = createWalkupPickerController({
      songInputId: 'admin-new-user-walkup-song',
      resultsId: 'admin-new-user-walkup-results',
      startInputId: 'admin-new-user-walkup-start',
      hintId: 'admin-new-user-walkup-hint',
      clearBtnId: 'btn-admin-new-user-clear-song',
      previewBtnId: 'btn-admin-new-user-walkup-preview',
      ytWrapId: 'admin-new-user-walkup-yt-wrap',
      ytSelectId: 'admin-new-user-walkup-yt-select',
      previewKey: 'create-form-preview',
      getPreviewLabel: function () {
        var nameInput = /** @type {HTMLInputElement|null} */ (el('admin-new-user-name'));
        return (nameInput && nameInput.value.trim()) ? nameInput.value.trim() : 'New Member';
      }
    });

    /** @type {any} */
    var editingWalkupUser = null;
    var editWalkupPanel = el('admin-edit-walkup-panel');
    var editWalkupTitle = el('admin-edit-walkup-title');
    var editWalkupForm = /** @type {HTMLFormElement|null} */ (el('admin-edit-walkup-form'));
    var editWalkupCancelBtn = el('btn-admin-edit-walkup-cancel');
    var editWalkupRemoveBtn = /** @type {HTMLButtonElement|null} */ (el('btn-admin-edit-walkup-remove'));
    var editWalkupSaveBtn = /** @type {HTMLButtonElement|null} */ (el('btn-admin-edit-walkup-save'));

    var editWalkupPicker = createWalkupPickerController({
      songInputId: 'admin-edit-walkup-song',
      resultsId: 'admin-edit-walkup-results',
      startInputId: 'admin-edit-walkup-start',
      hintId: 'admin-edit-walkup-hint',
      clearBtnId: 'btn-admin-edit-walkup-clear-input',
      previewBtnId: 'btn-admin-edit-walkup-preview',
      ytWrapId: 'admin-edit-walkup-yt-wrap',
      ytSelectId: 'admin-edit-walkup-yt-select',
      previewKey: 'edit-panel-preview',
      getPreviewLabel: function () {
        return editingWalkupUser ? (editingWalkupUser.name || 'Member') : 'Member';
      }
    });

    function closeEditWalkupPanel() {
      editingWalkupUser = null;
      editWalkupPicker.reset();
      if (editWalkupPanel) editWalkupPanel.style.display = 'none';
    }

    function openEditWalkupPanel(userObj) {
      if (!userObj || !editWalkupPanel) return;
      editingWalkupUser = userObj;
      if (editWalkupTitle) {
        editWalkupTitle.textContent = '🎵 Edit Walk-Up Song — ' + (userObj.name || 'Member');
      }
      editWalkupPicker.loadFromRaw(userObj.walkup_song || '');
      editWalkupPanel.style.display = 'block';
      try { editWalkupPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }
    }

    if (editWalkupCancelBtn && !editWalkupCancelBtn.dataset.boundCancelWalkup) {
      editWalkupCancelBtn.dataset.boundCancelWalkup = '1';
      editWalkupCancelBtn.addEventListener('click', closeEditWalkupPanel);
    }

    if (editWalkupForm && !editWalkupForm.dataset.boundEditWalkup) {
      editWalkupForm.dataset.boundEditWalkup = '1';
      editWalkupForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (!editingWalkupUser) return;
        var targetId = editingWalkupUser.id;
        var serialized = editWalkupPicker.getSerialized();
        if (editWalkupSaveBtn) editWalkupSaveBtn.disabled = true;
        try {
          var res = await API.updateUserWalkupSong(targetId, serialized);
          if (res && res.error) {
            setUserMgmtAlert('error', API.escapeHtml(res.error));
          } else {
            var found = cachedUsers.find(function (u) { return String(u.id) === String(targetId); });
            if (found) found.walkup_song = (res && res.user) ? res.user.walkup_song : (serialized || null);
            setUserMgmtAlert('success', '✓ ' + API.escapeHtml((res && res.message) || 'Walk-up song saved!'));
            closeEditWalkupPanel();
            renderUsersList();
          }
        } catch (err) {
          setUserMgmtAlert('error', 'Failed to save walk-up song.');
        } finally {
          if (editWalkupSaveBtn) editWalkupSaveBtn.disabled = false;
        }
      });
    }

    if (editWalkupRemoveBtn && !editWalkupRemoveBtn.dataset.boundRemoveWalkup) {
      editWalkupRemoveBtn.dataset.boundRemoveWalkup = '1';
      editWalkupRemoveBtn.addEventListener('click', async function () {
        if (!editingWalkupUser) return;
        var targetId = editingWalkupUser.id;
        editWalkupRemoveBtn.disabled = true;
        try {
          var res = await API.updateUserWalkupSong(targetId, '');
          if (res && res.error) {
            setUserMgmtAlert('error', API.escapeHtml(res.error));
          } else {
            var found = cachedUsers.find(function (u) { return String(u.id) === String(targetId); });
            if (found) found.walkup_song = null;
            setUserMgmtAlert('success', '✓ ' + API.escapeHtml((res && res.message) || 'Walk-up song cleared.'));
            closeEditWalkupPanel();
            renderUsersList();
          }
        } catch (err) {
          setUserMgmtAlert('error', 'Failed to clear walk-up song.');
        } finally {
          editWalkupRemoveBtn.disabled = false;
        }
      });
    }

    var createUserForm = /** @type {HTMLFormElement|null} */ (el('admin-create-user-form'));
    var newUserNameInput = /** @type {HTMLInputElement|null} */ (el('admin-new-user-name'));
    var newUserEmailInput = /** @type {HTMLInputElement|null} */ (el('admin-new-user-email'));
    var newUserRoleSelect = /** @type {HTMLSelectElement|null} */ (el('admin-new-user-role'));
    var newUserWaiverSelect = /** @type {HTMLSelectElement|null} */ (el('admin-new-user-waiver'));
    var createUserBtn = /** @type {HTMLButtonElement|null} */ (el('admin-create-user-btn'));
    var createUserAlert = el('admin-create-user-alert');

    function syncOfflineRoleConstraint() {
      if (!newUserEmailInput || !newUserRoleSelect) return;
      var hasEmail = Boolean(newUserEmailInput.value && newUserEmailInput.value.trim());
      if (!hasEmail && newUserRoleSelect.value !== 'member') {
        newUserRoleSelect.value = 'member';
      }
      for (var i = 0; i < newUserRoleSelect.options.length; i++) {
        var opt = newUserRoleSelect.options[i];
        if (opt.value !== 'member') {
          opt.disabled = !hasEmail;
        }
      }
    }

    if (newUserEmailInput && !newUserEmailInput.dataset.boundOfflineRole) {
      newUserEmailInput.dataset.boundOfflineRole = '1';
      newUserEmailInput.addEventListener('input', syncOfflineRoleConstraint);
      syncOfflineRoleConstraint();
    }

    if (createUserForm && !createUserForm.dataset.boundCreateUser) {
      createUserForm.dataset.boundCreateUser = '1';
      createUserForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var nameVal = newUserNameInput ? newUserNameInput.value.trim() : '';
        var emailVal = newUserEmailInput ? newUserEmailInput.value.trim() : '';
        var roleVal = newUserRoleSelect ? newUserRoleSelect.value : 'member';
        var waiverVal = newUserWaiverSelect ? newUserWaiverSelect.value : 'none';
        if (!nameVal) {
          if (createUserAlert) {
            createUserAlert.innerHTML = '<span style="font-size: 0.82rem; color: var(--danger); font-weight: 600;">Member name is required.</span>';
          }
          return;
        }
        var walkupVal = isAdminWalkupSongsEnabled() ? createWalkupPicker.getSerialized() : '';
        if (createUserBtn) {
          createUserBtn.disabled = true;
          createUserBtn.textContent = 'Adding...';
        }
        if (createUserAlert) {
          createUserAlert.innerHTML = '<span style="font-size: 0.82rem; color: var(--text-muted);">Creating member account...</span>';
        }
        try {
          var res = await API.createUser({
            name: nameVal,
            email: emailVal,
            role: emailVal ? roleVal : 'member',
            waiver_status: waiverVal,
            walkup_song: walkupVal
          });
          if (res && res.error) {
            if (createUserAlert) {
              createUserAlert.innerHTML = '<span style="font-size: 0.82rem; color: var(--danger); font-weight: 600;">' + API.escapeHtml(res.error) + '</span>';
            }
          } else {
            if (createUserAlert) {
              createUserAlert.innerHTML = '<span style="font-size: 0.82rem; color: var(--success); font-weight: 700;">✓ ' + API.escapeHtml((res && res.message) || 'Member added!') + '</span>';
            }
            if (newUserNameInput) newUserNameInput.value = '';
            if (newUserEmailInput) newUserEmailInput.value = '';
            if (newUserRoleSelect) newUserRoleSelect.value = 'member';
            if (newUserWaiverSelect) newUserWaiverSelect.value = 'none';
            syncOfflineRoleConstraint();
            createWalkupPicker.reset();
            await loadUsers();
          }
        } catch (err) {
          if (createUserAlert) {
            createUserAlert.innerHTML = '<span style="font-size: 0.82rem; color: var(--danger); font-weight: 600;">Failed to create member account.</span>';
          }
        } finally {
          if (createUserBtn) {
            createUserBtn.disabled = false;
            createUserBtn.textContent = '➕ Add Member';
          }
        }
      });
    }

    function setUserMgmtAlert(kind, htmlMsg) {
      if (alertBox) {
        alertBox.innerHTML = '<div class="alert alert-' + kind + '" style="font-size: 0.88rem;">' + htmlMsg + '</div>';
      }
    }

    function renderUsersList() {
      if (!tableBody) return;
      var rawQuery = (searchInput && searchInput.value) ? searchInput.value : '';
      var query = rawQuery.trim().toLowerCase();

      var filtered = cachedUsers;
      if (query) {
        filtered = cachedUsers.filter(function (u) {
          var name = (u.name || '').toLowerCase();
          var email = (u.email || '').toLowerCase();
          return name.indexOf(query) !== -1 || email.indexOf(query) !== -1;
        });
      }

      if (countDisplay) {
        if (cachedUsers.length === 0) {
          countDisplay.textContent = '0 accounts';
        } else if (query) {
          countDisplay.textContent = 'Showing ' + filtered.length + ' of ' + cachedUsers.length + ' accounts';
        } else {
          countDisplay.textContent = cachedUsers.length + ' account' + (cachedUsers.length === 1 ? '' : 's');
        }
      }

      if (cachedUsers.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="10" style="text-align: center; color: var(--text-muted); padding: 14px;">No users registered yet.</td></tr>';
        return;
      }

      if (filtered.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="10" style="text-align: center; color: var(--text-muted); padding: 20px; font-size: 0.85rem;">No accounts found matching "<strong>' + API.escapeHtml(query) + '</strong>"</td></tr>';
        return;
      }

      var showCertified = isAdminCertifiedShiftsEnabled();
      var showWalkup = isAdminWalkupSongsEnabled();
      tableBody.innerHTML = filtered.map(function (u) {
        var isMe = u.id === currentUser.id;
        var isAdminRole = u.role === 'admin';
        var isClubhouseMod = Boolean(u.is_moderator) || isAdminRole;
        var isChatMuted = Boolean(u.chat_muted);
        var isOfflineEmail = Boolean(u.email && String(u.email).toLowerCase().slice(-16) === '@noemail.invalid');
        var roleBadge = '<span class="badge badge-gray">👤 Member</span>';
        if (u.role === 'admin') roleBadge = '<span class="badge badge-orange">👑 Admin</span>';
        else if (u.role === 'organizer') roleBadge = '<span class="badge badge-green">🛡️ Organizer</span>';

        var gamesCount = (typeof u.eventsAttended === 'number') ? u.eventsAttended : 0;
        var credits = (typeof u.hero_credits === 'number') ? u.hero_credits : 0;
        var wStatus = u.waiver_status || (u.waiver_certificate_id ? 'digital' : 'none');
        var certId = u.waiver_certificate_id || '';
        var certLinkHtml = certId
          ? '<a href="/api/waiver/certificate/' + encodeURIComponent(certId) + '?format=html" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" style="padding: 1px 6px; font-size: 0.72rem; height: 24px; line-height: 1.2;" title="View Signed Digital Waiver Certificate (' + API.escapeHtml(certId) + ')">📄 View</a>'
          : '';
        var parsedWalkup = parseAdminWalkupSong(u.walkup_song);
        var walkupKey = 'user-' + u.id;
        var isPlayingThis = walkupPlayer.isPlaying && walkupPlayer.activeKey === walkupKey;
        var walkupDisplayTitle = parsedWalkup ? (parsedWalkup.trackName || parsedWalkup.label) : '';
        var walkupStartLabel = parsedWalkup ? formatWalkupSeconds(parsedWalkup.clipStart || 0) : '';
        var walkupCellHtml = parsedWalkup
          ? (
              '<div style="display: flex; align-items: center; gap: 5px;">' +
                '<button type="button" class="btn btn-outline btn-sm btn-admin-play-walkup" data-user-id="' + u.id + '" data-walkup-key="' + walkupKey + '" title="' + (isPlayingThis ? 'Stop walk-up clip' : 'Play 10-second walk-up clip') + '" style="padding: 0 6px; min-width: 26px; height: 24px; font-size: 0.74rem; line-height: 1;">' + (isPlayingThis ? '⏹' : '▶') + '</button>' +
                '<span title="' + API.escapeHtml(parsedWalkup.label + ' (starts ' + walkupStartLabel + ')') + '" style="max-width: 115px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.76rem; font-weight: 600;">🎵 ' + API.escapeHtml(walkupDisplayTitle) + ' <span style="color: var(--text-muted); font-weight: 400;">(' + API.escapeHtml(walkupStartLabel) + ')</span></span>' +
                '<button type="button" class="btn btn-outline btn-sm btn-admin-edit-walkup" data-user-id="' + u.id + '" title="Edit walk-up song &amp; start time" style="padding: 0 6px; height: 24px; font-size: 0.72rem; line-height: 1;">✏️</button>' +
              '</div>'
            )
          : (
              '<div style="display: flex; align-items: center; gap: 6px;">' +
                '<span style="color: var(--text-muted); font-size: 0.76rem;">—</span>' +
                '<button type="button" class="btn btn-outline btn-sm btn-admin-edit-walkup" data-user-id="' + u.id + '" title="Set walk-up song &amp; start time" style="padding: 1px 7px; height: 24px; font-size: 0.72rem; line-height: 1;">+ Song</button>' +
              '</div>'
            );

        return (
          '<tr>' +
            '<td style="padding: 5px 10px;">' +
              '<div style="font-weight: 700; color: var(--secondary); font-size: 0.84rem; line-height: 1.2;">' +
                API.escapeHtml(u.name) +
                (isMe ? '<span style="color: var(--primary); font-size: 0.75rem; margin-left: 4px; font-weight: 600;">(You)</span>' : '') +
              '</div>' +
              (isOfflineEmail
                ? '<div style="font-size: 0.74rem; color: var(--text-muted); line-height: 1.2;">Offline member (no site login)</div>'
                : '<div dir="ltr" class="tech-token" style="font-size: 0.77rem; color: var(--text-muted); font-family: monospace; line-height: 1.2;">' + API.escapeHtml(u.email) + '</div>') +
            '</td>' +
            '<td style="padding: 5px 10px; font-weight: 600; font-size: 0.82rem; white-space: nowrap;">' + gamesCount + ' game' + (gamesCount === 1 ? '' : 's') + '</td>' +
            '<td style="padding: 5px 10px; white-space: nowrap;">' + roleBadge + '</td>' +
            '<td style="padding: 5px 10px; white-space: nowrap;">' +
              '<div style="display: inline-flex; align-items: center; gap: 5px;">' +
                '<select id="admin-waiver-user-' + u.id + '" name="admin-waiver-user-' + u.id + '" class="admin-waiver-selector" aria-label="Waiver status for ' + API.escapeHtml(u.name) + '" data-user-id="' + u.id + '" data-user-name="' + API.escapeHtml(u.name) + '" style="padding: 2px 6px; border-radius: var(--radius-sm); border: 1.5px solid ' + (wStatus === 'none' ? 'var(--border)' : 'var(--secondary)') + '; font-size: 0.78rem; font-weight: 700; background: ' + (wStatus === 'none' ? 'var(--bg-input)' : 'rgba(0, 56, 49, 0.08)') + '; color: ' + (wStatus === 'none' ? 'var(--text-muted)' : 'var(--secondary)') + '; cursor: pointer; height: 26px;">' +
                  '<option value="none" ' + (wStatus === 'none' ? 'selected' : '') + '>⏳ Unsigned</option>' +
                  '<option value="paper" ' + (wStatus === 'paper' ? 'selected' : '') + '>📄 Paper Waiver</option>' +
                  '<option value="digital" ' + (wStatus === 'digital' ? 'selected' : '') + '>🔏 Digital Signed</option>' +
                '</select>' +
                certLinkHtml +
              '</div>' +
            '</td>' +
            '<td class="admin-walkup-col" style="padding: 5px 10px; white-space: nowrap;' + (showWalkup ? '' : ' display: none;') + '">' +
              walkupCellHtml +
            '</td>' +
            '<td class="admin-certified-col" style="padding: 5px 10px; white-space: nowrap;' + (showCertified ? '' : ' display: none;') + '">' +
              '<label style="display: inline-flex; align-items: center; gap: 4px; font-size: 0.76rem; font-weight: 600; cursor: pointer; margin-right: 8px;">' +
                '<input type="checkbox" id="admin-machine-user-' + u.id + '" name="admin-machine-user-' + u.id + '" class="admin-machine-badge" data-user-id="' + u.id + '" ' + (u.machine_badge ? 'checked' : '') + '> ⚡ Machine' +
              '</label>' +
              '<label style="display: inline-flex; align-items: center; gap: 4px; font-size: 0.76rem; font-weight: 600; cursor: pointer;">' +
                '<input type="checkbox" id="admin-field-user-' + u.id + '" name="admin-field-user-' + u.id + '" class="admin-field-badge" data-user-id="' + u.id + '" ' + (u.field_badge ? 'checked' : '') + '> 🚜 Dragging' +
              '</label>' +
            '</td>' +
            '<td class="admin-certified-col" style="padding: 5px 10px; white-space: nowrap;' + (showCertified ? '' : ' display: none;') + '">' +
              '<div style="display: inline-flex; align-items: center; gap: 4px;">' +
                '<button type="button" class="btn btn-outline btn-sm btn-credit-minus" aria-label="Decrease hero credits for ' + API.escapeHtml(u.name) + '" data-user-id="' + u.id + '" style="padding: 0 6px; min-width: 28px; height: 28px; font-size: 0.78rem; line-height: 1;">−</button>' +
                '<span class="admin-hero-credits-val" data-user-id="' + u.id + '" style="font-weight: 700; font-size: 0.82rem; min-width: 20px; text-align: center;">' + credits + '</span>' +
                '<button type="button" class="btn btn-outline btn-sm btn-credit-plus" aria-label="Increase hero credits for ' + API.escapeHtml(u.name) + '" data-user-id="' + u.id + '" style="padding: 0 6px; min-width: 28px; height: 28px; font-size: 0.78rem; line-height: 1;">+</button>' +
              '</div>' +
            '</td>' +
            '<td style="padding: 5px 10px;">' +
              '<select id="admin-role-user-' + u.id + '" name="admin-role-user-' + u.id + '" class="admin-role-selector" aria-label="Role for ' + API.escapeHtml(u.name) + '" data-user-id="' + u.id + '" data-user-name="' + API.escapeHtml(u.name) + '" style="padding: 2px 6px; border-radius: var(--radius-sm); border: 1.5px solid var(--border); font-size: 0.8rem; font-weight: 600; background: var(--bg-input); color: var(--text-main); cursor: pointer; height: 28px;">' +
                '<option value="member" ' + ((API.isMemberRole(u.role) || !u.role) ? 'selected' : '') + '>👤 Member</option>' +
                '<option value="organizer" ' + (u.role === 'organizer' ? 'selected' : '') + (isOfflineEmail ? ' disabled' : '') + '>🛡️ Organizer (Can Post Games &amp; Record Turnout)</option>' +
                '<option value="admin" ' + (u.role === 'admin' ? 'selected' : '') + (isOfflineEmail ? ' disabled' : '') + '>👑 Admin (Full Access)</option>' +
              '</select>' +
            '</td>' +
            '<td style="padding: 5px 10px; white-space: nowrap;">' +
              '<div style="display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">' +
                (isAdminRole ? '<span class="badge badge-orange" style="font-size:0.72rem;">Full Mod</span>' : (
                  '<label style="display: inline-flex; align-items: center; gap: 3px; font-size: 0.76rem; font-weight: 600; cursor: pointer;" title="Delegate Clubhouse moderation without granting Admin ownership">' +
                    '<input type="checkbox" id="admin-mod-user-' + u.id + '" name="admin-mod-user-' + u.id + '" class="admin-mod-toggle" data-user-id="' + u.id + '" data-user-name="' + API.escapeHtml(u.name) + '" ' + (isClubhouseMod ? 'checked' : '') + '> 🛡️ Mod' +
                  '</label>' +
                  (isMe ? '' : '<button type="button" class="btn btn-outline btn-sm btn-chat-mute" data-user-id="' + u.id + '" data-user-name="' + API.escapeHtml(u.name) + '" data-muted="' + (isChatMuted ? '1' : '0') + '" style="font-size: 0.72rem; padding: 1px 6px; height: 24px; line-height: 1.2; ' + (isChatMuted ? 'border-color:var(--danger);color:var(--danger);' : '') + '">' + (isChatMuted ? '🔊 Unmute' : '🔇 Mute') + '</button>')
                )) +
              '</div>' +
            '</td>' +
            '<td style="padding: 5px 10px; white-space: nowrap;">' +
              (isMe ? '<span style="color: var(--text-muted); font-size: 0.78rem;">(Your account)</span>' : (
                '<button type="button" class="btn btn-outline btn-sm btn-delete-user" data-user-id="' + u.id + '" data-user-email="' + API.escapeHtml(u.email) + '" style="color: var(--danger); border-color: var(--danger); font-size: 0.75rem; padding: 2px 8px; height: 26px; line-height: 1.2; font-weight: 600;">🗑️ Remove</button>'
              )) +
            '</td>' +
          '</tr>'
        );
      }).join('');

      bindUserRowEvents();
    }

    async function saveUserBadgePatch(targetUserId, patch, successMsg, onRevert) {
      try {
        var res = await API.updateUserBadges(targetUserId, patch);
        if (res.error) {
          setUserMgmtAlert('error', API.escapeHtml(res.error));
          if (onRevert) onRevert();
        } else {
          var found = cachedUsers.find(function (u) { return String(u.id) === String(targetUserId); });
          if (found) Object.assign(found, patch);
          if (patch.hero_credits !== undefined && tableBody) {
            var span = tableBody.querySelector('.admin-hero-credits-val[data-user-id="' + targetUserId + '"]');
            if (span) span.textContent = String(patch.hero_credits);
          }
          setUserMgmtAlert('success', '✓ ' + API.escapeHtml(successMsg));
        }
      } catch (err) {
        if (onRevert) onRevert();
      }
    }

    function bindUserRowEvents() {
      if (!tableBody) return;
      tableBody.querySelectorAll('.btn-delete-user').forEach(function (btn) {
        btn.addEventListener('click', async function (e) {
          var currentBtn = /** @type {HTMLElement} */ (e.currentTarget);
          var targetUserId = currentBtn.getAttribute('data-user-id') || '';
          var targetUserEmail = currentBtn.getAttribute('data-user-email') || '';
          if (!root.PBFDialog) return;
          var choice = await root.PBFDialog.confirmWithCheckbox(
            API.t(
              'admin.remove_user_confirm',
              'Permanently remove member account {email}? Profile, future RSVPs, and media will be erased, past records anonymized, and any signed liability waiver will be held in 3-year legal-defense quarantine.',
              { email: targetUserEmail }
            ),
            API.t(
              'admin.remove_user_ban_checkbox',
              'Also permanently BAN {email} from re-registering or signing in again',
              { email: targetUserEmail }
            ),
            {
              title: API.t('admin.remove_user_title', 'Remove Member Account'),
              confirmLabel: API.t('admin.remove_user_confirm_btn', 'Remove Member'),
              danger: true
            }
          );
          if (!choice || !choice.confirmed) return;
          var alsoBan = Boolean(choice.checked);
          setUserMgmtAlert('info', API.escapeHtml(API.t('admin.removing_user', 'Removing {email}...', { email: targetUserEmail })));

          try {
            var deleteRes = await API.deleteUser(targetUserId, alsoBan, 'Banned by admin');
            if (deleteRes.error) {
              setUserMgmtAlert('error', API.escapeHtml(deleteRes.error));
            } else {
              setUserMgmtAlert('success', '✓ ' + API.escapeHtml(deleteRes.message));
              await loadUsers();
              if (alsoBan && typeof state.reloadBannedEmailsFn === 'function') await state.reloadBannedEmailsFn();
            }
          } catch (err) {
            setUserMgmtAlert('error', API.escapeHtml(API.t('admin.remove_user_failed', 'Failed to remove member account.')));
          }
        });
      });

      tableBody.querySelectorAll('.admin-role-selector').forEach(function (sel) {
        sel.addEventListener('change', async function (e) {
          var targetSel = /** @type {HTMLSelectElement} */ (e.target);
          var targetUserId = targetSel.getAttribute('data-user-id') || '';
          var targetUserName = targetSel.getAttribute('data-user-name') || '';
          var newRole = targetSel.value;
          setUserMgmtAlert('info', 'Updating role for ' + API.escapeHtml(targetUserName) + '...');

          try {
            var updateRes = await API.updateUserRole(targetUserId, newRole);
            if (updateRes.error) {
              setUserMgmtAlert('error', API.escapeHtml(updateRes.error));
              await loadUsers();
              return;
            }

            var isSelf = parseInt(targetUserId, 10) === currentUser.id;
            if (isSelf) {
              currentUser.role = newRole;
              currentUser.isAdmin = (newRole === 'admin');
              currentUser.canManageEvents = (newRole === 'admin' || newRole === 'organizer');
              state.currentAdminUser = currentUser;
              API.renderNav(currentUser);
            }

            if (isSelf && newRole !== 'admin') {
              var roleTitle = newRole === 'organizer' ? 'Organizer' : 'Member';
              setUserMgmtAlert('success', 'Your role has been updated to ' + roleTitle + '. Admin management features are now restricted.');
              if (typeof AdminUI.applyRoleUI === 'function') AdminUI.applyRoleUI(currentUser);
              if (typeof AdminUI.loadAdminEvents === 'function') await AdminUI.loadAdminEvents();
              if (API.isMemberRole(newRole)) {
                setTimeout(async function () {
                  if (root.PBFDialog) {
                    await root.PBFDialog.alert('Your role has been updated to Member. Redirecting to home page.');
                  }
                  window.location.href = '/index.html';
                }, 1500);
              }
            } else {
              setUserMgmtAlert('success', '✓ Role for <strong>' + API.escapeHtml(targetUserName) + '</strong> updated to <strong>' + API.escapeHtml(newRole) + '</strong>!');
              await loadUsers();
            }
          } catch (err) {
            setUserMgmtAlert('error', 'Failed to update role. Please try again.');
            await loadUsers();
          }
        });
      });

      tableBody.querySelectorAll('.admin-waiver-selector').forEach(function (sel) {
        sel.addEventListener('change', function (e) {
          var targetSel = /** @type {HTMLSelectElement} */ (e.target);
          var targetUserId = targetSel.getAttribute('data-user-id') || '';
          var targetUserName = targetSel.getAttribute('data-user-name') || 'Member';
          var newStatus = targetSel.value;
          var found = cachedUsers.find(function (u) { return String(u.id) === String(targetUserId); });
          var prevStatus = found ? (found.waiver_status || 'none') : 'none';
          var statusLabel = newStatus === 'paper' ? 'Paper Waiver on File' : (newStatus === 'digital' ? 'Digital Signed' : 'Unsigned');
          saveUserBadgePatch(
            targetUserId,
            { waiver_status: newStatus },
            'Waiver status for ' + targetUserName + ' updated to ' + statusLabel + '!',
            function () { targetSel.value = prevStatus; }
          ).then(function () {
            renderUsersList();
          });
        });
      });

      tableBody.querySelectorAll('.admin-machine-badge').forEach(function (chk) {
        chk.addEventListener('change', function (e) {
          var targetChk = /** @type {HTMLInputElement} */ (e.target);
          var isChecked = targetChk.checked;
          saveUserBadgePatch(targetChk.getAttribute('data-user-id'), { machine_badge: isChecked ? 1 : 0 }, 'Machine badge updated!', function () { targetChk.checked = !isChecked; });
        });
      });

      tableBody.querySelectorAll('.admin-field-badge').forEach(function (chk) {
        chk.addEventListener('change', function (e) {
          var targetChk = /** @type {HTMLInputElement} */ (e.target);
          var isChecked = targetChk.checked;
          saveUserBadgePatch(targetChk.getAttribute('data-user-id'), { field_badge: isChecked ? 1 : 0 }, 'Field dragging badge updated!', function () { targetChk.checked = !isChecked; });
        });
      });

      function adjustCredits(targetUserId, delta) {
        var found = cachedUsers.find(function (u) { return String(u.id) === String(targetUserId); });
        var currentCredits = found && typeof found.hero_credits === 'number' ? found.hero_credits : 0;
        var newCredits = currentCredits + delta;
        if (newCredits < 0) return;
        saveUserBadgePatch(targetUserId, { hero_credits: newCredits }, 'Backup hero credits updated to ' + newCredits + '!', null);
      }

      tableBody.querySelectorAll('.btn-credit-minus').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          var currentBtn = /** @type {HTMLElement} */ (e.currentTarget);
          adjustCredits(currentBtn.getAttribute('data-user-id'), -1);
        });
      });
      tableBody.querySelectorAll('.btn-credit-plus').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          var currentBtn = /** @type {HTMLElement} */ (e.currentTarget);
          adjustCredits(currentBtn.getAttribute('data-user-id'), 1);
        });
      });

      tableBody.querySelectorAll('.admin-mod-toggle').forEach(function (chk) {
        chk.addEventListener('change', async function (e) {
          var targetChk = /** @type {HTMLInputElement} */ (e.target);
          var targetUserId = targetChk.getAttribute('data-user-id') || '';
          var targetUserName = targetChk.getAttribute('data-user-name') || 'Member';
          var nextMod = Boolean(targetChk.checked);
          try {
            var res = await API.updateUserModerator(targetUserId, nextMod);
            if (res.error) {
              targetChk.checked = !nextMod;
              setUserMgmtAlert('error', API.escapeHtml(res.error));
            } else {
              var found = cachedUsers.find(function (u) { return String(u.id) === String(targetUserId); });
              if (found) found.is_moderator = nextMod ? 1 : 0;
              setUserMgmtAlert('success', '✓ ' + API.escapeHtml(res.message || (targetUserName + ' moderator access updated.')));
            }
          } catch (err) {
            targetChk.checked = !nextMod;
            setUserMgmtAlert('error', 'Failed to update Clubhouse moderator permission.');
          }
        });
      });

      tableBody.querySelectorAll('.btn-admin-play-walkup').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          var currentBtn = /** @type {HTMLElement} */ (e.currentTarget);
          var uid = currentBtn.getAttribute('data-user-id') || '';
          var key = currentBtn.getAttribute('data-walkup-key') || ('user-' + uid);
          var found = cachedUsers.find(function (u) { return String(u.id) === String(uid); });
          if (!found) return;
          var parsed = parseAdminWalkupSong(found.walkup_song);
          if (!parsed) return;
          playAdminWalkupSong(key, found.name || 'Member', parsed);
        });
      });

      tableBody.querySelectorAll('.btn-admin-edit-walkup').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          var currentBtn = /** @type {HTMLElement} */ (e.currentTarget);
          var uid = currentBtn.getAttribute('data-user-id') || '';
          var found = cachedUsers.find(function (u) { return String(u.id) === String(uid); });
          if (found) openEditWalkupPanel(found);
        });
      });

      tableBody.querySelectorAll('.btn-chat-mute').forEach(function (btn) {
        btn.addEventListener('click', async function (e) {
          var elBtn = /** @type {HTMLElement} */ (e.currentTarget);
          var targetUserId = elBtn.getAttribute('data-user-id') || '';
          var targetUserName = elBtn.getAttribute('data-user-name') || 'Member';
          var currentlyMuted = elBtn.getAttribute('data-muted') === '1';
          var reason = '';
          if (!currentlyMuted) {
            var promptedReason = root.PBFDialog
              ? await root.PBFDialog.prompt(
                  'State reason to blanket-mute ' + targetUserName + ' in Clubhouse (baseball RSVPs are unaffected):',
                  'Moderator action',
                  { title: '🔇 Mute in Clubhouse' }
                )
              : null;
            if (!promptedReason || promptedReason.trim().length < 3) return;
            reason = promptedReason;
          }
          try {
            var res = await API.muteUserModeration(targetUserId, !currentlyMuted, reason.trim());
            if (res.error) {
              setUserMgmtAlert('error', API.escapeHtml(res.error));
            } else {
              setUserMgmtAlert('success', '✓ ' + API.escapeHtml(res.message || 'Clubhouse mute status updated.'));
              await loadUsers();
            }
          } catch (err) {
            setUserMgmtAlert('error', 'Failed to update Clubhouse mute status.');
          }
        });
      });
    }

    async function loadUsers() {
      if (!tableBody) return;
      tableBody.innerHTML = '<tr><td colspan="10" style="text-align: center; color: var(--text-muted); padding: 14px;">Loading users...</td></tr>';
      try {
        var res = await API.getUsers();
        if (res.error) {
          tableBody.innerHTML = '<tr><td colspan="10" style="color: var(--danger); text-align: center; padding: 14px;">' + API.escapeHtml(res.error) + '</td></tr>';
          return;
        }
        cachedUsers = res.users || [];
        renderUsersList();
      } catch (err) {
        tableBody.innerHTML = '<tr><td colspan="10" style="color: var(--danger); text-align: center; padding: 14px;">Error loading users.</td></tr>';
      }
    }

    if (searchInput) {
      /** @type {any} */
      var userSearchTimer = null;
      searchInput.addEventListener('input', function () {
        if (userSearchTimer) clearTimeout(userSearchTimer);
        userSearchTimer = setTimeout(renderUsersList, 150);
      });
    }
    loadUsers();
    if (refreshBtn) refreshBtn.addEventListener('click', loadUsers);
  }

  // =============================================================================
  // Access Control, Visitor RSVP Policy, Email Bans, Suppressions & Quarantined Waivers
  // =============================================================================
  function setupAdminSecurity() {
    var section = el('admin-security-section');
    if (!section) return;

    var requireLoginCheckbox = /** @type {HTMLInputElement|null} */ (el('setting-require-login'));
    var settingsAlert = el('settings-alert');
    var disallowZeroLoginMediaCheckbox = /** @type {HTMLInputElement|null} */ (el('setting-disallow-zero-login-media'));
    var mediaPolicyAlert = el('media-policy-settings-alert');
    var bannedTableBody = el('banned-emails-table-body');
    var bannedAlert = el('banned-emails-alert');
    var banForm = /** @type {HTMLFormElement|null} */ (el('ban-email-form'));
    var banSubmitBtn = /** @type {HTMLButtonElement|null} */ (el('ban-submit-btn'));
    var refreshBannedBtn = el('refresh-banned-btn');
    var suppressionsTableBody = el('suppressions-table-body');
    var suppressionsAlert = el('suppressions-alert');
    var refreshSuppressionsBtn = el('refresh-suppressions-btn');
    var quarantinedTableBody = el('quarantined-waivers-table-body');
    var quarantinedAlert = el('quarantined-waivers-alert');
    var refreshQuarantinedBtn = el('refresh-quarantined-waivers-btn');
    var purgeQuarantinedBtn = /** @type {HTMLButtonElement|null} */ (el('purge-quarantined-waivers-btn'));

    async function loadSettings() {
      try {
        var s = await API.getSettings();
        if (requireLoginCheckbox && s && s.require_login_to_rsvp !== undefined) {
          requireLoginCheckbox.checked = Boolean(s.require_login_to_rsvp);
        }
        if (disallowZeroLoginMediaCheckbox && s && s.disallow_zero_login_media !== undefined) {
          disallowZeroLoginMediaCheckbox.checked = Boolean(s.disallow_zero_login_media);
        }
        var appscriptInputEl = /** @type {HTMLInputElement|null} */ (el('setting-appscript-url'));
        var appscriptBadgeEl = el('appscript-status-badge');
        if (appscriptInputEl && s && s.appscript_upload_url !== undefined) {
          appscriptInputEl.value = s.appscript_upload_url || '';
          if (appscriptBadgeEl) {
            if (s.appscript_upload_url && s.appscript_upload_url.trim()) {
              appscriptBadgeEl.className = 'badge badge-green';
              appscriptBadgeEl.textContent = '☁️ Active (Google Drive)';
            } else {
              appscriptBadgeEl.className = 'badge badge-gray';
              appscriptBadgeEl.textContent = 'Local D1 Storage (Default)';
            }
          }
        }
      } catch (e) {
        console.warn('Failed to load admin settings:', e);
        if (typeof API !== 'undefined' && typeof API.recordDiagnostic === 'function') {
          API.recordDiagnostic({ route: '/api/auth/settings', method: 'GET', status: 0, code: 'ADMIN_SETTINGS_LOAD_FAILED' });
        }
      }
    }

    var appscriptForm = /** @type {HTMLFormElement|null} */ (el('appscript-settings-form'));
    var appscriptInput = /** @type {HTMLInputElement|null} */ (el('setting-appscript-url'));
    var appscriptBadge = el('appscript-status-badge');
    var appscriptAlert = el('appscript-settings-alert');
    var testAppscriptBtn = /** @type {HTMLButtonElement|null} */ (el('btn-test-appscript'));

    if (appscriptForm) {
      appscriptForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var url = (appscriptInput ? appscriptInput.value : '').trim();
        if (appscriptAlert) appscriptAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--text-muted);">Saving Google Apps Script URL...</span>';
        try {
          var res = await API.updateSettings({ appscript_upload_url: url });
          if (appscriptAlert) {
            appscriptAlert.innerHTML = res.error
              ? '<span style="font-size: 0.8rem; color: var(--danger);">' + API.escapeHtml(res.error) + '</span>'
              : '<span style="font-size: 0.8rem; color: var(--success); font-weight: 700;">✓ Storage setting saved! ' + (url ? 'Future uploads will save directly into Google Drive.' : 'Reverted to local D1 storage.') + '</span>';
          }
          if (appscriptBadge) {
            if (url) {
              appscriptBadge.className = 'badge badge-green';
              appscriptBadge.textContent = '☁️ Active (Google Drive)';
            } else {
              appscriptBadge.className = 'badge badge-gray';
              appscriptBadge.textContent = 'Local D1 Storage (Default)';
            }
          }
        } catch (err) {
          if (appscriptAlert) appscriptAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--danger);">Failed to save Google Apps Script URL.</span>';
        }
      });
    }

    if (testAppscriptBtn) {
      testAppscriptBtn.addEventListener('click', async function () {
        var url = (appscriptInput ? appscriptInput.value : '').trim();
        if (!url) {
          if (root.PBFDialog) root.PBFDialog.toast('Please enter your Google Apps Script Web App URL first.', { type: 'error' });
          return;
        }
        testAppscriptBtn.disabled = true;
        testAppscriptBtn.textContent = 'Testing...';
        if (appscriptAlert) appscriptAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--text-muted);">Contacting Google Apps Script Web App...</span>';
        try {
          var res = await API.testAppscript(url);
          if (res && res.success) {
            if (appscriptAlert) {
              appscriptAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--success); font-weight: 700;">✓ Connected successfully! Google Apps Script Web App is online and ready for Drive storage.</span>';
            }
          } else {
            var errMsg = (res && res.error) ? res.error : 'Unexpected response';
            if (appscriptAlert) {
              appscriptAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--danger); font-weight: 700;">✕ ' + API.escapeHtml(errMsg) + '</span>';
            }
          }
        } catch (err) {
          if (appscriptAlert) {
            appscriptAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--danger); font-weight: 700;">✕ Connection failed: ' + API.escapeHtml((err && err.message) || 'Error') + '. Ensure the Web App is deployed with "Who has access: Anyone".</span>';
          }
        } finally {
          testAppscriptBtn.disabled = false;
          testAppscriptBtn.textContent = '🔌 Test Connection';
        }
      });
    }

    if (requireLoginCheckbox) {
      requireLoginCheckbox.addEventListener('change', async function (e) {
        var targetChk = /** @type {HTMLInputElement} */ (e.target);
        var isChecked = targetChk.checked;
        if (settingsAlert) settingsAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--text-muted);">Saving policy...</span>';
        try {
          var res = await API.updateSettings({ require_login_to_rsvp: isChecked });
          if (settingsAlert) {
            settingsAlert.innerHTML = res.error
              ? '<span style="font-size: 0.8rem; color: var(--danger);">' + API.escapeHtml(res.error) + '</span>'
              : '<span style="font-size: 0.8rem; color: var(--success); font-weight: 700;">✓ Policy updated: ' + (isChecked ? 'Sign-in required for all RSVPs (Guests disabled)' : 'Guest RSVPs permitted') + '</span>';
          }
        } catch (err) {
          if (settingsAlert) settingsAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--danger);">Failed to save policy.</span>';
        }
      });
    }

    if (disallowZeroLoginMediaCheckbox) {
      disallowZeroLoginMediaCheckbox.addEventListener('change', async function (e) {
        var targetChk = /** @type {HTMLInputElement} */ (e.target);
        var isChecked = targetChk.checked;
        if (mediaPolicyAlert) mediaPolicyAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--text-muted);">Saving media drop policy...</span>';
        try {
          var res = await API.updateSettings({ disallow_zero_login_media: isChecked });
          if (mediaPolicyAlert) {
            mediaPolicyAlert.innerHTML = res.error
              ? '<span style="font-size: 0.8rem; color: var(--danger);">' + API.escapeHtml(res.error) + '</span>'
              : '<span style="font-size: 0.8rem; color: var(--success); font-weight: 700;">✓ Policy updated: ' + (isChecked ? 'Sign-in required for Community Media Drops (Zero-login disabled)' : 'Zero-login Community Media Drops permitted') + '</span>';
          }
        } catch (err) {
          if (mediaPolicyAlert) mediaPolicyAlert.innerHTML = '<span style="font-size: 0.8rem; color: var(--danger);">Failed to save media drop policy.</span>';
        }
      });
    }

    async function loadBannedEmails() {
      if (!bannedTableBody) return;
      bannedTableBody.innerHTML = '<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 10px;">Loading banned list...</td></tr>';
      try {
        var res = await API.getBannedEmails();
        var list = (res && res.bannedEmails) ? res.bannedEmails : [];
        if (list.length === 0) {
          bannedTableBody.innerHTML = '<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 10px;">No banned emails.</td></tr>';
          return;
        }
        bannedTableBody.innerHTML = list.map(function (b) {
          return (
            '<tr>' +
              '<td style="font-weight: 700; color: var(--danger); font-size: 0.84rem; font-family: monospace;">' + API.escapeHtml(b.email) + '</td>' +
              '<td style="font-size: 0.82rem; color: var(--text-muted);">' + API.escapeHtml(b.reason || 'None') + '</td>' +
              '<td style="font-size: 0.82rem; color: var(--text-muted); white-space: nowrap;">' + (b.created_at ? API.escapeHtml(b.created_at.slice(0, 10)) : '') + '</td>' +
              '<td style="white-space: nowrap;">' +
                '<button type="button" class="btn btn-outline btn-sm btn-unban" data-ban-id="' + b.id + '" data-email="' + API.escapeHtml(b.email) + '" style="font-size: 0.75rem; padding: 2px 8px; height: 26px; line-height: 1.2;">Unban</button>' +
              '</td>' +
            '</tr>'
          );
        }).join('');

        bannedTableBody.querySelectorAll('.btn-unban').forEach(function (btn) {
          btn.addEventListener('click', async function (e) {
            var currentBtn = /** @type {HTMLElement} */ (e.currentTarget);
            var banId = currentBtn.getAttribute('data-ban-id') || '';
            var email = currentBtn.getAttribute('data-email') || '';
            var ok = root.PBFDialog
              ? await root.PBFDialog.confirm('Unban ' + email + '?')
              : false;
            if (!ok) return;
            try {
              var unbanRes = await API.unbanEmail(banId);
              if (bannedAlert) bannedAlert.innerHTML = '<div class="alert alert-success" style="font-size: 0.85rem;">' + API.escapeHtml(unbanRes.message || 'Ban removed.') + '</div>';
              await loadBannedEmails();
            } catch (err) {
              if (bannedAlert) bannedAlert.innerHTML = '<div class="alert alert-error" style="font-size: 0.85rem;">Failed to unban email.</div>';
            }
          });
        });
      } catch (e) {
        bannedTableBody.innerHTML = '<tr><td colspan="4" style="color: var(--danger); text-align: center; padding: 10px;">Failed to load banned list.</td></tr>';
      }
    }

    state.reloadBannedEmailsFn = loadBannedEmails;

    if (banForm) {
      banForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var emailInput = /** @type {HTMLInputElement|null} */ (el('ban-email-input'));
        var reasonInput = /** @type {HTMLInputElement|null} */ (el('ban-reason-input'));
        var email = emailInput ? emailInput.value.trim() : '';
        var reason = reasonInput ? reasonInput.value.trim() : '';
        if (!email) return;

        if (bannedAlert) bannedAlert.innerHTML = '<span style="font-size: 0.85rem; color: var(--text-muted);">Adding to ban list...</span>';
        if (banSubmitBtn) banSubmitBtn.disabled = true;

        try {
          var res = await API.banEmail(email, reason);
          if (res.error) {
            if (bannedAlert) bannedAlert.innerHTML = '<div class="alert alert-error" style="font-size: 0.85rem;">' + API.escapeHtml(res.error) + '</div>';
          } else {
            if (bannedAlert) bannedAlert.innerHTML = '<div class="alert alert-success" style="font-size: 0.85rem;">✓ ' + API.escapeHtml(res.message || 'Email added to ban list.') + '</div>';
            if (emailInput) emailInput.value = '';
            if (reasonInput) reasonInput.value = '';
            await loadBannedEmails();
          }
        } catch (err) {
          if (bannedAlert) bannedAlert.innerHTML = '<div class="alert alert-error" style="font-size: 0.85rem;">Failed to ban email.</div>';
        } finally {
          if (banSubmitBtn) banSubmitBtn.disabled = false;
        }
      });
    }

    if (refreshBannedBtn) refreshBannedBtn.addEventListener('click', loadBannedEmails);

    async function loadSuppressions() {
      if (!suppressionsTableBody) return;
      suppressionsTableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 10px;">Loading suppressions list...</td></tr>';
      try {
        var res = await API.getSuppressions();
        var list = (res && res.suppressions) ? res.suppressions : [];
        if (list.length === 0) {
          suppressionsTableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 10px;">No email suppressions.</td></tr>';
          return;
        }
        suppressionsTableBody.innerHTML = list.map(function (s) {
          var bounceTypeLabel = s.bounce_type ? API.escapeHtml(s.bounce_type) : '-';
          var reasonBadgeClass = s.reason === 'complaint' ? 'color: var(--danger);' : 'color: var(--warning, #d97706);';
          return (
            '<tr>' +
              '<td style="font-weight: 700; font-size: 0.84rem; font-family: monospace;">' + API.escapeHtml(s.email) + '</td>' +
              '<td style="font-size: 0.82rem; font-weight: 600; ' + reasonBadgeClass + '">' + API.escapeHtml(s.reason || 'bounce') + '</td>' +
              '<td style="font-size: 0.82rem; color: var(--text-muted);">' + bounceTypeLabel + '</td>' +
              '<td style="font-size: 0.82rem; color: var(--text-muted);">' + API.escapeHtml(s.provider || 'resend') + '</td>' +
              '<td style="font-size: 0.82rem; color: var(--text-muted); white-space: nowrap;">' + (s.created_at ? API.escapeHtml(String(s.created_at).slice(0, 10)) : '') + '</td>' +
              '<td style="white-space: nowrap;">' +
                '<button type="button" class="btn btn-outline btn-sm btn-clear-suppression" data-email="' + API.escapeHtml(s.email) + '" style="font-size: 0.75rem; padding: 2px 8px; height: 26px; line-height: 1.2;">Clear</button>' +
              '</td>' +
            '</tr>'
          );
        }).join('');

        suppressionsTableBody.querySelectorAll('.btn-clear-suppression').forEach(function (btn) {
          btn.addEventListener('click', async function (e) {
            var currentBtn = /** @type {HTMLElement} */ (e.currentTarget);
            var email = currentBtn.getAttribute('data-email') || '';
            var ok = root.PBFDialog
              ? await root.PBFDialog.confirm('Clear suppression for ' + email + '? Future emails will be sent normally.')
              : false;
            if (!ok) return;
            try {
              var clearRes = await API.clearSuppression(email);
              if (suppressionsAlert) {
                suppressionsAlert.innerHTML = '<div class="alert alert-success" style="font-size: 0.85rem;">' + API.escapeHtml((clearRes && clearRes.message) || 'Suppression cleared.') + '</div>';
              }
              await loadSuppressions();
            } catch (err) {
              if (suppressionsAlert) {
                suppressionsAlert.innerHTML = '<div class="alert alert-error" style="font-size: 0.85rem;">Failed to clear suppression.</div>';
              }
            }
          });
        });
      } catch (e) {
        suppressionsTableBody.innerHTML = '<tr><td colspan="6" style="color: var(--danger); text-align: center; padding: 10px;">Failed to load suppressions list.</td></tr>';
      }
    }

    if (refreshSuppressionsBtn) refreshSuppressionsBtn.addEventListener('click', loadSuppressions);

    async function loadQuarantinedWaivers() {
      if (!quarantinedTableBody) return;
      quarantinedTableBody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 10px;">' + API.escapeHtml(API.t('admin.quarantined_loading', 'Loading quarantined waivers...')) + '</td></tr>';
      try {
        var res = await API.getQuarantinedWaivers();
        var list = (res && res.waivers) ? res.waivers : [];
        if (list.length === 0) {
          quarantinedTableBody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 10px;">' + API.escapeHtml(API.t('admin.quarantined_empty', 'No quarantined waivers on legal hold.')) + '</td></tr>';
          return;
        }
        var inspectLabel = API.escapeHtml(API.t('admin.quarantined_inspect', '📄 Inspect'));
        quarantinedTableBody.innerHTML = list.map(function (w) {
          var certId = w.certificate_id || String(w.id);
          var signedDay = w.signed_date || (w.signed_at ? String(w.signed_at).slice(0, 10) : '');
          var retentionDay = w.retention_until ? String(w.retention_until).slice(0, 10) : '';
          return (
            '<tr>' +
              '<td style="font-family: monospace; font-size: 0.78rem; font-weight: 700;">' + API.escapeHtml(certId) + '</td>' +
              '<td style="font-size: 0.82rem;">' +
                '<div><strong>' + API.escapeHtml(w.printed_name || '') + '</strong></div>' +
                '<div style="font-family: monospace; font-size: 0.75rem; color: var(--text-muted);">' + API.escapeHtml(w.email || '') + '</div>' +
              '</td>' +
              '<td style="font-size: 0.8rem; white-space: nowrap;">' + API.escapeHtml(signedDay) + '</td>' +
              '<td style="font-size: 0.8rem; white-space: nowrap;">' + API.escapeHtml(retentionDay) + '</td>' +
              '<td style="white-space: nowrap;">' +
                '<a href="/api/waiver/admin/quarantined/' + encodeURIComponent(certId) + '?format=html" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" style="font-size: 0.74rem; padding: 2px 8px; height: 26px; line-height: 1.2;">' + inspectLabel + '</a>' +
              '</td>' +
            '</tr>'
          );
        }).join('');
      } catch (e) {
        quarantinedTableBody.innerHTML = '<tr><td colspan="5" style="color: var(--danger); text-align: center; padding: 10px;">' + API.escapeHtml(API.t('admin.quarantined_load_failed', 'Failed to load quarantined waivers.')) + '</td></tr>';
      }
    }

    if (refreshQuarantinedBtn) {
      refreshQuarantinedBtn.addEventListener('click', loadQuarantinedWaivers);
    }
    if (purgeQuarantinedBtn) {
      purgeQuarantinedBtn.addEventListener('click', async function () {
        purgeQuarantinedBtn.disabled = true;
        try {
          var res = await API.purgeQuarantinedWaivers();
          var count = res && typeof res.purgedCount === 'number' ? res.purgedCount : 0;
          if (quarantinedAlert) {
            quarantinedAlert.innerHTML = '<div class="alert alert-success" style="font-size: 0.84rem;">' + API.escapeHtml(API.t('admin.quarantined_purged', '✓ Purged {count} expired quarantined waiver(s).', { count: count })) + '</div>';
          }
          await loadQuarantinedWaivers();
        } catch (err) {
          if (quarantinedAlert) {
            quarantinedAlert.innerHTML = '<div class="alert alert-error" style="font-size: 0.84rem;">' + API.escapeHtml(API.t('admin.quarantined_purge_failed', 'Failed to purge expired quarantined waivers.')) + '</div>';
          }
        } finally {
          purgeQuarantinedBtn.disabled = false;
        }
      });
    }

    loadSettings();
    loadBannedEmails();
    loadSuppressions();
    loadQuarantinedWaivers();

    if (typeof window !== 'undefined' && (window.location.hash === '#admin-security-section' || window.location.hash === '#security-management-section')) {
      setTimeout(function () {
        try { section.scrollIntoView({ behavior: 'smooth' }); } catch (e) { /* best-effort scroll */ }
      }, 150);
    }
  }

  AdminUI.formatWalkupSeconds = formatWalkupSeconds;
  AdminUI.parseWalkupClipStart = parseWalkupClipStart;
  AdminUI.parseAdminWalkupSong = parseAdminWalkupSong;
  AdminUI.serializeAdminWalkupSong = serializeAdminWalkupSong;
  AdminUI.setupAdminSetupHealthCard = setupAdminSetupHealthCard;
  AdminUI.setupAdminUserManagement = setupAdminUserManagement;
  AdminUI.setupAdminSecurity = setupAdminSecurity;
})();
