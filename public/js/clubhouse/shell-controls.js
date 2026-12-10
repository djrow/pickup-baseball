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
 * @fileoverview Pickup Baseball Clubhouse — Theme Picker, Quick Nav, Push Settings & Layout DOM Events.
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
  var renderUserBar = function () { return UI.renderUserBar(); };
  var handleClubhouseOptToggle = function (n, b) { return UI.handleClubhouseOptToggle(n, b); };
  var canCreateBoards = function (u) { return UI.canCreateBoards(u); };
  var renderBoardInviteMembersList = function (m) { return UI.renderBoardInviteMembersList(m); };
  var openThemeModal = function (t) { return UI.openThemeModal(t); };
  var closeThemeModal = function () { return UI.closeThemeModal(); };
  var closeBoardModal = function () { return UI.closeBoardModal(); };
  var closeReasonModal = function () { return UI.closeReasonModal(); };
  var closeMobileDrawers = function () { return UI.closeMobileDrawers(); };
  var openMobileSidebar = function (t) { return UI.openMobileSidebar(t); };
  var openMobileContext = function (t) { return UI.openMobileContext(t); };
  var switchContextTab = function (n, f) { return UI.switchContextTab(n, f); };
  var openBoardModal = function (c, t) { return UI.openBoardModal(c, t); };
  var renderChannelSidebar = function () { return UI.renderChannelSidebar(); };
  var selectTextChannel = function (id) { return UI.selectTextChannel(id); };
  var isNarrowViewport = function (w) { return UI.isNarrowViewport(w); };

  function clearSignedOutUi() {
    uiState.activeChannelId = null;
    uiState.activeChannel = null;
    uiState.activeThreadRoot = null;
    uiState.revealedMutedMsgIds = {};
    uiState.revealedBlockedMsgIds = {};
    if (typeof UI.closeReactionDrawer === 'function') UI.closeReactionDrawer(false);
    if (typeof UI.closeMentionMenu === 'function') UI.closeMentionMenu();
    var titleEl = el('ch-active-channel-name');
    var topicEl = el('ch-active-channel-topic');
    var e2eeBadge = el('ch-active-e2ee-badge');
    var dmBanner = el('ch-dm-e2ee-banner');
    var verifyBtn = el('btn-dm-verify-key');
    var threadPane = el('ch-thread-pane');
    if (titleEl) titleEl.textContent = '#clubhouse';
    if (topicEl) topicEl.textContent = 'Sign in to view channels and direct messages.';
    if (e2eeBadge) e2eeBadge.style.display = 'none';
    if (dmBanner) dmBanner.classList.add('hidden');
    if (verifyBtn) verifyBtn.classList.add('hidden');
    if (threadPane) threadPane.style.display = 'none';
    renderUserBar();
    renderChannelSidebar();
    if (typeof UI.renderMessageStream === 'function') UI.renderMessageStream();
    if (typeof UI.renderMembersDirectory === 'function') UI.renderMembersDirectory();
  }

  function initClubhouseTheme() {
    if (typeof document === 'undefined') return;
    var api = typeof window !== 'undefined' ? window.API : null;
    if (!api || typeof api.populateThemePicker !== 'function') return;

    var themeModal = el('ch-theme-modal');
    var pickerBody = el('ch-theme-picker-body');
    var summaryEl = el('ch-theme-summary');
    var userBtn = el('btn-user-theme');
    var closeBtn = el('btn-close-theme-modal');
    var doneBtn = el('btn-done-theme-modal');

    function findThemeMeta(themeId) {
      var list = api.COLOR_THEMES || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].id === themeId) return list[i];
      }
      return list[0] || { id: 'bay-area', name: 'Bay Area', market: 'Giants & A\'s', primaryColor: '#FD5A1E', secondaryColor: '#003831' };
    }

    function formatModeLabel(mode, effective) {
      if (mode === 'system') {
        return 'System (' + (effective === 'dark' ? 'Dark' : 'Light') + ')';
      }
      return effective === 'dark' ? 'Dark Mode' : 'Light Mode';
    }

    function updateThemeUi() {
      var mode = typeof api.getThemeMode === 'function' ? api.getThemeMode() : 'system';
      var effective = typeof api.getEffectiveTheme === 'function' ? api.getEffectiveTheme() : 'light';
      var colorId = typeof api.getColorTheme === 'function' ? api.getColorTheme() : 'bay-area';
      var meta = findThemeMeta(colorId);
      var modeText = formatModeLabel(mode, effective);

      if (pickerBody && uiState.pickerInitialized && typeof api.updateThemePickersUi === 'function') {
        api.updateThemePickersUi(pickerBody);
      }

      if (summaryEl) {
        summaryEl.innerHTML = '';
        var swatches = document.createElement('div');
        swatches.className = 'ch-theme-summary-swatches';
        var s1 = document.createElement('span');
        s1.className = 'swatch-preview';
        s1.style.backgroundColor = meta.primaryColor || '#FD5A1E';
        var s2 = document.createElement('span');
        s2.className = 'swatch-preview';
        s2.style.backgroundColor = meta.secondaryColor || '#003831';
        swatches.appendChild(s1);
        swatches.appendChild(s2);

        var metaWrap = document.createElement('div');
        metaWrap.className = 'ch-theme-summary-meta';
        var titleEl = document.createElement('div');
        titleEl.className = 'ch-theme-summary-title';
        titleEl.textContent = (meta.name || 'Bay Area') + ' — ' + (meta.market || '');
        var subEl = document.createElement('div');
        subEl.className = 'ch-theme-summary-sub';
        subEl.textContent = 'Active: ' + modeText + ' • Synced across site';
        metaWrap.appendChild(titleEl);
        metaWrap.appendChild(subEl);

        summaryEl.appendChild(swatches);
        summaryEl.appendChild(metaWrap);
      }

      if (userBtn) {
        userBtn.innerHTML = '';
        var btnSwatches = document.createElement('span');
        btnSwatches.className = 'ch-theme-swatches';
        var b1 = document.createElement('span');
        b1.className = 'ch-theme-swatch';
        b1.style.backgroundColor = meta.primaryColor || '#FD5A1E';
        var b2 = document.createElement('span');
        b2.className = 'ch-theme-swatch';
        b2.style.backgroundColor = meta.secondaryColor || '#003831';
        btnSwatches.appendChild(b1);
        btnSwatches.appendChild(b2);

        var lbl = document.createElement('span');
        lbl.className = 'ch-theme-btn-label';
        lbl.textContent = 'Theme';

        userBtn.appendChild(btnSwatches);
        userBtn.appendChild(lbl);
        userBtn.title = 'Theme: ' + (meta.name || 'Bay Area') + ' (' + modeText + ')';
      }
    }

    UI.updateThemeUi = updateThemeUi;

    if (userBtn) userBtn.addEventListener('click', function () { openThemeModal(userBtn); });
    if (closeBtn) closeBtn.addEventListener('click', closeThemeModal);
    if (doneBtn) doneBtn.addEventListener('click', closeThemeModal);
    if (themeModal) {
      themeModal.addEventListener('click', function (ev) {
        if (ev.target === themeModal) closeThemeModal();
      });
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pickup:themechange', updateThemeUi);
    }

    updateThemeUi();
  }

  function initQuickSiteNav() {
    if (typeof document === 'undefined') return;
    var quickActions = document.querySelector('.ch-user-quick-actions');
    if (!quickActions || el('ch-quick-nav-wrap')) return;

    var wrap = document.createElement('div');
    wrap.id = 'ch-quick-nav-wrap';
    wrap.className = 'ch-quick-nav-wrap';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-ch-quick-nav';
    btn.className = 'ch-user-quick-btn';
    btn.style.width = '100%';
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.textContent = '🧭 More Pages ▾';

    var menu = document.createElement('div');
    menu.id = 'ch-quick-nav-menu';
    menu.className = 'ch-quick-nav-menu';
    menu.setAttribute('role', 'menu');

    var links = [
      { href: '/index.html', label: '📅 Game Calendar' },
      { href: '/gallery.html', label: '📸 Photo & Video Gallery' },
      { href: '/archive.html', label: '🏆 Season Archive' },
      { href: '/profile.html', label: '👤 Player Profile' },
      { href: '/admin.html', label: '⚙️ Organizer Admin', adminOnly: true }
    ];

    for (var i = 0; i < links.length; i++) {
      var item = links[i];
      var a = document.createElement('a');
      a.href = item.href;
      a.className = 'ch-quick-nav-item';
      a.setAttribute('role', 'menuitem');
      if (item.adminOnly) a.setAttribute('data-admin-only', 'true');
      a.textContent = item.label;
      menu.appendChild(a);
    }

    function updateVisibility() {
      var u = Store && Store.state ? Store.state.user : null;
      var showAdmin = Boolean(u && (u.role === 'admin' || u.role === 'organizer' || u.isAdmin));
      var adminEls = menu.querySelectorAll('[data-admin-only="true"]');
      for (var k = 0; k < adminEls.length; k++) {
        /** @type {HTMLElement} */ (adminEls[k]).style.display = showAdmin ? '' : 'none';
      }
    }

    function setOpen(open) {
      if (open) updateVisibility();
      menu.classList.toggle('is-open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      setOpen(!menu.classList.contains('is-open'));
    });

    document.addEventListener('click', function (e) {
      if (!wrap.contains(/** @type {Node} */ (e.target))) setOpen(false);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu.classList.contains('is-open')) {
        setOpen(false);
        btn.focus();
      }
    });

    wrap.appendChild(menu);
    wrap.appendChild(btn);
    quickActions.appendChild(wrap);
  }

  var pushSettingsInitialized = false;

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var rawData = window.atob(base64);
    var outputArray = new Uint8Array(rawData.length);
    for (var i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  function initClubhousePushSettings() {
    if (pushSettingsInitialized || typeof document === 'undefined') return;
    var statusEl = el('ch-push-status');
    var toggleBtn = el('btn-ch-toggle-push');
    var prefsBox = el('ch-push-prefs');
    var PUSH_BOOLS = {
      notify_rainouts: 'ch-push-rainouts', notify_reminders: 'ch-push-reminders',
      notify_announcements: 'ch-push-announcements', notify_mentions: 'ch-push-mentions',
      notify_everyone: 'ch-push-everyone', notify_dms: 'ch-push-dms',
      notify_replies: 'ch-push-replies', notify_reactions: 'ch-push-reactions',
      notify_moderation: 'ch-push-moderation', hide_previews: 'ch-push-hide-previews',
      quiet_enabled: 'ch-push-quiet'
    };
    var quietStart = el('ch-push-quiet-start');
    var quietEnd = el('ch-push-quiet-end');
    var pushInputs = [quietStart, quietEnd];
    Object.keys(PUSH_BOOLS).forEach(function (k) { pushInputs.push(el(PUSH_BOOLS[k])); });
    if (!statusEl || !toggleBtn || !prefsBox) return;
    pushSettingsInitialized = true;

    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      statusEl.textContent = 'Push not supported in this browser.';
      return;
    }

    var vapidPublicKey = null;
    var isSubscribed = false;

    function syncPushUi() {
      toggleBtn.disabled = !vapidPublicKey;
      toggleBtn.textContent = isSubscribed ? 'Disable' : 'Enable';
      prefsBox.classList.toggle('hidden', !isSubscribed);
      if (!vapidPublicKey) {
        statusEl.textContent = 'Push not configured on server.';
      } else {
        statusEl.textContent = isSubscribed ? 'Enabled on this browser.' : 'Get instant rainout & game alerts.';
      }
    }

    function readPrefPayload() {
      var out = {};
      Object.keys(PUSH_BOOLS).forEach(function (k) {
        var cb = el(PUSH_BOOLS[k]);
        out[k] = cb ? cb.checked : false;
      });
      out.quiet_start = quietStart && quietStart.value ? quietStart.value : '22:00';
      out.quiet_end = quietEnd && quietEnd.value ? quietEnd.value : '07:00';
      try { out.quiet_tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { out.quiet_tz = 'UTC'; }
      return out;
    }
    Promise.all([
      fetch('/api/push/vapid-public-key', { credentials: 'same-origin' }).then(function (r) { return r.json(); }),
      fetch('/api/push/preferences', { credentials: 'same-origin' }).then(function (r) { return r.json(); })
    ]).then(function (results) {
      var keyRes = results[0] || {};
      var prefRes = results[1] || {};
      vapidPublicKey = keyRes.enabled ? keyRes.publicKey : null;
      isSubscribed = Boolean(prefRes.subscribed);
      Object.keys(PUSH_BOOLS).forEach(function (k) {
        var cb = el(PUSH_BOOLS[k]);
        if (cb && typeof prefRes[k] === 'boolean') cb.checked = prefRes[k];
      });
      if (quietStart && prefRes.quiet_start) quietStart.value = prefRes.quiet_start;
      if (quietEnd && prefRes.quiet_end) quietEnd.value = prefRes.quiet_end;
      syncPushUi();
    }).catch(function () {
      statusEl.textContent = 'Unable to load push settings.';
    });

    toggleBtn.addEventListener('click', function () {
      if (!vapidPublicKey) return;
      toggleBtn.disabled = true;
      navigator.serviceWorker.ready.then(function (reg) {
        if (isSubscribed) {
          return reg.pushManager.getSubscription().then(function (sub) {
            var endpoint = sub ? sub.endpoint : '';
            var unsubPromise = sub ? sub.unsubscribe() : Promise.resolve(true);
            return unsubPromise.then(function () {
              return fetch('/api/push/subscribe', {
                method: 'DELETE',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ endpoint: endpoint })
              });
            });
          }).then(function () {
            isSubscribed = false;
            syncPushUi();
          });
        }
        return Notification.requestPermission().then(function (perm) {
          if (perm !== 'granted') {
            statusEl.textContent = 'Notification permission denied.';
            syncPushUi();
            return;
          }
          return reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidPublicKey)
          }).then(function (sub) {
            var subJson = sub.toJSON();
            var payload = Object.assign({
              endpoint: subJson.endpoint,
              keys: subJson.keys
            }, readPrefPayload());
            return fetch('/api/push/subscribe', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
          }).then(function (r) {
            if (r && r.ok) isSubscribed = true;
            syncPushUi();
          });
        });
      }).catch(function () {
        statusEl.textContent = 'Failed to update push subscription.';
        syncPushUi();
      });
    });

    pushInputs.forEach(function (cb) {
      if (!cb) return;
      cb.addEventListener('change', function () {
        if (!isSubscribed) return;
        fetch('/api/push/preferences', {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(readPrefPayload())
        }).catch(function () {});
      });
    });
  }

  function initLayoutDomEvents() {
    // Expandable Settings card & Leave/Join Clubhouse toggle in left sidebar footer
    var settingsBtn = el('btn-user-settings');
    var settingsCard = el('ch-user-settings-card');
    if (settingsBtn && settingsCard) {
      settingsBtn.addEventListener('click', function () {
        var isHidden = settingsCard.classList.toggle('hidden');
        var isOpen = !isHidden;
        settingsBtn.classList.toggle('is-open', isOpen);
        settingsBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
    }
    var optToggleBtn = el('btn-clubhouse-opt-toggle');
    if (optToggleBtn) {
      optToggleBtn.addEventListener('click', function () {
        var u = Store && Store.state ? Store.state.user : null;
        if (!u) return;
        var isOptedIn = Boolean(u.clubhouseOptedIn || u.clubhouse_opted_in === 1);
        handleClubhouseOptToggle(!isOptedIn, optToggleBtn);
      });
    }

    // Create / edit message boards (#btn-new-channel, #ch-board-modal)
    var newChanBtn = el('btn-new-channel');
    if (newChanBtn) {
      newChanBtn.addEventListener('click', function () {
        if (!canCreateBoards(null)) return;
        openBoardModal(null, newChanBtn);
      });
    }

    var boardForm = el('ch-board-form');
    var closeBoardBtn = el('btn-close-board-modal');
    var cancelBoardBtn = el('btn-cancel-board-modal');
    var deleteBoardBtn = el('btn-delete-board');
    var boardPrivCb = el('board-private-checkbox');
    var boardTypeSel = el('board-type-select');
    if (closeBoardBtn) closeBoardBtn.addEventListener('click', closeBoardModal);
    if (cancelBoardBtn) cancelBoardBtn.addEventListener('click', closeBoardModal);
    if (boardPrivCb) {
      boardPrivCb.addEventListener('change', function () {
        var checkedIds = [];
        var cbs = document.querySelectorAll('.board-invite-member-cb:checked');
        for (var i = 0; i < cbs.length; i++) checkedIds.push(Number(/** @type {HTMLInputElement} */ (cbs[i]).value));
        renderBoardInviteMembersList(checkedIds);
      });
    }
    if (boardTypeSel) {
      boardTypeSel.addEventListener('change', function () {
        var checkedIds = [];
        var cbs = document.querySelectorAll('.board-invite-member-cb:checked');
        for (var i = 0; i < cbs.length; i++) checkedIds.push(Number(/** @type {HTMLInputElement} */ (cbs[i]).value));
        renderBoardInviteMembersList(checkedIds);
      });
    }
    if (boardForm) {
      boardForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var editId = Number((el('board-edit-id') && el('board-edit-id').value) || 0);
        var nameVal = (el('board-name-input') && el('board-name-input').value || '').trim();
        var catVal = (el('board-category-input') && el('board-category-input').value || '').trim() || 'Text Channels';
        var typeVal = (el('board-type-select') && el('board-type-select').value) || 'text';
        var writeVal = (el('board-write-role-select') && el('board-write-role-select').value) || 'member';
        var topicVal = (el('board-topic-input') && el('board-topic-input').value || '').trim();
        var isPrivateVal = Boolean(boardPrivCb && boardPrivCb.checked && typeVal !== 'voice');
        var invitedMemberIds = [];
        if (isPrivateVal) {
          var memberCbs = document.querySelectorAll('.board-invite-member-cb:checked');
          for (var m = 0; m < memberCbs.length; m++) {
            invitedMemberIds.push(Number(/** @type {HTMLInputElement} */ (memberCbs[m]).value));
          }
          if (Store.state.user && Store.state.user.id) {
            invitedMemberIds.push(Number(Store.state.user.id));
          }
        }
        var statusEl = el('ch-board-status-msg');
        if (!nameVal) {
          if (statusEl) statusEl.textContent = 'Board name is required.';
          return;
        }
        var payload = {
          name: nameVal,
          category: catVal,
          channel_type: typeVal,
          min_role_write: writeVal,
          topic: topicVal,
          is_private: isPrivateVal,
          is_encrypted: isPrivateVal ? true : undefined,
          member_ids: isPrivateVal ? invitedMemberIds : undefined
        };
        var prevMemberIds = [];
        if (editId && Store.state && Array.isArray(Store.state.channels)) {
          for (var pc = 0; pc < Store.state.channels.length; pc++) {
            if (Number(Store.state.channels[pc].id) === Number(editId) && Array.isArray(Store.state.channels[pc].member_ids)) {
              prevMemberIds = Store.state.channels[pc].member_ids.map(Number);
              break;
            }
          }
        }
        var removedMemberIds = [];
        if (editId && isPrivateVal) {
          for (var pm = 0; pm < prevMemberIds.length; pm++) {
            if (invitedMemberIds.indexOf(prevMemberIds[pm]) === -1) removedMemberIds.push(prevMemberIds[pm]);
          }
        }
        var op = editId ? Store.updateChannel(editId, payload) : Store.createChannel(payload);
        op.then(function (ch) {
          closeBoardModal();
          renderChannelSidebar();
          if (ch && ch.id) {
            if (isPrivateVal && Store.ensureChannelE2eeKey) {
              // Rotate the channel key whenever members are removed so they cannot read future messages.
              Store.ensureChannelE2eeKey(ch.id, { readonly: false, forceRotate: removedMemberIds.length > 0 }).catch(function () {});
            }
            if (!editId || Number(uiState.activeChannelId) === Number(ch.id)) {
              selectTextChannel(ch.id);
            }
          }
        }).catch(function (err) {
          if (statusEl) statusEl.textContent = (err && err.message) || 'Unable to save board.';
        });
      });
    }
    if (deleteBoardBtn) {
      deleteBoardBtn.addEventListener('click', function () {
        var editId = Number((el('board-edit-id') && el('board-edit-id').value) || 0);
        var statusEl = el('ch-board-status-msg');
        if (!editId) return;
        var doDelete = function () {
          Store.deleteChannel(editId).then(function () {
            closeBoardModal();
            renderChannelSidebar();
            if (Number(uiState.activeChannelId) === editId && Store.state.channels.length > 0) {
              selectTextChannel(Store.state.channels[0].id);
            }
          }).catch(function (err) {
            if (statusEl) statusEl.textContent = (err && err.message) || 'Unable to delete board.';
          });
        };
        if (typeof window !== 'undefined' && window.PBFDialog) {
          window.PBFDialog.confirm('Delete this message board and all messages in it?', { danger: true, title: '🗑️ Delete Board' }).then(function (ok) {
            if (ok) doDelete();
          });
        }
      });
    }

    // Stated-reason moderation / report modal (#ch-reason-modal)
    var reasonForm = el('ch-reason-form');
    var closeReasonBtn = el('btn-close-reason-modal');
    var cancelReasonBtn = el('btn-cancel-reason-modal');
    if (closeReasonBtn) closeReasonBtn.addEventListener('click', closeReasonModal);
    if (cancelReasonBtn) cancelReasonBtn.addEventListener('click', closeReasonModal);
    if (reasonForm) {
      reasonForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var reasonInput = el('ch-reason-input');
        var errEl = el('ch-reason-error');
        var reason = (reasonInput && reasonInput.value || '').trim();
        if (reason.length < 3) {
          if (errEl) errEl.textContent = 'Please state a reason of at least 3 characters.';
          return;
        }
        var act = uiState.reasonAction;
        if (!act || typeof act.onConfirm !== 'function') {
          closeReasonModal();
          return;
        }
        Promise.resolve(act.onConfirm(reason)).then(function () {
          closeReasonModal();
          if (typeof UI.renderMessageStream === 'function') UI.renderMessageStream();
        }).catch(function (err) {
          if (errEl) errEl.textContent = (err && err.message) || 'Action failed.';
        });
      });
    }

    // Mobile drawer toggles and backdrop
    var mobileSidebarBtn = el('btn-mobile-sidebar');
    var closeSidebarBtn = el('btn-close-sidebar');
    var mobileContextBtn = el('btn-mobile-context');
    var closeContextBtn = el('btn-close-context');
    var mobileBackdrop = el('ch-mobile-backdrop');

    if (mobileSidebarBtn) {
      mobileSidebarBtn.addEventListener('click', function () {
        var sidebar = el('ch-sidebar');
        if (sidebar && sidebar.classList.contains('mobile-open')) {
          closeMobileDrawers();
        } else {
          openMobileSidebar(mobileSidebarBtn);
        }
      });
    }
    if (closeSidebarBtn) {
      closeSidebarBtn.addEventListener('click', closeMobileDrawers);
    }
    if (mobileContextBtn) {
      mobileContextBtn.addEventListener('click', function () {
        var context = el('ch-context-panel');
        if (context && context.classList.contains('mobile-open')) {
          closeMobileDrawers();
        } else {
          openMobileContext(mobileContextBtn);
        }
      });
    }
    if (closeContextBtn) {
      closeContextBtn.addEventListener('click', closeMobileDrawers);
    }
    if (mobileBackdrop) {
      mobileBackdrop.addEventListener('click', closeMobileDrawers);
    }

    // Mobile swipe gestures to open/close left sidebar & right context drawer
    var appRoot = el('clubhouse-app');
    if (appRoot) {
      var touchStartX = 0;
      var touchStartY = 0;
      appRoot.addEventListener('touchstart', function (ev) {
        if (!ev.touches || ev.touches.length !== 1) return;
        touchStartX = ev.touches[0].clientX;
        touchStartY = ev.touches[0].clientY;
      }, { passive: true });
      appRoot.addEventListener('touchend', function (ev) {
        if (!isNarrowViewport(960) || !ev.changedTouches || ev.changedTouches.length !== 1) return;
        var dx = ev.changedTouches[0].clientX - touchStartX;
        var dy = ev.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        var sidebar = el('ch-sidebar');
        var context = el('ch-context-panel');
        var sidebarOpen = Boolean(sidebar && sidebar.classList.contains('mobile-open'));
        var contextOpen = Boolean(context && context.classList.contains('mobile-open'));
        if (dx > 0) {
          if (contextOpen) closeMobileDrawers();
          else if (!sidebarOpen && touchStartX < 64) openMobileSidebar(null);
        } else {
          if (sidebarOpen) closeMobileDrawers();
          else if (!contextOpen && touchStartX > (window.innerWidth - 64)) openMobileContext(null);
        }
      }, { passive: true });
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', function () {
        if (!isNarrowViewport(960)) {
          var sidebar = el('ch-sidebar');
          var context = el('ch-context-panel');
          if ((sidebar && sidebar.classList.contains('mobile-open')) || (context && context.classList.contains('mobile-open')) || UI.drawerTrap) {
            closeMobileDrawers();
          }
        }
      });
    }

    // Tab switching & ARIA keyboard navigation
    var tabSunday = el('tab-btn-sunday');
    var tabThread = el('tab-btn-thread');
    var tabMembers = el('tab-btn-members');
    var tabMod = el('tab-btn-mod');
    var contextTabsList = el('ch-context-tabs');
    if (tabSunday) tabSunday.addEventListener('click', function () { switchContextTab('sunday'); });
    if (tabThread) tabThread.addEventListener('click', function () { switchContextTab('thread'); });
    if (tabMembers) {
      tabMembers.addEventListener('click', function () {
        switchContextTab('members');
        if (typeof UI.renderMembersDirectory === 'function') UI.renderMembersDirectory();
      });
    }
    if (tabMod) {
      tabMod.addEventListener('click', function () {
        switchContextTab('mod');
      });
    }
    if (contextTabsList) {
      contextTabsList.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          var allTabs = Array.from(contextTabsList.querySelectorAll('button[role="tab"]')).filter(function (b) {
            return /** @type {HTMLElement} */ (b).style.display !== 'none';
          });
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
          var nextTabBtn = /** @type {HTMLElement} */ (allTabs[nextIdx]);
          var tabName = nextTabBtn.getAttribute('data-tab');
          if (tabName) {
            switchContextTab(tabName, true);
            if (tabName === 'members' && typeof UI.renderMembersDirectory === 'function') {
              UI.renderMembersDirectory();
            }
          }
        }
      });
    }
  }


  UI.clearSignedOutUi = clearSignedOutUi;
  UI.initClubhouseTheme = initClubhouseTheme;
  UI.initQuickSiteNav = initQuickSiteNav;
  UI.initClubhousePushSettings = initClubhousePushSettings;
  UI.initLayoutDomEvents = initLayoutDomEvents;
})();
