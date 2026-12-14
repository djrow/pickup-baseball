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
 * @fileoverview Calendar Export, Display Name Helpers, Media & YouTube/Drive Parsers (@global API).
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;
  var API = root.API = root.API || {};

  // ==========================================
  // Calendar Links & ICS Export
  // ==========================================

  API.getGoogleCalendarUrl = function (ev) {
    if (!ev || !ev.event_date) return '#';
    var startDate = new Date(ev.event_date);
    if (isNaN(startDate.getTime())) {
      startDate = new Date();
    }
    var endDate = new Date(startDate.getTime() + 3 * 60 * 60 * 1000);
    var pad = function (n) { return String(n).padStart(2, '0'); };
    var formatGCal = function (d) {
      return d.getUTCFullYear() +
        pad(d.getUTCMonth() + 1) +
        pad(d.getUTCDate()) + 'T' +
        pad(d.getUTCHours()) +
        pad(d.getUTCMinutes()) +
        pad(d.getUTCSeconds()) + 'Z';
    };
    var communityName = (this.publicConfig && this.publicConfig.communityName) || 'Community Hub';
    var origin = (typeof window !== 'undefined' && window.location && window.location.origin) || 'https://www.pickupbaseballfoundation.org';
    var title = encodeURIComponent(
      (typeof this.translateEventTitle === 'function' ? this.translateEventTitle(ev) : '') ||
      ev.title ||
      communityName
    );
    var details = encodeURIComponent(communityName + ' — Check headcount, coordinate gear & volunteer for tasks at ' + origin + '/event.html?id=' + ev.id);
    var location = encodeURIComponent(ev.location || '');
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + title + '&dates=' + formatGCal(startDate) + '/' + formatGCal(endDate) + '&details=' + details + '&location=' + location;
  };

  API.downloadEventsIcs = function (events, filename) {
    var upcoming = (events || []).filter(function (e) { return e && e.status !== 'cancelled'; });
    if (upcoming.length === 0) {
      if (typeof window !== 'undefined' && window.PBFDialog) {
        window.PBFDialog.toast(this.t('calendar.no_upcoming_export', 'No upcoming games scheduled to export.'), { type: 'info' });
      }
      return;
    }

    var pad = function (n) { return String(n).padStart(2, '0'); };
    var formatIcsDate = function (d) {
      return d.getUTCFullYear() +
        pad(d.getUTCMonth() + 1) +
        pad(d.getUTCDate()) + 'T' +
        pad(d.getUTCHours()) +
        pad(d.getUTCMinutes()) +
        pad(d.getUTCSeconds()) + 'Z';
    };

    var communityName = (this.publicConfig && this.publicConfig.communityName) || 'Community Hub';
    var origin = (typeof window !== 'undefined' && window.location && window.location.origin) || 'https://www.pickupbaseballfoundation.org';
    var icsLines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//' + communityName + '//NONSGML Community Calendar//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:' + communityName,
      'X-WR-TIMEZONE:America/Los_Angeles'
    ];

    for (var i = 0; i < upcoming.length; i++) {
      var ev = upcoming[i];
      var startDate = new Date(ev.event_date);
      if (isNaN(startDate.getTime())) continue;
      var endDate = new Date(startDate.getTime() + 3 * 60 * 60 * 1000);
      var isRainout = ev.status === 'rainout';
      var baseTitle = ev.title || communityName;
      var summary = isRainout ? ('🌧️ RAINED OUT: ' + baseTitle) : baseTitle;

      icsLines.push('BEGIN:VEVENT');
      icsLines.push('UID:community-event-' + ev.id + '@pickupbaseballfoundation.org');
      icsLines.push('DTSTAMP:' + formatIcsDate(new Date()));
      icsLines.push('DTSTART:' + formatIcsDate(startDate));
      icsLines.push('DTEND:' + formatIcsDate(endDate));
      var escapeIcsText = function (val) {
        return String(val || '')
          .replace(/\\/g, '\\\\')
          .replace(/;/g, '\\;')
          .replace(/,/g, '\\,')
          .replace(/\r?\n/g, '\\n');
      };
      icsLines.push('SUMMARY:' + escapeIcsText(summary));
      icsLines.push('LOCATION:' + escapeIcsText(ev.location || ''));
      icsLines.push('DESCRIPTION:' + escapeIcsText(communityName + ' — Check headcount and volunteer at ' + origin + '/event.html?id=' + ev.id));
      icsLines.push('STATUS:CONFIRMED');
      icsLines.push('END:VEVENT');
    }

    icsLines.push('END:VCALENDAR');

    var blob = new Blob([icsLines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'pickup-baseball-schedule.ics';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  API.renderSubscribePanel = function (panelEl, options) {
    if (!panelEl) return;
    var opts = options || {};
    var singleEvent = opts.event || null;
    var isSingleGame = Boolean(singleEvent && singleEvent.id);
    var host = (typeof window !== 'undefined' && window.location && window.location.host) ? window.location.host : 'www.pickupbaseballfoundation.org';
    var origin = (typeof window !== 'undefined' && window.location && window.location.origin) ? window.location.origin : ('https://' + host);
    var calToken = opts.calendarToken || (this.currentUser && (this.currentUser.calendarToken || this.currentUser.calendar_token)) || '';
    var baseFeedPath = isSingleGame ? ('/api/events/' + singleEvent.id + '/calendar.ics') : '/api/events/calendar.ics';
    var feedPath = calToken ? (baseFeedPath + '?cal_token=' + encodeURIComponent(calToken)) : baseFeedPath;
    var rawFeedHttpUrl = opts.feedHttpUrl ? String(opts.feedHttpUrl).trim() : '';
    var rawWebcalUrl = opts.webcalUrl ? String(opts.webcalUrl).trim() : '';
    var feedHttpUrl = /^https?:\/\//i.test(rawFeedHttpUrl) ? rawFeedHttpUrl : (origin + feedPath);
    var webcalUrl = /^webcal:\/\//i.test(rawWebcalUrl) ? rawWebcalUrl : ('webcal://' + host + feedPath);
    var googleSubscribeUrl = 'https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(webcalUrl);
    var googleAddOnceUrl = isSingleGame ? this.getGoogleCalendarUrl(singleEvent) : '';

    var titleText = isSingleGame
      ? '🔄 Single-Game Live Calendar Sync (.ics)'
      : this.t('calendar.subscribe_title', '🔄 All-Games Live Calendar Sync (.ics)');
    var descText = isSingleGame
      ? 'Subscribe to this game for live rainout alerts and time/field updates — or add it directly to Google Calendar.'
      : this.t('calendar.subscribe_desc', 'Subscribe once so newly scheduled games, field changes, and rainout alerts update automatically on your phone or computer.');
    var appleBtnLabel = this.t('calendar.subscribe_apple_btn', '🍎 Apple / Outlook (Live Sync)');
    var googleLiveLabel = this.t('calendar.subscribe_google_btn', '📅 Google Calendar (Live Sync)');
    var snapshotBtnLabel = isSingleGame
      ? '📥 Download Game .ics'
      : this.t('calendar.subscribe_snapshot_btn', '📥 Download One-Time .ics File');
    var copyBtnLabel = this.t('calendar.subscribe_copy_btn', '📋 Copy Feed URL');
    var copiedBtnLabel = this.t('calendar.subscribe_copied', '✓ Copied!');
    var idPrefix = opts.idPrefix || 'calendar';
    var tokenFooterHtml = calToken
      ? '<div style="margin-top:0.5rem;display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;font-size:0.78rem;color:var(--text-muted);">' +
          '<span>🔒 Personal feed link includes public games + invite-only games you are invited to. Keep this link private.</span>' +
          '<button type="button" id="' + idPrefix + '-rotate-token-btn" class="btn btn-outline btn-xs" style="font-size:0.74rem;padding:0.2rem 0.55rem;">' +
            (opts._justReset ? '✓ Secret Link Reset!' : '🔄 Reset Secret Link') +
          '</button>' +
        '</div>'
      : '<div style="margin-top:0.5rem;font-size:0.78rem;color:var(--text-muted);">' +
          '🌐 Public games only. <a href="/login.html" style="font-weight:600;">Sign in</a> for a personal link that includes invite-only games you\'re invited to.' +
        '</div>';

    panelEl.innerHTML =
      '<div class="subscribe-panel-header">' +
        '<div>' +
          '<h3 class="subscribe-panel-title">' + this.escapeHtml(titleText) + '</h3>' +
          '<p class="subscribe-panel-desc">' + this.escapeHtml(descText) + '</p>' +
        '</div>' +
        '<button type="button" id="' + idPrefix + '-subscribe-close-btn" class="calendar-drawer-close-btn" aria-label="Close calendar sync options" title="Close">✕</button>' +
      '</div>' +
      '<div class="subscribe-actions-row">' +
        '<a href="' + this.escapeHtml(webcalUrl) + '" class="btn btn-primary btn-sm" style="font-weight: 700; text-decoration: none;">' +
          this.escapeHtml(appleBtnLabel) +
        '</a>' +
        '<a href="' + this.escapeHtml(googleSubscribeUrl) + '" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="font-weight: 700; text-decoration: none;">' +
          this.escapeHtml(googleLiveLabel) +
        '</a>' +
        (isSingleGame
          ? '<a href="' + this.escapeHtml(googleAddOnceUrl) + '" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" style="font-weight: 600; text-decoration: none;" title="Add this game once to your primary Google Calendar">➕ Add Once to Google Cal ↗</a>'
          : '') +
        '<button type="button" id="' + idPrefix + '-download-snapshot-btn" class="btn btn-outline btn-sm" title="Download a static .ics file">' +
          this.escapeHtml(snapshotBtnLabel) +
        '</button>' +
      '</div>' +
      '<div class="subscribe-url-row">' +
        '<input type="text" id="' + idPrefix + '-feed-url-input" class="subscribe-url-input" value="' + this.escapeHtml(feedHttpUrl) + '" readonly aria-label="Live calendar subscription URL">' +
        '<button type="button" id="' + idPrefix + '-copy-feed-btn" class="btn btn-outline btn-sm" style="white-space: nowrap; font-weight: 600;">' +
          this.escapeHtml(copyBtnLabel) +
        '</button>' +
      '</div>' +
      tokenFooterHtml;

    var closeBtn = panelEl.querySelector('#' + idPrefix + '-subscribe-close-btn');
    if (closeBtn && typeof opts.onClose === 'function') {
      closeBtn.addEventListener('click', opts.onClose);
    }

    var self = this;
    var rotateBtn = /** @type {HTMLButtonElement|null} */ (panelEl.querySelector('#' + idPrefix + '-rotate-token-btn'));
    if (rotateBtn) {
      rotateBtn.addEventListener('click', function () {
        rotateBtn.disabled = true;
        rotateBtn.textContent = 'Resetting...';
        self.regenerateCalendarToken().then(function (res) {
          var nextOpts = Object.assign({}, opts, {
            calendarToken: (res && res.calendarToken) ? res.calendarToken : (self.currentUser && self.currentUser.calendarToken),
            feedHttpUrl: undefined,
            webcalUrl: undefined,
            _justReset: true
          });
          self.renderSubscribePanel(panelEl, nextOpts);
        }).catch(function (err) {
          rotateBtn.disabled = false;
          rotateBtn.textContent = '🔄 Reset Secret Link';
          console.error('[Calendar] Token reset failed:', err);
        });
      });
    }

    var snapshotBtn = panelEl.querySelector('#' + idPrefix + '-download-snapshot-btn');
    if (snapshotBtn) {
      snapshotBtn.addEventListener('click', function () {
        if (isSingleGame) {
          self.downloadEventsIcs([singleEvent], 'pickup-baseball-game-' + singleEvent.id + '.ics');
        } else {
          self.downloadEventsIcs(opts.events || [], 'pickup-baseball-schedule.ics');
        }
      });
    }

    var copyBtn = panelEl.querySelector('#' + idPrefix + '-copy-feed-btn');
    var urlInput = /** @type {HTMLInputElement|null} */ (panelEl.querySelector('#' + idPrefix + '-feed-url-input'));
    if (copyBtn && urlInput) {
      copyBtn.addEventListener('click', function () {
        var markCopied = function () {
          copyBtn.textContent = copiedBtnLabel;
          setTimeout(function () {
            copyBtn.textContent = copyBtnLabel;
          }, 2200);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(feedHttpUrl).then(markCopied).catch(function () {
            urlInput.select();
            try { document.execCommand('copy'); } catch (e) { /* clipboard fallback unavailable */ }
            markCopied();
          });
        } else {
          urlInput.select();
          try { document.execCommand('copy'); } catch (e) { /* clipboard fallback unavailable */ }
          markCopied();
        }
      });
    }
  };

  // ==========================================
  // Display Name & Privacy Helpers
  // ==========================================

  API.formatDisplayName = function (rawName, fallback) {
    var fb = fallback !== undefined ? fallback : 'Player';
    var raw = rawName ? String(rawName).trim() : '';
    if (!raw) return fb;
    var parts = raw.split(/\s+/);
    if (parts.length < 2) return raw;
    var first = parts.slice(0, -1).join(' ');
    var last = parts[parts.length - 1].replace(/\.+$/, '');
    if (!last) return first || fb;
    return first + ' ' + last.charAt(0) + '.';
  };

  API.formatDisplayNameList = function (rawList) {
    var raw = rawList ? String(rawList).trim() : '';
    if (!raw) return '';
    var self = this;
    return raw.split(',').map(function (entry) {
      var trimmed = entry.trim();
      return trimmed ? self.formatDisplayName(trimmed, trimmed) : '';
    }).filter(Boolean).join(', ');
  };

  API.abbreviateDisplayNames = function (records, nameProp, idProp, fallback) {
    var list = Array.isArray(records) ? records : [];
    var prop = nameProp || 'name';
    var fb = fallback !== undefined ? fallback : 'Player';
    var seenIds = {};
    var keyCounts = {};

    var parsed = list.map(function (rec, idx) {
      var raw = (rec && rec[prop]) ? String(rec[prop]).trim() : '';
      var parts = raw ? raw.split(/\s+/) : [];
      var first = parts.length > 1 ? parts.slice(0, -1).join(' ') : (parts[0] || '');
      var last = parts.length > 1 ? parts[parts.length - 1].replace(/\.+$/, '') : '';
      var key = (first && last) ? (first.toLowerCase() + '|' + last.charAt(0).toLowerCase()) : '';
      var uid = rec && (idProp ? rec[idProp] : (rec.user_id || rec.id));
      var personId = uid ? ('u:' + String(uid)) : (raw ? ('n:' + raw.toLowerCase()) : ('i:' + idx));
      if (key && !Object.prototype.hasOwnProperty.call(seenIds, personId)) {
        seenIds[personId] = true;
        keyCounts[key] = (keyCounts[key] || 0) + 1;
      }
      return { raw: raw, first: first, last: last, key: key };
    });

    return parsed.map(function (p) {
      if (!p.raw) return fb;
      if (!p.last) return p.raw;
      var len = keyCounts[p.key] > 1 ? 2 : 1;
      return p.first + ' ' + p.last.slice(0, len) + '.';
    });
  };

  API.isMemberRole = function (role) {
    return role === 'member' || role === 'player';
  };

  API.escapeHtml = function (str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  API.parseMediaType = function (url, explicitType) {
    if (explicitType && explicitType !== 'auto') return explicitType;
    if (!url) return 'none';
    var u = String(url).trim();
    if (/youtube\.com\/watch\?|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\//i.test(u)) {
      return 'youtube';
    }
    if (/\.(jpeg|jpg|png|webp|gif|svg)(\?.*)?$/i.test(u) || /imgur\.com\//i.test(u)) {
      return 'image';
    }
    if (/\.(mp4|webm|mov)(\?.*)?$/i.test(u)) {
      return 'video';
    }
    if (/\.(mp3|wav|ogg|m4a)(\?.*)?$/i.test(u)) {
      return 'audio';
    }
    return 'link';
  };

  API.getYouTubeId = function (url) {
    if (!url) return null;
    var match = String(url).match(/(?:youtu\.be\/|(?:www\.|m\.|music\.)?youtube(?:-nocookie)?\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|shorts\/))([\w-]{11})/i);
    return match ? match[1] : null;
  };

  API.getYouTubeStartSeconds = function (url) {
    if (!url) return 0;
    var s = String(url);
    var m = s.match(/[?&#](?:t|start)=([^&#]+)/i);
    if (!m || !m[1]) return 0;
    var val = String(m[1]).trim().toLowerCase();
    if (/^\d+s?$/.test(val)) {
      return Math.min(3600, Math.max(0, parseInt(val, 10) || 0));
    }
    var total = 0;
    var hm = val.match(/(\d+)h/);
    var mm = val.match(/(\d+)m/);
    var sm = val.match(/(\d+)s/);
    if (hm) total += parseInt(hm[1], 10) * 3600;
    if (mm) total += parseInt(mm[1], 10) * 60;
    if (sm) total += parseInt(sm[1], 10);
    return Math.min(3600, Math.max(0, total));
  };

  API.getYouTubeEmbedUrl = function (url) {
    var id = this.getYouTubeId(url);
    if (!id) return '';
    return 'https://www.youtube-nocookie.com/embed/' + id;
  };

  var ytClipPlayerSeq = 0;

  /**
   * Mounts a CSP-safe YouTube clip embed with timestamp seeking, postMessage state/error tracking,
   * accurate post-play auto-stop, and a direct timestamped YouTube fallback link.
   * @param {HTMLElement|null} container
   * @param {{
   *   videoId: string,
   *   startSec?: number,
   *   durationSec?: number,
   *   height?: number,
   *   title?: string,
   *   onPlaying?: () => void,
   *   onEnded?: () => void,
   *   onError?: (code: number) => void
   * }} options
   */
  API.mountYouTubeClipPlayer = function (container, options) {
    if (!container || !options || !options.videoId || !/^[A-Za-z0-9_-]{11}$/.test(String(options.videoId))) {
      return null;
    }

    var videoId = String(options.videoId);
    var safeStart = Math.max(0, Math.min(3600, Math.floor(Number(options.startSec) || 0)));
    var safeDur = Math.max(1, Math.min(60, Math.floor(Number(options.durationSec) || 10)));
    var endSec = safeStart + safeDur;
    var height = Math.max(150, Math.min(400, Math.floor(Number(options.height) || 180)));
    var playerId = ++ytClipPlayerSeq;
    var destroyed = false;
    var readyReceived = false;
    var hasStartedPlaying = false;
    var didInitialSeek = false;
    var endedFired = false;
    var errorFired = false;
    var activeOnPlaying = options.onPlaying;
    var activeOnEnded = options.onEnded;
    var activeOnError = options.onError;
    /** @type {ReturnType<typeof setTimeout>|null} */
    var endTimer = null;
    /** @type {ReturnType<typeof setTimeout>|null} */
    var playFallbackTimer = null;
    /** @type {Array<ReturnType<typeof setTimeout>>} */
    var handshakeTimers = [];

    function fmtTs(sec) {
      var s = Math.max(0, Math.round(Number(sec) || 0));
      var m = Math.floor(s / 60);
      var rem = s % 60;
      return m + ':' + (rem < 10 ? '0' : '') + rem;
    }

    function buildEmbedSrc(startVal, endVal) {
      var qs = 'start=' + startVal +
        '&end=' + endVal +
        '&autoplay=1&playsinline=1&rel=0&modestbranding=1&enablejsapi=1&vq=small&iv_load_policy=3&fs=0&cc_load_policy=0';
      try {
        if (typeof window !== 'undefined' && window.location && window.location.origin && /^https?:\/\//i.test(window.location.origin)) {
          qs += '&origin=' + encodeURIComponent(window.location.origin);
        }
      } catch (e) { /* ignore origin lookup error */ }
      return 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(videoId) + '?' + qs;
    }

    function clearHandshakeTimers() {
      for (var i = 0; i < handshakeTimers.length; i++) {
        clearTimeout(handshakeTimers[i]);
      }
      handshakeTimers = [];
    }

    function clearEndTimer() {
      if (endTimer) {
        clearTimeout(endTimer);
        endTimer = null;
      }
    }

    function clearPlayFallbackTimer() {
      if (playFallbackTimer) {
        clearTimeout(playFallbackTimer);
        playFallbackTimer = null;
      }
    }

    function postCmd(payload) {
      if (destroyed || !iframe || !iframe.contentWindow) return;
      try {
        iframe.contentWindow.postMessage(JSON.stringify(payload), '*');
      } catch (e) { /* ignore cross-origin postMessage failure */ }
    }

    function finishClip() {
      if (destroyed || endedFired) return;
      endedFired = true;
      clearEndTimer();
      clearPlayFallbackTimer();
      postCmd({ event: 'command', func: 'pauseVideo', args: [] });
      if (typeof activeOnEnded === 'function') {
        activeOnEnded();
      }
    }

    function scheduleEndTimer(currentSec) {
      clearEndTimer();
      var base = typeof currentSec === 'number' && isFinite(currentSec) && currentSec >= safeStart
        ? currentSec
        : safeStart;
      var remainMs = Math.max(900, Math.round((endSec - base) * 1000) + 500);
      endTimer = setTimeout(function () {
        finishClip();
      }, remainMs);
    }

    function sendListeningHandshake() {
      if (destroyed || readyReceived) return;
      postCmd({ event: 'listening', id: playerId, channel: 'widget' });
    }

    function scheduleHandshakes() {
      clearHandshakeTimers();
      sendListeningHandshake();
      var delays = [250, 700, 1400, 2400];
      for (var i = 0; i < delays.length; i++) {
        handshakeTimers.push(setTimeout(sendListeningHandshake, delays[i]));
      }
    }

    container.innerHTML = '';

    var iframe = document.createElement('iframe');
    iframe.title = options.title || 'YouTube clip player';
    iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.style.cssText = 'width:100%;height:' + height + 'px;border:0;display:block;border-radius:6px;background:#111 url("https://i.ytimg.com/vi/' + encodeURIComponent(videoId) + '/hqdefault.jpg") center/cover no-repeat;';

    var footerBar = document.createElement('div');
    footerBar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;font-size:0.74rem;color:var(--text-muted, var(--ch-text-secondary, #888));';

    var windowSpan = document.createElement('span');
    windowSpan.textContent = '⏳ Buffering clip: ' + fmtTs(safeStart) + ' – ' + fmtTs(endSec);
    footerBar.appendChild(windowSpan);

    var openLink = document.createElement('a');
    openLink.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) + '&t=' + safeStart + 's';
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.style.cssText = 'color:var(--primary, var(--ch-accent, #fd5a1e));text-decoration:underline;font-weight:600;white-space:nowrap;';
    openLink.textContent = 'Open on YouTube at ' + fmtTs(safeStart) + ' ↗';
    footerBar.appendChild(openLink);

    function handleMessage(ev) {
      if (destroyed || !ev) return;
      if (ev.origin !== 'https://www.youtube-nocookie.com' && ev.origin !== 'https://www.youtube.com') return;
      if (!iframe || !iframe.contentWindow || ev.source !== iframe.contentWindow) return;

      var data = null;
      if (typeof ev.data === 'string') {
        try { data = JSON.parse(ev.data); } catch (e) { return; }
      } else if (ev.data && typeof ev.data === 'object') {
        data = ev.data;
      }
      if (!data || typeof data !== 'object') return;

      var evtName = data.event || '';
      var info = data.info;

      if (evtName === 'onReady' || (!readyReceived && evtName === 'initialDelivery')) {
        readyReceived = true;
        clearHandshakeTimers();
        postCmd({ event: 'command', func: 'addEventListener', args: ['onStateChange'] });
        postCmd({ event: 'command', func: 'addEventListener', args: ['onError'] });
        postCmd({ event: 'command', func: 'setPlaybackQuality', args: ['small'] });
        postCmd({ event: 'command', func: 'playVideo', args: [] });
      }

      if (evtName === 'onError' || (info && typeof info === 'object' && typeof info.errorCode === 'number' && info.errorCode > 0)) {
        if (!errorFired) {
          errorFired = true;
          clearEndTimer();
          clearPlayFallbackTimer();
          var errCode = evtName === 'onError' ? Number(info || 0) : Number(info.errorCode || 0);
          if (typeof activeOnError === 'function') {
            activeOnError(errCode);
          }
        }
        return;
      }

      var playerState = null;
      var currentTime = null;
      if (evtName === 'onStateChange' && typeof info === 'number') {
        playerState = info;
      } else if (info && typeof info === 'object') {
        if (typeof info.playerState === 'number') playerState = info.playerState;
        if (typeof info.currentTime === 'number') currentTime = info.currentTime;
      }

      if (playerState === 1) {
        clearPlayFallbackTimer();
        if (safeStart > 0 && !didInitialSeek && typeof currentTime === 'number' && currentTime < safeStart - 1.5) {
          didInitialSeek = true;
          postCmd({ event: 'command', func: 'seekTo', args: [safeStart, true] });
          return;
        }
        didInitialSeek = true;
        if (!hasStartedPlaying) {
          hasStartedPlaying = true;
          windowSpan.textContent = '♪ Clip: ' + fmtTs(safeStart) + ' – ' + fmtTs(endSec);
          if (typeof activeOnPlaying === 'function') {
            activeOnPlaying();
          }
        }
        scheduleEndTimer(currentTime);
      } else if (playerState === 0 && hasStartedPlaying) {
        finishClip();
        return;
      } else if (playerState === 2) {
        clearEndTimer();
      }

      if (hasStartedPlaying && typeof currentTime === 'number' && currentTime >= endSec - 0.15) {
        finishClip();
      }
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('message', handleMessage);
    }

    iframe.addEventListener('load', function () {
      if (!destroyed) {
        scheduleHandshakes();
      }
    });

    iframe.src = buildEmbedSrc(safeStart, endSec);
    container.appendChild(iframe);
    container.appendChild(footerBar);

    return {
      seekTo: function (nextStartSec, nextDurationSec) {
        if (destroyed) return;
        safeStart = Math.max(0, Math.min(3600, Math.floor(Number(nextStartSec) || 0)));
        if (nextDurationSec != null) {
          safeDur = Math.max(1, Math.min(60, Math.floor(Number(nextDurationSec) || safeDur)));
        }
        endSec = safeStart + safeDur;
        readyReceived = false;
        hasStartedPlaying = false;
        didInitialSeek = false;
        endedFired = false;
        errorFired = false;
        clearEndTimer();
        clearPlayFallbackTimer();
        clearHandshakeTimers();
        windowSpan.textContent = '⏳ Buffering clip: ' + fmtTs(safeStart) + ' – ' + fmtTs(endSec);
        openLink.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) + '&t=' + safeStart + 's';
        openLink.textContent = 'Open on YouTube at ' + fmtTs(safeStart) + ' ↗';
        // Reload embed URL with fresh start/end so YouTube's native end parameter never clips early
        iframe.src = buildEmbedSrc(safeStart, endSec);
      },
      pause: function () {
        if (destroyed) return;
        clearEndTimer();
        clearPlayFallbackTimer();
        hasStartedPlaying = false;
        endedFired = true;
        postCmd({ event: 'command', func: 'pauseVideo', args: [] });
      },
      loadVideo: function (nextVideoId, nextStartSec, nextDurationSec, nextCallbacks) {
        if (destroyed || !nextVideoId || !/^[A-Za-z0-9_-]{11}$/.test(String(nextVideoId))) return;
        videoId = String(nextVideoId);
        safeStart = Math.max(0, Math.min(3600, Math.floor(Number(nextStartSec) || 0)));
        if (nextDurationSec != null) {
          safeDur = Math.max(1, Math.min(60, Math.floor(Number(nextDurationSec) || safeDur)));
        }
        endSec = safeStart + safeDur;
        if (nextCallbacks && typeof nextCallbacks === 'object') {
          if (nextCallbacks.onPlaying !== undefined) activeOnPlaying = nextCallbacks.onPlaying;
          if (nextCallbacks.onEnded !== undefined) activeOnEnded = nextCallbacks.onEnded;
          if (nextCallbacks.onError !== undefined) activeOnError = nextCallbacks.onError;
        }
        hasStartedPlaying = false;
        didInitialSeek = false;
        endedFired = false;
        errorFired = false;
        clearEndTimer();
        clearPlayFallbackTimer();
        iframe.style.backgroundImage = 'url("https://i.ytimg.com/vi/' + encodeURIComponent(videoId) + '/hqdefault.jpg")';
        windowSpan.textContent = '⏳ Buffering clip: ' + fmtTs(safeStart) + ' – ' + fmtTs(endSec);
        openLink.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) + '&t=' + safeStart + 's';
        openLink.textContent = 'Open on YouTube at ' + fmtTs(safeStart) + ' ↗';
        if (readyReceived) {
          postCmd({
            event: 'command',
            func: 'loadVideoById',
            args: [{ videoId: videoId, startSeconds: safeStart, endSeconds: endSec, suggestedQuality: 'small' }]
          });
          postCmd({ event: 'command', func: 'playVideo', args: [] });
          playFallbackTimer = setTimeout(function () {
            if (destroyed || hasStartedPlaying || endedFired || errorFired) return;
            readyReceived = false;
            clearHandshakeTimers();
            iframe.src = buildEmbedSrc(safeStart, endSec);
          }, 2200);
        } else {
          clearHandshakeTimers();
          iframe.src = buildEmbedSrc(safeStart, endSec);
        }
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        clearEndTimer();
        clearPlayFallbackTimer();
        clearHandshakeTimers();
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('message', handleMessage);
        }
        container.innerHTML = '';
      }
    };
  };

  API.getGoogleDriveId = function (url) {
    if (!url) return null;
    var match = String(url).match(/(?:drive\.google\.com\/(?:file\/d\/|open\?id=)|docs\.google\.com\/file\/d\/)([\w-]{25,})/i);
    return match ? match[1] : null;
  };

  API.getGoogleDriveEmbedUrl = function (url) {
    var id = this.getGoogleDriveId(url);
    if (!id) return '';
    return 'https://drive.google.com/file/d/' + id + '/preview';
  };

  API.safeUrl = function (rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    var trimmed = rawUrl.trim();
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) return '';
    if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
      return trimmed;
    }
    try {
      var parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch (e) { /* invalid URL rejected */ }
    return '';
  };

  API.safeAvatarUrl = function (rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    var trimmed = rawUrl.trim();
    if (/^\/api\/users\/\d+\/avatar(\?v=\d+)?$/i.test(trimmed)) {
      return trimmed;
    }
    if (/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return trimmed;
    }
    return this.safeUrl(trimmed);
  };

  API.icon = function (name, size) {
    var iconSize = size !== undefined ? size : 20;
    var attrs = 'width="' + iconSize + '" height="' + iconSize + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: -0.18em; flex-shrink: 0;"';
    var icons = {
      calendar: '<svg ' + attrs + '><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
      pin: '<svg ' + attrs + '><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>',
      users: '<svg ' + attrs + '><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
      shield: '<svg ' + attrs + '><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
      bag: '<svg ' + attrs + '><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>',
      mail: '<svg ' + attrs + '><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>',
      chat: '<svg ' + attrs + '><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>'
    };
    return icons[name] || '';
  };
})();
