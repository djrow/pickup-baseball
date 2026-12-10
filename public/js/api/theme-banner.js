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
 * @fileoverview UI Theme, Navigation, Footer, Cookie Notice & Form Helpers for Pickup Baseball Foundation.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 *
 * @global API
 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;

  var API = root.API = root.API || {};

  /**
   * Color theme palettes matching major league franchises.
   */
  var COLOR_THEMES = [
    { id: 'bay-area', name: 'Bay Area Heritage', market: "SF Giants & Oakland A's", primaryColor: '#FD5A1E', secondaryColor: '#003831' },
    { id: 'seattle-mariners', name: 'Seattle Mariners', market: 'Northwest Green & Navy', primaryColor: '#005C5C', secondaryColor: '#0C2340' },
    { id: 'white-sox', name: 'Chicago White Sox', market: 'South Side Black & Silver', primaryColor: '#27251F', secondaryColor: '#94a3b8' },
    { id: 'milwaukee-brewers', name: 'Milwaukee Brewers', market: 'Glove Navy & Harvest Gold', primaryColor: '#B6891A', secondaryColor: '#12284C' },
    { id: 'dodger-blue', name: 'Dodger Blue & Silver', market: 'Los Angeles Dodgers', primaryColor: '#005A9C', secondaryColor: '#0B2341' },
    { id: 'pinstripe-navy', name: 'Pinstripe Navy & Silver', market: 'New York Yankees', primaryColor: '#1E3A5F', secondaryColor: '#0C2340' },
    { id: 'fenway-red', name: 'Fenway Crimson & Navy', market: 'Boston Red Sox', primaryColor: '#C8102E', secondaryColor: '#0C2340' },
    { id: 'wrigley-royal', name: 'Wrigley Royal & Red', market: 'Chicago Cubs', primaryColor: '#0E3386', secondaryColor: '#CC3433' },
    { id: 'camden-orange', name: 'Camden Orange & Black', market: 'Baltimore Orioles', primaryColor: '#DF4601', secondaryColor: '#212322' },
    { id: 'friar-gold', name: 'Friar Brown & Sungold', market: 'San Diego Padres', primaryColor: '#C48200', secondaryColor: '#2F241D' },
    { id: 'sedona-red', name: 'Sedona Red & Desert Teal', market: 'Arizona Diamondbacks', primaryColor: '#A71930', secondaryColor: '#26696D' },
    { id: 'powder-blue', name: 'Powder Blue & Royal', market: 'Classic 1980s Retro', primaryColor: '#0284c7', secondaryColor: '#004687' },
    { id: 'aurora-cycle', name: 'Aurora Drift', market: 'Smooth Hue-Cycling Background', primaryColor: '#4338ca', secondaryColor: '#0d9488' },
    { id: 'sunset-drift', name: 'Sunset Drift', market: 'Hue Cycle: Rose · Orange · Gold · Magenta · Violet', primaryColor: '#c2185b', secondaryColor: '#e65100' },
    { id: 'ocean-tide', name: 'Ocean Tide', market: 'Hue Cycle: Blue · Teal · Seafoam · Indigo (slow)', primaryColor: '#1565c0', secondaryColor: '#00897b' },
    { id: 'neon-pulse', name: 'Neon Pulse', market: 'Hue Cycle: Full Spectrum (fast)', primaryColor: '#8e24aa', secondaryColor: '#00bfa5' },
    { id: 'graphite', name: 'Graphite', market: 'Soft Neutral Grayscale', primaryColor: '#4a4a4a', secondaryColor: '#9e9e9e' },
    { id: 'mono-contrast', name: 'Monochrome Contrast', market: 'High-Contrast Black & White', primaryColor: '#000000', secondaryColor: '#ffffff' }
  ];

  API.COLOR_THEMES = COLOR_THEMES;

  API.getThemeMode = function () {
    try {
      var saved = localStorage.getItem('pickup_theme_mode');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
      var legacy = localStorage.getItem('pickup_theme');
      if (legacy === 'light' || legacy === 'dark') return legacy;
    } catch (e) { /* localStorage unavailable */ }
    return 'system';
  };

  API.getEffectiveTheme = function () {
    var mode = this.getThemeMode();
    if (mode === 'dark') return 'dark';
    if (mode === 'light') return 'light';
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  };

  API.getTheme = function () {
    return this.getEffectiveTheme();
  };

  API.getColorTheme = function () {
    try {
      var saved = localStorage.getItem('pickup_color_theme');
      if (saved && this.COLOR_THEMES.some(function (t) { return t.id === saved; })) {
        return saved;
      }
    } catch (e) { /* localStorage unavailable */ }
    return 'bay-area';
  };

  API.updateThemeColorMeta = function () {
    if (typeof document === 'undefined') return;
    var isDark = this.getEffectiveTheme() === 'dark';
    var bg = '#ffffff';
    if (isDark) {
      try {
        var computed = getComputedStyle(document.documentElement).getPropertyValue('--bg-card').trim();
        bg = computed || '#11221e';
      } catch (e) {
        bg = '#11221e';
      }
    } else {
      try {
        var computedLight = getComputedStyle(document.documentElement).getPropertyValue('--bg-card').trim();
        bg = computedLight || '#ffffff';
      } catch (e) {
        bg = '#ffffff';
      }
    }
    var metaTags = document.querySelectorAll('meta[name="theme-color"]');
    if (metaTags.length > 0) {
      metaTags.forEach(function (m) { m.setAttribute('content', bg); });
    } else if (document.head && typeof document.head.appendChild === 'function') {
      var meta = document.createElement('meta');
      meta.name = 'theme-color';
      meta.content = bg;
      document.head.appendChild(meta);
    }
  };

  API.applyColorTheme = function (colorThemeId) {
    var valid = this.COLOR_THEMES.some(function (t) { return t.id === colorThemeId; }) ? colorThemeId : 'bay-area';
    if (valid === 'bay-area') {
      document.documentElement.removeAttribute('data-color-theme');
    } else {
      document.documentElement.setAttribute('data-color-theme', valid);
    }
    this.updateThemeColorMeta();
  };

  API.setColorTheme = function (themeId) {
    if (!this.COLOR_THEMES.some(function (t) { return t.id === themeId; })) return;
    try {
      localStorage.setItem('pickup_color_theme', themeId);
    } catch (e) { /* localStorage unavailable */ }
    this.applyColorTheme(themeId);
    this.updateFooterThemeUi();
    this.updateThemePickersUi();
    this._dispatchThemeChange();
  };

  API.applyTheme = function (theme) {
    if (theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    this.updateThemeColorMeta();
  };

  API.setThemeMode = function (mode) {
    if (mode !== 'light' && mode !== 'dark' && mode !== 'system') return;
    try {
      localStorage.setItem('pickup_theme_mode', mode);
      localStorage.setItem('pickup_theme', this.getEffectiveTheme());
    } catch (e) { /* localStorage unavailable */ }
    this.applyTheme(this.getEffectiveTheme());
    this.updateFooterThemeUi();
    this.updateThemePickersUi();
    this._dispatchThemeChange();
  };

  API._dispatchThemeChange = function () {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('pickup:themechange', {
        detail: {
          mode: this.getThemeMode(),
          effectiveTheme: this.getEffectiveTheme(),
          colorTheme: this.getColorTheme()
        }
      }));
    }
  };

  API.toggleTheme = function () {
    var current = this.getEffectiveTheme();
    var next = current === 'dark' ? 'light' : 'dark';
    this.setThemeMode(next);
  };

  API.initTheme = function () {
    this.applyColorTheme(this.getColorTheme());
    this.applyTheme(this.getEffectiveTheme());
    this.updateThemeColorMeta();

    var self = this;
    if (typeof window !== 'undefined' && window.matchMedia) {
      try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
          if (self.getThemeMode() === 'system') {
            self.applyTheme(self.getEffectiveTheme());
            self.updateFooterThemeUi();
            self.updateThemePickersUi();
            self._dispatchThemeChange();
          }
        });
      } catch (e) { /* Safari <14 without matchMedia.addEventListener */ }
    }
    if (typeof window !== 'undefined' && !this._themeStorageBound) {
      this._themeStorageBound = true;
      window.addEventListener('storage', function (ev) {
        if (!ev) return;
        if (ev.key === 'pickup_theme_mode' || ev.key === 'pickup_theme' || ev.key === 'pickup_color_theme') {
          self.applyColorTheme(self.getColorTheme());
          self.applyTheme(self.getEffectiveTheme());
          self.updateFooterThemeUi();
          self.updateThemePickersUi();
          self._dispatchThemeChange();
        }
      });
    }

    var mount = function () {
      self.renderFooter();
      self.initHeroBannerSlideshow();
    };
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mount);
      } else {
        mount();
      }
    }
  };

  API.BANNER_SLIDESHOW_KEY = 'pbf_banner_slideshow';

  API.getBannerSlideshowEnabled = function () {
    try {
      return localStorage.getItem(this.BANNER_SLIDESHOW_KEY) !== 'off';
    } catch (_) {
      return true;
    }
  };

  /**
   * @param {boolean} enabled
   */
  API.setBannerSlideshowEnabled = function (enabled) {
    var isOn = Boolean(enabled);
    try {
      localStorage.setItem(this.BANNER_SLIDESHOW_KEY, isOn ? 'on' : 'off');
    } catch (_) { /* ignore storage errors */ }
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.theme-slideshow-toggle').forEach(function (el) {
        /** @type {HTMLInputElement} */ (el).checked = isOn;
      });
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('pbf:banner-slideshow-changed', { detail: { enabled: isOn } }));
    }
  };

  API.updateThemePickersUi = function (rootEl) {
    if (typeof document === 'undefined') return;
    var currentMode = this.getThemeMode();
    var currentColor = this.getColorTheme();
    var slideshowOn = this.getBannerSlideshowEnabled();
    var scope = rootEl || document;

    scope.querySelectorAll('.theme-mode-tab').forEach(function (tab) {
      var htmlTab = /** @type {HTMLElement} */ (tab);
      htmlTab.classList.toggle('active', htmlTab.dataset.mode === currentMode);
    });

    scope.querySelectorAll('.theme-palette-card').forEach(function (card) {
      var htmlCard = /** @type {HTMLElement} */ (card);
      var isSelected = htmlCard.dataset.colorTheme === currentColor;
      htmlCard.classList.toggle('selected', isSelected);
      var check = htmlCard.querySelector('.palette-check');
      if (check) check.textContent = isSelected ? '✓' : '';
    });

    scope.querySelectorAll('.theme-slideshow-toggle').forEach(function (el) {
      /** @type {HTMLInputElement} */ (el).checked = slideshowOn;
    });
  };

  API.populateThemePicker = function (containerEl) {
    if (!containerEl) return;
    var currentMode = this.getThemeMode();
    var currentColor = this.getColorTheme();

    var self = this;
    var paletteCardsHtml = this.COLOR_THEMES.map(function (th) {
      return (
        '<button type="button" class="theme-palette-card ' + (th.id === currentColor ? 'selected' : '') + '" data-color-theme="' + th.id + '">' +
          '<span class="palette-swatches">' +
            '<span class="swatch-preview" style="background: ' + th.primaryColor + ';"></span>' +
            '<span class="swatch-preview" style="background: ' + th.secondaryColor + ';"></span>' +
          '</span>' +
          '<span class="palette-info">' +
            '<span class="palette-name">' + self.escapeHtml(th.name) + '</span>' +
            '<span class="palette-sub">' + self.escapeHtml(th.market) + '</span>' +
          '</span>' +
          '<span class="palette-check">' + (th.id === currentColor ? '✓' : '') + '</span>' +
        '</button>'
      );
    }).join('');

    containerEl.innerHTML =
      '<div class="theme-mode-tabs" role="tablist">' +
        '<button type="button" class="theme-mode-tab ' + (currentMode === 'light' ? 'active' : '') + '" data-mode="light">☀️ Light</button>' +
        '<button type="button" class="theme-mode-tab ' + (currentMode === 'dark' ? 'active' : '') + '" data-mode="dark">🌙 Dark</button>' +
        '<button type="button" class="theme-mode-tab ' + (currentMode === 'system' ? 'active' : '') + '" data-mode="system">💻 System</button>' +
      '</div>' +
      '<div class="theme-palette-heading" style="text-align: start; margin-top: 10px;">Select Market Palette</div>' +
      '<div class="footer-theme-palette-grid">' +
        paletteCardsHtml +
      '</div>' +
      '<label class="theme-slideshow-row" style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);cursor:pointer;font-size:0.84rem;color:var(--text-main);">' +
        '<span>🎞️ <strong>Banner Photo Slideshow</strong></span>' +
        '<input type="checkbox" class="theme-slideshow-toggle" aria-label="Toggle banner photo slideshow">' +
      '</label>';

    containerEl.querySelectorAll('.theme-mode-tab').forEach(function (tab) {
      tab.addEventListener('click', function (e) {
        e.stopPropagation();
        var htmlTab = /** @type {HTMLElement} */ (tab);
        if (htmlTab.dataset.mode) {
          self.setThemeMode(htmlTab.dataset.mode);
        }
      });
    });

    containerEl.querySelectorAll('.theme-palette-card').forEach(function (card) {
      card.addEventListener('click', function (e) {
        e.stopPropagation();
        var htmlCard = /** @type {HTMLElement} */ (card);
        if (htmlCard.dataset.colorTheme) {
          self.setColorTheme(htmlCard.dataset.colorTheme);
        }
      });
    });

    containerEl.querySelectorAll('.theme-slideshow-toggle').forEach(function (el) {
      var input = /** @type {HTMLInputElement} */ (el);
      input.addEventListener('click', function (e) { e.stopPropagation(); });
      input.addEventListener('change', function (e) {
        e.stopPropagation();
        self.setBannerSlideshowEnabled(Boolean(input.checked));
      });
    });

    this.updateThemePickersUi(containerEl);
  };

  API.updateFooterThemeUi = function () {
    var currentMode = this.getThemeMode();
    var currentColor = this.getColorTheme();
    var effectiveTheme = this.getEffectiveTheme();
    var activeThemeObj = this.COLOR_THEMES.find(function (t) { return t.id === currentColor; }) || this.COLOR_THEMES[0];

    var trigger = document.getElementById('footer-theme-trigger');
    if (trigger) {
      trigger.innerHTML =
        '<span style="display: inline-flex; align-items: center; gap: 4px; vertical-align: middle;">' +
          '<span style="width: 11px; height: 11px; border-radius: 50%; background: ' + activeThemeObj.primaryColor + '; display: inline-block; border: 1.5px solid rgba(255,255,255,0.6);"></span>' +
          '<span style="width: 11px; height: 11px; border-radius: 50%; background: ' + activeThemeObj.secondaryColor + '; display: inline-block; border: 1.5px solid rgba(255,255,255,0.6); margin-left: -5px; margin-inline-start: -5px;"></span>' +
        '</span>' +
        '<span>🎨 Theme &amp; Colors: <strong>' + this.escapeHtml(activeThemeObj.name) + '</strong> (' + (effectiveTheme === 'dark' ? 'Dark' : 'Light') + ')</span>';
    }

    document.querySelectorAll('#footer-theme-panel .theme-mode-tab').forEach(function (tab) {
      var htmlTab = /** @type {HTMLElement} */ (tab);
      htmlTab.classList.toggle('active', htmlTab.dataset.mode === currentMode);
    });

    document.querySelectorAll('#footer-theme-panel .theme-palette-card').forEach(function (card) {
      var htmlCard = /** @type {HTMLElement} */ (card);
      var isSelected = htmlCard.dataset.colorTheme === currentColor;
      htmlCard.classList.toggle('selected', isSelected);
      var check = htmlCard.querySelector('.palette-check');
      if (check) check.textContent = isSelected ? '✓' : '';
    });
  };

  API.renderFooter = function () {
    if (typeof document === 'undefined') return;
    var footer = document.getElementById('site-footer') || document.querySelector('footer.site-footer');
    if (!footer) return;

    var currentLang = (typeof this.getLang === 'function') ? this.getLang() : 'en';
    var self = this;
    var langOptionsHtml = (this.SUPPORTED_LANGUAGES || []).map(function (l) {
      return '<option value="' + l.code + '" ' + (l.code === currentLang ? 'selected' : '') + ' title="' + self.escapeHtml(l.label) + '">🌐 ' + l.short + ' — ' + self.escapeHtml(l.label) + '</option>';
    }).join('');
    var langSelectHtml = '<select id="lang-select" class="lang-select footer-lang-select" aria-label="Language" title="Language / Idioma / 语言">' + langOptionsHtml + '</select>';

    if (!footer.querySelector('.footer-controls')) {
      footer.innerHTML =
        '<div class="container">' +
          '<p><img src="/logo.svg" alt="" class="footer-logo"> <strong>Pickup Baseball Foundation</strong> — <span data-i18n="footer.tagline">' + this.escapeHtml(this.t('footer.tagline', "Building community through America's pastime.")) + '</span></p>' +
          '<div class="footer-controls">' +
            '<div class="footer-theme-wrapper" style="display: flex; justify-content: center; align-items: center; gap: 10px; flex-wrap: wrap;">' +
              '<button type="button" id="footer-theme-trigger" class="footer-theme-btn" aria-label="Change Appearance Theme">🎨 Theme &amp; Colors</button>' +
              langSelectHtml +
            '</div>' +
            '<div id="footer-theme-panel-slot"></div>' +
            '<div id="footer-update-wrapper" class="footer-update-wrapper">' +
              '<button type="button" id="footer-update-btn" class="footer-update-btn" aria-label="Update app to latest version">' +
                '<span class="update-icon">🔄</span> <span class="update-label" data-i18n="footer.update_app">' + this.escapeHtml(this.t('footer.update_app', 'Update App')) + '</span>' +
              '</button>' +
            '</div>' +
            '<div id="footer-update-status" class="footer-update-status" style="display: none;" role="status" aria-live="polite"></div>' +
          '</div>' +
          '<div class="footer-security-badges" aria-label="Independent Security Verifications">' +
            (function () {
              var host = (typeof window !== 'undefined' && window.location && window.location.hostname) || 'pickupbaseballfoundation.org';
              var safeHost = encodeURIComponent(host);
              var escHost = API.escapeHtml(host);
              return '<a href="https://www.ssllabs.com/ssltest/analyze.html?d=' + safeHost + '" target="_blank" rel="noopener noreferrer" class="footer-security-badge" title="Qualys SSL Labs TLS report for ' + escHost + ': Grade A+">' +
                '<span>🔒 SSL Labs</span><span class="footer-security-grade">A+</span>' +
              '</a>' +
              '<a href="https://developer.mozilla.org/en-US/observatory/analyze?host=' + safeHost + '" target="_blank" rel="noopener noreferrer" class="footer-security-badge" title="Mozilla HTTP Observatory scorecard for ' + escHost + ': Grade A+ (Score 105)">' +
                '<span>🛡️ HTTP Observatory</span><span class="footer-security-grade">A+</span>' +
              '</a>' +
              '<a href="https://securityheaders.com/?q=https%3A%2F%2F' + safeHost + '&followRedirects=on" target="_blank" rel="noopener noreferrer" class="footer-security-badge" title="SecurityHeaders.com scan for ' + escHost + ': Grade A+ (6/6 headers green)">' +
                '<span>📋 Security Headers</span><span class="footer-security-grade">A+</span>' +
              '</a>';
            })() +
            '<a href="https://github.com/djrow/pickup-baseball/security" target="_blank" rel="noopener noreferrer" class="footer-security-badge" title="GitHub Security Overview: SECURITY.md policy enabled, private reporting enabled, 0 published advisories">' +
              '<span>✅ CodeQL &amp; Policy</span><span class="footer-security-grade">0 Advisories</span>' +
            '</a>' +
            '<a href="/.well-known/security.txt" target="_blank" rel="noopener noreferrer" class="footer-security-badge" title="RFC 9116 vulnerability disclosure policy (valid through 2027-11-01)">' +
              '<span>security.txt</span><span class="footer-security-grade">Valid</span>' +
            '</a>' +
          '</div>' +
          '<p style="margin-top: 12px; font-size: 0.8rem; color: var(--text-muted); line-height: 1.5;">' +
            '<span data-i18n="footer.about_site">' + this.escapeHtml(this.t('footer.about_site', 'Prototyped with Google Gemini in October 2026 for simplicity and durability. Free & open-source')) + '</span> on <a href="https://github.com/djrow/pickup-baseball" target="_blank" rel="noopener noreferrer" style="color: inherit; text-decoration: underline;">GitHub</a> • <a href="/about.html" data-i18n="nav.about" style="color: inherit; text-decoration: underline;">About Us</a> • <a href="/waiver.html" style="color: inherit; text-decoration: underline;">Player Waiver</a> • <a href="/login.html#erase-data" data-i18n="footer.erase_data" style="color: inherit; text-decoration: underline;">' + this.escapeHtml(this.t('footer.erase_data', 'Erase My Data')) + '</a>.' +
          '</p>' +
          '<p style="margin-top: 6px; font-size: 0.75rem; color: var(--text-muted); line-height: 1.4;">' +
            '<a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener noreferrer" style="color: inherit; text-decoration: underline;" data-i18n="footer.copyright">' + this.escapeHtml(this.t('footer.copyright', '© 2026 Pickup Baseball Foundation. Licensed under Apache License 2.0.')) + '</a> • <span id="footer-app-version" class="footer-app-version" title="Loaded web app version">v' + this.escapeHtml(this.CLIENT_VERSION) + '</span>' +
          '</p>' +
        '</div>';
    } else if (!footer.querySelector('#lang-select')) {
      var themeWrapper = /** @type {HTMLElement|null} */ (footer.querySelector('.footer-theme-wrapper'));
      if (themeWrapper) {
        themeWrapper.style.display = 'flex';
        themeWrapper.style.justifyContent = 'center';
        themeWrapper.style.alignItems = 'center';
        themeWrapper.style.gap = '10px';
        themeWrapper.style.flexWrap = 'wrap';
        themeWrapper.insertAdjacentHTML('beforeend', langSelectHtml);
      }
    }

    var langSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('lang-select'));
    if (langSelect && !langSelect.dataset.bound) {
      langSelect.dataset.bound = '1';
      langSelect.addEventListener('change', function (e) {
        var sel = /** @type {HTMLSelectElement} */ (e.target);
        if (typeof API.setLang === 'function') {
          API.setLang(sel.value);
        }
      });
    }

    this.initFooterThemePicker();
    if (typeof this.initAppUpdater === 'function') {
      this.initAppUpdater();
    }
  };

  API.initHeroBannerSlideshow = function () {
    if (typeof document === 'undefined') return;
    var hero = /** @type {HTMLElement|null} */ (document.querySelector('section.hero'));
    if (!hero || hero.dataset.slideshowInit) return;
    hero.dataset.slideshowInit = '1';

    var bg = document.createElement('div');
    bg.className = 'hero-slideshow-bg';
    bg.setAttribute('aria-hidden', 'true');
    bg.style.display = 'none';

    var slideA = document.createElement('img');
    slideA.className = 'hero-slideshow-slide';
    slideA.alt = '';
    slideA.decoding = 'async';

    var slideB = document.createElement('img');
    slideB.className = 'hero-slideshow-slide';
    slideB.alt = '';
    slideB.decoding = 'async';

    var scrim = document.createElement('div');
    scrim.className = 'hero-slideshow-scrim';

    bg.appendChild(slideA);
    bg.appendChild(slideB);
    bg.appendChild(scrim);
    hero.insertBefore(bg, hero.firstChild);

    var nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'hero-slideshow-next-btn';
    nextBtn.setAttribute('aria-label', 'Switch banner photo');
    nextBtn.textContent = '📷 Next Photo ›';
    nextBtn.style.display = 'none';
    hero.appendChild(nextBtn);

    var slides = [slideA, slideB];
    /** @type {string[]} */
    var urls = [];
    var fetched = false;
    var fetching = false;
    var activeSlot = 0;
    var currentIdx = -1;
    var panToggle = 0;
    var loadSeq = 0;
    /** @type {number|null} */
    var timerId = null;
    var self = this;

    function stopTimer() {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    }

    /**
     * @param {number} excludeIdx
     * @returns {number}
     */
    function pickRandomIndex(excludeIdx) {
      if (urls.length <= 1) return 0;
      if (excludeIdx < 0 || excludeIdx >= urls.length) {
        return Math.floor(Math.random() * urls.length);
      }
      return (excludeIdx + 1 + Math.floor(Math.random() * (urls.length - 1))) % urls.length;
    }

    function showSlideAt(idx) {
      if (urls.length === 0) return;
      var targetUrl = urls[idx];
      var seq = ++loadSeq;
      var nextSlot = activeSlot === 0 ? 1 : 0;
      var nextImg = slides[nextSlot];
      var prevImg = slides[activeSlot];
      nextImg.onload = function () {
        if (seq !== loadSeq) return;
        nextImg.classList.remove('is-panning-left', 'is-panning-right');
        void nextImg.offsetWidth;
        panToggle = 1 - panToggle;
        nextImg.classList.add(panToggle === 0 ? 'is-panning-left' : 'is-panning-right');
        nextImg.classList.add('is-active');
        prevImg.classList.remove('is-active');
        activeSlot = nextSlot;
      };
      nextImg.onerror = function () {
        if (seq !== loadSeq) return;
        urls = urls.filter(function (u) { return u !== targetUrl; });
        nextBtn.style.display = (self.getBannerSlideshowEnabled() && urls.length > 1) ? 'inline-flex' : 'none';
        if (urls.length === 0) {
          stopTimer();
          bg.style.display = 'none';
          return;
        }
        currentIdx = pickRandomIndex(-1);
        showSlideAt(currentIdx);
      };
      nextImg.src = targetUrl;
    }

    function scheduleAutoAdvance() {
      stopTimer();
      var reducedMotion = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (urls.length > 1 && !reducedMotion) {
        timerId = window.setInterval(function () {
          if (urls.length === 0) { stopTimer(); return; }
          currentIdx = pickRandomIndex(currentIdx);
          showSlideAt(currentIdx);
        }, 24000);
      }
    }

    function startSlideshow() {
      stopTimer();
      if (!self.getBannerSlideshowEnabled()) {
        bg.style.display = 'none';
        nextBtn.style.display = 'none';
        return;
      }
      if (!fetched && !fetching) {
        fetching = true;
        fetch('/api/media?type=photo&limit=24', { credentials: 'same-origin' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            fetched = true;
            fetching = false;
            var items = (data && Array.isArray(data.media)) ? data.media : ((data && Array.isArray(data.items)) ? data.items : (Array.isArray(data) ? data : []));
            urls = items
              .filter(function (item) { return item && item.media_type === 'photo' && item.file_url; })
              .map(function (item) { return self.safeUrl ? self.safeUrl(item.file_url) : item.file_url; })
              .filter(Boolean);
            if (self.getBannerSlideshowEnabled() && urls.length > 0) {
              startSlideshow();
            }
          })
          .catch(function () {
            fetched = true;
            fetching = false;
          });
        return;
      }
      if (urls.length === 0) {
        bg.style.display = 'none';
        nextBtn.style.display = 'none';
        return;
      }
      bg.style.display = '';
      nextBtn.style.display = urls.length > 1 ? 'inline-flex' : 'none';
      if (currentIdx < 0 || currentIdx >= urls.length) {
        currentIdx = pickRandomIndex(-1);
      }
      showSlideAt(currentIdx);
      scheduleAutoAdvance();
    }

    nextBtn.addEventListener('click', function () {
      if (urls.length <= 1) return;
      currentIdx = pickRandomIndex(currentIdx);
      showSlideAt(currentIdx);
      scheduleAutoAdvance();
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && self.getBannerSlideshowEnabled() && urls.length > 1) {
        scheduleAutoAdvance();
      }
    });

    window.addEventListener('pbf:banner-slideshow-changed', function () {
      startSlideshow();
    });

    startSlideshow();
  };

  API.initFooterThemePicker = function () {
    if (typeof document === 'undefined') return;
    var trigger = document.getElementById('footer-theme-trigger');
    if (!trigger) return;

    var panel = document.getElementById('footer-theme-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'footer-theme-panel';
      panel.className = 'footer-theme-panel';
      panel.setAttribute('aria-hidden', 'true');

      panel.innerHTML =
        '<div class="footer-theme-header">' +
          '<div class="footer-theme-title">' +
            '<span>⚾</span> <strong>Baseball Colors &amp; Mode</strong>' +
          '</div>' +
          '<button type="button" id="footer-theme-close-btn" class="footer-theme-close" aria-label="Close theme options">✕</button>' +
        '</div>' +
        '<div id="footer-theme-picker-body"></div>';

      var slot = document.getElementById('footer-theme-panel-slot');
      if (slot) {
        slot.appendChild(panel);
      } else if (trigger.parentElement) {
        trigger.parentElement.insertAdjacentElement('afterend', panel);
      }
      var bodyMount = panel.querySelector('#footer-theme-picker-body');
      this.populateThemePicker(bodyMount);
    }

    if (!trigger.dataset.bound) {
      trigger.dataset.bound = '1';
      trigger.addEventListener('click', function (e) {
        e.stopPropagation();
        var isOpen = panel.classList.contains('open');
        panel.classList.toggle('open', !isOpen);
        panel.setAttribute('aria-hidden', String(isOpen));
        trigger.setAttribute('aria-expanded', String(!isOpen));
        if (!isOpen) {
          panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    }

    var closeBtn = document.getElementById('footer-theme-close-btn');
    if (closeBtn && !closeBtn.dataset.bound) {
      closeBtn.dataset.bound = '1';
      closeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        panel.classList.remove('open');
        panel.setAttribute('aria-hidden', 'true');
        trigger.setAttribute('aria-expanded', 'false');
      });
    }

    if (!this._footerThemeGlobalBound) {
      this._footerThemeGlobalBound = true;
      document.addEventListener('click', function (e) {
        var activePanel = document.getElementById('footer-theme-panel');
        var activeTrigger = document.getElementById('footer-theme-trigger');
        var targetNode = /** @type {Node|null} */ (e.target);
        if (activePanel && activePanel.classList.contains('open')) {
          if (targetNode && !activePanel.contains(targetNode) && targetNode !== activeTrigger && (!activeTrigger || !activeTrigger.contains(targetNode))) {
            activePanel.classList.remove('open');
            activePanel.setAttribute('aria-hidden', 'true');
            if (activeTrigger) activeTrigger.setAttribute('aria-expanded', 'false');
          }
        }
      });

      document.addEventListener('keydown', function (e) {
        var activePanel = document.getElementById('footer-theme-panel');
        var activeTrigger = document.getElementById('footer-theme-trigger');
        if (e.key === 'Escape' && activePanel && activePanel.classList.contains('open')) {
          activePanel.classList.remove('open');
          activePanel.setAttribute('aria-hidden', 'true');
          if (activeTrigger) activeTrigger.setAttribute('aria-expanded', 'false');
        }
      });
    }

    this.updateFooterThemeUi();
  };

})();
