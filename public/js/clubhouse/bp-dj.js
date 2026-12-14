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
 * @fileoverview Pickup Baseball Clubhouse — At-Bat Walk-Up DJ Player & BP Mod Modal.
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
  var isModeratorUser = function (u) { return UI.isModeratorUser(u); };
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
    stopMemberWalkup('');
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


  /** @type {{ activeKey: string | null, isPlaying: boolean, audio: HTMLAudioElement | null, ytCtrl: any, stopTimer: any, playSeq: number }} */
  var memberWalkupState = {
    activeKey: null,
    isPlaying: false,
    audio: null,
    ytCtrl: null,
    stopTimer: null,
    playSeq: 0
  };

  function syncMemberWalkupUi(statusText) {
    var bar = el('ch-mod-walkup-player-bar');
    var nowEl = el('ch-mod-walkup-now');
    if (bar) {
      bar.classList.toggle('hidden', !memberWalkupState.isPlaying && !statusText);
    }
    if (nowEl && statusText) {
      nowEl.textContent = statusText;
    }
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      var btns = document.querySelectorAll('[data-walkup-play-key]');
      for (var i = 0; i < btns.length; i++) {
        var btn = btns[i];
        var key = btn.getAttribute('data-walkup-play-key') || '';
        var active = memberWalkupState.isPlaying && memberWalkupState.activeKey === key;
        var compact = btn.getAttribute('data-walkup-compact') === '1';
        btn.textContent = active ? (compact ? '⏹ 🎵' : '⏹ Stop') : (compact ? '▶ 🎵' : '▶ Play');
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    }
  }

  function stopMemberWalkup(keepStatus) {
    memberWalkupState.playSeq++;
    if (memberWalkupState.stopTimer) {
      clearTimeout(memberWalkupState.stopTimer);
      memberWalkupState.stopTimer = null;
    }
    if (memberWalkupState.audio) {
      memberWalkupState.audio.onloadedmetadata = null;
      memberWalkupState.audio.onended = null;
      memberWalkupState.audio.onerror = null;
      try { memberWalkupState.audio.pause(); } catch (e) { /* ignore */ }
    }
    if (memberWalkupState.ytCtrl) {
      if (typeof memberWalkupState.ytCtrl.pause === 'function') {
        try { memberWalkupState.ytCtrl.pause(); } catch (e) { /* ignore */ }
      } else {
        try { memberWalkupState.ytCtrl.destroy(); } catch (e) { /* ignore */ }
        memberWalkupState.ytCtrl = null;
      }
    }
    var ytWrap = el('ch-mod-walkup-yt-wrap');
    if (ytWrap) {
      if (!memberWalkupState.ytCtrl) ytWrap.innerHTML = '';
      ytWrap.classList.add('hidden');
    }
    memberWalkupState.isPlaying = false;
    memberWalkupState.activeKey = null;
    syncMemberWalkupUi(keepStatus || '');
  }

  function playMemberWalkupYoutube(playerKey, displayName, songObj, clipStart, seq, triedIds) {
    var ytWrap = el('ch-mod-walkup-yt-wrap');
    var api = root.API;
    if (!ytWrap || !api || typeof api.mountYouTubeClipPlayer !== 'function') {
      stopMemberWalkup('YouTube player unavailable.');
      return;
    }

    var mountVideo = function (videoId) {
      if (seq !== memberWalkupState.playSeq || !memberWalkupState.isPlaying || memberWalkupState.activeKey !== playerKey) return;
      if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        stopMemberWalkup('No playable YouTube match for ' + displayName + '.');
        return;
      }
      ytWrap.classList.remove('hidden');
      var label = songObj.trackName || songObj.label || 'Walk-Up Song';
      syncMemberWalkupUi('♪ ' + displayName + ' — ' + label + ' (YT ' + formatDjSeconds(clipStart) + '–' + formatDjSeconds(clipStart + DJ_CLIP_DURATION) + ')');
      var ytCallbacks = {
        onEnded: function () {
          if (seq !== memberWalkupState.playSeq) return;
          stopMemberWalkup('');
        },
        onError: function (code) {
          if (seq !== memberWalkupState.playSeq) return;
          triedIds[videoId] = true;
          resolveDjYoutubeCandidates(songObj).then(function (list) {
            if (seq !== memberWalkupState.playSeq) return;
            var nextId = '';
            for (var i = 0; i < list.length; i++) {
              if (list[i] && list[i].videoId && !triedIds[list[i].videoId]) {
                nextId = list[i].videoId;
                break;
              }
            }
            if (nextId) {
              syncMemberWalkupUi('Embed blocked (code ' + code + ') — trying next match...');
              mountVideo(nextId);
            } else {
              syncMemberWalkupUi('YouTube blocked embed (code ' + code + ') — use link below.');
            }
          });
        }
      };
      if (memberWalkupState.ytCtrl && typeof memberWalkupState.ytCtrl.loadVideo === 'function') {
        memberWalkupState.ytCtrl.loadVideo(videoId, clipStart, DJ_CLIP_DURATION, ytCallbacks);
        return;
      }
      if (memberWalkupState.ytCtrl) {
        try { memberWalkupState.ytCtrl.destroy(); } catch (e) { /* ignore */ }
        memberWalkupState.ytCtrl = null;
      }
      memberWalkupState.ytCtrl = api.mountYouTubeClipPlayer(ytWrap, {
        videoId: videoId,
        startSec: clipStart,
        durationSec: DJ_CLIP_DURATION,
        height: 180,
        title: 'Member Walk-Up YouTube Clip',
        onEnded: ytCallbacks.onEnded,
        onError: ytCallbacks.onError
      });
    };

    if (songObj.youtubeId && !triedIds[songObj.youtubeId]) {
      mountVideo(songObj.youtubeId);
      return;
    }
    syncMemberWalkupUi('Finding YouTube match for ' + displayName + '...');
    resolveDjYoutubeCandidates(songObj).then(function (list) {
      if (seq !== memberWalkupState.playSeq) return;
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

  function playMemberWalkupSong(playerKey, displayName, rawWalkupSong) {
    var songObj = (rawWalkupSong && typeof rawWalkupSong === 'object')
      ? rawWalkupSong
      : parseBpWalkupSong(rawWalkupSong);
    if (!songObj || !songObj.label) return;

    if (memberWalkupState.isPlaying && memberWalkupState.activeKey === playerKey) {
      stopMemberWalkup('');
      return;
    }

    stopAtBatDj();
    stopMemberWalkup('');
    var seq = ++memberWalkupState.playSeq;
    memberWalkupState.activeKey = playerKey;
    memberWalkupState.isPlaying = true;
    if (!memberWalkupState.audio) {
      memberWalkupState.audio = new Audio();
      memberWalkupState.audio.preload = 'auto';
    }

    var clipStart = songObj.clipStart || 0;
    var trackLabel = songObj.trackName || songObj.label;

    if (songObj.clipUrl) {
      var playClip = function () {
        if (seq !== memberWalkupState.playSeq || !memberWalkupState.audio || !memberWalkupState.isPlaying) return;
        try { memberWalkupState.audio.currentTime = 0; } catch (e) { /* ignore */ }
        var p = memberWalkupState.audio.play();
        syncMemberWalkupUi('♪ ' + displayName + ' — ' + trackLabel + ' (Custom ' + DJ_CLIP_DURATION + 's)');
        if (memberWalkupState.stopTimer) clearTimeout(memberWalkupState.stopTimer);
        memberWalkupState.stopTimer = setTimeout(function () { stopMemberWalkup(''); }, DJ_CLIP_DURATION * 1000);
        if (p && typeof p.catch === 'function') {
          p.catch(function () { stopMemberWalkup('Playback blocked by browser autoplay policy.'); });
        }
      };
      memberWalkupState.audio.onended = function () { stopMemberWalkup(''); };
      memberWalkupState.audio.onerror = function () { stopMemberWalkup('Unable to load uploaded clip.'); };
      if (memberWalkupState.audio.src.indexOf(songObj.clipUrl) !== -1 && memberWalkupState.audio.readyState >= 1) {
        playClip();
      } else {
        memberWalkupState.audio.src = songObj.clipUrl;
        memberWalkupState.audio.onloadedmetadata = function () {
          if (memberWalkupState.audio) memberWalkupState.audio.onloadedmetadata = null;
          playClip();
        };
        memberWalkupState.audio.load();
      }
      return;
    }

    var isYoutubeOnly = Boolean(songObj.youtubeId && !songObj.deezerId && !songObj.previewUrl);
    if (clipStart > DJ_DEEZER_MAX_START || isYoutubeOnly) {
      playMemberWalkupYoutube(playerKey, displayName, songObj, clipStart, seq, {});
      return;
    }

    var cacheKey = songObj.deezerId || songObj.label;
    var cachedUrl = djState.previewCache[cacheKey] || songObj.previewUrl || '';
    syncMemberWalkupUi('Loading ' + displayName + ' — ' + trackLabel + '...');

    var urlPromise = cachedUrl
      ? Promise.resolve(cachedUrl)
      : (function () {
          var params = [];
          if (songObj.deezerId) params.push('deezerId=' + encodeURIComponent(songObj.deezerId));
          var q = (songObj.trackName && songObj.artistName) ? (songObj.trackName + ' ' + songObj.artistName) : songObj.label;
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
      if (seq !== memberWalkupState.playSeq || !memberWalkupState.isPlaying || memberWalkupState.activeKey !== playerKey) return;
      if (!url) {
        playMemberWalkupYoutube(playerKey, displayName, songObj, clipStart, seq, {});
        return;
      }
      if (!memberWalkupState.audio) {
        memberWalkupState.audio = new Audio();
        memberWalkupState.audio.preload = 'auto';
      }
      var beginPlay = function () {
        if (seq !== memberWalkupState.playSeq || !memberWalkupState.audio || !memberWalkupState.isPlaying) return;
        try { memberWalkupState.audio.currentTime = clipStart; } catch (e) { /* ignore */ }
        var p = memberWalkupState.audio.play();
        syncMemberWalkupUi('♪ ' + displayName + ' — ' + trackLabel + ' (' + formatDjSeconds(clipStart) + '–' + formatDjSeconds(clipStart + DJ_CLIP_DURATION) + ')');
        if (memberWalkupState.stopTimer) clearTimeout(memberWalkupState.stopTimer);
        memberWalkupState.stopTimer = setTimeout(function () { stopMemberWalkup(''); }, DJ_CLIP_DURATION * 1000);
        if (p && typeof p.catch === 'function') {
          p.catch(function () { stopMemberWalkup('Playback blocked by browser autoplay policy.'); });
        }
      };
      memberWalkupState.audio.onended = function () { stopMemberWalkup(''); };
      memberWalkupState.audio.onerror = function () {
        if (seq !== memberWalkupState.playSeq) return;
        playMemberWalkupYoutube(playerKey, displayName, songObj, clipStart, seq, {});
      };
      if (memberWalkupState.audio.src === url && memberWalkupState.audio.readyState >= 1) {
        beginPlay();
      } else {
        memberWalkupState.audio.src = url;
        memberWalkupState.audio.onloadedmetadata = function () {
          if (memberWalkupState.audio) memberWalkupState.audio.onloadedmetadata = null;
          beginPlay();
        };
        memberWalkupState.audio.load();
      }
    });
  }

  function getActiveMemberWalkupKey() {
    return memberWalkupState.isPlaying ? memberWalkupState.activeKey : null;
  }

  UI.updateAtBatDjLineup = updateAtBatDjLineup;
  UI.playBpSlotWalkup = playBpSlotWalkup;
  UI.stepAtBatDj = stepAtBatDj;
  UI.stopAtBatDj = stopAtBatDj;
  UI.playMemberWalkupSong = playMemberWalkupSong;
  UI.stopMemberWalkup = stopMemberWalkup;
  UI.getActiveMemberWalkupKey = getActiveMemberWalkupKey;
  UI.canManageBp = canManageBp;
  UI.openBpModModal = openBpModModal;
  UI.closeBpModModal = closeBpModModal;
  UI.parseBpWalkupSong = parseBpWalkupSong;
  UI.resolveDjYoutubeCandidates = resolveDjYoutubeCandidates;
  UI.formatDjSeconds = formatDjSeconds;
  UI.parseDjClipStart = parseDjClipStart;
  UI.bpModState = bpModState;
  UI.populateBpModFieldsForSlot = populateBpModFieldsForSlot;
  UI.hideBpModSongResults = hideBpModSongResults;
  UI.populateBpModYtSelect = populateBpModYtSelect;
  UI.fetchBpModYtMatches = fetchBpModYtMatches;
  UI.syncBpModClipHint = syncBpModClipHint;
})();
