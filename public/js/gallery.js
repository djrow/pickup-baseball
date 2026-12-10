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
 * @fileoverview Community Photo & Video Gallery with Full-Width Chronological Carousels.
 * Strict ES6 compatible (no optional chaining or nullish coalescing).
 *
 * TABLE OF CONTENTS:
 * 1. Date Helpers, Ownership Tokens & Pending Moderation Queue (`getSundayOffsetDate`, `renderPendingQueue`)
 * 2. Chronological Album Bookmarks, Photo & Video Carousels (`renderAlbumBookmarks`, `renderPhotos`, `renderVideos`)
 * 3. Carousel Paddles, Lightbox Viewer & Upload/Remote Submission Form (`setupCarouselPaddles`, `setupLightbox`, `setupSubmissionForm`)
 * 4. Toolbar Sorting & Submitter Controls (`setupToolbarListeners`, `renderUserSubmissionsTray`)
 */

(function() {
  'use strict';

  var GalleryUI = API._galleryUi = API._galleryUi || {};
  /** @type {any} */
  var state = GalleryUI.state = GalleryUI.state || {
    currentSortOrder: 'asc',
    galleryMedia: [],
    galleryAlbums: [],
    currentLightboxIndex: -1,
    currentPhotoItems: [],
    currentUser: null,
    selectedFiles: []
  };
  function slugify(text) {
    return String(text || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function formatDisplayDate(dateStr) {
    if (!dateStr) return '';
    try {
      var parts = String(dateStr).split('-');
      if (parts.length === 3) {
        var d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        return new Intl.DateTimeFormat(API.getLang ? API.getLang() : 'en', {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        }).format(d);
      }
    } catch (e) { /* fallback to raw dateStr */ }
    return dateStr;
  }

  function getSundayOffsetDate(sundayOffset) {
    var now = new Date();
    var day = now.getDay(); // 0 is Sunday
    var diffToLastSunday = day === 0 ? 0 : day;
    var targetSunday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToLastSunday - (sundayOffset * 7));
    var y = targetSunday.getFullYear();
    var m = String(targetSunday.getMonth() + 1).padStart(2, '0');
    var d = String(targetSunday.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  GalleryUI.slugify = slugify;
  GalleryUI.formatDisplayDate = formatDisplayDate;
  GalleryUI.getSundayOffsetDate = getSundayOffsetDate;
  GalleryUI.isManagerUser = isManagerUser;
  GalleryUI.canUserDeleteMedia = canUserDeleteMedia;
  GalleryUI.loadGalleryData = loadGalleryData;
  GalleryUI.saveMySubmission = saveMySubmission;
  GalleryUI.handleDeleteMedia = handleDeleteMedia;
  function isManagerUser() {
    var u = state.currentUser || (typeof API !== 'undefined' && (API.currentUser || (API.getCachedUser && API.getCachedUser())));
    return Boolean(u && (u.canManageEvents || u.isAdmin || u.role === 'admin' || u.role === 'organizer'));
  }

  // ---------------------------------------------------------------------------
  // Uploader Ownership & Takedown Token Storage
  // ---------------------------------------------------------------------------
  var SUBMISSIONS_STORAGE_KEY = 'pbf_my_media_submissions';

  function getMySubmissions() {
    try {
      var raw = localStorage.getItem(SUBMISSIONS_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveMySubmission(record) {
    if (!record || !record.id) return;
    try {
      var all = getMySubmissions();
      all[record.id] = Object.assign({}, all[record.id] || {}, record);
      localStorage.setItem(SUBMISSIONS_STORAGE_KEY, JSON.stringify(all));
    } catch (e) { /* localStorage unavailable */ }
  }

  function removeMySubmission(id) {
    try {
      var all = getMySubmissions();
      delete all[id];
      localStorage.setItem(SUBMISSIONS_STORAGE_KEY, JSON.stringify(all));
    } catch (e) { /* localStorage unavailable */ }
  }

  function canUserDeleteMedia(item) {
    if (!item || !item.id) return false;
    if (isManagerUser()) return true;
    if (state.currentUser && item.contributor_id && state.currentUser.id === item.contributor_id) return true;
    var my = getMySubmissions();
    if (my[item.id]) return true;
    return false;
  }

  function getMediaDeleteToken(id) {
    var my = getMySubmissions();
    return (my[id] && my[id].token) ? my[id].token : null;
  }

  // ---------------------------------------------------------------------------
  // 1. Initialization
  // ---------------------------------------------------------------------------
  async function initGallery() {
    try {
      if (typeof API !== 'undefined') {
        if (API.getCachedUser) {
          state.currentUser = API.getCachedUser();
        }
        if (API.currentUser) {
          state.currentUser = API.currentUser;
        }
        if (API.getMe) {
          try {
            var meData = await API.getMe();
            state.currentUser = (meData && meData.user) ? meData.user : (meData && meData.id ? meData : (API.currentUser || state.currentUser));
          } catch (e) {
            state.currentUser = API.currentUser || state.currentUser || null;
          }
        }
        if (API.renderNav) {
          API.renderNav(state.currentUser);
        }
        if (API.renderFooter) {
          API.renderFooter();
        }
      }
    } catch (err) {
      console.warn('[Gallery] Nav init error:', err);
    }

    setupToolbarListeners();
    GalleryUI.setupSubmissionForm();
    GalleryUI.setupLightbox();
    GalleryUI.setupCarouselPaddles();

    try {
      if (typeof API !== 'undefined' && API.getSettings) {
        var appSettings = await API.getSettings();
        var disallowZeroLogin = Boolean(appSettings && appSettings.disallow_zero_login_media);
        var loginNotice = document.getElementById('media-login-required-notice');
        var submitFormEl = document.getElementById('media-submit-form');
        var dropStatusBadge = document.getElementById('media-drop-status-badge');
        if (disallowZeroLogin && !state.currentUser) {
          if (loginNotice) loginNotice.style.display = 'flex';
          if (submitFormEl) submitFormEl.style.display = 'none';
          if (dropStatusBadge) {
            dropStatusBadge.className = 'badge badge-orange';
            dropStatusBadge.textContent = '🔒 Sign-In Required';
          }
        }
      }
    } catch (e) {
      console.warn('[Gallery] Settings lookup failed:', e);
      if (typeof API !== 'undefined' && API.recordDiagnostic) {
        API.recordDiagnostic({ route: '/api/auth/settings', method: 'GET', status: 0, code: 'GALLERY_SETTINGS_FAILED' });
      }
    }

    await loadGalleryData();

    // Check if URL contains an album anchor
    if (window.location.hash && window.location.hash.startsWith('#album-')) {
      var targetSlug = window.location.hash.replace('#album-', '');
      setTimeout(function() {
        GalleryUI.jumpToAlbum(targetSlug);
      }, 400);
    }

    // Check if URL has takedown parameter e.g. /gallery.html?takedown=123&token=abc
    try {
      var urlParams = new URLSearchParams(window.location.search);
      var takedownId = urlParams.get('takedown');
      var takedownToken = urlParams.get('token');
      if (urlParams.has('token') && typeof window.history !== 'undefined' && typeof window.history.replaceState === 'function') {
        try {
          var cleanGalleryUrl = new URL(window.location.href);
          cleanGalleryUrl.searchParams.delete('token');
          window.history.replaceState({}, document.title, cleanGalleryUrl.pathname + cleanGalleryUrl.search + cleanGalleryUrl.hash);
        } catch (e) { /* best-effort URL token strip */ }
      }
      if (takedownId) {
        if (takedownToken) {
          saveMySubmission({ id: parseInt(takedownId, 10), token: takedownToken });
        }
        setTimeout(function() {
          handleDeleteMedia(takedownId, 'submission');
        }, 500);
      }
    } catch (e) {
      console.warn('[Gallery] Takedown URL handling failed:', e);
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Data Fetching & Rendering
  // ---------------------------------------------------------------------------
  async function loadGalleryData() {
    var photosContainer = document.getElementById('photos-albums-container');
    var videosContainer = document.getElementById('videos-grid-container');

    try {
      var data = await API.getMedia({
        order: state.currentSortOrder
      });

      state.galleryMedia = data && data.media ? data.media : [];
      state.galleryAlbums = data && data.albums ? data.albums : [];
      var pendingMedia = data && data.pending ? data.pending : [];

      GalleryUI.renderPendingQueue(pendingMedia);
      GalleryUI.updateCounts();
      GalleryUI.updateTimelineLabels();
      GalleryUI.renderAlbumBookmarks();
      GalleryUI.renderPhotos();
      GalleryUI.renderVideos();
      GalleryUI.populateAlbumSelectOptions();
      renderUserSubmissionsTray();
    } catch (err) {
      console.error('[Gallery] Failed to load media:', err);
      if (photosContainer) {
        photosContainer.innerHTML = '<div class="alert alert-error" style="margin: 20px;">Failed to load photo carousel: ' + API.escapeHtml(err.message || 'Server error') + '</div>';
      }
      if (videosContainer) {
        videosContainer.innerHTML = '<div class="alert alert-error" style="margin: 20px;">Failed to load video carousel.</div>';
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2b. Admin Media Moderation Queue
  // ---------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // 9. Toolbar Controls (Chronological Sort)
  // ---------------------------------------------------------------------------
  function setupToolbarListeners() {
    var sortSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('gallery-sort-select'));

    if (sortSelect) {
      sortSelect.addEventListener('change', async function() {
        state.currentSortOrder = sortSelect.value || 'desc';
        await loadGalleryData();
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 10. Media Deletion & Uploader Takedown
  // ---------------------------------------------------------------------------
  async function handleDeleteMedia(id, mediaType) {
    if (!id) return;
    var typeLabel = mediaType === 'video' ? 'video' : 'photo';
    var isManager = isManagerUser();
    var confirmMsg = isManager
      ? 'Are you sure you want to permanently remove this ' + typeLabel + ' from the display carousel?'
      : 'Are you sure you want to take down your submitted ' + typeLabel + '? It will be permanently removed from the website.';

    var ok = window.PBFDialog
      ? await window.PBFDialog.confirm(confirmMsg, { danger: true })
      : false;
    if (!ok) return;

    var token = getMediaDeleteToken(id);

    try {
      await API.deleteMedia(id, token);
      removeMySubmission(id);
      if (typeof GalleryUI.closeLightbox === 'function') {
        GalleryUI.closeLightbox();
      }
      await loadGalleryData();
      renderUserSubmissionsTray();
      var alertBox = document.getElementById('media-submit-alert');
      if (alertBox) {
        alertBox.innerHTML = '<div class="alert alert-success" style="font-weight: 600;">✓ Submission taken down and permanently removed.</div>';
        setTimeout(function() { alertBox.innerHTML = ''; }, 4000);
      }
    } catch (err) {
      if (window.PBFDialog) window.PBFDialog.toast(err.message || 'Failed to remove ' + typeLabel + '.', { type: 'error' });
    }
  }

  // ---------------------------------------------------------------------------
  // 11. User Submissions & Takedown Manager Tray
  // ---------------------------------------------------------------------------
  function renderUserSubmissionsTray() {
    var container = document.getElementById('user-submissions-container');
    var list = document.getElementById('user-submissions-list');
    var countBadge = document.getElementById('user-submissions-count');
    if (!container || !list) return;

    var mySubs = getMySubmissions();

    // If logged in, also populate items matching state.currentUser.id
    if (state.currentUser && state.currentUser.id && state.galleryMedia && state.galleryMedia.length > 0) {
      state.galleryMedia.forEach(function(item) {
        if (item.contributor_id === state.currentUser.id && !mySubs[item.id]) {
          mySubs[item.id] = {
            id: item.id,
            title: item.title,
            caption: item.caption,
            date_taken: item.date_taken,
            media_type: item.media_type,
            file_url: item.file_url,
            is_approved: item.is_approved
          };
        }
      });
    }

    var myIds = Object.keys(mySubs);
    if (myIds.length === 0) {
      container.style.display = 'none';
      list.innerHTML = '';
      return;
    }

    container.style.display = 'block';
    if (countBadge) {
      countBadge.textContent = myIds.length + ' item' + (myIds.length === 1 ? '' : 's');
    }

    var items = myIds.map(function(id) {
      var local = mySubs[id];
      var live = (state.galleryMedia || []).find(function(m) { return String(m.id) === String(id); });
      return Object.assign({}, local, live || {});
    });

    list.innerHTML = items.map(function(item) {
      var isVideo = item.media_type === 'video' || item.media_type === 'youtube';
      var thumbUrl;
      if (item.media_type === 'youtube') {
        var ytId = API.getYouTubeId ? API.getYouTubeId(item.file_url || item.original_url) : null;
        thumbUrl = ytId ? 'https://img.youtube.com/vi/' + ytId + '/hqdefault.jpg' : '/logo.svg';
      } else {
        thumbUrl = API.safeUrl ? API.safeUrl(item.file_url) : item.file_url;
      }

      var statusBadge = item.is_approved === 1
        ? '<span class="badge badge-green" style="font-size: 0.7rem;">✓ Live in Carousel</span>'
        : '<span class="badge badge-orange" style="font-size: 0.7rem;">🙈 Hidden from Timeline</span>';

      var typeBadge = item.media_type === 'youtube'
        ? '<span class="badge badge-orange" style="font-size: 0.7rem;">▶️ YouTube</span>'
        : (item.media_type === 'video' ? '<span class="badge badge-blue" style="font-size: 0.7rem;">🎬 Video</span>' : '<span class="badge badge-green" style="font-size: 0.7rem;">📷 Photo</span>');

      var title = item.title ? API.escapeHtml(item.title) : (isVideo ? 'Game Video' : 'Game Photo');
      var dateTaken = item.date_taken ? API.escapeHtml(item.date_taken) : '';

      return `
        <div class="card" id="user-sub-${item.id}" style="padding: 10px; margin-bottom: 0; border: 1px solid var(--border); border-radius: var(--radius-sm); display: flex; flex-direction: column; justify-content: space-between;">
          <div>
            <div style="position: relative; width: 100%; aspect-ratio: 16 / 9; border-radius: 4px; overflow: hidden; background: #0c1f1a; margin-bottom: 8px;">
              <img src="${API.escapeHtml(thumbUrl)}" alt="${title}" data-fallback="/logo.svg" style="width: 100%; height: 100%; object-fit: cover; display: block;" loading="lazy">
              <div style="position: absolute; top: 4px; left: 4px; display: flex; gap: 4px; flex-wrap: wrap;">
                ${typeBadge}
                ${statusBadge}
              </div>
            </div>
            <h4 style="font-size: 0.88rem; margin: 0 0 2px 0; color: var(--secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${title}">${title}</h4>
            <div style="font-size: 0.75rem; color: var(--text-muted); margin-bottom: 6px;">📅 ${dateTaken || 'Recent'}</div>
          </div>
          <button type="button" class="btn btn-outline btn-xs btn-user-takedown" data-id="${item.id}" data-type="${item.media_type || 'photo'}" style="color: var(--danger); border-color: #fca5a5; font-weight: 700; width: 100%; margin-top: 6px; padding: 4px 8px;">
            🗑️ Take Down Submission
          </button>
        </div>
      `;
    }).join('');

    list.querySelectorAll('.btn-user-takedown').forEach(function(btn) {
      btn.addEventListener('click', function(e) {
        e.preventDefault();
        var id = btn.getAttribute('data-id');
        var type = btn.getAttribute('data-type');
        handleDeleteMedia(id, type);
      });
    });
  }

  document.addEventListener('DOMContentLoaded', initGallery);
})();
