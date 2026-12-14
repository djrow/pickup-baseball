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
 * @fileoverview Profile Page — Walk-Up Song Card Renderer & Autocomplete Picker.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;
  var API = root.API = root.API || /** @type {any} */ ({});
  var ProfileUI = API._profileUi = API._profileUi || {};
  var state = ProfileUI.state = ProfileUI.state || {};
  if (typeof state.DEEZER_MAX_START === "undefined") state.DEEZER_MAX_START = 20;
  if (typeof state.selectedWalkupSong === "undefined") state.selectedWalkupSong = null;
  if (typeof state.walkupYtContainerRef === "undefined") state.walkupYtContainerRef = null;
  if (typeof state.walkupYtCtrl === "undefined") state.walkupYtCtrl = null;
  if (typeof state.walkupEnsureYtMatchesRef === "undefined") state.walkupEnsureYtMatchesRef = null;
  if (typeof state.walkupSelectYtMatchRef === "undefined") state.walkupSelectYtMatchRef = null;
  if (typeof state.walkupFailedYtIds === "undefined") state.walkupFailedYtIds = {};
  if (typeof state.WALKUP_CLIP_DURATION === "undefined") state.WALKUP_CLIP_DURATION = 10;
  if (typeof state.walkupAudio === "undefined") state.walkupAudio = null;
  if (typeof state.walkupPlaySeq === "undefined") state.walkupPlaySeq = 0;
  if (typeof state.walkupStopTimer === "undefined") state.walkupStopTimer = null;
  if (typeof state.walkupPlayBtnRef === "undefined") state.walkupPlayBtnRef = null;
  if (typeof state.walkupStatusRef === "undefined") state.walkupStatusRef = null;
  if (typeof state.walkupYtPlayer === "undefined") state.walkupYtPlayer = null;
  function normalizeClipStart(v, d) { return ProfileUI.normalizeClipStart(v, d); }
  function formatClipSeconds(s) { return ProfileUI.formatClipSeconds(s); }
  function stopWalkupPreview() { return ProfileUI.stopWalkupPreview(); }
  function playWalkupPreview(s) { return ProfileUI.playWalkupPreview(s); }

  function parseWalkupSong(raw) {
    if (!raw) return null;
    var s = String(raw).trim();
    if (!s) return null;
    if (s.charAt(0) === '{') {
      try {
        var obj = JSON.parse(s);
        if (obj && typeof obj === 'object' && obj.label) {
          return {
            label: String(obj.label).slice(0, 140),
            trackName: obj.trackName ? String(obj.trackName).slice(0, 80) : '',
            artistName: obj.artistName ? String(obj.artistName).slice(0, 60) : '',
            albumName: obj.albumName ? String(obj.albumName).slice(0, 80) : '',
            releaseYear: obj.releaseYear ? String(obj.releaseYear).slice(0, 4) : '',
            artworkUrl: typeof obj.artworkUrl === 'string' && obj.artworkUrl.indexOf('https://') === 0 ? obj.artworkUrl : '',
            deezerId: obj.deezerId ? String(obj.deezerId).replace(/\D/g, '').slice(0, 15) : '',
            previewUrl: typeof obj.previewUrl === 'string' && obj.previewUrl.indexOf('https://') === 0 ? obj.previewUrl : '',
            durationSec: Number(obj.durationSec) > 0 ? Math.min(3600, Math.round(Number(obj.durationSec))) : 0,
            clipStart: normalizeClipStart(obj.youtubeStart && Number(obj.youtubeStart) > state.DEEZER_MAX_START ? obj.youtubeStart : obj.clipStart, obj.durationSec),
            youtubeId: typeof obj.youtubeId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(obj.youtubeId) ? obj.youtubeId : '',
            youtubeTitle: obj.youtubeTitle ? String(obj.youtubeTitle).slice(0, 100) : '',
            clipUrl: typeof obj.clipUrl === 'string' && obj.clipUrl.indexOf('/api/auth/walkup-clip/') === 0 ? obj.clipUrl : ''
          };
        }
      } catch (e) { /* fall through to plain string */ }
    }
    var pastedYtId = API.getYouTubeId ? API.getYouTubeId(s) : null;
    if (pastedYtId) {
      var pastedStart = API.getYouTubeStartSeconds ? API.getYouTubeStartSeconds(s) : 0;
      return {
        label: s.slice(0, 140),
        trackName: 'YouTube Walk-Up Clip',
        artistName: '',
        albumName: '',
        releaseYear: '',
        artworkUrl: 'https://i.ytimg.com/vi/' + pastedYtId + '/mqdefault.jpg',
        deezerId: '',
        previewUrl: '',
        durationSec: Math.max(240, pastedStart + state.WALKUP_CLIP_DURATION),
        clipStart: pastedStart,
        youtubeId: pastedYtId,
        youtubeTitle: 'YouTube (' + pastedYtId + ')',
        clipUrl: ''
      };
    }
    return { label: s, trackName: s, artistName: '', albumName: '', releaseYear: '', artworkUrl: '', deezerId: '', previewUrl: '', durationSec: 0, clipStart: 0, youtubeId: '', youtubeTitle: '', clipUrl: '' };
  }

  /**
   * @param {{ label: string, trackName?: string, artistName?: string, albumName?: string, releaseYear?: string, artworkUrl?: string, deezerId?: string, previewUrl?: string, durationSec?: number, clipStart?: number, youtubeId?: string, youtubeTitle?: string, clipUrl?: string } | null} song
   */
  function renderWalkupSongCard(song) {
    var cardEl = document.getElementById('walkup-song-card');
    if (!cardEl) return;
    stopWalkupPreview();
    state.walkupPlayBtnRef = null;
    state.walkupStatusRef = null;
    state.walkupEnsureYtMatchesRef = null;
    state.walkupSelectYtMatchRef = null;
    state.walkupFailedYtIds = {};
    if (!song || !song.label) {
      cardEl.style.display = 'none';
      cardEl.innerHTML = '';
      return;
    }
    cardEl.innerHTML = '';
    cardEl.style.flexDirection = 'column';
    cardEl.style.alignItems = 'stretch';

    var topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex;align-items:center;gap:12px;width:100%;';

    if (song.artworkUrl) {
      var img = document.createElement('img');
      img.src = song.artworkUrl;
      img.alt = (song.trackName || song.label) + ' album art';
      img.style.cssText = 'width:52px;height:52px;border-radius:6px;object-fit:cover;flex-shrink:0;border:1px solid var(--border);';
      topRow.appendChild(img);
    } else {
      var fallbackIcon = document.createElement('div');
      fallbackIcon.textContent = '🎵';
      fallbackIcon.style.cssText = 'width:52px;height:52px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:1.4rem;background:var(--bg-card);border:1px solid var(--border);flex-shrink:0;';
      topRow.appendChild(fallbackIcon);
    }
    var info = document.createElement('div');
    info.style.cssText = 'flex:1;min-width:0;';
    var titleEl = document.createElement('div');
    titleEl.style.cssText = 'font-weight:700;font-size:0.9rem;color:var(--text-main);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    titleEl.textContent = song.trackName || song.label;
    info.appendChild(titleEl);
    var subParts = [];
    if (song.artistName) subParts.push(song.artistName);
    if (song.albumName) subParts.push(song.albumName);
    if (song.releaseYear) subParts.push(song.releaseYear);
    if (subParts.length > 0) {
      var subEl = document.createElement('div');
      subEl.style.cssText = 'font-size:0.78rem;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;';
      subEl.textContent = subParts.join(' • ');
      info.appendChild(subEl);
    }
    topRow.appendChild(info);

    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline btn-sm';
    clearBtn.textContent = '✕';
    clearBtn.title = 'Clear walk-up song';
    clearBtn.setAttribute('aria-label', 'Clear walk-up song');
    clearBtn.addEventListener('click', function () {
      stopWalkupPreview();
      var input = /** @type {HTMLInputElement | null} */ (document.getElementById('profile-walkup-song'));
      if (input) input.value = '';
      state.selectedWalkupSong = null;
      renderWalkupSongCard(null);
    });
    topRow.appendChild(clearBtn);
    cardEl.appendChild(topRow);

    // Unified 10-Second Walk-Up Timestamp Selector (0–20s = Deezer preview; >20s = YouTube embed)
    var maxStartSec = (song.durationSec && song.durationSec > 30)
      ? Math.max(state.DEEZER_MAX_START, song.durationSec - state.WALKUP_CLIP_DURATION)
      : Math.max(240, (Number(song.clipStart) || 0) + state.WALKUP_CLIP_DURATION);
    var clipStart = normalizeClipStart(song.clipStart, maxStartSec + state.WALKUP_CLIP_DURATION);
    song.clipStart = clipStart;

    var clipperWrap = document.createElement('div');
    clipperWrap.id = 'walkup-clipper';
    clipperWrap.style.cssText = 'margin-top:8px;padding-top:10px;border-top:1px dashed var(--border);display:flex;flex-direction:column;gap:6px;';

    var clipperHeader = document.createElement('div');
    clipperHeader.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';

    var playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.id = 'btn-walkup-preview';
    playBtn.className = 'btn btn-outline btn-sm';
    playBtn.textContent = '▶ Preview ' + state.WALKUP_CLIP_DURATION + 's';
    playBtn.addEventListener('click', function () {
      playWalkupPreview(song);
    });
    state.walkupPlayBtnRef = playBtn;
    clipperHeader.appendChild(playBtn);

    var windowLabel = document.createElement('span');
    windowLabel.id = 'walkup-clip-window';
    windowLabel.style.cssText = 'font-size:0.78rem;font-weight:600;color:var(--secondary);';
    clipperHeader.appendChild(windowLabel);
    clipperWrap.appendChild(clipperHeader);

    var sliderRow = document.createElement('div');
    sliderRow.style.cssText = 'display:flex;align-items:center;gap:8px;';

    var startLbl = document.createElement('span');
    startLbl.style.cssText = 'font-size:0.74rem;color:var(--text-muted);min-width:26px;';
    startLbl.textContent = '0:00';
    sliderRow.appendChild(startLbl);

    var slider = document.createElement('input');
    slider.type = 'range';
    slider.id = 'walkup-clip-start';
    slider.min = '0';
    slider.max = String(maxStartSec);
    slider.step = '1';
    slider.value = String(clipStart);
    slider.setAttribute('aria-label', 'Walk-up clip start timestamp in seconds');
    slider.style.cssText = 'flex:1;accent-color:var(--primary);cursor:pointer;';
    sliderRow.appendChild(slider);

    var endLbl = document.createElement('span');
    endLbl.style.cssText = 'font-size:0.74rem;color:var(--text-muted);min-width:30px;text-align:right;';
    endLbl.textContent = formatClipSeconds(maxStartSec);
    sliderRow.appendChild(endLbl);

    var tsInput = document.createElement('input');
    tsInput.type = 'text';
    tsInput.id = 'walkup-clip-timestamp';
    tsInput.value = formatClipSeconds(clipStart);
    tsInput.placeholder = '0:00';
    tsInput.title = 'Start timestamp (MM:SS or seconds)';
    tsInput.setAttribute('aria-label', 'Start timestamp (MM:SS)');
    tsInput.style.cssText = 'width:62px;font-size:0.8rem;padding:4px 6px;text-align:center;';
    sliderRow.appendChild(tsInput);
    clipperWrap.appendChild(sliderRow);

    var ytWrap = document.createElement('div');
    ytWrap.id = 'walkup-youtube-section';
    ytWrap.style.cssText = 'margin-top:4px;padding-top:8px;border-top:1px dashed var(--border);display:flex;flex-direction:column;gap:6px;';

    var ytChoiceBtn = document.createElement('button');
    ytChoiceBtn.type = 'button';
    ytChoiceBtn.id = 'btn-walkup-youtube-choice';
    ytChoiceBtn.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;text-align:left;padding:6px 8px;background:var(--bg-card);border:1px solid var(--border);border-radius:6px;color:var(--text-main);cursor:pointer;font-size:0.78rem;';

    var ytChoiceText = document.createElement('span');
    ytChoiceText.style.cssText = 'flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    ytChoiceText.textContent = song.youtubeId
      ? ('▶ YouTube: ' + (song.youtubeTitle || song.youtubeId))
      : 'Finding best YouTube match...';
    ytChoiceBtn.appendChild(ytChoiceText);

    var ytChoiceCaret = document.createElement('span');
    ytChoiceCaret.style.cssText = 'font-size:0.72rem;color:var(--text-muted);flex-shrink:0;';
    ytChoiceCaret.textContent = 'Change ▾';
    ytChoiceBtn.appendChild(ytChoiceCaret);
    ytWrap.appendChild(ytChoiceBtn);

    var ytMatchesList = document.createElement('div');
    ytMatchesList.id = 'walkup-youtube-matches';
    ytMatchesList.style.cssText = 'display:none;flex-direction:column;gap:4px;background:var(--bg-card);border:1px solid var(--border);border-radius:6px;padding:4px;';
    ytWrap.appendChild(ytMatchesList);

    var ytPlayerContainer = document.createElement('div');
    ytPlayerContainer.id = 'walkup-youtube-preview';
    ytPlayerContainer.style.cssText = 'display:none;margin-top:4px;';
    state.walkupYtContainerRef = ytPlayerContainer;
    ytWrap.appendChild(ytPlayerContainer);

    /** @type {Array<{ videoId: string, title: string, channel?: string, durationText?: string, durationSec?: number, thumbnail?: string }>} */
    var ytMatches = [];
    /** @type {Promise<Array<{ videoId: string, title: string, channel?: string, durationText?: string, durationSec?: number, thumbnail?: string }>> | null} */
    var ytFetchPromise = null;
    var ytListOpen = false;

    var updateSliderDuration = function (nextDurationSec) {
      var d = Number(nextDurationSec) || 0;
      if (d > 30 && (!song.durationSec || song.durationSec < d)) {
        song.durationSec = Math.min(3600, Math.round(d));
        if (state.selectedWalkupSong) state.selectedWalkupSong.durationSec = song.durationSec;
        maxStartSec = Math.max(state.DEEZER_MAX_START, song.durationSec - state.WALKUP_CLIP_DURATION);
        slider.max = String(maxStartSec);
        endLbl.textContent = formatClipSeconds(maxStartSec);
      }
    };

    var applySelectedYtMatch = function (videoId, title, durationText, durationSec) {
      song.youtubeId = videoId;
      song.youtubeTitle = title || videoId;
      if (state.selectedWalkupSong) {
        state.selectedWalkupSong.youtubeId = videoId;
        state.selectedWalkupSong.youtubeTitle = song.youtubeTitle;
      }
      if (durationSec) updateSliderDuration(durationSec);
      ytChoiceText.textContent = '▶ YouTube: ' + song.youtubeTitle + (durationText ? (' (' + durationText + ')') : '');
      renderYtMatches();
    };
    state.walkupSelectYtMatchRef = applySelectedYtMatch;

    var renderYtMatches = function () {
      ytMatchesList.innerHTML = '';
      if (!ytMatches.length) {
        var emptyMsg = document.createElement('div');
        emptyMsg.style.cssText = 'padding:6px 8px;font-size:0.76rem;color:var(--text-muted);';
        emptyMsg.textContent = 'No YouTube matches found automatically — paste any YouTube URL below.';
        ytMatchesList.appendChild(emptyMsg);
      } else {
        ytMatches.forEach(function (m) {
          var rowBtn = document.createElement('button');
          rowBtn.type = 'button';
          var isSelected = song.youtubeId === m.videoId;
          rowBtn.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:5px 6px;border:1px solid ' +
            (isSelected ? 'var(--primary)' : 'transparent') + ';border-radius:5px;background:' +
            (isSelected ? 'var(--bg-subtle)' : 'transparent') + ';color:var(--text-main);cursor:pointer;font-size:0.78rem;';
          if (m.thumbnail) {
            var thumb = document.createElement('img');
            thumb.src = m.thumbnail;
            thumb.alt = '';
            thumb.style.cssText = 'width:44px;height:28px;border-radius:3px;object-fit:cover;flex-shrink:0;';
            rowBtn.appendChild(thumb);
          }
          var meta = document.createElement('div');
          meta.style.cssText = 'flex:1;min-width:0;';
          var tLine = document.createElement('div');
          tLine.style.cssText = 'font-weight:' + (isSelected ? '700' : '500') + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
          tLine.textContent = m.title;
          meta.appendChild(tLine);
          var cLine = document.createElement('div');
          cLine.style.cssText = 'font-size:0.72rem;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
          cLine.textContent = (m.channel || 'YouTube') + (m.durationText ? (' • ' + m.durationText) : '');
          meta.appendChild(cLine);
          rowBtn.appendChild(meta);
          rowBtn.addEventListener('click', function () {
            delete state.walkupFailedYtIds[m.videoId];
            applySelectedYtMatch(m.videoId, m.title, m.durationText, m.durationSec);
            ytListOpen = false;
            ytMatchesList.style.display = 'none';
            ytChoiceCaret.textContent = 'Change ▾';
            stopWalkupPreview();
          });
          ytMatchesList.appendChild(rowBtn);
        });
      }

      // Custom YouTube URL paste row (supports timestamps like ?t=75 or &t=1m15s)
      var pasteRow = document.createElement('div');
      pasteRow.style.cssText = 'display:flex;gap:6px;align-items:center;padding:6px 4px 2px;margin-top:4px;border-top:1px dashed var(--border);';
      var pasteInput = document.createElement('input');
      pasteInput.type = 'text';
      pasteInput.id = 'walkup-youtube-url-input';
      pasteInput.placeholder = 'Or paste YouTube link (e.g. youtu.be/...?t=75)';
      pasteInput.setAttribute('aria-label', 'Paste YouTube URL');
      pasteInput.style.cssText = 'flex:1;min-width:0;font-size:0.76rem;padding:4px 7px;';
      var pasteBtn = document.createElement('button');
      pasteBtn.type = 'button';
      pasteBtn.className = 'btn btn-outline btn-sm';
      pasteBtn.style.cssText = 'font-size:0.74rem;padding:4px 8px;white-space:nowrap;';
      pasteBtn.textContent = 'Use Link';
      var applyPastedLink = function () {
        var rawUrl = pasteInput.value.trim();
        var ytId = API.getYouTubeId ? API.getYouTubeId(rawUrl) : null;
        if (!ytId && /^[A-Za-z0-9_-]{11}$/.test(rawUrl)) ytId = rawUrl;
        if (!ytId) {
          if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Please paste a valid YouTube link or 11-character video ID.';
          return;
        }
        delete state.walkupFailedYtIds[ytId];
        var parsedStart = API.getYouTubeStartSeconds ? API.getYouTubeStartSeconds(rawUrl) : 0;
        applySelectedYtMatch(ytId, 'YouTube (' + ytId + ')', '', 0);
        if (parsedStart > 0) {
          if (parsedStart > maxStartSec) {
            maxStartSec = Math.min(3600, parsedStart + state.WALKUP_CLIP_DURATION);
            slider.max = String(maxStartSec);
            endLbl.textContent = formatClipSeconds(maxStartSec);
          }
          syncTimestampUi(parsedStart, false, false);
        }
        ytListOpen = false;
        ytMatchesList.style.display = 'none';
        ytChoiceCaret.textContent = 'Change ▾';
        stopWalkupPreview();
        if (state.walkupStatusRef) {
          state.walkupStatusRef.textContent = 'YouTube video set' + (parsedStart > 0 ? (' at ' + formatClipSeconds(parsedStart)) : '') + '. Click Preview to test!';
        }
      };
      pasteBtn.addEventListener('click', applyPastedLink);
      pasteInput.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          applyPastedLink();
        }
      });
      pasteRow.appendChild(pasteInput);
      pasteRow.appendChild(pasteBtn);
      ytMatchesList.appendChild(pasteRow);
    };

    var fetchYtMatches = function () {
      if (ytFetchPromise) return ytFetchPromise;
      var q = (song.trackName && song.artistName) ? (song.trackName + ' ' + song.artistName + ' official audio') : (song.label || '');
      if (!q || (API.getYouTubeId && API.getYouTubeId(q))) {
        ytFetchPromise = Promise.resolve(ytMatches);
        return ytFetchPromise;
      }
      var url = '/api/auth/youtube-search?q=' + encodeURIComponent(q) + '&duration=' + encodeURIComponent(String(song.durationSec || 0));
      ytFetchPromise = fetch(url, { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          ytMatches = (data && Array.isArray(data.results)) ? data.results : [];
          if (ytMatches.length > 0 && !song.youtubeId) {
            applySelectedYtMatch(ytMatches[0].videoId, ytMatches[0].title, ytMatches[0].durationText, ytMatches[0].durationSec);
          } else if (ytMatches.length === 0 && !song.youtubeId) {
            ytChoiceText.textContent = 'No YouTube match found (paste link ▾)';
            renderYtMatches();
          } else {
            renderYtMatches();
          }
          return ytMatches;
        })
        .catch(function () {
          if (!song.youtubeId) ytChoiceText.textContent = 'Unable to load YouTube matches (paste link ▾)';
          renderYtMatches();
          return ytMatches;
        });
      return ytFetchPromise;
    };
    state.walkupEnsureYtMatchesRef = fetchYtMatches;

    ytChoiceBtn.addEventListener('click', function () {
      ytListOpen = !ytListOpen;
      ytMatchesList.style.display = ytListOpen ? 'flex' : 'none';
      ytChoiceCaret.textContent = ytListOpen ? 'Hide ▴' : 'Change ▾';
      if (ytListOpen) {
        if (!ytFetchPromise) {
          ytMatchesList.innerHTML = '<div style="padding:6px 8px;font-size:0.76rem;color:var(--text-muted);">Searching YouTube matches...</div>';
          fetchYtMatches();
        } else {
          renderYtMatches();
        }
      }
    });

    var syncTimestampUi = function (nextStart, fromTextInput, seekActiveYt) {
      var clamped = normalizeClipStart(nextStart, maxStartSec + state.WALKUP_CLIP_DURATION);
      song.clipStart = clamped;
      if (state.selectedWalkupSong) state.selectedWalkupSong.clipStart = clamped;
      slider.value = String(clamped);
      if (!fromTextInput) tsInput.value = formatClipSeconds(clamped);
      var isYoutubeOnly = Boolean(song.youtubeId && !song.deezerId && !song.previewUrl);
      var needsYt = clamped > state.DEEZER_MAX_START || isYoutubeOnly;
      ytWrap.style.display = (!song.clipUrl && (needsYt || song.youtubeId)) ? 'flex' : 'none';
      if (song.clipUrl) {
        windowLabel.textContent = 'Custom Audio Clip (' + state.WALKUP_CLIP_DURATION + 's max)';
      } else if (needsYt) {
        windowLabel.textContent = 'YouTube: ' + formatClipSeconds(clamped) + ' – ' + formatClipSeconds(clamped + state.WALKUP_CLIP_DURATION) + ' (' + state.WALKUP_CLIP_DURATION + 's)';
        fetchYtMatches();
      } else {
        windowLabel.textContent = 'Deezer Preview: ' + formatClipSeconds(clamped) + ' – ' + formatClipSeconds(clamped + state.WALKUP_CLIP_DURATION) + ' (' + state.WALKUP_CLIP_DURATION + 's)';
      }

      if (!song.clipUrl && needsYt && state.walkupAudio && !state.walkupAudio.paused) {
        stopWalkupPreview();
      } else if (!song.clipUrl && !needsYt && state.walkupYtCtrl) {
        stopWalkupPreview();
      } else if (!song.clipUrl && needsYt && state.walkupYtCtrl && seekActiveYt) {
        state.walkupYtCtrl.seekTo(clamped, state.WALKUP_CLIP_DURATION);
        if (state.walkupStatusRef) {
          state.walkupStatusRef.textContent = 'Loading YouTube clip ' + formatClipSeconds(clamped) + ' – ' + formatClipSeconds(clamped + state.WALKUP_CLIP_DURATION) + '...';
        }
      } else if (!song.clipUrl && !needsYt && state.walkupAudio && !state.walkupAudio.paused) {
        try { state.walkupAudio.currentTime = clamped; } catch (e) { /* ignore */ }
        if (state.walkupStopTimer) clearTimeout(state.walkupStopTimer);
        state.walkupStopTimer = setTimeout(function () {
          stopWalkupPreview();
          if (state.walkupStatusRef) state.walkupStatusRef.textContent = '';
        }, state.WALKUP_CLIP_DURATION * 1000);
        if (state.walkupStatusRef) {
          state.walkupStatusRef.textContent = 'Playing ' + formatClipSeconds(clamped) + ' – ' + formatClipSeconds(clamped + state.WALKUP_CLIP_DURATION);
        }
      }
    };

    slider.addEventListener('input', function () {
      syncTimestampUi(slider.value, false, false);
    });
    slider.addEventListener('change', function () {
      syncTimestampUi(slider.value, false, true);
    });
    tsInput.addEventListener('change', function () {
      syncTimestampUi(tsInput.value, false, true);
    });
    tsInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        syncTimestampUi(tsInput.value, false, true);
      }
    });

    // Optional Custom Audio Clip Upload (stored in Google Drive)
    var uploadRow = document.createElement('div');
    uploadRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:4px;padding-top:8px;border-top:1px dashed var(--border);';

    var uploadLabel = document.createElement('label');
    uploadLabel.className = 'btn btn-outline btn-sm';
    uploadLabel.style.cssText = 'cursor:pointer;margin-bottom:0;font-size:0.76rem;';
    var uploadLabelText = document.createElement('span');
    uploadLabelText.textContent = song.clipUrl ? '🔄 Replace Audio Clip' : '📤 Upload Audio Clip (MP3/M4A/WAV)';
    var uploadInput = document.createElement('input');
    uploadInput.type = 'file';
    uploadInput.id = 'walkup-clip-file-input';
    uploadInput.accept = 'audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/ogg,audio/webm';
    uploadInput.style.display = 'none';
    uploadLabel.appendChild(uploadLabelText);
    uploadLabel.appendChild(uploadInput);
    uploadRow.appendChild(uploadLabel);

    var removeClipBtn = document.createElement('button');
    removeClipBtn.type = 'button';
    removeClipBtn.className = 'btn btn-outline btn-sm';
    removeClipBtn.style.cssText = 'font-size:0.76rem;color:var(--danger);display:' + (song.clipUrl ? 'inline-block' : 'none') + ';';
    removeClipBtn.textContent = 'Remove Clip';
    removeClipBtn.addEventListener('click', function () {
      stopWalkupPreview();
      song.clipUrl = '';
      if (state.selectedWalkupSong) state.selectedWalkupSong.clipUrl = '';
      uploadLabelText.textContent = '📤 Upload Audio Clip (MP3/M4A/WAV)';
      removeClipBtn.style.display = 'none';
      if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Custom clip removed. Using Deezer/YouTube preview.';
      syncTimestampUi(song.clipStart, false, false);
    });
    uploadRow.appendChild(removeClipBtn);

    uploadInput.addEventListener('change', function () {
      var file = uploadInput.files && uploadInput.files[0] ? uploadInput.files[0] : null;
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Audio clip must be 2 MB or smaller.';
        uploadInput.value = '';
        return;
      }
      stopWalkupPreview();
      if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Uploading audio clip to Google Drive...';
      var fd = new FormData();
      fd.append('audio', file);
      fetch('/api/auth/walkup-clip', {
        method: 'POST',
        credentials: 'same-origin',
        body: fd
      })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          uploadInput.value = '';
          if (!data || !data.clipUrl) {
            if (state.walkupStatusRef) state.walkupStatusRef.textContent = (data && data.error) ? data.error : 'Upload failed.';
            return;
          }
          song.clipUrl = data.clipUrl;
          if (state.selectedWalkupSong) state.selectedWalkupSong.clipUrl = data.clipUrl;
          uploadLabelText.textContent = '🔄 Replace Audio Clip';
          removeClipBtn.style.display = 'inline-block';
          if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Custom clip uploaded! Click Save Changes to keep it.';
          syncTimestampUi(song.clipStart, false, false);
        })
        .catch(function () {
          uploadInput.value = '';
          if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Failed to upload audio clip.';
        });
    });

    var statusEl = document.createElement('div');
    statusEl.id = 'walkup-clip-status';
    statusEl.style.cssText = 'font-size:0.75rem;color:var(--text-muted);min-height:1em;';
    state.walkupStatusRef = statusEl;

    clipperWrap.appendChild(ytWrap);
    clipperWrap.appendChild(uploadRow);
    clipperWrap.appendChild(statusEl);
    syncTimestampUi(clipStart, false, false);
    // Pre-fetch YouTube matches in the background so switching past 0:20 is instant
    fetchYtMatches();

    cardEl.appendChild(clipperWrap);
    cardEl.style.display = 'flex';
  }

  function setupWalkupSongAutocomplete() {
    var input = /** @type {HTMLInputElement | null} */ (document.getElementById('profile-walkup-song'));
    var listEl = document.getElementById('walkup-song-results');
    if (!input || !listEl) return;

    var timer = null;
    var lastQuery = '';
    var searchSeq = 0;

    function hideList() {
      listEl.style.display = 'none';
      listEl.innerHTML = '';
    }

    input.addEventListener('input', function () {
      var q = input.value.trim();
      var directYtId = API.getYouTubeId ? API.getYouTubeId(q) : null;
      if (directYtId) {
        if (timer) clearTimeout(timer);
        searchSeq++;
        hideList();
        var parsedDirect = parseWalkupSong(q);
        state.selectedWalkupSong = parsedDirect;
        renderWalkupSongCard(parsedDirect);
        return;
      }
      if (!q) {
        if (timer) clearTimeout(timer);
        searchSeq++;
        state.selectedWalkupSong = null;
        renderWalkupSongCard(null);
        hideList();
        return;
      }
      if (state.selectedWalkupSong && state.selectedWalkupSong.label !== q) {
        state.selectedWalkupSong = null;
        renderWalkupSongCard(null);
      }
      if (timer) clearTimeout(timer);
      if (q.length < 2) {
        searchSeq++;
        hideList();
        return;
      }
      var reqSeq = ++searchSeq;
      timer = setTimeout(function () {
        if (reqSeq !== searchSeq) return;
        lastQuery = q;
        listEl.innerHTML = '<div style="padding:8px 12px;font-size:0.82rem;color:var(--text-muted);">Searching songs...</div>';
        listEl.style.display = 'block';
        fetch('/api/auth/music-search?q=' + encodeURIComponent(q), { credentials: 'same-origin' })
          .then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (data) {
              return { ok: r.ok, status: r.status, data: data };
            });
          })
          .then(function (res) {
            if (reqSeq !== searchSeq || input.value.trim() !== lastQuery) return;
            var data = res && res.data ? res.data : {};
            if (!res.ok || data.error) {
              listEl.innerHTML = '<div style="padding:8px 12px;font-size:0.82rem;color:var(--text-muted);">' +
                API.escapeHtml(data.error || 'Unable to search songs right now. You can still type a song name or paste a YouTube link.') +
                '</div>';
              listEl.style.display = 'block';
              return;
            }
            var items = Array.isArray(data.results) ? data.results : [];
            if (!items.length) {
              listEl.innerHTML = '<div style="padding:8px 12px;font-size:0.82rem;color:var(--text-muted);">No matching songs found. You can still type and save any song.</div>';
              listEl.style.display = 'block';
              return;
            }
            listEl.innerHTML = '';
            items.forEach(function (item) {
              var btn = document.createElement('button');
              btn.type = 'button';
              btn.style.cssText = 'display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:8px 12px;border:none;background:transparent;color:var(--text-main);cursor:pointer;font-size:0.86rem;border-bottom:1px solid var(--border);';
              if (item.artworkUrl) {
                var thumb = document.createElement('img');
                thumb.src = item.artworkUrl;
                thumb.alt = '';
                thumb.style.cssText = 'width:36px;height:36px;border-radius:4px;object-fit:cover;flex-shrink:0;';
                btn.appendChild(thumb);
              }
              var textWrap = document.createElement('div');
              textWrap.style.cssText = 'flex:1;min-width:0;';
              var trackLine = document.createElement('div');
              trackLine.style.cssText = 'font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
              trackLine.textContent = item.trackName || item.label || '';
              textWrap.appendChild(trackLine);
              var metaParts = [];
              if (item.artistName) metaParts.push(item.artistName);
              if (item.albumName) metaParts.push(item.albumName);
              if (item.releaseYear) metaParts.push(item.releaseYear);
              if (metaParts.length > 0) {
                var metaLine = document.createElement('div');
                metaLine.style.cssText = 'font-size:0.76rem;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
                metaLine.textContent = metaParts.join(' • ');
                textWrap.appendChild(metaLine);
              }
              btn.appendChild(textWrap);
              btn.addEventListener('click', function () {
                input.value = item.label || '';
                state.selectedWalkupSong = {
                  label: item.label || '',
                  trackName: item.trackName || '',
                  artistName: item.artistName || '',
                  albumName: item.albumName || '',
                  releaseYear: item.releaseYear || '',
                  artworkUrl: item.artworkUrl || '',
                  deezerId: item.deezerId || '',
                  previewUrl: item.previewUrl || '',
                  durationSec: Number(item.durationSec) > 0 ? Math.round(Number(item.durationSec)) : 0,
                  clipStart: 0,
                  youtubeId: ''
                };
                renderWalkupSongCard(state.selectedWalkupSong);
                hideList();
              });
              listEl.appendChild(btn);
            });
            listEl.style.display = 'block';
          })
          .catch(function () {
            if (reqSeq !== searchSeq) return;
            listEl.innerHTML = '<div style="padding:8px 12px;font-size:0.82rem;color:var(--text-muted);">Unable to search songs right now. You can still type a song name or paste a YouTube link.</div>';
            listEl.style.display = 'block';
          });
      }, 300);
    });

    document.addEventListener('click', function (e) {
      var target = /** @type {Node | null} */ (e.target);
      if (target && !input.contains(target) && !listEl.contains(target)) {
        hideList();
      }
    });
  }

  ProfileUI.parseWalkupSong = parseWalkupSong;
  ProfileUI.renderWalkupSongCard = renderWalkupSongCard;
  ProfileUI.setupWalkupSongAutocomplete = setupWalkupSongAutocomplete;
})();
