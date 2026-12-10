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
 * @fileoverview Profile Page — Walk-Up Song Audio & YouTube Clip Preview Player.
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
  if (typeof state.walkupFailedYtIds === "undefined") state.walkupFailedYtIds = [];
  if (typeof state.WALKUP_CLIP_DURATION === "undefined") state.WALKUP_CLIP_DURATION = 10;
  if (typeof state.walkupAudio === "undefined") state.walkupAudio = null;
  if (typeof state.walkupPlaySeq === "undefined") state.walkupPlaySeq = 0;
  if (typeof state.walkupStopTimer === "undefined") state.walkupStopTimer = null;
  if (typeof state.walkupPlayBtnRef === "undefined") state.walkupPlayBtnRef = null;
  if (typeof state.walkupStatusRef === "undefined") state.walkupStatusRef = null;
  if (typeof state.walkupYtPlayer === "undefined") state.walkupYtPlayer = null;

  function normalizeClipStart(val, durationSec) {
    var maxSec = (durationSec && Number(durationSec) > 30)
      ? Math.max(state.DEEZER_MAX_START, Math.round(Number(durationSec)) - state.WALKUP_CLIP_DURATION)
      : 600;
    if (typeof val === 'string' && val.indexOf(':') !== -1) {
      var parts = val.trim().split(':');
      if (parts.length === 2) {
        var mins = parseInt(parts[0], 10);
        var secs = parseInt(parts[1], 10);
        if (!isNaN(mins) && !isNaN(secs) && mins >= 0 && secs >= 0) {
          return Math.min(maxSec, mins * 60 + secs);
        }
      }
    }
    var n = Number(val);
    if (!isFinite(n) || n < 0) return 0;
    return Math.min(maxSec, Math.round(n));
  }

  /**
   * @param {number} secs
   * @returns {string}
   */
  function formatClipSeconds(secs) {
    var s = Math.max(0, Math.round(Number(secs) || 0));
    var m = Math.floor(s / 60);
    var rem = s % 60;
    return m + ':' + (rem < 10 ? '0' : '') + rem;
  }

  function stopWalkupPreview() {
    state.walkupPlaySeq++;
    if (state.walkupStopTimer) {
      clearTimeout(state.walkupStopTimer);
      state.walkupStopTimer = null;
    }
    if (state.walkupAudio) {
      try {
        state.walkupAudio.pause();
      } catch (e) { /* ignore */ }
    }
    if (state.walkupYtCtrl) {
      try { state.walkupYtCtrl.destroy(); } catch (e) { /* ignore */ }
      state.walkupYtCtrl = null;
    }
    if (state.walkupYtContainerRef) {
      state.walkupYtContainerRef.innerHTML = '';
      state.walkupYtContainerRef.style.display = 'none';
    }
    if (state.walkupPlayBtnRef) {
      state.walkupPlayBtnRef.disabled = false;
      state.walkupPlayBtnRef.textContent = '▶ Preview ' + state.WALKUP_CLIP_DURATION + 's';
    }
  }

  /**
   * @param {{ label: string, trackName?: string, artistName?: string, deezerId?: string, previewUrl?: string, clipStart?: number }} song
   * @returns {Promise<string>}
   */
  function resolveWalkupPreviewUrl(song) {
    if (song.previewUrl && song.previewUrl.indexOf('https://') === 0) {
      return Promise.resolve(song.previewUrl);
    }
    var params = [];
    if (song.deezerId) params.push('deezerId=' + encodeURIComponent(song.deezerId));
    var q = (song.trackName && song.artistName) ? (song.trackName + ' ' + song.artistName) : (song.label || '');
    if (q) params.push('q=' + encodeURIComponent(q));
    if (!params.length) return Promise.resolve('');
    return fetch('/api/auth/music-preview?' + params.join('&'), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var url = (data && typeof data.previewUrl === 'string' && data.previewUrl.indexOf('https://') === 0) ? data.previewUrl : '';
        if (url) song.previewUrl = url;
        return url;
      })
      .catch(function () { return ''; });
  }

  /**
   * @param {{ label: string, trackName?: string, artistName?: string, deezerId?: string, previewUrl?: string, durationSec?: number, clipStart?: number, youtubeId?: string, youtubeTitle?: string, clipUrl?: string }} song
   * @param {number} startSec
   * @param {number} seq
   */
  function startYoutubeWalkupPreview(song, startSec, seq) {
    if (!state.walkupYtContainerRef) return;

    var mountVideo = function (videoId) {
      if (seq !== state.walkupPlaySeq || !state.walkupYtContainerRef) return;
      if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'No YouTube match found. Paste a YouTube link under "Change ▾" or upload a clip.';
        if (state.walkupPlayBtnRef) {
          state.walkupPlayBtnRef.disabled = false;
          state.walkupPlayBtnRef.textContent = '▶ Preview ' + state.WALKUP_CLIP_DURATION + 's';
        }
        return;
      }

      if (state.walkupYtCtrl) {
        try { state.walkupYtCtrl.destroy(); } catch (e) { /* ignore */ }
        state.walkupYtCtrl = null;
      }

      var ytEnd = startSec + state.WALKUP_CLIP_DURATION;
      state.walkupYtContainerRef.style.display = 'block';
      if (state.walkupPlayBtnRef) {
        state.walkupPlayBtnRef.disabled = false;
        state.walkupPlayBtnRef.textContent = '⏹ Stop';
      }
      if (state.walkupStatusRef) {
        state.walkupStatusRef.textContent = 'Loading YouTube clip ' + formatClipSeconds(startSec) + ' – ' + formatClipSeconds(ytEnd) + '...';
      }

      state.walkupYtCtrl = API.mountYouTubeClipPlayer(state.walkupYtContainerRef, {
        videoId: videoId,
        startSec: startSec,
        durationSec: state.WALKUP_CLIP_DURATION,
        height: 200,
        title: 'Walk-up song YouTube clip preview',
        onPlaying: function () {
          if (seq !== state.walkupPlaySeq) return;
          if (state.walkupStatusRef) {
            state.walkupStatusRef.textContent = 'Playing YouTube clip ' + formatClipSeconds(startSec) + ' – ' + formatClipSeconds(ytEnd);
          }
        },
        onEnded: function () {
          if (seq !== state.walkupPlaySeq) return;
          stopWalkupPreview();
          if (state.walkupStatusRef) state.walkupStatusRef.textContent = '';
        },
        onError: function (code) {
          if (seq !== state.walkupPlaySeq) return;
          state.walkupFailedYtIds[videoId] = true;
          var tryNext = function (matches) {
            if (seq !== state.walkupPlaySeq) return;
            var nextMatch = null;
            for (var i = 0; i < matches.length; i++) {
              if (matches[i] && matches[i].videoId && !state.walkupFailedYtIds[matches[i].videoId]) {
                nextMatch = matches[i];
                break;
              }
            }
            if (nextMatch) {
              if (state.walkupSelectYtMatchRef) {
                state.walkupSelectYtMatchRef(nextMatch.videoId, nextMatch.title, nextMatch.durationText);
              } else {
                song.youtubeId = nextMatch.videoId;
                song.youtubeTitle = nextMatch.title;
                if (state.selectedWalkupSong) {
                  state.selectedWalkupSong.youtubeId = nextMatch.videoId;
                  state.selectedWalkupSong.youtubeTitle = nextMatch.title;
                }
              }
              if (state.walkupStatusRef) {
                state.walkupStatusRef.textContent = 'Previous video blocked embeds (code ' + code + ') — switching to another YouTube match...';
              }
              mountVideo(nextMatch.videoId);
            } else {
              if (state.walkupStatusRef) {
                state.walkupStatusRef.textContent = 'This YouTube video restricts embeds (code ' + code + '). Pick another match under "Change ▾", paste a link, or open on YouTube below.';
              }
            }
          };
          if (state.walkupEnsureYtMatchesRef) {
            state.walkupEnsureYtMatchesRef().then(tryNext).catch(function () { tryNext([]); });
          } else {
            tryNext([]);
          }
        }
      });
    };

    if (song.youtubeId && /^[A-Za-z0-9_-]{11}$/.test(song.youtubeId)) {
      mountVideo(song.youtubeId);
      return;
    }

    if (state.walkupStatusRef) {
      state.walkupStatusRef.textContent = 'Finding YouTube match for ' + formatClipSeconds(startSec) + '...';
    }
    if (state.walkupPlayBtnRef) state.walkupPlayBtnRef.disabled = true;

    if (state.walkupEnsureYtMatchesRef) {
      state.walkupEnsureYtMatchesRef().then(function (matches) {
        if (seq !== state.walkupPlaySeq) return;
        if (state.walkupPlayBtnRef) state.walkupPlayBtnRef.disabled = false;
        var chosen = song.youtubeId;
        if (!chosen && matches && matches.length > 0) {
          for (var i = 0; i < matches.length; i++) {
            if (matches[i] && matches[i].videoId && !state.walkupFailedYtIds[matches[i].videoId]) {
              chosen = matches[i].videoId;
              if (state.walkupSelectYtMatchRef) {
                state.walkupSelectYtMatchRef(matches[i].videoId, matches[i].title, matches[i].durationText);
              }
              break;
            }
          }
        }
        mountVideo(chosen || '');
      }).catch(function () {
        if (seq !== state.walkupPlaySeq) return;
        if (state.walkupPlayBtnRef) state.walkupPlayBtnRef.disabled = false;
        mountVideo('');
      });
    } else {
      if (state.walkupPlayBtnRef) state.walkupPlayBtnRef.disabled = false;
      mountVideo('');
    }
  }

  /**
   * @param {{ label: string, trackName?: string, artistName?: string, deezerId?: string, previewUrl?: string, durationSec?: number, clipStart?: number, youtubeId?: string, youtubeTitle?: string, clipUrl?: string }} song
   */
  function playWalkupPreview(song) {
    var isYtPlaying = Boolean(state.walkupYtCtrl || (state.walkupYtContainerRef && state.walkupYtContainerRef.style.display !== 'none' && state.walkupYtContainerRef.innerHTML));
    if ((state.walkupAudio && !state.walkupAudio.paused) || isYtPlaying) {
      stopWalkupPreview();
      return;
    }

    var seq = ++state.walkupPlaySeq;
    var startSec = normalizeClipStart(song.clipStart, song.durationSec);

    // Priority 1: Custom uploaded audio clip (stored in Google Drive)
    if (song.clipUrl && song.clipUrl.indexOf('/api/auth/walkup-clip/') === 0) {
      if (!state.walkupAudio) {
        state.walkupAudio = new Audio();
        state.walkupAudio.preload = 'auto';
      }
      var playUploaded = function () {
        if (seq !== state.walkupPlaySeq || !state.walkupAudio) return;
        try { state.walkupAudio.currentTime = 0; } catch (e) { /* ignore */ }
        var p = state.walkupAudio.play();
        if (state.walkupPlayBtnRef) state.walkupPlayBtnRef.textContent = '⏹ Stop';
        if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Playing uploaded clip (' + state.WALKUP_CLIP_DURATION + 's max)';
        if (state.walkupStopTimer) clearTimeout(state.walkupStopTimer);
        state.walkupStopTimer = setTimeout(function () {
          stopWalkupPreview();
          if (state.walkupStatusRef) state.walkupStatusRef.textContent = '';
        }, state.WALKUP_CLIP_DURATION * 1000);
        if (p && typeof p.catch === 'function') {
          p.catch(function () {
            stopWalkupPreview();
            if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Unable to play uploaded clip.';
          });
        }
      };
      state.walkupAudio.onended = function () {
        stopWalkupPreview();
        if (state.walkupStatusRef) state.walkupStatusRef.textContent = '';
      };
      state.walkupAudio.onerror = function () {
        stopWalkupPreview();
        if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Uploaded audio clip could not be loaded.';
      };
      if (state.walkupAudio.src.indexOf(song.clipUrl) === -1) {
        state.walkupAudio.src = song.clipUrl;
        state.walkupAudio.onloadedmetadata = function () {
          if (state.walkupAudio) state.walkupAudio.onloadedmetadata = null;
          playUploaded();
        };
        state.walkupAudio.load();
      } else {
        playUploaded();
      }
      return;
    }

    var isYoutubeOnly = Boolean(song.youtubeId && !song.deezerId && !song.previewUrl);
    var useYoutube = startSec > state.DEEZER_MAX_START || isYoutubeOnly;

    if (useYoutube) {
      startYoutubeWalkupPreview(song, startSec, seq);
      return;
    }

    if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Loading 30s preview...';
    if (state.walkupPlayBtnRef) state.walkupPlayBtnRef.disabled = true;

    resolveWalkupPreviewUrl(song).then(function (url) {
      if (seq !== state.walkupPlaySeq) return;
      if (state.walkupPlayBtnRef) state.walkupPlayBtnRef.disabled = false;
      if (!url) {
        // Automatic fallback to YouTube embed at startSec when Deezer preview is unavailable
        startYoutubeWalkupPreview(song, startSec, seq);
        return;
      }
      if (!state.walkupAudio) {
        state.walkupAudio = new Audio();
        state.walkupAudio.preload = 'auto';
      }
      var curStart = normalizeClipStart(song.clipStart, song.durationSec);
      var startPlayback = function () {
        if (seq !== state.walkupPlaySeq || !state.walkupAudio) return;
        try {
          state.walkupAudio.currentTime = curStart;
        } catch (e) { /* ignore seek error */ }
        var p = state.walkupAudio.play();
        if (state.walkupPlayBtnRef) state.walkupPlayBtnRef.textContent = '⏹ Stop';
        if (state.walkupStatusRef) {
          state.walkupStatusRef.textContent = 'Playing ' + formatClipSeconds(curStart) + ' – ' + formatClipSeconds(curStart + state.WALKUP_CLIP_DURATION);
        }
        if (state.walkupStopTimer) clearTimeout(state.walkupStopTimer);
        state.walkupStopTimer = setTimeout(function () {
          stopWalkupPreview();
          if (state.walkupStatusRef) state.walkupStatusRef.textContent = '';
        }, state.WALKUP_CLIP_DURATION * 1000);
        if (p && typeof p.catch === 'function') {
          p.catch(function () {
            stopWalkupPreview();
            if (state.walkupStatusRef) state.walkupStatusRef.textContent = 'Unable to play preview in this browser.';
          });
        }
      };

      state.walkupAudio.onended = function () {
        stopWalkupPreview();
        if (state.walkupStatusRef) state.walkupStatusRef.textContent = '';
      };
      state.walkupAudio.onerror = function () {
        if (seq !== state.walkupPlaySeq) return;
        startYoutubeWalkupPreview(song, curStart, seq);
      };

      if (state.walkupAudio.src !== url) {
        state.walkupAudio.src = url;
        state.walkupAudio.onloadedmetadata = function () {
          if (state.walkupAudio) state.walkupAudio.onloadedmetadata = null;
          startPlayback();
        };
        state.walkupAudio.load();
      } else {
        startPlayback();
      }
    });
  }

  /**
   * @param {string | null | undefined} raw
   */

  ProfileUI.normalizeClipStart = normalizeClipStart;
  ProfileUI.formatClipSeconds = formatClipSeconds;
  ProfileUI.stopWalkupPreview = stopWalkupPreview;
  ProfileUI.resolveWalkupPreviewUrl = resolveWalkupPreviewUrl;
  ProfileUI.startYoutubeWalkupPreview = startYoutubeWalkupPreview;
  ProfileUI.playWalkupPreview = playWalkupPreview;
})();
