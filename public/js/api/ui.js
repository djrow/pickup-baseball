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
 * @fileoverview Navigation, Edit Game Fields, Cookie Notice & Offline UX (@global API).
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;
  var API = root.API = root.API || {};

  API.renderNav = function (user) {
    var navContainer = document.getElementById('main-nav');
    if (!navContainer) return;

    var currentLang = (typeof this.getLang === 'function') ? this.getLang() : 'en';
    var pathname = (typeof window !== 'undefined' && window.location && window.location.pathname) ? window.location.pathname : '';
    var isProfilePage = pathname.endsWith('profile.html') || pathname === '/profile';
    var isAdminPage = pathname.endsWith('admin.html') || pathname === '/admin';
    var isDonatePage = pathname.endsWith('donate.html') || pathname === '/donate';
    var isAboutPage = pathname.endsWith('about.html') || pathname === '/about';
    var isArtPage = pathname.endsWith('art.html') || pathname === '/art';
    var isGalleryPage = pathname.endsWith('gallery.html') || pathname === '/gallery';
    var isClubhousePage = pathname.endsWith('clubhouse.html') || pathname === '/clubhouse';
    var isSchedulePage = pathname === '/' || pathname === '' || pathname.endsWith('index.html') || pathname.endsWith('event.html') || pathname === '/event' || pathname.endsWith('archive.html') || pathname === '/archive';

    var authHtml;
    if (user) {
      var displayName = (typeof this.formatDisplayName === 'function') ? this.formatDisplayName(user.name, 'Player') : (user.name || 'Player');
      var safeAvatar = (typeof this.safeAvatarUrl === 'function') ? this.safeAvatarUrl(user.avatarUrl) : '';
      var avatarImg = safeAvatar
        ? '<img src="' + this.escapeHtml(safeAvatar) + '" alt="' + this.escapeHtml(displayName) + '" class="nav-avatar" decoding="async">'
        : '<span class="nav-avatar-placeholder">' + this.escapeHtml((displayName || 'P').charAt(0).toUpperCase()) + '</span>';

      authHtml =
        '<a href="/profile.html" class="nav-user-badge' + (isProfilePage ? ' active' : '') + '" title="' + this.escapeHtml(displayName) + '">' +
          avatarImg +
          '<span class="nav-user-name">' +
            this.escapeHtml(displayName) +
          '</span>' +
        '</a>';
    } else {
      authHtml =
        '<a href="/login.html" class="btn-login"><span class="btn-login-icon">⚾ </span><span>' + this.escapeHtml(this.t('nav.login')) + '</span></a>';
    }

    var scheduleInlineHtml = '<a href="/index.html" class="nav-inline-link' + (isSchedulePage ? ' active' : '') + '"' + (isSchedulePage ? ' aria-current="page"' : '') + '>' + this.escapeHtml(this.t('nav.schedule', 'Schedule')) + '</a>';
    var clubhouseInlineHtml = '<a href="/clubhouse.html" class="nav-inline-link' + (isClubhousePage ? ' active' : '') + '"' + (isClubhousePage ? ' aria-current="page"' : '') + ' title="' + this.escapeHtml(this.t('nav.clubhouse_title', 'Clubhouse Chat & Voice Dugout')) + '">' + this.escapeHtml(this.t('nav.clubhouse', 'Clubhouse')) + '</a>';
    var galleryInlineHtml = '<a href="/gallery.html" class="nav-inline-link' + (isGalleryPage || isArtPage ? ' active' : '') + '"' + (isGalleryPage || isArtPage ? ' aria-current="page"' : '') + ' title="' + this.escapeHtml(this.t('nav.gallery_title', 'Photo, Video & Art Gallery')) + '">' + this.escapeHtml(this.t('nav.photos', 'Photos')) + '</a>';
    var aboutInlineHtml = '<a href="/about.html" class="nav-inline-link' + (isAboutPage ? ' active' : '') + '"' + (isAboutPage ? ' aria-current="page"' : '') + ' title="' + this.escapeHtml(this.t('nav.about_title', 'About Pickup Baseball Foundation')) + '">' + this.escapeHtml(this.t('nav.about', 'About')) + '</a>';
    var donateInlineHtml = '<a href="/donate.html" class="nav-inline-link' + (isDonatePage ? ' active' : '') + '"' + (isDonatePage ? ' aria-current="page"' : '') + '>' + this.escapeHtml(this.t('nav.donate', 'Donate')) + '</a>';
    var adminInlineHtml = (user && user.canManageEvents)
      ? '<a href="/admin.html" class="nav-inline-link nav-inline-admin' + (isAdminPage ? ' active' : '') + '"' + (isAdminPage ? ' aria-current="page"' : '') + '>' + this.escapeHtml(user.isAdmin ? this.t('nav.admin') : this.t('nav.org')) + '</a>'
      : '';

    var scheduleDropHtml = '<a href="/index.html" role="menuitem" class="nav-dropdown-item' + (isSchedulePage ? ' active' : '') + '"><span>📅</span> <span>' + this.escapeHtml(this.t('nav.schedule', 'Schedule')) + '</span></a>';
    var clubhouseLinkHtml = '<a href="/clubhouse.html" role="menuitem" class="nav-dropdown-item nav-link-clubhouse' + (isClubhousePage ? ' active' : '') + '" title="' + this.escapeHtml(this.t('nav.clubhouse_title', 'Clubhouse Chat & Voice Dugout')) + '"><span>💬</span> <span>' + this.escapeHtml(this.t('nav.clubhouse', 'Clubhouse')) + '</span></a>';
    var galleryLinkHtml = '<a href="/gallery.html" role="menuitem" class="nav-dropdown-item nav-link-gallery' + (isGalleryPage || isArtPage ? ' active' : '') + '" title="' + this.escapeHtml(this.t('nav.gallery_title', 'Photo, Video & Art Gallery')) + '"><span class="nav-gallery-icon">📸</span> <span>' + this.escapeHtml(this.t('nav.gallery', 'Gallery & Art')) + '</span></a>';
    var aboutLinkHtml = '<a href="/about.html" role="menuitem" class="nav-dropdown-item nav-link-about' + (isAboutPage ? ' active' : '') + '" title="' + this.escapeHtml(this.t('nav.about_title', 'About Pickup Baseball Foundation')) + '"><span>ℹ️</span> <span>' + this.escapeHtml(this.t('nav.about', 'About Us')) + '</span></a>';
    var donateLinkHtml = '<a href="/donate.html" role="menuitem" class="nav-dropdown-item nav-link-donate' + (isDonatePage ? ' active' : '') + '"><span>❤️</span> <span>' + this.escapeHtml(this.t('nav.donate')) + '</span></a>';
    var adminLinkHtml = (user && user.canManageEvents)
      ? '<div class="nav-dropdown-divider" role="separator"></div><a href="/admin.html" role="menuitem" class="nav-dropdown-item nav-link-admin' + (isAdminPage ? ' active' : '') + '"><span>' + this.escapeHtml(user.isAdmin ? this.t('nav.admin') : this.t('nav.org')) + '</span></a>'
      : '';

    var menuActive = isClubhousePage || isGalleryPage || isArtPage || isAboutPage || isDonatePage || isAdminPage;

    navContainer.innerHTML =
      '<div class="nav-wrap">' +
        '<a href="/index.html" class="brand">' +
          '<img src="/logo.svg" alt="Pickup Baseball Foundation Logo" class="brand-logo">' +
          '<span class="brand-text"><span class="brand-line">Pickup Baseball</span> <span class="brand-line">Foundation</span></span>' +
          '<span class="brand-short">PBF</span>' +
        '</a>' +
        '<div class="nav-links">' +
          '<div class="nav-inline-links" role="navigation" aria-label="Primary">' +
            scheduleInlineHtml +
            clubhouseInlineHtml +
            galleryInlineHtml +
            aboutInlineHtml +
            donateInlineHtml +
            adminInlineHtml +
          '</div>' +
          authHtml +
          '<div class="nav-dropdown" id="nav-menu-dropdown">' +
            '<button type="button" id="nav-menu-toggle" class="nav-menu-btn' + (menuActive ? ' has-active' : '') + '" aria-haspopup="true" aria-expanded="false" aria-controls="nav-menu-panel">' +
              '<span class="nav-menu-icon" aria-hidden="true">☰</span>' +
              '<span class="nav-menu-label">' + this.escapeHtml(this.t('nav.menu', 'Menu')) + '</span>' +
              '<span class="nav-menu-caret" aria-hidden="true">▾</span>' +
            '</button>' +
            '<div id="nav-menu-panel" class="nav-dropdown-menu" role="menu" aria-hidden="true">' +
              scheduleDropHtml +
              clubhouseLinkHtml +
              galleryLinkHtml +
              aboutLinkHtml +
              donateLinkHtml +
              adminLinkHtml +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    this.initNavDropdown();
    this.renderFooter();
    var langSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('lang-select'));
    if (langSelect && langSelect.value !== currentLang) {
      langSelect.value = currentLang;
    }
  };

  API.initNavDropdown = function () {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    var dropdown = document.getElementById('nav-menu-dropdown');
    var toggleBtn = document.getElementById('nav-menu-toggle');
    var panel = document.getElementById('nav-menu-panel');
    if (!dropdown || !toggleBtn || !panel) return;

    var setOpen = function (open) {
      dropdown.classList.toggle('is-open', open);
      toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      panel.setAttribute('aria-hidden', open ? 'false' : 'true');
    };

    toggleBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      setOpen(!dropdown.classList.contains('is-open'));
    });

    panel.addEventListener('click', function (e) {
      var targetNode = /** @type {HTMLElement|null} */ (e.target);
      if (targetNode && targetNode.closest && targetNode.closest('a')) {
        setOpen(false);
      }
    });

    if (!this._navDropdownGlobalBound && typeof document.addEventListener === 'function') {
      this._navDropdownGlobalBound = true;
      document.addEventListener('click', function (e) {
        var dd = document.getElementById('nav-menu-dropdown');
        var btn = document.getElementById('nav-menu-toggle');
        var p = document.getElementById('nav-menu-panel');
        var targetNode = /** @type {Node|null} */ (e.target);
        if (!dd || !btn || !p || !dd.classList.contains('is-open')) return;
        if (targetNode && !dd.contains(targetNode)) {
          dd.classList.remove('is-open');
          btn.setAttribute('aria-expanded', 'false');
          p.setAttribute('aria-hidden', 'true');
        }
      });
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        var dd = document.getElementById('nav-menu-dropdown');
        var btn = document.getElementById('nav-menu-toggle');
        var p = document.getElementById('nav-menu-panel');
        if (dd && dd.classList.contains('is-open')) {
          dd.classList.remove('is-open');
          if (btn) btn.setAttribute('aria-expanded', 'false');
          if (p) p.setAttribute('aria-hidden', 'true');
          if (btn && typeof btn.focus === 'function') btn.focus();
        }
      });
    }

    var applyNavConfig = function (pubCfg) {
      var navEl = document.getElementById('main-nav');
      if (!navEl || !pubCfg || typeof pubCfg !== 'object') return;
      if (pubCfg.communityName && pubCfg.preset !== 'pickup-baseball') {
        var brandText = navEl.querySelector('.brand-text');
        if (brandText) brandText.textContent = String(pubCfg.communityName);
        var brandShort = navEl.querySelector('.brand-short');
        if (brandShort) {
          var words = String(pubCfg.communityName).trim().split(/\s+/);
          var initials = '';
          for (var w = 0; w < words.length && initials.length < 3; w++) {
            if (words[w]) initials += words[w].charAt(0).toUpperCase();
          }
          if (initials) brandShort.textContent = initials;
        }
      }
      var feats = pubCfg.features;
      if (feats && typeof feats === 'object') {
        var links = navEl.querySelectorAll('a[href]');
        for (var i = 0; i < links.length; i++) {
          var href = links[i].getAttribute('href') || '';
          if ((feats.donatePage === false && /\/donate(\.html)?$/i.test(href)) ||
              (feats.artStudio === false && /\/art(\.html)?$/i.test(href)) ||
              (feats.waiver === false && /\/waiver(\.html)?$/i.test(href))) {
            /** @type {HTMLElement} */ (links[i]).style.display = 'none';
          }
        }
      }
    };

    var cachedPub = this.bootConfig || this.publicConfig;
    if (cachedPub) {
      applyNavConfig(cachedPub);
    } else if (typeof this.getPublicConfig === 'function') {
      this.getPublicConfig().then(applyNavConfig);
    }
  };

  API.renderEditGameFieldsHtml = function (prefix, ev) {
    var pacificLocal = (typeof this.isoToPacificLocalInput === 'function')
      ? this.isoToPacificLocalInput(ev.event_date)
      : '';
    var hasCap = Boolean(ev.max_players && ev.max_players > 0);
    var capVal = hasCap ? ev.max_players : 28;
    var allowedArr = [];
    if (Array.isArray(ev.allowed_emails_list)) {
      allowedArr = ev.allowed_emails_list;
    } else if (ev.allowed_emails) {
      try {
        allowedArr = typeof ev.allowed_emails === 'string' ? JSON.parse(ev.allowed_emails) : ev.allowed_emails;
      } catch (e) { /* ignore malformed allowed_emails JSON */ }
    }

    return (
      '<div class="grid-2">' +
        '<div class="form-group" style="margin-bottom: 10px;">' +
          '<label for="' + prefix + '-title" style="font-size: 0.82rem;">Game Title *</label>' +
          '<input type="text" id="' + prefix + '-title" value="' + this.escapeHtml(ev.title || '') + '" required>' +
        '</div>' +
        '<div class="form-group" style="margin-bottom: 10px;">' +
          '<label for="' + prefix + '-date" style="font-size: 0.82rem;">Date &amp; Time (Pacific) *</label>' +
          '<input type="datetime-local" id="' + prefix + '-date" value="' + this.escapeHtml(pacificLocal) + '" required>' +
        '</div>' +
      '</div>' +
      '<div class="grid-2">' +
        '<div class="form-group" style="margin-bottom: 10px;">' +
          '<label for="' + prefix + '-location" style="font-size: 0.82rem;">Field Location *</label>' +
          '<input type="text" id="' + prefix + '-location" value="' + this.escapeHtml(ev.location || '') + '" list="common-locations-list" required>' +
        '</div>' +
        '<div class="form-group" style="margin-bottom: 10px;">' +
          '<label for="' + prefix + '-map" style="font-size: 0.82rem;">Map / Directions Link (Optional)</label>' +
          '<input type="text" id="' + prefix + '-map" value="' + this.escapeHtml(ev.location_url || '') + '" placeholder="https://maps.google.com/?q=...">' +
        '</div>' +
      '</div>' +
      '<div class="form-group" style="margin-bottom: 10px;">' +
        '<label for="' + prefix + '-desc" style="font-size: 0.82rem;">Game Details &amp; Announcements</label>' +
        '<textarea id="' + prefix + '-desc" rows="2">' + this.escapeHtml(ev.description || '') + '</textarea>' +
      '</div>' +
      '<div class="form-group" style="background: var(--bg-card); padding: 10px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border); margin-bottom: 10px;">' +
        '<label for="' + prefix + '-actual-attendance" style="font-weight: 600; font-size: 0.84rem; margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">' +
          '<span>⚾</span> <span>Actual Attendance (Players who played)</span>' +
        '</label>' +
        '<div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">' +
          '<input type="number" id="' + prefix + '-actual-attendance" value="' + (ev.actual_attendance != null ? ev.actual_attendance : '') + '" min="0" max="200" placeholder="e.g. 18" style="width: 90px; padding: 5px 8px; font-weight: 700;">' +
          '<span style="font-size: 0.8rem; color: var(--text-muted);">Record actual turnout from the field. Shown in Past Games archive!</span>' +
        '</div>' +
      '</div>' +
      '<div class="form-group" style="background: var(--bg-card); padding: 10px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border); margin-bottom: 10px;">' +
        '<label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-weight: 600; font-size: 0.84rem; margin: 0;">' +
          '<input type="checkbox" id="' + prefix + '-cap-toggle" ' + (hasCap ? 'checked' : '') + ' style="width: 16px; height: 16px; accent-color: var(--primary);">' +
          '<span>Limit Playing Roster Size (Auto-Waitlist when full)</span>' +
        '</label>' +
        '<div id="' + prefix + '-max-players-wrap" style="display: ' + (hasCap ? 'block' : 'none') + '; margin-top: 8px; padding-left: 24px;">' +
          '<div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">' +
            '<label for="' + prefix + '-max-players" style="font-size: 0.84rem; color: var(--text-muted); margin: 0;">Max Confirmed Players:</label>' +
            '<input type="number" id="' + prefix + '-max-players" value="' + capVal + '" min="2" max="100" style="width: 80px; padding: 4px 8px;">' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="form-group" style="background: var(--bg-card); padding: 10px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border); margin-bottom: 10px;">' +
        '<label for="' + prefix + '-allowed-emails" style="font-weight: 600; font-size: 0.84rem; margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">' +
          '<span>🔒</span> <span>Allowed Player Emails (Whitelist — Optional)</span>' +
        '</label>' +
        '<textarea id="' + prefix + '-allowed-emails" rows="2" placeholder="Leave blank to allow all players; or enter emails separated by commas or lines" style="font-size: 0.82rem;">' + this.escapeHtml((allowedArr || []).join(', ')) + '</textarea>' +
      '</div>' +
      '<div class="form-group" style="background: var(--bg-card); padding: 10px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border); margin-bottom: 12px;">' +
        '<label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-weight: 600; font-size: 0.84rem; margin: 0;">' +
          '<input type="checkbox" id="' + prefix + '-auto-reminders" ' + (ev.auto_reminders === 0 ? '' : 'checked') + ' style="width: 16px; height: 16px; accent-color: var(--primary);">' +
          '<span data-i18n="event.auto_reminders_label">' + this.escapeHtml(this.t('event.auto_reminders_label', '📬 Send automatic 24-hour pre-event reminder emails to confirmed attendees')) + '</span>' +
        '</label>' +
      '</div>'
    );
  };

  API.bindEditGameCapToggle = function (prefix) {
    var capToggle = /** @type {HTMLInputElement|null} */ (document.getElementById(prefix + '-cap-toggle'));
    var capWrap = document.getElementById(prefix + '-max-players-wrap');
    if (capToggle && capWrap) {
      capToggle.onchange = function () {
        capWrap.style.display = capToggle.checked ? 'block' : 'none';
      };
    }
  };

  API.readEditGameFields = function (prefix) {
    var titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById(prefix + '-title'));
    var dateEl = /** @type {HTMLInputElement|null} */ (document.getElementById(prefix + '-date'));
    var locEl = /** @type {HTMLInputElement|null} */ (document.getElementById(prefix + '-location'));
    var mapEl = /** @type {HTMLInputElement|null} */ (document.getElementById(prefix + '-map'));
    var descEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById(prefix + '-desc'));
    var attEl = /** @type {HTMLInputElement|null} */ (document.getElementById(prefix + '-actual-attendance'));
    var capToggle = /** @type {HTMLInputElement|null} */ (document.getElementById(prefix + '-cap-toggle'));
    var maxEl = /** @type {HTMLInputElement|null} */ (document.getElementById(prefix + '-max-players'));
    var allowedEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById(prefix + '-allowed-emails'));

    var title = titleEl ? titleEl.value.trim() : '';
    var rawDate = dateEl ? dateEl.value : '';
    var location = locEl ? locEl.value.trim() : '';
    if (!title || !rawDate || !location) {
      return { error: 'Title, Date/Time, and Field Location are required.' };
    }

    var attRaw = attEl ? attEl.value.trim() : '';
    var parsedAtt = attRaw === '' ? null : parseInt(attRaw, 10);
    var maxPlayers = (capToggle && capToggle.checked)
      ? (parseInt(maxEl ? maxEl.value : '28', 10) || 28)
      : null;

    var allowedRaw = allowedEl ? allowedEl.value : '';
    var allowedList = allowedRaw.split(/[,\n;]/).map(function (s) { return s.trim().toLowerCase(); }).filter(function (s) { return s.indexOf('@') !== -1; });
    var autoRemEl = /** @type {HTMLInputElement|null} */ (document.getElementById(prefix + '-auto-reminders'));
    var autoReminders = autoRemEl ? (autoRemEl.checked ? 1 : 0) : 1;

    return {
      payload: {
        title: title,
        event_date: (typeof this.localToPacificIso === 'function') ? this.localToPacificIso(rawDate) : rawDate,
        location: location,
        location_url: mapEl ? mapEl.value.trim() : '',
        description: descEl ? descEl.value.trim() : '',
        max_players: maxPlayers,
        actual_attendance: (parsedAtt === null || isNaN(parsedAtt)) ? null : parsedAtt,
        allowed_emails: allowedList.length > 0 ? allowedList : null,
        auto_reminders: autoReminders
      }
    };
  };

  API.renderCookieNotice = function () {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    try {
      if (localStorage.getItem('pbf_cookie_consent') === '1') return;
    } catch (e) { /* localStorage unavailable */ }
    if (document.getElementById('cookie-notice-banner')) return;

    var banner = document.createElement('aside');
    banner.id = 'cookie-notice-banner';
    banner.className = 'cookie-notice-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Cookie and privacy notice');
    banner.style.cssText = 'position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); width: calc(100% - 32px); max-width: 660px; background: #003831; color: #ffffff; padding: 14px 18px; border-radius: 10px; box-shadow: 0 10px 25px rgba(0,0,0,0.35); z-index: 99999; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 14px; font-size: 0.88rem; line-height: 1.4; border: 1px solid rgba(255,255,255,0.18);';

    banner.innerHTML =
      '<div style="display: flex; align-items: center; gap: 10px; flex: 1 1 220px; min-width: 0;">' +
        '<span style="font-size: 1.3rem;">🍪</span>' +
        '<span><strong>Cookie &amp; Privacy Notice:</strong> We only use essential session cookies and Cloudflare security cookies to prevent spam and keep your account safe. We do not use third-party tracking or advertising cookies.</span>' +
      '</div>' +
      '<button type="button" id="cookie-notice-dismiss" class="btn btn-primary btn-sm" style="background: #b83708; color: #ffffff; border: none; font-weight: 700; white-space: nowrap; padding: 6px 14px; border-radius: 6px; cursor: pointer;">Got It</button>';

    if (document.body && typeof document.body.appendChild === 'function') {
      document.body.appendChild(banner);
    }
    var dismissBtn = document.getElementById('cookie-notice-dismiss');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', function () {
        try {
          localStorage.setItem('pbf_cookie_consent', '1');
        } catch (e) { /* localStorage unavailable */ }
        banner.remove();
      });
    }
  };

  API._isOffline = false;

  API.isOffline = function () {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return true;
    }
    return Boolean(this._isOffline);
  };

  API.setNetworkOffline = function () {
    this._isOffline = true;
    this.updateOfflineUi();
  };

  API.setNetworkOnline = function () {
    this._isOffline = false;
    this.updateOfflineUi();
  };

  API.retryNetwork = function () {
    var self = this;
    var retryBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('global-offline-retry-btn'));
    if (retryBtn) {
      retryBtn.disabled = true;
      retryBtn.textContent = '…';
    }
    return fetch('/api/version?t=' + Date.now(), { cache: 'no-store' })
      .then(function (res) {
        if (res.ok) {
          self.setNetworkOnline();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('pickup:networkonline'));
          }
        } else {
          self.setNetworkOffline();
        }
      })
      .catch(function () {
        self.setNetworkOffline();
      })
      .finally(function () {
        if (retryBtn) {
          retryBtn.disabled = false;
          retryBtn.textContent = self.t('offline.retry', 'Retry');
        }
      });
  };

  API.updateOfflineUi = function () {
    if (typeof document === 'undefined') return;
    var offline = this.isOffline();
    var banner = document.getElementById('global-offline-banner');

    if (offline) {
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'global-offline-banner';
        banner.className = 'global-offline-banner';
        banner.setAttribute('role', 'status');
        banner.setAttribute('aria-live', 'polite');
        banner.style.cssText = 'position: fixed; top: 0; left: 0; right: 0; width: 100%; z-index: 100000; background: #991b1b; color: #ffffff; padding: 8px 16px; display: flex; align-items: center; justify-content: center; gap: 12px; font-weight: 600; font-size: 0.88rem; box-shadow: 0 2px 8px rgba(0,0,0,0.3);';

        var textSpan = document.createElement('span');
        textSpan.id = 'global-offline-banner-text';
        textSpan.textContent = '📡 ' + this.t('offline.banner', 'You are currently offline. Some features may be unavailable.');

        var retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.id = 'global-offline-retry-btn';
        retryBtn.className = 'btn btn-sm';
        retryBtn.style.cssText = 'background: #ffffff; color: #991b1b; border: none; font-weight: 700; padding: 4px 12px; border-radius: 4px; cursor: pointer; white-space: nowrap;';
        retryBtn.textContent = this.t('offline.retry', 'Retry');

        var self = this;
        retryBtn.addEventListener('click', function () {
          self.retryNetwork();
        });

        banner.appendChild(textSpan);
        banner.appendChild(retryBtn);

        if (document.body && typeof document.body.insertBefore === 'function') {
          document.body.insertBefore(banner, document.body.firstChild);
        }
      } else {
        banner.style.display = 'flex';
      }
    } else {
      if (banner) {
        banner.style.display = 'none';
      }
    }

    // Disable/enable and label online-only submit controls across forms
    var forms = document.querySelectorAll('form');
    var offlineLabel = this.t('offline.submit_offline', 'Unavailable Offline');
    for (var i = 0; i < forms.length; i++) {
      var form = forms[i];
      var submitButtons = form.querySelectorAll('button[type="submit"], input[type="submit"]');
      for (var j = 0; j < submitButtons.length; j++) {
        var btn = /** @type {HTMLButtonElement|HTMLInputElement} */ (submitButtons[j]);
        var el = /** @type {HTMLElement & { value?: string, disabled?: boolean }} */ (btn);
        if (offline) {
          if (!el.dataset.originalLabel) {
            el.dataset.originalLabel = el.textContent || el.value || '';
          }
          if (!el.dataset.wasDisabledBeforeOffline) {
            el.dataset.wasDisabledBeforeOffline = el.disabled ? '1' : '0';
          }
          el.disabled = true;
          if (el.tagName === 'INPUT') {
            el.value = offlineLabel;
          } else {
            el.textContent = offlineLabel;
          }
        } else {
          if (el.dataset.originalLabel) {
            if (el.tagName === 'INPUT') {
              el.value = el.dataset.originalLabel;
            } else {
              el.textContent = el.dataset.originalLabel;
            }
            delete el.dataset.originalLabel;
          }
          if (el.dataset.wasDisabledBeforeOffline === '0') {
            el.disabled = false;
          }
          delete el.dataset.wasDisabledBeforeOffline;
        }
      }
    }
  };

  API.initOfflineUx = function () {
    if (typeof window === 'undefined') return;
    var self = this;
    if (!this._offlineUxInitialized) {
      this._offlineUxInitialized = true;
      window.addEventListener('online', function () {
        self.setNetworkOnline();
        self.retryNetwork();
      });
      window.addEventListener('offline', function () {
        self.setNetworkOffline();
      });
    }
    this.updateOfflineUi();
  };
})();
