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
 * Homepage application logic
 */
(function () {
  'use strict';

  let currentFilter = 'all';
  /** @type {any[]} */
  let lastLoadedEvents = [];
  let calendarSyncState = 'syncing'; // 'syncing' | 'synced' | 'offline'
  let lastCloudSyncedAt = 0;
  let hasCachedFallback = false;
  let isSyncInFlight = false;
  let syncLifecycleBound = false;
  /** @type {Record<string, any>|null} */
  let appPublicConfig = null;

  function isAppBpEnabled() {
    return API.isFeatureEnabled('battingPractice', appPublicConfig);
  }

  /**
   * @param {number} epochMs
   */
  function formatSyncTimestamp(epochMs) {
    if (!epochMs || epochMs <= 0) return '';
    const d = new Date(epochMs);
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    try {
      if (sameDay) {
        return new Intl.DateTimeFormat(API.getLang(), { hour: 'numeric', minute: '2-digit' }).format(d);
      }
      return new Intl.DateTimeFormat(API.getLang(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
    } catch (e) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
  }

  function updateSyncPillUi() {
    const pill = document.getElementById('calendar-sync-pill');
    const textEl = document.getElementById('calendar-sync-text');
    if (!pill || !textEl) return;

    pill.classList.remove('is-syncing', 'is-synced', 'is-offline');

    if (calendarSyncState === 'syncing') {
      pill.classList.add('is-syncing');
      textEl.textContent = API.t('calendar.sync_checking', 'Syncing with cloud…');
      pill.title = 'Checking cloud database for latest schedule updates…';
      return;
    }

    if (calendarSyncState === 'synced') {
      pill.classList.add('is-synced');
      const elapsedMs = Math.max(0, Date.now() - lastCloudSyncedAt);
      if (elapsedMs < 60000) {
        textEl.textContent = API.t('calendar.sync_just_now', 'Cloud synced • Just now');
      } else if (elapsedMs < 3600000) {
        const mins = Math.max(1, Math.floor(elapsedMs / 60000));
        textEl.textContent = API.t('calendar.sync_mins_ago', { mins: mins });
      } else {
        textEl.textContent = API.t('calendar.sync_at_time', { time: formatSyncTimestamp(lastCloudSyncedAt) });
      }
      pill.title = 'Calendar matches live cloud schedule (verified ' + formatSyncTimestamp(lastCloudSyncedAt) + '). Click to refresh now.';
      return;
    }

    // Offline or failed cloud fetch
    pill.classList.add('is-offline');
    let cachedEpoch = lastCloudSyncedAt;
    if (!cachedEpoch) {
      try {
        cachedEpoch = parseInt(localStorage.getItem('pickup_cached_events_synced_at') || '0', 10) || 0;
      } catch (e) { /* localStorage unavailable */ }
    }
    if (hasCachedFallback && cachedEpoch > 0) {
      textEl.textContent = API.t('calendar.sync_offline_cached', { time: formatSyncTimestamp(cachedEpoch) });
    } else if (hasCachedFallback) {
      textEl.textContent = API.t('calendar.sync_offline', 'Offline — showing cached schedule');
    } else {
      textEl.textContent = API.t('calendar.sync_offline_empty', 'Offline — unable to reach cloud');
    }
    pill.title = 'Could not reach the cloud database. Showing locally saved schedule — click to retry.';
  }

  function setupCloudSyncLifecycle() {
    if (syncLifecycleBound) return;
    const pill = document.getElementById('calendar-sync-pill');
    if (pill) {
      pill.addEventListener('click', function () {
        loadEvents(false, true);
      });
    }

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        updateSyncPillUi();
        if (Date.now() - lastCloudSyncedAt > 30000) {
          loadEvents(false, true);
        }
      }
    });

    window.addEventListener('online', function () {
      loadEvents(false, true);
    });

    window.addEventListener('offline', function () {
      calendarSyncState = 'offline';
      updateSyncPillUi();
    });

    setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      updateSyncPillUi();
      if (navigator.onLine !== false && (Date.now() - lastCloudSyncedAt > 900000)) {
        loadEvents(false, true);
      }
    }, 30000);

    syncLifecycleBound = true;
  }

  /**
   * @param {PBFUser|null|undefined} member
   */
  function applyMemberToHomeUi(member) {
    API.renderNav(member || null);
    const heroBtn = /** @type {HTMLAnchorElement|null} */ (document.getElementById('hero-login-btn'));
    const loginCard = document.getElementById('home-login-card');
    if (heroBtn) {
      if (member) {
        heroBtn.style.display = 'none';
        if (loginCard) loginCard.style.display = 'none';
      } else {
        heroBtn.style.display = '';
        if (loginCard) loginCard.style.display = '';
        heroBtn.setAttribute('data-i18n', 'hero.login_btn');
        heroBtn.textContent = API.t('hero.login_btn');
        heroBtn.href = '/login.html';
      }
    }
    const feedAdminActions = document.getElementById('feed-admin-actions');
    if (feedAdminActions) {
      feedAdminActions.style.display = (member && member.canManageEvents) ? '' : 'none';
    }
  }

  async function initHome() {
    // Instant 0ms render from local cache on weak mobile connections
    const cachedMember = API.getCachedUser();
    if (cachedMember) {
      API.currentUser = cachedMember;
      applyMemberToHomeUi(cachedMember);
    } else {
      API.renderNav(null);
    }

    setupFilters();
    setupCalendarControls();
    setupCloudSyncLifecycle();
    if (window.WeatherService && typeof window.WeatherService.prefetchDefault === 'function') {
      window.WeatherService.prefetchDefault();
    }
    if (typeof API.getPublicConfig === 'function') {
      API.getPublicConfig().then(function (cfg) {
        appPublicConfig = cfg;
        if (!isAppBpEnabled()) {
          const routineBpLink = document.getElementById('routine-bp-link');
          if (routineBpLink) routineBpLink.style.display = 'none';
          renderCalendar();
        }
      }).catch(function () {});
    }
    loadCommunityFeed();

    window.addEventListener('pickup:langchange', () => {
      applyMemberToHomeUi(API.currentUser);
      updateSyncPillUi();
      const subPanel = document.getElementById('calendar-subscribe-panel');
      if (subPanel && subPanel.style.display !== 'none') {
        renderSubscribePanel();
      }
      renderEventsView(lastLoadedEvents);
      loadCommunityFeed();
    });

    // Check if arrived via magic link login or successful code verification
    const urlParams = new URLSearchParams(window.location.search);
    const justLoggedIn = urlParams.get('logged_in') === '1';
    if (justLoggedIn) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    // Single API request fetches both events AND current session user
    await loadEvents(justLoggedIn);
  }

  function setupFilters() {
    // If user navigated with legacy filter=past or #archive, redirect to the dedicated archive page
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('filter') === 'past' || window.location.hash === '#archive') {
      window.location.href = '/archive.html';
    }
  }

  /**
   * Populate the right-rail "This Sunday" live telemetry & quick-RSVP card
   * @param {any[]} events
   */
  function renderNextSundayRailCard(events) {
    const card = document.getElementById('home-next-sunday-card');
    if (!card) return;
    const list = Array.isArray(events) ? events : [];
    const nowCutoff = Date.now() - (4 * 60 * 60 * 1000);
    const upcoming = list
      .filter(function (ev) { return ev && ev.event_date && new Date(ev.event_date).getTime() >= nowCutoff; })
      .sort(function (a, b) { return new Date(a.event_date).getTime() - new Date(b.event_date).getTime(); });
    const nextEv = upcoming[0] || list[0] || null;

    const eyebrowEl = document.getElementById('home-ns-eyebrow');
    const titleEl = document.getElementById('home-ns-title');
    const metaEl = document.getElementById('home-ns-meta');
    const weatherEl = document.getElementById('home-ns-weather');
    const fieldEl = document.getElementById('home-ns-field');
    const rosterEl = document.getElementById('home-ns-roster');
    const sunEl = document.getElementById('home-ns-sunlight');
    const ctaEl = /** @type {HTMLAnchorElement|null} */ (document.getElementById('home-ns-cta'));
    const heroJoinBtn = /** @type {HTMLAnchorElement|null} */ (document.getElementById('hero-join-sunday-btn'));
    const bpLinkEl = /** @type {HTMLAnchorElement|null} */ (document.getElementById('home-ns-bp-link'));
    const mapLinkEl = /** @type {HTMLAnchorElement|null} */ (document.getElementById('home-ns-map-link'));

    if (!nextEv) {
      if (eyebrowEl) eyebrowEl.textContent = 'Upcoming Schedule';
      if (titleEl) titleEl.textContent = 'Check the Game Calendar';
      if (metaEl) metaEl.textContent = 'Sundays at Noon · Bushrod Park Field 1';
      if (weatherEl) weatherEl.textContent = '—';
      if (fieldEl) fieldEl.textContent = 'TBA';
      if (rosterEl) rosterEl.textContent = '—';
      if (sunEl) sunEl.style.display = 'none';
      return;
    }

    const isRainout = nextEv.status === 'rainout';
    const eventUrl = '/event.html?id=' + encodeURIComponent(String(nextEv.id));
    if (eyebrowEl) {
      eyebrowEl.textContent = isRainout ? '🌧️ Rained Out' : (upcoming.length > 0 ? 'Next Game' : 'Most Recent Game');
    }
    if (titleEl) titleEl.textContent = API.translateEventTitle(nextEv);
    if (metaEl) {
      metaEl.textContent = API.formatDateTime(nextEv.event_date) + (nextEv.location ? (' · ' + nextEv.location) : '');
    }
    if (ctaEl) {
      ctaEl.href = eventUrl;
      ctaEl.textContent = isRainout ? 'View Rainout Update →' : (API.t('event.join_us_heading', 'Join Us This Sunday') + ' →');
    }
    if (heroJoinBtn) {
      heroJoinBtn.href = eventUrl;
    }
    if (bpLinkEl) {
      bpLinkEl.style.display = isAppBpEnabled() ? '' : 'none';
      bpLinkEl.href = eventUrl + '#bp-order-section';
    }
    if (mapLinkEl) {
      const safeMap = API.safeUrl(nextEv.location_url);
      if (safeMap) {
        mapLinkEl.href = safeMap;
        mapLinkEl.style.display = '';
      } else if (nextEv.location) {
        mapLinkEl.href = 'https://maps.google.com/?q=' + encodeURIComponent(nextEv.location);
        mapLinkEl.style.display = '';
      } else {
        mapLinkEl.style.display = 'none';
      }
    }

    const pCount = nextEv.attendee_count != null ? Number(nextEv.attendee_count) : 0;
    const maxP = nextEv.max_players ? ('/' + nextEv.max_players) : '';
    if (rosterEl) rosterEl.textContent = String(pCount) + maxP;
    if (weatherEl) weatherEl.textContent = '…';
    if (fieldEl) fieldEl.textContent = isRainout ? 'Wet' : '…';

    if (window.WeatherService && typeof window.WeatherService.getForecastForGame === 'function') {
      const getRailUpdatedEl = function () {
        let updEl = document.getElementById('home-ns-weather-updated');
        if (!updEl && sunEl && sunEl.parentNode) {
          updEl = document.createElement('div');
          updEl.id = 'home-ns-weather-updated';
          updEl.className = 'weather-updated-row weather-updated-row-rail';
          sunEl.parentNode.insertBefore(updEl, sunEl.nextSibling);
        }
        return updEl;
      };
      const applyRailWeather = function (fc) {
        const updEl = getRailUpdatedEl();
        if (!fc || !fc.available) {
          if (weatherEl) weatherEl.textContent = '10d out';
          if (fieldEl) fieldEl.textContent = isRainout ? 'Called' : 'Pending';
          if (sunEl) sunEl.style.display = 'none';
          if (updEl) updEl.innerHTML = '';
          if (typeof window.WeatherService.syncUpdatedStampVisibility === 'function') {
            window.WeatherService.syncUpdatedStampVisibility();
          }
          return;
        }
        if (weatherEl) weatherEl.textContent = fc.emoji + ' ' + fc.temperature + '°F';
        if (fieldEl) {
          const esm = Number(fc.effectiveMoisture || 0);
          fieldEl.textContent = esm >= 0.22 ? ('Soggy ' + esm.toFixed(2) + '"') : (esm >= 0.08 ? ('Damp ' + esm.toFixed(2) + '"') : 'Dry');
        }
        if (sunEl && fc.sunlight) {
          const parts = ['☀️ ' + fc.sunlight.headline];
          if (fc.sunlight.sunset) parts.push('Sunset ' + fc.sunlight.sunset);
          if (fc.rainfall5Day != null && fc.rainfall5Day >= 0.5) parts.push('5d rain ' + Number(fc.rainfall5Day).toFixed(2) + '"');
          sunEl.textContent = parts.join(' · ');
          sunEl.style.display = 'block';
        }
        if (updEl && typeof window.WeatherService.renderUpdatedStampHtml === 'function') {
          updEl.innerHTML = window.WeatherService.renderUpdatedStampHtml(fc.updatedAt, 'home-ns-weather', 10);
        }
        if (typeof window.WeatherService.syncUpdatedStampVisibility === 'function') {
          window.WeatherService.syncUpdatedStampVisibility();
        }
      };
      window.WeatherService.getForecastForGame(nextEv.event_date, nextEv.location, applyRailWeather).then(applyRailWeather).catch(function () {
        if (weatherEl) weatherEl.textContent = '—';
        if (fieldEl) fieldEl.textContent = '—';
      });
    }
  }

  /**
   * @param {any[]} events
   */
  function renderEventsView(events) {
    lastLoadedEvents = events || [];
    renderNextSundayRailCard(lastLoadedEvents);
    renderCalendar(lastLoadedEvents);
  }

  async function loadEvents(justLoggedIn = false, isBackgroundRefresh = false) {
    if (isSyncInFlight) return;
    isSyncInFlight = true;

    const cacheKey = `pickup_cached_events_${currentFilter}`;

    if (!isBackgroundRefresh) {
      try {
        const cachedRaw = localStorage.getItem(cacheKey);
        if (cachedRaw) {
          const cachedEvents = JSON.parse(cachedRaw);
          if (Array.isArray(cachedEvents) && cachedEvents.length > 0) {
            hasCachedFallback = true;
            renderEventsView(cachedEvents);
          }
        }
      } catch (e) { /* localStorage unavailable or invalid cached JSON */ }
    }

    calendarSyncState = 'syncing';
    updateSyncPillUi();

    try {
      const data = await API.getEvents(currentFilter);
      const events = data.events || [];

      if (data.user !== undefined) {
        applyMemberToHomeUi(data.user);
        const openSubPanel = document.getElementById('calendar-subscribe-panel');
        if (openSubPanel && openSubPanel.style.display !== 'none') {
          renderSubscribePanel();
        }
        if (justLoggedIn) {
          const banner = document.getElementById('login-success-banner');
          if (banner) {
            banner.style.display = 'block';
            const displayName = data.user ? API.formatDisplayName(data.user.name, 'Player') : 'Player';
            banner.innerHTML = `🎉 <strong>${API.escapeHtml(API.t('home.welcome_signed_in', { name: displayName }))}</strong>`;
          }
        }
      }

      lastCloudSyncedAt = Date.now();
      hasCachedFallback = events.length > 0;
      calendarSyncState = 'synced';
      updateSyncPillUi();

      try {
        localStorage.setItem(cacheKey, JSON.stringify(events));
        localStorage.setItem('pickup_cached_events_synced_at', String(lastCloudSyncedAt));
      } catch (e) { /* storage quota / private mode */ }

      renderEventsView(events);
    } catch (err) {
      console.error('Error loading games:', err);
      calendarSyncState = 'offline';
      updateSyncPillUi();
    } finally {
      isSyncInFlight = false;
    }
  }

  document.addEventListener('DOMContentLoaded', initHome);


  var AppUI = API._appUi = API._appUi || {};
  AppUI.isAppBpEnabled = isAppBpEnabled;
  var renderSubscribePanel = function (p, o) { return AppUI.renderSubscribePanel(p, o); };
  var setupCalendarControls = AppUI.setupCalendarControls || function () {};
  var renderCalendar = AppUI.renderCalendar || function () {};
  // =============================================================================
  // Community Highlights & RSS Feed Module
  // =============================================================================

  async function loadCommunityFeed() {
    const container = document.getElementById('feed-posts-container');
    if (!container) return;

    try {
      const data = await API.getPosts();
      const posts = (data && data.posts) ? data.posts : [];
      renderFeedPosts(posts);
    } catch (err) {
      console.error('Error loading community highlights:', err);
      if (container) {
        container.innerHTML = `
          <div class="feed-empty-state">
            <div class="feed-empty-state-icon">📡</div>
            <div class="feed-empty-state-title">${API.escapeHtml(API.t('feed.no_posts_title', 'No Highlights Posted Yet'))}</div>
            <p class="feed-empty-state-desc">${API.escapeHtml(API.t('feed.no_posts_desc', 'Check back soon for game recaps, photo albums, video clips, and announcements!'))}</p>
          </div>
        `;
      }
    }
  }

  /**
   * @param {any[]} posts
   */
  function renderFeedPosts(posts) {
    const container = document.getElementById('feed-posts-container');
    if (!container) return;

    if (!posts || posts.length === 0) {
      container.innerHTML = `
        <div class="feed-empty-state">
          <div class="feed-empty-state-icon">⚾</div>
          <div class="feed-empty-state-title">${API.escapeHtml(API.t('feed.no_posts_title', 'No Highlights Posted Yet'))}</div>
          <p class="feed-empty-state-desc">${API.escapeHtml(API.t('feed.no_posts_desc', 'Check back soon for game recaps, photo albums, video clips, and announcements!'))}</p>
        </div>
      `;
      return;
    }

    const isManager = Boolean(API.currentUser && API.currentUser.canManageEvents);

    const cardsHtml = posts.map(post => {
      const mUrl = post.media_url ? String(post.media_url).trim() : '';
      const mType = post.media_type || API.parseMediaType(mUrl);
      let mediaHtml = '';

      if (mUrl) {
        if (mType === 'youtube') {
          const embedUrl = API.getYouTubeEmbedUrl(mUrl);
          if (embedUrl) {
            mediaHtml = `
              <div class="feed-post-media feed-media-youtube">
                <iframe src="${API.escapeHtml(embedUrl)}" title="${API.escapeHtml(post.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe>
              </div>
            `;
          }
        } else if (mType === 'image') {
          const safeImg = API.safeUrl(mUrl);
          if (safeImg) {
            mediaHtml = `
              <div class="feed-post-media">
                <a href="${API.escapeHtml(safeImg)}" target="_blank" rel="noopener noreferrer">
                  <img src="${API.escapeHtml(safeImg)}" alt="${API.escapeHtml(post.title)}" class="feed-post-img" loading="lazy" />
                </a>
              </div>
            `;
          }
        } else if (mType === 'video') {
          const safeVid = API.safeUrl(mUrl);
          if (safeVid) {
            mediaHtml = `
              <div class="feed-post-media">
                <video src="${API.escapeHtml(safeVid)}" class="feed-post-video" controls playsinline preload="metadata"></video>
              </div>
            `;
          }
        } else if (mType === 'audio') {
          const safeAud = API.safeUrl(mUrl);
          if (safeAud) {
            mediaHtml = `
              <div class="feed-post-audio-container">
                <audio src="${API.escapeHtml(safeAud)}" class="feed-post-audio" controls preload="metadata"></audio>
              </div>
            `;
          }
        }
      }

      let dateStr = '';
      if (post.created_at) {
        const d = new Date(post.created_at);
        if (!isNaN(d.getTime())) {
          try {
            dateStr = new Intl.DateTimeFormat(API.getLang(), { month: 'short', day: 'numeric', year: 'numeric' }).format(d);
          } catch (e) {
            dateStr = d.toLocaleDateString();
          }
        }
      }

      const authorDisplay = post.author_name ? API.escapeHtml(API.formatDisplayName(post.author_name, 'Organizer')) : 'Organizer';

      let gameBadgeHtml = '';
      if (post.event_id) {
        const evTitle = post.event_title ? API.escapeHtml(post.event_title) : API.t('feed.game_badge', '⚾ Game Link');
        gameBadgeHtml = `
          <a href="/event.html?id=${encodeURIComponent(post.event_id)}" class="feed-post-game-tag">
            ⚾ ${evTitle}
          </a>
        `;
      }

      let adminDeleteBtn = '';
      if (isManager) {
        adminDeleteBtn = `
          <button type="button" class="btn btn-outline btn-sm feed-delete-btn" data-post-id="${API.escapeHtml(String(post.id))}" style="color: #ef4444; border-color: #fca5a5; padding: 2px 8px; font-size: 0.75rem;">
            🗑️ ${API.escapeHtml(API.t('feed.delete_btn', 'Delete'))}
          </button>
        `;
      }

      return `
        <article class="feed-post-card" id="post-${API.escapeHtml(String(post.id))}">
          ${mediaHtml}
          <div class="feed-post-body">
            <div class="feed-post-meta">
              <span>By <strong>${authorDisplay}</strong></span>
              <span>${API.escapeHtml(dateStr)}</span>
            </div>
            ${gameBadgeHtml}
            <h3 class="feed-post-title">${API.escapeHtml(post.title)}</h3>
            <p class="feed-post-text">${API.escapeHtml(post.content)}</p>
            ${isManager ? `
              <div class="feed-post-footer">
                <span style="font-size: 0.75rem; color: var(--text-muted);">Post ID #${API.escapeHtml(String(post.id))}</span>
                ${adminDeleteBtn}
              </div>
            ` : ''}
          </div>
        </article>
      `;
    }).join('');

    container.innerHTML = `
      <div class="feed-posts-grid">
        ${cardsHtml}
      </div>
    `;

    // Attach delete listeners
    if (isManager) {
      container.querySelectorAll('.feed-delete-btn').forEach(node => {
        const btn = /** @type {HTMLButtonElement} */ (node);
        btn.addEventListener('click', async (e) => {
          e.preventDefault();
          const postId = btn.getAttribute('data-post-id');
          if (!postId) return;
          const ok = window.PBFDialog
            ? await window.PBFDialog.confirm(API.t('feed.confirm_delete', 'Delete this highlight from the community feed and RSS?'), { danger: true })
            : false;
          if (!ok) {
            return;
          }
          try {
            btn.disabled = true;
            await API.deletePost(postId);
            await loadCommunityFeed();
          } catch (err) {
            const errObj = /** @type {any} */ (err);
            if (window.PBFDialog) {
              window.PBFDialog.toast((errObj && errObj.message) || API.t('feed.delete_failed', 'Failed to delete post.'), { type: 'error' });
            }
            btn.disabled = false;
          }
        });
      });
    }
  }

  async function loadMailingListCount() {
    const link = document.getElementById('mailing-list-link');
    if (!link) return;
    try {
      const res = await fetch('/api/mailing-list/count');
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data.count === 'number' && data.count >= 0) {
        let badge = /** @type {HTMLElement | null} */ (link.querySelector('.mailing-list-count'));
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'mailing-list-count';
          badge.style.fontWeight = '700';
          link.appendChild(badge);
        }
        badge.textContent = ' (' + data.count + ')';
      }
    } catch (e) { /* ignore non-critical mailing list count failure */ }
  }

  loadMailingListCount();
})();
