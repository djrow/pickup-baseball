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
 * @fileoverview Pickup Baseball Clubhouse — File Upload, GIF Picker, @Mention Autocomplete & Composer Events.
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
  var gifPickerTriggerEl = null;
  var showPeerBlockedFeedback = function (m) { return UI.showPeerBlockedFeedback(m); };
  var findChannelInStore = function (id) { return UI.findChannelInStore(id); };
  var isModeratorUser = function (u) { return UI.isModeratorUser(u); };
  var handlePeerActionError = function (e, m) { return UI.handlePeerActionError(e, m); };
  var renderMessageStream = function (o) { return UI.renderMessageStream(o); };
  var loadThreadReplies = function (id) { return UI.loadThreadReplies(id); };

  function handleFileUpload(file) {
    if (!file || !uiState.activeChannelId) return;
    var progWrap = el('ch-upload-progress');
    var progBar = el('ch-upload-progress-bar');
    var progText = el('ch-upload-status-text');
    var fileInput = el('ch-file-input');

    if (progWrap) progWrap.classList.remove('hidden');
    Store.uploadAttachment(uiState.activeChannelId, file, function (pct, statusMsg) {
      if (progBar) {
        progBar.style.width = pct + '%';
        progBar.setAttribute('aria-valuenow', String(Math.round(pct)));
      }
      if (progText) progText.textContent = statusMsg;
    }).then(function (att) {
      if (att && att.id) {
        return Store.sendMessage(uiState.activeChannelId, {
          content: '📎 Uploaded ' + file.name,
          attachmentIds: [att.id]
        });
      }
    }).then(function () {
      if (progWrap) progWrap.classList.add('hidden');
      if (fileInput) fileInput.value = '';
      renderMessageStream(null);
    }).catch(function (err) {
      if (fileInput) fileInput.value = '';
      if (progText) progText.textContent = 'Upload failed: ' + err.message;
    });
  }

  function loadGifPickerData() {
    var starterPromise;
    if (uiState.starterGifsLoaded) {
      starterPromise = Promise.resolve(uiState.starterGifs);
    } else {
      starterPromise = fetch('/gifs/catalog.json').then(function (r) {
        return r.ok ? r.json() : { gifs: [] };
      }).then(function (data) {
        uiState.starterGifs = Array.isArray(data && data.gifs) ? data.gifs : [];
        uiState.starterGifsLoaded = true;
        return uiState.starterGifs;
      }).catch(function () {
        uiState.starterGifsLoaded = true;
        return [];
      });
    }

    var drivePromise;
    if (!Store.state.user) {
      drivePromise = Promise.resolve([]);
    } else {
      drivePromise = Store.apiRequest('GET', '/api/gifs').then(function (res) {
        uiState.driveGifs = (res.ok && res.data && Array.isArray(res.data.gifs)) ? res.data.gifs : [];
        uiState.driveGifsLoaded = true;
        return uiState.driveGifs;
      }).catch(function () {
        return uiState.driveGifs || [];
      });
    }

    return Promise.all([starterPromise, drivePromise]).then(function () {
      renderGifGrid();
    });
  }

  function renderGifGrid() {
    var gridEl = el('ch-gif-grid');
    if (!gridEl) return;

    var tab = uiState.gifTab || 'all';
    var q = String(uiState.gifFilter || '').trim().toLowerCase();
    var combined = [];

    if (tab === 'all' || tab === 'drive') {
      for (var d = 0; d < uiState.driveGifs.length; d++) {
        combined.push(uiState.driveGifs[d]);
      }
    }
    if (tab === 'all' || tab === 'starter') {
      for (var s = 0; s < uiState.starterGifs.length; s++) {
        combined.push(uiState.starterGifs[s]);
      }
    }

    var filtered = [];
    for (var i = 0; i < combined.length; i++) {
      var item = combined[i];
      if (!q) {
        filtered.push(item);
      } else {
        var hay = (String(item.title || '') + ' ' + String(item.tags || '') + ' ' + String(item.added_by_name || '')).toLowerCase();
        if (hay.indexOf(q) !== -1) filtered.push(item);
      }
    }

    if (filtered.length === 0) {
      gridEl.innerHTML = '<div style="grid-column:1/-1;font-size:12px;color:var(--ch-text-muted);padding:10px 4px;">No matching GIFs. Paste an https:// GIF link above to save it to PBF Shared Drive!</div>';
      return;
    }

    var html = '';
    for (var j = 0; j < filtered.length; j++) {
      var g = filtered[j];
      var rawGifUrl = String(g.url || '').trim();
      var gifUrl = '';
      // eslint-disable-next-line no-control-regex
      if (/[\u0000-\u001f\u007f]/.test(rawGifUrl)) {
        gifUrl = '';
      } else if (rawGifUrl.charAt(0) === '/' && rawGifUrl.charAt(1) !== '/' && rawGifUrl.charAt(1) !== '\\') {
        gifUrl = rawGifUrl;
      } else if (/^https:\/\//i.test(rawGifUrl)) {
        gifUrl = rawGifUrl;
      }
      if (!gifUrl) continue;
      var isDrive = g.source === 'drive';
      var gifIdAttr = isDrive ? (' data-gif-drive-id="' + escapeHtml(g.id) + '"') : '';
      html += '<button type="button" class="ch-gif-card" data-gif-url="' + escapeHtml(gifUrl) + '" data-gif-title="' + escapeHtml(g.title || 'GIF') + '"' + gifIdAttr + '>';
      html += '<img src="' + escapeHtml(gifUrl) + '" alt="' + escapeHtml(g.title || 'GIF') + '" loading="lazy" />';
      html += '<span class="ch-gif-card-label">' + escapeHtml(g.title || 'GIF') + (isDrive ? ' ☁️' : '') + '</span>';
      html += '</button>';
    }
    gridEl.innerHTML = html;
  }

  function openGifPicker(triggerEl) {
    var picker = el('ch-gif-picker');
    if (!picker) return;
    gifPickerTriggerEl = triggerEl || el('btn-open-gif-picker') || document.activeElement;
    picker.classList.remove('hidden');
    loadGifPickerData();
    var searchEl = el('ch-gif-search-input');
    if (searchEl) searchEl.focus();
  }

  function closeGifPicker() {
    var picker = el('ch-gif-picker');
    if (picker) picker.classList.add('hidden');
    if (gifPickerTriggerEl && typeof gifPickerTriggerEl.focus === 'function') {
      try { gifPickerTriggerEl.focus(); } catch (e) { /* ignore */ }
    }
  }

  function sendGifToActiveChannel(gifUrl, gifTitle, driveGifId) {
    if (!uiState.activeChannelId || !gifUrl) return Promise.resolve();
    var cleanTitle = String(gifTitle || 'GIF').replace(/[[\]|]/g, ' ').trim().slice(0, 80) || 'GIF';
    var composerInput = el('ch-composer-input');
    var caption = composerInput ? composerInput.value.trim() : '';
    var token = '[[gif:' + gifUrl + '|' + cleanTitle + ']]';
    var content = caption ? (caption + '\n' + token) : token;
    if (composerInput) composerInput.value = '';

    return Store.sendMessage(uiState.activeChannelId, {
      content: content,
      message_type: 'gif'
    }).then(function () {
      closeGifPicker();
      renderMessageStream(null);
      if (typeof UI.refreshDmE2eeNotice === 'function') UI.refreshDmE2eeNotice(null);
      if (driveGifId) {
        Store.apiRequest('POST', '/api/gifs/' + encodeURIComponent(driveGifId) + '/use', {}).catch(function () {});
      }
    }).catch(function (err) {
      if (composerInput && caption) composerInput.value = caption;
      if (err && err.code === 'E2EE_IDENTITY_REQUIRED') {
        var vm = el('ch-vault-modal');
        if (vm) vm.classList.remove('hidden');
      } else if (err && err.code === 'PEER_BLOCKED') {
        closeGifPicker();
        showPeerBlockedFeedback(err.message);
      } else {
        var statusEl = el('ch-gif-import-status');
        if (statusEl) statusEl.textContent = '⚠️ ' + ((err && err.message) || 'Failed to send GIF.');
      }
    });
  }

  function handleImportGifUrl() {
    var urlInput = el('ch-gif-url-input');
    var titleInput = el('ch-gif-title-input');
    var statusEl = el('ch-gif-import-status');
    var submitBtn = el('btn-import-gif-url');
    if (!urlInput) return;

    var rawUrl = urlInput.value.trim();
    var rawTitle = titleInput ? titleInput.value.trim() : '';
    if (!rawUrl) return;

    var ch = uiState.activeChannel;
    var isPrivateChannel = Boolean(ch && (ch.channel_type === 'dm' || ch.channel_type === 'group_dm' || ch.is_private === 1));

    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) statusEl.textContent = 'Fetching & saving to PBF Shared Drive...';

    Store.apiRequest('POST', '/api/gifs/import-url', {
      url: rawUrl,
      title: rawTitle,
      is_public: !isPrivateChannel
    }).then(function (res) {
      if (!res.ok || !res.data || !res.data.gif) {
        var errMsg = (res.data && res.data.error) || '';
        if (!errMsg) {
          var statusPart = res.status ? ('HTTP ' + res.status) : 'network error';
          var rawStr = String(res.rawText || '');
          var titleMatch = rawStr.match(/<title[^>]*>([^<]+)<\/title>/i);
          var cleanedRaw = titleMatch
            ? titleMatch[1]
            : rawStr.replace(/<[^>]*>?/g, ' ').replace(/\s+/g, ' ').trim();
          var rawPart = cleanedRaw ? (' — ' + cleanedRaw.slice(0, 140)) : '';
          errMsg = 'Could not import GIF URL (' + statusPart + rawPart + ').';
        }
        throw new Error(errMsg);
      }
      var saved = res.data.gif;
      var exists = false;
      for (var i = 0; i < uiState.driveGifs.length; i++) {
        if (uiState.driveGifs[i].id === saved.id) {
          exists = true;
          break;
        }
      }
      if (!exists) {
        uiState.driveGifs.unshift(saved);
      }
      urlInput.value = '';
      if (titleInput) titleInput.value = '';
      if (statusEl) {
        statusEl.textContent = res.data.deduplicated
          ? '✓ Already cached in PBF Shared Drive — reused without duplicating!'
          : '✓ Saved once to PBF Shared Drive & posted!';
      }
      renderGifGrid();
      return sendGifToActiveChannel(saved.url, saved.title, null);
    }).catch(function (err) {
      if (statusEl) statusEl.textContent = '⚠️ ' + ((err && err.message) || 'Import failed.');
    }).then(function () {
      if (submitBtn) submitBtn.disabled = false;
    });
  }

  var mentionState = {
    inputEl: /** @type {HTMLTextAreaElement | HTMLInputElement | null} */ (null),
    token: /** @type {{ start: number, end: number, query: string } | null} */ (null),
    items: /** @type {Array<{ type: string, id: number, name: string, insertText: string, meta: string, avatarUrl: string }>} */ ([]),
    activeIdx: 0
  };
  var mentionGlobalBound = false;

  function getActiveMentionToken(inputEl) {
    if (!inputEl) return null;
    var val = String(inputEl.value || '');
    var caret = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : val.length;
    var prefix = val.slice(0, caret);
    var m = prefix.match(/(?:^|[\s([{"'])@([^\n@]{0,40})$/);
    if (!m) return null;
    var query = m[1];
    var atStart = caret - query.length - 1;
    return { start: atStart, end: caret, query: query };
  }

  function getMentionCandidates(query) {
    var q = String(query || '').trim().toLowerCase();
    var myId = Store.state && Store.state.user && Store.state.user.id ? Number(Store.state.user.id) : 0;
    var members = (Store.state && Array.isArray(Store.state.members) && Store.state.members.length > 0)
      ? Store.state.members
      : ((uiState.upcomingData && Array.isArray(uiState.upcomingData.attendees)) ? uiState.upcomingData.attendees : []);
    var ch = findChannelInStore(uiState.activeChannelId) || uiState.activeChannel;
    var isRestricted = Boolean(ch && (ch.channel_type === 'dm' || ch.channel_type === 'group_dm' || ch.is_private === 1 || ch.is_private === true || ch.min_role_read === 'invite'));
    /** @type {Record<string, boolean> | null} */
    var allowedSet = null;
    if (isRestricted && ch && Array.isArray(ch.member_ids) && ch.member_ids.length > 0) {
      allowedSet = Object.create(null);
      for (var cm = 0; cm < ch.member_ids.length; cm++) {
        allowedSet[String(Number(ch.member_ids[cm]))] = true;
      }
    }

    var matches = [];
    for (var i = 0; i < members.length; i++) {
      var m = members[i];
      if (!m) continue;
      var uid = Number(m.id || m.user_id || 0);
      if (!uid) continue;
      if (myId && uid === myId) continue;
      if (allowedSet && !allowedSet[String(uid)]) continue;
      if (Store.isPeerBlockedByMe && Store.isPeerBlockedByMe(uid)) continue;
      var name = String(m.name || '').trim();
      if (!name) continue;
      var lower = name.toLowerCase();
      var score = -1;
      if (!q || lower.indexOf(q) === 0) {
        score = 0;
      } else {
        var words = lower.split(/\s+/);
        for (var w = 0; w < words.length; w++) {
          if (words[w].indexOf(q) === 0) {
            score = 1;
            break;
          }
        }
        if (score === -1 && lower.indexOf(q) !== -1) {
          score = 2;
        }
      }
      if (score === -1) continue;
      var avatarUrl = (typeof UI.getAvatarUrlForUser === 'function')
        ? UI.getAvatarUrlForUser(uid, m.avatar_url || '')
        : '';
      matches.push({
        type: 'member',
        id: uid,
        name: name,
        insertText: name,
        meta: m.role === 'admin' ? 'Admin' : (m.role === 'organizer' ? 'Organizer' : 'Member'),
        avatarUrl: avatarUrl,
        score: score
      });
    }

    matches.sort(function (a, b) {
      if (a.score !== b.score) return a.score - b.score;
      return a.name.localeCompare(b.name);
    });

    var items = matches.slice(0, 8);
    var isDm = Boolean(ch && (ch.channel_type === 'dm' || ch.channel_type === 'group_dm'));
    var u = Store.state ? Store.state.user : null;
    var canEveryone = Boolean(u && (isModeratorUser(u) || u.role === 'organizer' || u.isOrganizer));
    if (!isDm && canEveryone) {
      var broadcastKeywords = !q ? ['channel'] : ['channel', 'everyone', 'here'];
      for (var bk = 0; bk < broadcastKeywords.length; bk++) {
        var kw = broadcastKeywords[bk];
        if (!q || kw.indexOf(q) === 0) {
          items.push({
            type: 'everyone',
            id: 0,
            name: kw,
            insertText: kw,
            meta: 'Alert everyone in this channel',
            avatarUrl: '',
            score: 3
          });
        }
      }
    }
    return items;
  }

  function closeMentionMenu() {
    mentionState.inputEl = null;
    mentionState.token = null;
    mentionState.items = [];
    mentionState.activeIdx = 0;
    var menuEl = el('ch-mention-menu');
    if (menuEl) {
      menuEl.classList.add('hidden');
      menuEl.innerHTML = '';
    }
  }

  function applyMentionCandidate(idx) {
    var inputEl = mentionState.inputEl;
    var token = mentionState.token;
    var item = mentionState.items[idx];
    if (!inputEl || !token || !item) return;

    var val = String(inputEl.value || '');
    var inserted = '@' + item.insertText + ' ';
    var nextVal = val.slice(0, token.start) + inserted + val.slice(token.end);
    inputEl.value = nextVal;
    var nextCaret = token.start + inserted.length;
    closeMentionMenu();
    try { inputEl.focus(); } catch (e) { /* ignore */ }
    if (typeof inputEl.setSelectionRange === 'function') {
      try { inputEl.setSelectionRange(nextCaret, nextCaret); } catch (e) { /* ignore */ }
    }
  }

  function positionMentionMenu(menuEl, inputEl) {
    if (!menuEl || !inputEl || typeof inputEl.getBoundingClientRect !== 'function') return;
    var rect = inputEl.getBoundingClientRect();
    var vv = (typeof window !== 'undefined' && window.visualViewport) ? window.visualViewport : null;
    var vw = vv ? vv.width : ((typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 1024);
    var vh = vv ? vv.height : ((typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 768);
    var offsetLeft = vv ? vv.offsetLeft : 0;
    var offsetTop = vv ? vv.offsetTop : 0;
    var menuW = Math.min(300, Math.max(220, rect.width));
    menuEl.style.width = Math.round(menuW) + 'px';
    var menuH = menuEl.offsetHeight || 180;
    var left = Math.max(offsetLeft + 8, Math.min(rect.left, offsetLeft + vw - menuW - 8));
    var top = (rect.top - offsetTop >= menuH + 16)
      ? (rect.top - menuH - 6)
      : Math.min(rect.bottom + 6, offsetTop + vh - menuH - 8);
    menuEl.style.left = Math.round(left) + 'px';
    menuEl.style.top = Math.round(Math.max(offsetTop + 8, top)) + 'px';
  }

  function renderMentionMenu() {
    var menuEl = ensureMentionMenu(mentionState.inputEl);
    if (!menuEl || !mentionState.inputEl || mentionState.items.length === 0) {
      closeMentionMenu();
      return;
    }
    var html = '';
    for (var i = 0; i < mentionState.items.length; i++) {
      var item = mentionState.items[i];
      var isActive = i === mentionState.activeIdx;
      var avatarText = item.type === 'everyone' ? '📣' : item.name.charAt(0).toUpperCase();
      var avatarHtml = (item.type !== 'everyone' && item.avatarUrl && typeof UI.renderAvatarContentHtml === 'function')
        ? UI.renderAvatarContentHtml(item.avatarUrl, item.name, avatarText)
        : escapeHtml(avatarText);
      html += '<button type="button" class="ch-mention-item' + (isActive ? ' active' : '') + '" role="option" aria-selected="' + (isActive ? 'true' : 'false') + '" data-mention-idx="' + i + '">';
      html += '<span class="ch-mention-avatar">' + avatarHtml + '</span>';
      html += '<span class="ch-mention-name">@' + escapeHtml(item.name) + '</span>';
      html += '<span class="ch-mention-meta">' + escapeHtml(item.meta) + '</span>';
      html += '</button>';
    }
    menuEl.innerHTML = html;
    menuEl.classList.remove('hidden');
    positionMentionMenu(menuEl, mentionState.inputEl);
    var activeBtn = menuEl.querySelector('.ch-mention-item.active');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      try { activeBtn.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
    }
  }

  function ensureMentionMenu(inputEl) {
    if (typeof document === 'undefined' || !document.body) return null;
    var dialogHost = (inputEl && typeof inputEl.closest === 'function') ? inputEl.closest('.pbf-dialog-backdrop') : null;
    var targetParent = dialogHost || document.body;
    var existing = document.getElementById('ch-mention-menu');
    if (existing) {
      if (existing.parentNode !== targetParent) {
        targetParent.appendChild(existing);
      }
      return existing;
    }

    var menu = document.createElement('div');
    menu.id = 'ch-mention-menu';
    menu.className = 'ch-mention-menu hidden';
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-label', 'Mention a member');
    targetParent.appendChild(menu);

    menu.addEventListener('mousedown', function (ev) {
      ev.preventDefault();
    });
    menu.addEventListener('click', function (ev) {
      var targetEl = /** @type {Element | null} */ (ev.target);
      var btn = targetEl && typeof targetEl.closest === 'function' ? targetEl.closest('[data-mention-idx]') : null;
      if (!btn || !menu.contains(btn)) return;
      applyMentionCandidate(Number(btn.getAttribute('data-mention-idx')));
    });

    if (!mentionGlobalBound) {
      mentionGlobalBound = true;
      document.addEventListener('click', function (ev) {
        if (!mentionState.inputEl) return;
        var mNode = el('ch-mention-menu');
        var tNode = /** @type {Node | null} */ (ev.target);
        var tEl = /** @type {Element | null} */ (ev.target);
        if (mNode && tNode && mNode.contains(tNode)) return;
        if (tNode === mentionState.inputEl) return;
        if (tEl && typeof tEl.closest === 'function' && tEl.closest('#btn-mention-member')) return;
        closeMentionMenu();
      });
      if (typeof window !== 'undefined') {
        window.addEventListener('resize', function () {
          if (mentionState.inputEl) closeMentionMenu();
        });
      }
    }

    return menu;
  }

  function updateMentionForInput(inputEl) {
    if (!inputEl || !Store.state || !Store.state.user) {
      closeMentionMenu();
      return;
    }
    var token = getActiveMentionToken(inputEl);
    if (!token) {
      closeMentionMenu();
      return;
    }
    var items = getMentionCandidates(token.query);
    if (items.length === 0) {
      closeMentionMenu();
      return;
    }
    mentionState.inputEl = inputEl;
    mentionState.token = token;
    mentionState.items = items;
    if (mentionState.activeIdx >= items.length) {
      mentionState.activeIdx = 0;
    }
    renderMentionMenu();
  }

  function attachMentionAutocomplete(inputEl) {
    if (!inputEl || inputEl._mentionAutocompleteBound) return;
    inputEl._mentionAutocompleteBound = true;

    inputEl.addEventListener('input', function () {
      updateMentionForInput(inputEl);
    });
    inputEl.addEventListener('click', function () {
      updateMentionForInput(inputEl);
    });
    inputEl.addEventListener('keyup', function (ev) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === 'Tab' || ev.key === 'Escape') {
        return;
      }
      updateMentionForInput(inputEl);
    });
    inputEl.addEventListener('keydown', function (ev) {
      if (!mentionState.inputEl || mentionState.inputEl !== inputEl || mentionState.items.length === 0) {
        return;
      }
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        mentionState.activeIdx = (mentionState.activeIdx + 1) % mentionState.items.length;
        renderMentionMenu();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        mentionState.activeIdx = (mentionState.activeIdx - 1 + mentionState.items.length) % mentionState.items.length;
        renderMentionMenu();
      } else if (ev.key === 'Enter' || ev.key === 'Tab') {
        ev.preventDefault();
        if (typeof ev.stopImmediatePropagation === 'function') {
          ev.stopImmediatePropagation();
        }
        applyMentionCandidate(mentionState.activeIdx);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        closeMentionMenu();
      }
    });
  }

  function initMessagesDomEvents() {
    var RtcEngine = root.ClubhouseRTC;
    var composerForm = el('ch-composer-form');
    var composerInput = el('ch-composer-input');
    var fileBtn = el('btn-attach-file');
    var fileInput = el('ch-file-input');
    var searchInput = el('ch-message-search');
    var gifOpenBtn = el('btn-open-gif-picker');
    var gifCloseBtn = el('btn-close-gif-picker');
    var gifPicker = el('ch-gif-picker');
    var gifSearchInput = el('ch-gif-search-input');
    var gifTabsWrap = el('ch-gif-tabs');
    var gifImportForm = el('ch-gif-import-form');
    var gifGrid = el('ch-gif-grid');
    var mentionBtn = el('btn-mention-member');

    if (mentionBtn && composerInput) {
      mentionBtn.addEventListener('click', function () {
        var val = String(composerInput.value || '');
        var pos = typeof composerInput.selectionStart === 'number' ? composerInput.selectionStart : val.length;
        var before = val.slice(0, pos);
        var needSpace = before.length > 0 && !/[\s([{"'@]$/.test(before);
        var insert = needSpace ? ' @' : '@';
        composerInput.value = before + insert + val.slice(pos);
        var nextPos = before.length + insert.length;
        try { composerInput.focus(); } catch (e) { /* ignore */ }
        if (typeof composerInput.setSelectionRange === 'function') {
          try { composerInput.setSelectionRange(nextPos, nextPos); } catch (e) { /* ignore */ }
        }
        updateMentionForInput(composerInput);
      });
    }

    if (gifOpenBtn && gifPicker) {
      gifOpenBtn.addEventListener('click', function () {
        if (gifPicker.classList.contains('hidden')) {
          openGifPicker(gifOpenBtn);
        } else {
          closeGifPicker();
        }
      });
    }
    if (gifCloseBtn) {
      gifCloseBtn.addEventListener('click', function () {
        closeGifPicker();
      });
    }
    if (gifSearchInput) {
      gifSearchInput.addEventListener('input', function () {
        uiState.gifFilter = gifSearchInput.value || '';
        renderGifGrid();
      });
    }
    if (gifTabsWrap) {
      gifTabsWrap.addEventListener('click', function (ev) {
        var btn = ev.target && /** @type {Element} */ (ev.target).closest ? /** @type {Element} */ (ev.target).closest('[data-gif-tab]') : null;
        if (!btn) return;
        uiState.gifTab = btn.getAttribute('data-gif-tab') || 'all';
        var allTabs = gifTabsWrap.querySelectorAll('.ch-gif-tab');
        for (var t = 0; t < allTabs.length; t++) {
          var isCur = (allTabs[t] === btn);
          allTabs[t].classList.toggle('active', isCur);
          allTabs[t].setAttribute('aria-selected', isCur ? 'true' : 'false');
          allTabs[t].setAttribute('tabindex', isCur ? '0' : '-1');
        }
        renderGifGrid();
      });

      gifTabsWrap.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          var allTabs = Array.from(gifTabsWrap.querySelectorAll('button[role="tab"]'));
          if (allTabs.length === 0) return;
          var curIdx = -1;
          for (var t = 0; t < allTabs.length; t++) {
            if (allTabs[t] === document.activeElement) {
              curIdx = t;
              break;
            }
          }
          if (curIdx === -1) return;
          ev.preventDefault();
          var isRtl = (typeof document !== 'undefined' && document.documentElement && document.documentElement.dir === 'rtl');
          var forward = (ev.key === 'ArrowRight' && !isRtl) || (ev.key === 'ArrowLeft' && isRtl);
          var nextIdx = forward ? (curIdx + 1) % allTabs.length : (curIdx - 1 + allTabs.length) % allTabs.length;
          var nextBtn = /** @type {HTMLElement} */ (allTabs[nextIdx]);
          uiState.gifTab = nextBtn.getAttribute('data-gif-tab') || 'all';
          for (var j = 0; j < allTabs.length; j++) {
            var active = (allTabs[j] === nextBtn);
            allTabs[j].classList.toggle('active', active);
            allTabs[j].setAttribute('aria-selected', active ? 'true' : 'false');
            allTabs[j].setAttribute('tabindex', active ? '0' : '-1');
          }
          nextBtn.focus();
          renderGifGrid();
        }
      });
    }
    if (gifImportForm) {
      gifImportForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        handleImportGifUrl();
      });
    }
    if (gifGrid) {
      gifGrid.addEventListener('click', function (ev) {
        var card = ev.target && /** @type {Element} */ (ev.target).closest ? /** @type {Element} */ (ev.target).closest('.ch-gif-card') : null;
        if (!card) return;
        var gUrl = card.getAttribute('data-gif-url');
        var gTitle = card.getAttribute('data-gif-title') || 'GIF';
        var gDriveId = card.getAttribute('data-gif-drive-id') || null;
        sendGifToActiveChannel(gUrl, gTitle, gDriveId);
      });
    }

    if (composerForm && composerInput) {
      attachMentionAutocomplete(composerInput);
      composerInput.addEventListener('keydown', function (ev) {
        if (typeof Store.markChatActivity === 'function') {
          Store.markChatActivity();
        }
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          composerForm.dispatchEvent(new Event('submit', { cancelable: true }));
        } else if (RtcEngine && uiState.activeChannelId && Store.state.user) {
          RtcEngine.broadcastTypingIndicator(uiState.activeChannelId, Store.state.user.name);
        }
      });

      composerForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        closeMentionMenu();
        var text = composerInput.value.trim();
        if (!text && uiState.pendingAttachmentIds.length === 0) return;
        if (!uiState.activeChannelId) return;

        var attIds = uiState.pendingAttachmentIds.slice();
        composerInput.value = '';
        uiState.pendingAttachmentIds = [];

        Store.sendMessage(uiState.activeChannelId, {
          content: text || '📎 Shared attachment',
          attachmentIds: attIds
        }).then(function () {
          renderMessageStream(null);
          if (typeof UI.refreshDmE2eeNotice === 'function') UI.refreshDmE2eeNotice(null);
        }).catch(function (err) {
          composerInput.value = text;
          uiState.pendingAttachmentIds = attIds;
          if (typeof UI.refreshDmE2eeNotice === 'function') UI.refreshDmE2eeNotice(null);
          if (err && err.code === 'E2EE_IDENTITY_REQUIRED') {
            var vm = el('ch-vault-modal');
            if (vm) vm.classList.remove('hidden');
          } else if (err && err.code === 'PEER_BLOCKED') {
            showPeerBlockedFeedback(err.message);
          } else if (err && err.message) {
            var typingEl = el('ch-typing-indicator');
            if (typingEl) typingEl.textContent = '⚠️ ' + err.message;
          }
        });
      });
    }

    if (fileBtn && fileInput) {
      fileBtn.addEventListener('click', function () {
        fileInput.click();
      });
      fileInput.addEventListener('change', function () {
        if (!fileInput.files || !fileInput.files[0]) return;
        handleFileUpload(fileInput.files[0]);
      });
    }

    var dropZone = el('ch-drop-zone');
    if (dropZone) {
      dropZone.addEventListener('dragover', function (ev) {
        ev.preventDefault();
        dropZone.classList.add('drag-over');
      });
      dropZone.addEventListener('dragleave', function () {
        dropZone.classList.remove('drag-over');
      });
      dropZone.addEventListener('drop', function (ev) {
        ev.preventDefault();
        dropZone.classList.remove('drag-over');
        if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0]) {
          handleFileUpload(ev.dataTransfer.files[0]);
        }
      });
    }

    // Close thread button (#btn-close-thread)
    var closeThreadBtn = el('btn-close-thread');
    if (closeThreadBtn) {
      closeThreadBtn.addEventListener('click', function () {
        uiState.activeThreadRoot = null;
        UI.switchContextTab('sunday');
      });
    }

    if (searchInput) {
      searchInput.addEventListener('input', function () {
        uiState.searchQuery = this.value;
        renderMessageStream(null);
      });
    }

    // Thread reply form
    var threadForm = el('ch-thread-form');
    var threadInput = el('ch-thread-input');
    if (threadForm && threadInput) {
      attachMentionAutocomplete(threadInput);
      threadForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        closeMentionMenu();
        var text = threadInput.value.trim();
        if (!text || !uiState.activeThreadRoot || !uiState.activeChannelId) return;
        threadInput.value = '';
        Store.sendMessage(uiState.activeChannelId, {
          content: text,
          parentMessageId: uiState.activeThreadRoot.id
        }).then(function () {
          loadThreadReplies(uiState.activeThreadRoot.id);
          Store.fetchChannelMessages(uiState.activeChannelId);
        }).catch(function (err) {
          threadInput.value = text;
          handlePeerActionError(err, 'Failed to send reply.');
        });
      });
    }
  }


  UI.handleFileUpload = handleFileUpload;
  UI.openGifPicker = openGifPicker;
  UI.closeGifPicker = closeGifPicker;
  UI.attachMentionAutocomplete = attachMentionAutocomplete;
  UI.closeMentionMenu = closeMentionMenu;
  UI.initMessagesDomEvents = initMessagesDomEvents;
})();
