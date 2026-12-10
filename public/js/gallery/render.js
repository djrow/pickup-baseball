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
 * @fileoverview Gallery Page — Pending Queue, Album Bookmarks, Carousels & Lightbox.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;
  var API = root.API = root.API || /** @type {any} */ ({});
  var GalleryUI = API._galleryUi = API._galleryUi || {};
  var state = GalleryUI.state = GalleryUI.state || {
    currentSortOrder: 'asc',
    galleryMedia: [],
    galleryAlbums: [],
    currentLightboxIndex: -1,
    currentPhotoItems: [],
    currentUser: null,
    selectedFiles: []
  };
  function slugify(t) { return GalleryUI.slugify(t); }
  function formatDisplayDate(d) { return GalleryUI.formatDisplayDate(d); }
  function isManagerUser() { return GalleryUI.isManagerUser(); }
  function canUserDeleteMedia(i) { return GalleryUI.canUserDeleteMedia(i); }
  function loadGalleryData() { return GalleryUI.loadGalleryData(); }

  function renderPendingQueue(pendingList) {
    var queueSection = document.getElementById('media-moderation-queue');
    var listContainer = document.getElementById('pending-media-list');
    var countBadge = document.getElementById('pending-count-badge');
    var isManager = isManagerUser();

    if (!queueSection || !listContainer) return;

    if (!isManager || !pendingList || pendingList.length === 0) {
      queueSection.style.display = 'none';
      return;
    }

    queueSection.style.display = 'block';
    if (countBadge) countBadge.textContent = pendingList.length + ' Hidden from Timeline';

    var pendingAbbr = API.abbreviateDisplayNames ? API.abbreviateDisplayNames(pendingList, 'contributor_name', 'user_id', 'Community User') : [];
    var html = pendingList.map(function(item, pIdx) {
      var dateLabel = formatDisplayDate(item.date_taken);
      var contributor = item.contributor_name
        ? API.escapeHtml(pendingAbbr[pIdx] || API.formatDisplayName(item.contributor_name, 'Community User'))
        : 'Community User';
      var title = item.title ? API.escapeHtml(item.title) : (item.media_type === 'youtube' ? 'YouTube Video' : 'Photo Submission');
      var album = item.album ? API.escapeHtml(item.album) : 'General';
      var thumbHtml;

      if (item.media_type === 'youtube') {
        var ytId = API.getYouTubeId ? API.getYouTubeId(item.file_url || item.original_url) : null;
        if (!ytId) {
          var m = String(item.file_url || item.original_url || '').match(/([\w-]{11})/);
          ytId = m ? m[1] : '';
        }
        var thumbUrl = ytId ? 'https://img.youtube.com/vi/' + ytId + '/hqdefault.jpg' : '/logo.svg';
        thumbHtml = '<img src="' + API.escapeHtml(thumbUrl) + '" alt="' + title + '" class="pending-media-thumb">';
      } else {
        var safeImgUrl = (API.safeUrl ? API.safeUrl(item.file_url) : item.file_url) || '/logo.svg';
        thumbHtml = '<img src="' + API.escapeHtml(safeImgUrl) + '" alt="' + title + '" class="pending-media-thumb">';
      }

      return `
        <div class="pending-media-card" id="pending-card-${item.id}">
          <div class="pending-media-thumb-wrap">
            ${thumbHtml}
            <span class="badge badge-yellow" style="position: absolute; top: 6px; left: 6px; font-size: 0.72rem; font-weight: 700;">⏳ Awaiting Approval</span>
          </div>
          <div class="pending-media-body">
            <div style="font-weight: 700; font-size: 0.92rem; color: var(--secondary);">${title}</div>
            <div style="font-size: 0.78rem; color: var(--text-muted);">
              <span>📅 ${API.escapeHtml(dateLabel)}</span> &bull; <span>📌 ${album}</span>
            </div>
            <div style="font-size: 0.78rem; color: var(--text-muted);">By ${contributor}</div>
            ${item.caption ? `<div style="font-size: 0.8rem; color: var(--text-main); margin-top: 4px; font-style: italic;">"${API.escapeHtml(item.caption)}"</div>` : ''}
            <div class="pending-media-actions">
              <button type="button" class="btn-approve-media" data-media-id="${item.id}">
                ✓ Approve
              </button>
              <button type="button" class="btn-reject-media" data-media-id="${item.id}">
                ✕ Reject
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    listContainer.innerHTML = html;

    listContainer.querySelectorAll('.btn-approve-media').forEach(function(node) {
      var btn = /** @type {HTMLButtonElement} */ (node);
      btn.addEventListener('click', async function() {
        var id = btn.getAttribute('data-media-id') || '';
        btn.disabled = true;
        btn.textContent = 'Approving...';
        try {
          await API.approveMedia(id);
          await loadGalleryData();
        } catch (e) {
          var errObj = /** @type {any} */ (e);
          if (window.PBFDialog) window.PBFDialog.toast((errObj && errObj.message) || 'Failed to approve media.', { type: 'error' });
          btn.disabled = false;
          btn.textContent = '✓ Approve';
        }
      });
    });

    listContainer.querySelectorAll('.btn-reject-media').forEach(function(node) {
      var btn = /** @type {HTMLButtonElement} */ (node);
      btn.addEventListener('click', async function() {
        var id = btn.getAttribute('data-media-id') || '';
        var ok = window.PBFDialog
          ? await window.PBFDialog.confirm('Reject and permanently delete this pending submission?', { danger: true })
          : false;
        if (!ok) return;
        btn.disabled = true;
        btn.textContent = 'Rejecting...';
        try {
          await API.deleteMedia(id);
          await loadGalleryData();
        } catch (e) {
          var errObj = /** @type {any} */ (e);
          if (window.PBFDialog) window.PBFDialog.toast((errObj && errObj.message) || 'Failed to reject media.', { type: 'error' });
          btn.disabled = false;
          btn.textContent = '✕ Reject';
        }
      });
    });
  }

  function updateCounts() {
    var photoCount = 0;
    var videoCount = 0;
    for (var i = 0; i < state.galleryMedia.length; i++) {
      if (state.galleryMedia[i].media_type === 'photo') photoCount++;
      if (state.galleryMedia[i].media_type === 'video' || state.galleryMedia[i].media_type === 'youtube') videoCount++;
    }

    var countAll = document.getElementById('count-all');
    var countPhotos = document.getElementById('count-photos');
    var countVideos = document.getElementById('count-videos');

    if (countAll) countAll.textContent = String(state.galleryMedia.length);
    if (countPhotos) countPhotos.textContent = String(photoCount);
    if (countVideos) countVideos.textContent = String(videoCount);
  }

  function updateTimelineLabels() {
    var isAsc = state.currentSortOrder === 'asc';

    // Photos Ribbon & Edge Hint labels (Earlier on Left, Later on Right by default)
    var pRibbonLeft = document.getElementById('photos-ribbon-left-text');
    var pRibbonRight = document.getElementById('photos-ribbon-right-text');
    var pEdgeLeft = document.getElementById('photos-edge-left-label');
    var pEdgeRight = document.getElementById('photos-edge-right-label');

    if (pRibbonLeft) pRibbonLeft.textContent = isAsc ? 'Earlier (Past Moments)' : 'Later (Newer Moments)';
    if (pRibbonRight) pRibbonRight.textContent = isAsc ? 'Later (Recent Moments)' : 'Earlier (Past Moments)';
    if (pEdgeLeft) pEdgeLeft.textContent = isAsc ? 'Earlier' : 'Newer';
    if (pEdgeRight) pEdgeRight.textContent = isAsc ? 'Later' : 'Earlier';

    // Videos Ribbon & Edge Hint labels
    var vRibbonLeft = document.getElementById('videos-ribbon-left-text');
    var vRibbonRight = document.getElementById('videos-ribbon-right-text');
    var vEdgeLeft = document.getElementById('videos-edge-left-label');
    var vEdgeRight = document.getElementById('videos-edge-right-label');

    if (vRibbonLeft) vRibbonLeft.textContent = isAsc ? 'Earlier (Past Releases)' : 'Later (Recent Releases)';
    if (vRibbonRight) vRibbonRight.textContent = isAsc ? 'Later (Recent Releases)' : 'Earlier (Past Releases)';
    if (vEdgeLeft) vEdgeLeft.textContent = isAsc ? 'Earlier' : 'Newer';
    if (vEdgeRight) vEdgeRight.textContent = isAsc ? 'Later' : 'Earlier';
  }

  // ---------------------------------------------------------------------------
  // 3. Album Bookmarks Bar (Quick Jump Navigation into Photo Carousel)
  // ---------------------------------------------------------------------------
  function renderAlbumBookmarks() {
    var container = document.getElementById('album-bookmarks-bar');
    if (!container) return;

    var photoCount = 0;
    for (var i = 0; i < state.galleryMedia.length; i++) {
      if (state.galleryMedia[i].media_type === 'photo') photoCount++;
    }

    var html = '<button type="button" class="album-bookmark-pill active" data-album="all"><span>🌟 All Albums (' + photoCount + ')</span></button>';

    if (state.galleryAlbums && state.galleryAlbums.length > 0) {
      for (var a = 0; a < state.galleryAlbums.length; a++) {
        var alb = state.galleryAlbums[a];
        var slug = slugify(alb.album);
        html += '<button type="button" class="album-bookmark-pill" data-album-slug="' + API.escapeHtml(slug) + '" data-album-name="' + API.escapeHtml(alb.album) + '">';
        html += '<span>📌 ' + API.escapeHtml(alb.album) + '</span>';
        html += '<span class="badge" style="background: rgba(0,56,49,0.12); color: var(--secondary); font-size: 0.75rem; margin-left: 4px;">' + alb.count + '</span>';
        html += '</button>';
      }
    }

    container.innerHTML = html;

    container.querySelectorAll('.album-bookmark-pill').forEach(function(btn) {
      btn.addEventListener('click', function() {
        container.querySelectorAll('.album-bookmark-pill').forEach(function(b) { b.classList.remove('active'); });
        btn.classList.add('active');

        var slug = btn.getAttribute('data-album-slug');
        if (!slug || slug === 'all') {
          jumpToAlbum('all');
        } else {
          jumpToAlbum(slug);
        }
      });
    });
  }

  /**
   * Jump photo carousel directly to the first photo in that particular album.
   */
  function jumpToAlbum(slug) {
    var photoTrack = document.getElementById('photos-albums-container');
    if (!photoTrack) return;

    if (!slug || slug === 'all') {
      photoTrack.scrollTo({ left: 0, behavior: 'smooth' });
      highlightActiveBookmark('all');
      if (history.pushState) history.pushState(null, null, '#');
      return;
    }

    // Find the first photo card belonging to this album safely without selector interpolation
    var targetCard = null;
    var cards = photoTrack.querySelectorAll('.photo-card');
    for (var ci = 0; ci < cards.length; ci++) {
      if (cards[ci].getAttribute('data-album-slug') === String(slug)) {
        targetCard = cards[ci];
        break;
      }
    }
    if (targetCard) {
      // Calculate scroll offset within horizontal track
      var targetOffsetLeft = targetCard.offsetLeft - photoTrack.offsetLeft;
      photoTrack.scrollTo({
        left: Math.max(0, targetOffsetLeft - 16),
        behavior: 'smooth'
      });

      // Provide visual flash highlight on the targeted photo
      targetCard.classList.add('photo-jump-focus');
      setTimeout(function() {
        targetCard.classList.remove('photo-jump-focus');
      }, 1900);

      highlightActiveBookmark(slug);

      if (history.pushState) {
        history.pushState(null, null, '#album-' + slug);
      }
    }
  }

  function highlightActiveBookmark(slug) {
    var container = document.getElementById('album-bookmarks-bar');
    if (!container) return;

    container.querySelectorAll('.album-bookmark-pill').forEach(function(btn) {
      var s = btn.getAttribute('data-album-slug');
      if ((!slug || slug === 'all') && (!s || s === 'all')) {
        btn.classList.add('active');
        btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      } else if (s === slug) {
        btn.classList.add('active');
        btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      } else {
        btn.classList.remove('active');
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Render Photo Carousel (Full-Width, Compact Vertical Height, Horizontal)
  // ---------------------------------------------------------------------------
  function renderPhotos() {
    var container = document.getElementById('photos-albums-container');
    var section = document.getElementById('photos-section');
    if (!container || !section) return;

    var photos = [];
    for (var i = 0; i < state.galleryMedia.length; i++) {
      var item = state.galleryMedia[i];
      if (item.media_type === 'photo') {
        photos.push(item);
      }
    }

    state.currentPhotoItems = photos;

    if (photos.length === 0) {
      container.innerHTML = '<div style="padding: 40px; text-align: center; color: var(--text-muted); width: 100%;"><span style="font-size: 1.8rem;">📸</span><br>No photos uploaded yet. Use the media drop below to add Sunday game memories!</div>';
      updateCarouselEdgeHints(container, 'photos-paddle-prev', 'photos-paddle-next', 'photos-edge-left', 'photos-edge-right');
      return;
    }

    var isManager = isManagerUser();
    var _photoAbbr = API.abbreviateDisplayNames ? API.abbreviateDisplayNames(photos, 'contributor_name', 'user_id', 'Community') : [];

    var html = photos.map(function(pt, idx) {
      var ptDate = formatDisplayDate(pt.date_taken);
      var ptTitle = pt.title ? API.escapeHtml(pt.title) : '';
      var ptAlbum = pt.album || 'General';
      var ptAlbumSlug = slugify(ptAlbum);
      var safeImgUrl = (API.safeUrl ? API.safeUrl(pt.file_url) : pt.file_url) || '/logo.svg';

      var canDelete = canUserDeleteMedia(pt);
      var deleteBtn = canDelete ? `
        <button type="button" class="btn-delete-photo" data-media-id="${pt.id}" title="${isManager ? 'Remove Photo from Carousel' : 'Take Down Your Photo'}" aria-label="Take Down Photo">🗑️</button>
      ` : '';

      return `
        <div class="photo-card" id="photo-card-${pt.id}" data-global-index="${idx}" data-album-slug="${API.escapeHtml(ptAlbumSlug)}" data-album-name="${API.escapeHtml(ptAlbum)}">
          <div class="photo-card-img-wrap">
            <img src="${API.escapeHtml(safeImgUrl)}" alt="${ptTitle || 'Baseball Photo'}" loading="lazy" class="photo-card-img">
            <div class="photo-card-overlay">
              <div class="photo-card-meta-row">
                <span>📅 ${API.escapeHtml(ptDate)}</span>
                <span class="photo-card-album-tag" title="Album: ${API.escapeHtml(ptAlbum)}">📌 ${API.escapeHtml(ptAlbum)}</span>
              </div>
              ${ptTitle ? `<div class="photo-card-caption">${ptTitle}</div>` : ''}
            </div>
            ${deleteBtn}
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = html;

    // Attach Lightbox click handlers
    container.querySelectorAll('.photo-card').forEach(function(card) {
      card.addEventListener('click', function(e) {
        var target = /** @type {HTMLElement|null} */ (e.target);
        if (target && target.closest && target.closest('.btn-delete-photo')) return;
        if (target && target.classList.contains('btn-delete-photo')) return;
        var idx = parseInt(card.getAttribute('data-global-index') || '', 10);
        if (!isNaN(idx)) openLightbox(idx);
      });
    });

    // Attach Admin Delete listeners
    container.querySelectorAll('.btn-delete-photo').forEach(function(btn) {
      btn.addEventListener('click', function(e) {
        e.stopPropagation();
        e.preventDefault();
        var id = btn.getAttribute('data-media-id');
        GalleryUI.handleDeleteMedia(id, 'photo');
      });
    });

    // Setup scroll listeners for photo carousel hints
    updateCarouselEdgeHints(container, 'photos-paddle-prev', 'photos-paddle-next', 'photos-edge-left', 'photos-edge-right');
    if (!container.dataset.scrollBound) {
      container.dataset.scrollBound = '1';
      container.addEventListener('scroll', function() {
        updateCarouselEdgeHints(container, 'photos-paddle-prev', 'photos-paddle-next', 'photos-edge-left', 'photos-edge-right');
        syncPhotoScrollWithBookmarks();
      }, { passive: true });
    }
  }

  /**
   * Sync active bookmark pill as user scrolls horizontally through the photo carousel.
   */
  var scrollSyncTimeout = null;
  function syncPhotoScrollWithBookmarks() {
    if (scrollSyncTimeout) clearTimeout(scrollSyncTimeout);
    scrollSyncTimeout = setTimeout(function() {
      var photoTrack = document.getElementById('photos-albums-container');
      if (!photoTrack) return;

      var cards = photoTrack.querySelectorAll('.photo-card');
      if (!cards || cards.length === 0) return;

      var trackLeft = photoTrack.scrollLeft;
      var currentVisibleSlug = null;

      for (var i = 0; i < cards.length; i++) {
        var card = /** @type {HTMLElement} */ (cards[i]);
        if (card.offsetLeft >= trackLeft - 20) {
          currentVisibleSlug = card.getAttribute('data-album-slug');
          break;
        }
      }

      if (currentVisibleSlug) {
        highlightActiveBookmark(currentVisibleSlug);
      }
    }, 150);
  }

  // ---------------------------------------------------------------------------
  // 5. Render Video Carousel (Full-Width, Dedicated Section)
  // ---------------------------------------------------------------------------
  function renderVideos() {
    var container = document.getElementById('videos-grid-container');
    var section = document.getElementById('videos-section');
    if (!container || !section) return;

    var videos = [];
    for (var i = 0; i < state.galleryMedia.length; i++) {
      var item = state.galleryMedia[i];
      if (item.media_type === 'video' || item.media_type === 'youtube') {
        videos.push(item);
      }
    }

    if (videos.length === 0) {
      container.innerHTML = '<div style="padding: 40px; text-align: center; color: var(--text-muted); width: 100%;"><span style="font-size: 1.8rem;">🎬</span><br>No video releases yet. Paste YouTube highlights in the submission form below!</div>';
      updateCarouselEdgeHints(container, 'videos-paddle-prev', 'videos-paddle-next', 'videos-edge-left', 'videos-edge-right');
      return;
    }

    var isManager = isManagerUser();

    var videoAbbr = API.abbreviateDisplayNames ? API.abbreviateDisplayNames(videos, 'contributor_name', 'user_id', 'Community') : [];
    var html = videos.map(function(vid, vIdx) {
      var dateLabel = formatDisplayDate(vid.date_taken);
      var contributor = vid.contributor_name
        ? API.escapeHtml(videoAbbr[vIdx] || API.formatDisplayName(vid.contributor_name, 'Community'))
        : 'Community';
      var title = vid.title ? API.escapeHtml(vid.title) : 'Game Highlights';
      var caption = vid.caption ? API.escapeHtml(vid.caption) : '';
      var albumTag = vid.album ? API.escapeHtml(vid.album) : 'General';

      var canDelete = canUserDeleteMedia(vid);
      var playerHtml;
      var gDriveId = API.getGoogleDriveId ? API.getGoogleDriveId(vid.file_url || vid.original_url) : null;
      if (!gDriveId && String(vid.file_url || '').indexOf('drive.google.com/file/d/') !== -1) {
        var mDrive = String(vid.file_url).match(/drive\.google\.com\/file\/d\/([\w-]{25,})/);
        if (mDrive) gDriveId = mDrive[1];
      }

      if (vid.media_type === 'youtube') {
        var ytId = API.getYouTubeId ? API.getYouTubeId(vid.file_url || vid.original_url) : null;
        if (!ytId) {
          var m = String(vid.file_url || vid.original_url || '').match(/([\w-]{11})/);
          ytId = m ? m[1] : '';
        }
        var thumbUrl = ytId ? 'https://img.youtube.com/vi/' + ytId + '/hqdefault.jpg' : '/logo.svg';

        playerHtml = `
          <div class="video-facade-container" data-youtube-id="${API.escapeHtml(ytId)}">
            <img src="${API.escapeHtml(thumbUrl)}" alt="${title}" class="video-facade-thumb" loading="lazy">
            <button type="button" class="video-play-btn" aria-label="Play Video">▶</button>
            <span class="video-badge-pill">YouTube HD</span>
            ${canDelete ? `<button type="button" class="btn-delete-video" data-media-id="${vid.id}" title="${isManager ? 'Remove Video from Carousel' : 'Take Down Your Video'}" aria-label="Take Down Video">🗑️</button>` : ''}
          </div>
        `;
      } else if (gDriveId) {
        var previewUrl = 'https://drive.google.com/file/d/' + encodeURIComponent(gDriveId) + '/preview';
        playerHtml = `
          <div class="video-facade-container video-gdrive-container" style="position: relative; width: 100%; height: 210px; background: #000; border-radius: var(--radius-sm); overflow: hidden;">
            <iframe src="${API.escapeHtml(previewUrl)}" allow="autoplay; fullscreen" style="width: 100%; height: 100%; border: none;" title="${title}"></iframe>
            <span class="video-badge-pill" style="position: absolute; top: 8px; left: 8px; background: rgba(0,0,0,0.7); color: #fff; font-size: 0.7rem; padding: 2px 8px; border-radius: 4px;">Google Drive HD</span>
            ${canDelete ? `<button type="button" class="btn-delete-video" data-media-id="${vid.id}" title="${isManager ? 'Remove Video from Carousel' : 'Take Down Your Video'}" aria-label="Take Down Video">🗑️</button>` : ''}
          </div>
        `;
      } else {
        var safeVidUrl = API.safeUrl ? API.safeUrl(vid.file_url) : vid.file_url;
        playerHtml = `
          <div class="video-native-container" style="position: relative;">
            <video src="${API.escapeHtml(safeVidUrl)}" controls playsinline preload="metadata" class="video-native-player"></video>
            ${canDelete ? `<button type="button" class="btn-delete-video" data-media-id="${vid.id}" title="${isManager ? 'Remove Video from Carousel' : 'Take Down Your Video'}" aria-label="Take Down Video">🗑️</button>` : ''}
          </div>
        `;
      }

      var adminDeleteBtn = canDelete ? `
        <button type="button" class="btn btn-outline btn-xs btn-delete-media" data-media-id="${vid.id}" title="${isManager ? 'Remove Video from Carousel' : 'Take Down Your Video'}" style="color: var(--danger); border-color: #fca5a5; font-size: 0.72rem; padding: 2px 8px; margin-left: auto; cursor: pointer;">
          🗑️ ${isManager ? 'Remove' : 'Take Down'}
        </button>
      ` : '';

      return `
        <div class="video-card" data-video-id="${vid.id}">
          ${playerHtml}
          <div class="video-card-body">
            <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 4px; flex-wrap: wrap;">
              <span class="badge badge-orange" style="font-size: 0.72rem; padding: 2px 6px;">📅 ${API.escapeHtml(dateLabel)}</span>
              <span class="badge" style="background: var(--bg-subtle); color: var(--text-muted); font-size: 0.72rem; padding: 2px 6px;">📌 ${albumTag}</span>
              ${adminDeleteBtn}
            </div>
            <h3 style="font-size: 0.95rem; color: var(--text-main); margin: 0 0 2px 0; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${title}</h3>
            <p style="font-size: 0.78rem; color: var(--text-muted); margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">By ${contributor}${caption ? ' · ' + caption : ''}</p>
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = html;

    // Attach YouTube Lite Facade Click Listeners
    container.querySelectorAll('.video-facade-container').forEach(function(facade) {
      facade.addEventListener('click', function(e) {
        var target = /** @type {HTMLElement|null} */ (e.target);
        if (target && target.closest && (target.closest('.btn-delete-video') || target.closest('.btn-delete-media'))) return;
        if (target && (target.classList.contains('btn-delete-video') || target.classList.contains('btn-delete-media'))) return;
        var ytId = facade.getAttribute('data-youtube-id');
        if (!ytId) return;
        var iframe = document.createElement('iframe');
        iframe.setAttribute('src', 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(ytId) + '?autoplay=1&rel=0');
        iframe.setAttribute('title', 'YouTube Video Player');
        iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture');
        iframe.setAttribute('allowfullscreen', 'true');
        iframe.className = 'video-embed-iframe';
        facade.innerHTML = '';
        facade.appendChild(iframe);
      });
    });

    // Attach Admin Delete Listeners
    container.querySelectorAll('.btn-delete-video, .btn-delete-media').forEach(function(btn) {
      btn.addEventListener('click', function(e) {
        e.stopPropagation();
        e.preventDefault();
        var id = btn.getAttribute('data-media-id');
        GalleryUI.handleDeleteMedia(id, 'video');
      });
    });

    // Setup scroll listeners for video carousel hints
    updateCarouselEdgeHints(container, 'videos-paddle-prev', 'videos-paddle-next', 'videos-edge-left', 'videos-edge-right');
    if (!container.dataset.scrollBound) {
      container.dataset.scrollBound = '1';
      container.addEventListener('scroll', function() {
        updateCarouselEdgeHints(container, 'videos-paddle-prev', 'videos-paddle-next', 'videos-edge-left', 'videos-edge-right');
      }, { passive: true });
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Carousel Paddles & Edge Hints Controller
  // ---------------------------------------------------------------------------
  function setupCarouselPaddles() {
    var pTrack = document.getElementById('photos-albums-container');
    var pPrev = document.getElementById('photos-paddle-prev');
    var pNext = document.getElementById('photos-paddle-next');

    if (pPrev && pTrack) {
      pPrev.addEventListener('click', function() {
        var distance = Math.max(260, pTrack.clientWidth * 0.75);
        pTrack.scrollBy({ left: -distance, behavior: 'smooth' });
      });
    }
    if (pNext && pTrack) {
      pNext.addEventListener('click', function() {
        var distance = Math.max(260, pTrack.clientWidth * 0.75);
        pTrack.scrollBy({ left: distance, behavior: 'smooth' });
      });
    }

    var vTrack = document.getElementById('videos-grid-container');
    var vPrev = document.getElementById('videos-paddle-prev');
    var vNext = document.getElementById('videos-paddle-next');

    if (vPrev && vTrack) {
      vPrev.addEventListener('click', function() {
        var distance = Math.max(340, vTrack.clientWidth * 0.75);
        vTrack.scrollBy({ left: -distance, behavior: 'smooth' });
      });
    }
    if (vNext && vTrack) {
      vNext.addEventListener('click', function() {
        var distance = Math.max(340, vTrack.clientWidth * 0.75);
        vTrack.scrollBy({ left: distance, behavior: 'smooth' });
      });
    }
  }

  function updateCarouselEdgeHints(trackEl, prevBtnId, nextBtnId, leftHintId, rightHintId) {
    if (!trackEl) return;
    var prevBtn = document.getElementById(prevBtnId);
    var nextBtn = document.getElementById(nextBtnId);
    var leftHint = document.getElementById(leftHintId);
    var rightHint = document.getElementById(rightHintId);

    var scrollLeft = trackEl.scrollLeft;
    var maxScrollLeft = trackEl.scrollWidth - trackEl.clientWidth;

    // Check left boundary (at start)
    if (scrollLeft <= 10) {
      if (prevBtn) prevBtn.classList.add('paddle-disabled');
      if (leftHint) leftHint.classList.add('edge-hidden');
    } else {
      if (prevBtn) prevBtn.classList.remove('paddle-disabled');
      if (leftHint) leftHint.classList.remove('edge-hidden');
    }

    // Check right boundary (at end)
    if (scrollLeft >= maxScrollLeft - 10 || maxScrollLeft <= 0) {
      if (nextBtn) nextBtn.classList.add('paddle-disabled');
      if (rightHint) rightHint.classList.add('edge-hidden');
    } else {
      if (nextBtn) nextBtn.classList.remove('paddle-disabled');
      if (rightHint) rightHint.classList.remove('edge-hidden');
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Fullscreen Lightbox Modal
  // ---------------------------------------------------------------------------
  function setupLightbox() {
    var modal = document.getElementById('gallery-lightbox');
    var closeBtn = document.getElementById('lightbox-close');
    var prevBtn = document.getElementById('lightbox-prev');
    var nextBtn = document.getElementById('lightbox-next');
    var deleteBtn = document.getElementById('lightbox-delete-btn');

    if (!modal) return;

    if (closeBtn) closeBtn.addEventListener('click', closeLightbox);
    if (prevBtn) prevBtn.addEventListener('click', prevLightbox);
    if (nextBtn) nextBtn.addEventListener('click', nextLightbox);
    if (deleteBtn) {
      deleteBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        var photo = state.currentPhotoItems[state.currentLightboxIndex];
        if (photo && photo.id) {
          GalleryUI.handleDeleteMedia(photo.id, 'photo');
        }
      });
    }

    modal.addEventListener('click', function(e) {
      if (e.target === modal) closeLightbox();
    });

    window.addEventListener('keydown', function(e) {
      if (modal.style.display !== 'none') {
        if (e.key === 'Escape') closeLightbox();
        if (e.key === 'ArrowLeft') prevLightbox();
        if (e.key === 'ArrowRight') nextLightbox();
      }
    });
  }

  function openLightbox(index) {
    if (index < 0 || index >= state.currentPhotoItems.length) return;
    state.currentLightboxIndex = index;
    updateLightboxContent();
    var modal = document.getElementById('gallery-lightbox');
    if (modal) modal.style.display = 'flex';
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    var modal = document.getElementById('gallery-lightbox');
    if (modal) modal.style.display = 'none';
    document.body.style.overflow = '';
  }

  function prevLightbox() {
    if (state.currentLightboxIndex > 0) {
      state.currentLightboxIndex--;
    } else {
      state.currentLightboxIndex = state.currentPhotoItems.length - 1;
    }
    updateLightboxContent();
  }

  function nextLightbox() {
    if (state.currentLightboxIndex < state.currentPhotoItems.length - 1) {
      state.currentLightboxIndex++;
    } else {
      state.currentLightboxIndex = 0;
    }
    updateLightboxContent();
  }

  function updateLightboxContent() {
    var photo = state.currentPhotoItems[state.currentLightboxIndex];
    if (!photo) return;

    var img = /** @type {HTMLImageElement|null} */ (document.getElementById('lightbox-img'));
    var caption = document.getElementById('lightbox-caption');
    var meta = document.getElementById('lightbox-meta');

    if (img) {
      img.src = API.safeUrl ? API.safeUrl(photo.file_url) : photo.file_url;
      img.alt = photo.title || 'Baseball Gallery Photo';
    }
    if (caption) {
      caption.textContent = photo.title || photo.caption || ('Photo ' + (state.currentLightboxIndex + 1) + ' of ' + state.currentPhotoItems.length);
    }
    if (meta) {
      var d = formatDisplayDate(photo.date_taken);
      var lightboxAbbr = API.abbreviateDisplayNames ? API.abbreviateDisplayNames(state.currentPhotoItems, 'contributor_name', 'user_id', 'Community Member') : [];
      var c = photo.contributor_name
        ? (lightboxAbbr[state.currentLightboxIndex] || (API.formatDisplayName ? API.formatDisplayName(photo.contributor_name, 'Community Member') : photo.contributor_name))
        : 'Community Member';
      var a = photo.album ? photo.album : 'General';
      meta.textContent = '📅 ' + d + ' • 📷 By ' + c + ' • 📌 ' + a + ' (' + (state.currentLightboxIndex + 1) + '/' + state.currentPhotoItems.length + ')';
    }

    var deleteBtn = document.getElementById('lightbox-delete-btn');
    if (deleteBtn) {
      var canDelete = canUserDeleteMedia(photo);
      deleteBtn.style.display = canDelete ? 'inline-flex' : 'none';
      deleteBtn.textContent = isManagerUser() ? '🗑️ Remove Photo from Carousel' : '🗑️ Take Down Your Photo';
      deleteBtn.setAttribute('data-media-id', photo.id);
    }
  }


  GalleryUI.renderPendingQueue = renderPendingQueue;
  GalleryUI.updateCounts = updateCounts;
  GalleryUI.updateTimelineLabels = updateTimelineLabels;
  GalleryUI.renderAlbumBookmarks = renderAlbumBookmarks;
  GalleryUI.jumpToAlbum = jumpToAlbum;
  GalleryUI.highlightActiveBookmark = highlightActiveBookmark;
  GalleryUI.renderPhotos = renderPhotos;
  GalleryUI.syncPhotoScrollWithBookmarks = syncPhotoScrollWithBookmarks;
  GalleryUI.renderVideos = renderVideos;
  GalleryUI.setupCarouselPaddles = setupCarouselPaddles;
  GalleryUI.updateCarouselEdgeHints = updateCarouselEdgeHints;
  GalleryUI.setupLightbox = setupLightbox;
  GalleryUI.closeLightbox = closeLightbox;
})();
