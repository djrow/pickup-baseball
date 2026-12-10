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
 * @fileoverview Gallery Page — EXIF Stripper, Chunked Drive Upload & Submission Form.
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
  function getSundayOffsetDate(o) { return GalleryUI.getSundayOffsetDate(o); }
  function isManagerUser() { return GalleryUI.isManagerUser(); }
  function loadGalleryData() { return GalleryUI.loadGalleryData(); }

  function stripJpegMetadataClient(buffer) {
    if (window.ClubhouseCrypto && typeof window.ClubhouseCrypto.stripJpegMetadata === 'function') {
      return window.ClubhouseCrypto.stripJpegMetadata(buffer);
    }
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) {
      return buffer;
    }
    var chunks = [bytes.slice(0, 2)];
    var pos = 2;
    while (pos + 4 <= bytes.length) {
      if (bytes[pos] !== 0xFF) {
        chunks.push(bytes.slice(pos));
        break;
      }
      var marker = bytes[pos + 1];
      if (marker === 0xDA || marker === 0xD9) {
        chunks.push(bytes.slice(pos));
        break;
      }
      var segLen = (bytes[pos + 2] << 8) | bytes[pos + 3];
      if (segLen < 2 || pos + 2 + segLen > bytes.length) {
        chunks.push(bytes.slice(pos));
        break;
      }
      var isExifOrComment = (marker >= 0xE1 && marker <= 0xEF) || marker === 0xFE;
      if (!isExifOrComment) {
        chunks.push(bytes.slice(pos, pos + 2 + segLen));
      }
      pos += 2 + segLen;
    }
    var totalLen = 0;
    for (var i = 0; i < chunks.length; i++) {
      totalLen += chunks[i].length;
    }
    var out = new Uint8Array(totalLen);
    var offset = 0;
    for (var j = 0; j < chunks.length; j++) {
      out.set(chunks[j], offset);
      offset += chunks[j].length;
    }
    return out.buffer;
  }

  function uploadChunksToGDrive(uploadUrl, arrayBuffer, mimeType, progressCb) {
    var CHUNK_SIZE_BYTES = 8 * 1024 * 1024;
    var total = arrayBuffer.byteLength;
    var offset = 0;

    function nextChunk() {
      var end = Math.min(offset + CHUNK_SIZE_BYTES, total);
      var chunk = arrayBuffer.slice(offset, end);
      var contentRange = 'bytes ' + offset + '-' + (end - 1) + '/' + total;

      return fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Range': contentRange,
          'Content-Type': mimeType || 'application/octet-stream'
        },
        body: chunk
      }).then(function (res) {
        if (!res.ok && res.status !== 308) {
          throw new Error('Chunk upload failed with HTTP ' + res.status);
        }
        offset = end;
        var pct = Math.min(92, Math.round(15 + (offset / total) * 77));
        if (typeof progressCb === 'function') {
          progressCb(pct, 'Uploading to PBF Shared Drive (' + Math.round((offset / total) * 100) + '%)...');
        }
        if (offset < total && (res.status === 308 || res.ok)) {
          return nextChunk();
        }
        return res.json().catch(function () { return {}; });
      });
    }

    return nextChunk();
  }


  function setupSubmissionForm() {
    var form = document.getElementById('media-submit-form');
    var modeUploadBtn = document.getElementById('tab-mode-upload');
    var modeLinkBtn = document.getElementById('tab-mode-link');
    var uploadContainer = document.getElementById('mode-upload-container');
    var linkContainer = document.getElementById('mode-link-container');
    var fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-file-input'));
    var browseBtn = document.getElementById('btn-browse-files');
    var dropzone = document.getElementById('media-dropzone');
    var dateInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-date-input'));
    var albumSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('media-album-select'));
    var newAlbumWrap = document.getElementById('new-album-wrap');
    var urlInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-url-input'));

    // Default date input to most recent Sunday
    if (dateInput) {
      dateInput.value = getSundayOffsetDate(0);
    }

    var managerOpts = document.getElementById('media-manager-options');
    if (managerOpts && isManagerUser()) {
      managerOpts.style.display = 'block';
    }

    // Quick Date Selector Buttons
    document.querySelectorAll('.btn-quick-date').forEach(function(btn) {
      btn.addEventListener('click', function() {
        if (!dateInput) return;
        var days = btn.getAttribute('data-days');
        var sun = btn.getAttribute('data-sunday');
        if (days === '0') {
          dateInput.value = new Date().toISOString().slice(0, 10);
        } else if (sun === 'last') {
          dateInput.value = getSundayOffsetDate(0);
        } else if (sun === 'prev') {
          dateInput.value = getSundayOffsetDate(1);
        }
      });
    });

    // Mode Toggle Buttons (Upload vs Link)
    if (modeUploadBtn && modeLinkBtn) {
      modeUploadBtn.addEventListener('click', function() {
        modeUploadBtn.className = 'btn btn-sm btn-primary submission-tab-btn active';
        modeLinkBtn.className = 'btn btn-sm btn-outline submission-tab-btn';
        if (uploadContainer) uploadContainer.style.display = 'block';
        if (linkContainer) linkContainer.style.display = 'none';
        updateLivePreview();
      });

      modeLinkBtn.addEventListener('click', function() {
        modeLinkBtn.className = 'btn btn-sm btn-primary submission-tab-btn active';
        modeUploadBtn.className = 'btn btn-sm btn-outline submission-tab-btn';
        if (linkContainer) linkContainer.style.display = 'block';
        if (uploadContainer) uploadContainer.style.display = 'none';
        updateLivePreview();
      });
    }

    // Dropzone & File Browse
    if (browseBtn && fileInput) {
      browseBtn.addEventListener('click', function() { fileInput.click(); });
    }
    if (dropzone && fileInput) {
      dropzone.addEventListener('click', function(e) {
        if (e.target !== browseBtn) fileInput.click();
      });
      dropzone.addEventListener('dragover', function(e) {
        e.preventDefault();
        dropzone.classList.add('dropzone-dragover');
      });
      dropzone.addEventListener('dragleave', function() {
        dropzone.classList.remove('dropzone-dragover');
      });
      dropzone.addEventListener('drop', function(e) {
        e.preventDefault();
        dropzone.classList.remove('dropzone-dragover');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          handleFilesChosen(e.dataTransfer.files);
        }
      });
      fileInput.addEventListener('change', function() {
        if (fileInput.files && fileInput.files.length > 0) {
          handleFilesChosen(fileInput.files);
        }
      });
    }

    // Album Selection & Custom Album Name
    if (albumSelect && newAlbumWrap) {
      albumSelect.addEventListener('change', function() {
        if (albumSelect.value === '__NEW__') {
          newAlbumWrap.style.display = 'block';
          var newInp = document.getElementById('media-new-album-input');
          if (newInp) newInp.focus();
        } else {
          newAlbumWrap.style.display = 'none';
        }
      });
    }

    // URL change live preview
    if (urlInput) {
      urlInput.addEventListener('input', updateLivePreview);
      urlInput.addEventListener('change', updateLivePreview);
    }

    // Form Submit
    if (form) {
      form.addEventListener('submit', handleFormSubmit);
    }
  }

  var ALLOWED_UPLOAD_MIME = [
    'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
    'video/mp4', 'video/webm'
  ];

  var ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.mp4', '.webm'];

  function isAllowedMediaType(file) {
    if (!file) return false;
    var type = (file.type || '').toLowerCase();
    if (ALLOWED_UPLOAD_MIME.indexOf(type) !== -1) return true;
    var name = (file.name || '').toLowerCase();
    for (var i = 0; i < ALLOWED_EXTENSIONS.length; i++) {
      if (name.endsWith(ALLOWED_EXTENSIONS[i])) return true;
    }
    return false;
  }

  function inferMediaMime(file) {
    var mime = (file && file.type) ? String(file.type).toLowerCase() : '';
    if (mime) return mime;
    var name = (file && file.name ? String(file.name) : '').toLowerCase();
    if (name.endsWith('.png')) return 'image/png';
    if (name.endsWith('.webp')) return 'image/webp';
    if (name.endsWith('.gif')) return 'image/gif';
    if (name.endsWith('.avif')) return 'image/avif';
    if (name.endsWith('.mp4')) return 'video/mp4';
    if (name.endsWith('.webm')) return 'video/webm';
    return 'image/jpeg';
  }

  function updateSelectedFilesLabel() {
    var fileNameLabel = document.getElementById('dropzone-file-name');
    if (!fileNameLabel) return;
    if (state.selectedFiles.length === 0) {
      fileNameLabel.textContent = '';
      return;
    }
    var totalBytes = 0;
    for (var i = 0; i < state.selectedFiles.length; i++) {
      totalBytes += Number(state.selectedFiles[i].file.size || 0);
    }
    var sizeText = totalBytes > 1024 * 1024
      ? (totalBytes / (1024 * 1024)).toFixed(2) + ' MB'
      : Math.max(1, Math.round(totalBytes / 1024)) + ' KB';
    if (state.selectedFiles.length === 1) {
      fileNameLabel.textContent = '✓ Selected 1 file: ' + state.selectedFiles[0].name + ' (' + sizeText + ') · Full uncompressed quality';
    } else {
      fileNameLabel.textContent = '✓ Selected ' + state.selectedFiles.length + ' files (' + sizeText + ' total) · Full uncompressed quality';
    }
  }

  function clearSelectedFiles() {
    for (var i = 0; i < state.selectedFiles.length; i++) {
      if (state.selectedFiles[i].previewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(state.selectedFiles[i].previewUrl); } catch (e) { /* ignore */ }
      }
    }
    state.selectedFiles = [];
    var fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-file-input'));
    if (fileInput) fileInput.value = '';
    updateSelectedFilesLabel();
  }

  function handleFilesChosen(fileList) {
    if (!fileList || fileList.length === 0) return;
    var maxBytes = 50 * 1024 * 1024; // 50MB max file size
    var maxBatch = 50;
    var skipped = [];

    for (var i = 0; i < fileList.length; i++) {
      var f = fileList[i];
      if (!f) continue;
      if (state.selectedFiles.length >= maxBatch) {
        skipped.push(f.name + ' (batch limit of ' + maxBatch + ' files reached)');
        continue;
      }
      if (!isAllowedMediaType(f)) {
        skipped.push(f.name + ' (unsupported format)');
        continue;
      }
      if (f.size > maxBytes) {
        skipped.push(f.name + ' (' + (f.size / 1024 / 1024).toFixed(1) + ' MB exceeds 50MB limit)');
        continue;
      }
      var dup = false;
      for (var d = 0; d < state.selectedFiles.length; d++) {
        var cur = state.selectedFiles[d].file;
        if (cur.name === f.name && cur.size === f.size && cur.lastModified === f.lastModified) {
          dup = true;
          break;
        }
      }
      if (dup) continue;

      var previewUrl = (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function')
        ? URL.createObjectURL(f)
        : '';
      state.selectedFiles.push({
        file: f,
        name: f.name,
        mime: inferMediaMime(f),
        previewUrl: previewUrl
      });
    }

    if (skipped.length > 0 && window.PBFDialog) {
      window.PBFDialog.alert('Skipped ' + skipped.length + ' file(s):\n• ' + skipped.join('\n• '));
    }

    updateSelectedFilesLabel();
    updateLivePreview();
  }

  function updateLivePreview() {
    var previewBox = document.getElementById('media-preview-box');
    var previewTarget = document.getElementById('media-preview-target');
    var tabModeLink = document.getElementById('tab-mode-link');
    var isLinkMode = tabModeLink && tabModeLink.classList.contains('active');
    var urlInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-url-input'));

    if (!previewBox || !previewTarget) return;

    if (isLinkMode) {
      var url = urlInput ? urlInput.value.trim() : '';
      if (!url) {
        previewBox.style.display = 'none';
        previewTarget.innerHTML = '';
        return;
      }

      var ytId = API.getYouTubeId ? API.getYouTubeId(url) : null;
      var gDriveId = API.getGoogleDriveId ? API.getGoogleDriveId(url) : null;
      var isDirectVideo = /\.(mp4|webm)($|[?#])/i.test(url);

      if (ytId) {
        previewBox.style.display = 'block';
        previewTarget.innerHTML = `
          <div style="max-width: 400px; border-radius: var(--radius-sm); overflow: hidden; border: 1px solid var(--border);">
            <img src="https://img.youtube.com/vi/${API.escapeHtml(ytId)}/hqdefault.jpg" alt="YouTube Preview" style="width: 100%; display: block;">
            <div style="padding: 8px 12px; background: var(--bg-subtle); font-size: 0.85rem; color: var(--secondary); font-weight: 600;">
              ✓ YouTube Video Recognized (ID: ${API.escapeHtml(ytId)}) — will stream in video carousel without file size limits (1GB+ supported)!
            </div>
          </div>
        `;
      } else if (gDriveId) {
        previewBox.style.display = 'block';
        previewTarget.innerHTML = `
          <div style="max-width: 400px; border-radius: var(--radius-sm); overflow: hidden; border: 1px solid var(--border); padding: 16px; background: var(--bg-subtle); text-align: center;">
            <div style="font-size: 2rem; margin-bottom: 6px;">🎬</div>
            <div style="font-weight: 700; color: var(--secondary); font-size: 0.95rem; margin-bottom: 4px;">
              ✓ Google Drive Video Recognized
            </div>
            <div style="font-size: 0.82rem; color: var(--text-muted);">
              File ID: ${API.escapeHtml(gDriveId)} — will stream directly in the video carousel without size limits (1GB+ full games supported)!
            </div>
          </div>
        `;
      } else if (isDirectVideo) {
        var safeVidPreviewUrl = API.safeUrl ? (API.safeUrl(url) || '') : url;
        previewBox.style.display = 'block';
        previewTarget.innerHTML = `
          <div style="max-width: 400px; border-radius: var(--radius-sm); overflow: hidden; border: 1px solid var(--border);">
            <video src="${API.escapeHtml(safeVidPreviewUrl)}" controls style="width: 100%; max-height: 220px; display: block;"></video>
            <div style="padding: 8px 12px; background: var(--bg-subtle); font-size: 0.85rem; color: var(--secondary); font-weight: 600;">
              ✓ Direct Video Stream Link (.mp4 / .webm) — will stream directly in video carousel!
            </div>
          </div>
        `;
      } else {
        var safeImgPreviewUrl = API.safeUrl ? (API.safeUrl(url) || '') : url;
        previewBox.style.display = 'block';
        previewTarget.innerHTML = `
          <div style="max-width: 400px; border-radius: var(--radius-sm); overflow: hidden; border: 1px solid var(--border);">
            <img src="${API.escapeHtml(safeImgPreviewUrl)}" alt="Remote Image" style="max-width: 100%; max-height: 250px; display: block;" data-fallback="/logo.svg">
            <div style="padding: 8px 12px; background: var(--bg-subtle); font-size: 0.85rem; color: var(--secondary); font-weight: 600;">
              ✓ External Image / Facebook CDN — will be copied and permanently saved in PBF vault!
            </div>
          </div>
        `;
      }
    } else {
      if (state.selectedFiles.length > 0) {
        previewBox.style.display = 'block';
        var cardsHtml = '<div style="display:flex;flex-wrap:wrap;gap:10px;">';
        for (var i = 0; i < state.selectedFiles.length; i++) {
          var item = state.selectedFiles[i];
          var isVideo = item.mime && item.mime.indexOf('video/') === 0;
          var safeSrc = item.previewUrl ? API.escapeHtml(item.previewUrl) : '';
          var mediaHtml;
          if (safeSrc) {
            mediaHtml = isVideo
              ? '<video src="' + safeSrc + '" controls style="width:100%;height:96px;object-fit:cover;border-radius:4px;display:block;"></video>'
              : '<img src="' + safeSrc + '" alt="' + API.escapeHtml(item.name) + '" style="width:100%;height:96px;object-fit:cover;border-radius:4px;display:block;">';
          } else {
            mediaHtml = '<div style="height:96px;display:flex;align-items:center;justify-content:center;font-size:1.6rem;">' + (isVideo ? '🎬' : '🖼️') + '</div>';
          }
          cardsHtml += '<div style="width:124px;border:1px solid var(--border);border-radius:var(--radius-sm);padding:6px;background:var(--bg-subtle);display:flex;flex-direction:column;gap:4px;">' +
            mediaHtml +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">' +
              '<span style="font-size:0.74rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + API.escapeHtml(item.name) + '">' + API.escapeHtml(item.name) + '</span>' +
              '<button type="button" class="btn btn-outline btn-xs btn-remove-selected-file" data-remove-idx="' + i + '" aria-label="Remove ' + API.escapeHtml(item.name) + '" style="padding:1px 6px;line-height:1.2;">✕</button>' +
            '</div>' +
          '</div>';
        }
        cardsHtml += '</div>';
        previewTarget.innerHTML = cardsHtml;

        if (!/** @type {any} */ (previewTarget)._removeDelegationBound) {
          /** @type {any} */ (previewTarget)._removeDelegationBound = true;
          previewTarget.addEventListener('click', function(ev) {
            var btn = ev.target && /** @type {Element} */ (ev.target).closest ? /** @type {Element} */ (ev.target).closest('.btn-remove-selected-file') : null;
            if (!btn) return;
            var idx = Number(btn.getAttribute('data-remove-idx'));
            if (!isNaN(idx) && idx >= 0 && idx < state.selectedFiles.length) {
              var removed = state.selectedFiles.splice(idx, 1)[0];
              if (removed && removed.previewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
                try { URL.revokeObjectURL(removed.previewUrl); } catch (e) { /* ignore */ }
              }
              updateSelectedFilesLabel();
              updateLivePreview();
            }
          });
        }
      } else {
        previewBox.style.display = 'none';
        previewTarget.innerHTML = '';
      }
    }
  }

  async function uploadSingleFile(entry, payload, submitBtn, index, total) {
    if (submitBtn) {
      submitBtn.textContent = total > 1
        ? ('Uploading ' + (index + 1) + ' of ' + total + '…')
        : 'Uploading Media…';
    }
    var rawBuf = await entry.file.arrayBuffer();
    var uploadBuf = rawBuf;
    var mimeToUpload = entry.mime || entry.file.type || 'image/jpeg';

    if (mimeToUpload === 'image/jpeg' || mimeToUpload === 'image/jpg') {
      uploadBuf = stripJpegMetadataClient(rawBuf);
    }

    var initPayload = {
      file_name: entry.name || entry.file.name,
      mime_type: mimeToUpload,
      file_size: uploadBuf.byteLength,
      date_taken: payload.date_taken,
      album: payload.album,
      title: payload.title,
      caption: payload.caption,
      contributor_name: payload.contributor_name
    };
    if (payload.publish_immediately === false) {
      initPayload.publish_immediately = false;
    }

    var initRes = await API.request('POST', '/api/media/init', initPayload, {
      throwOnError: true,
      errorMsg: 'Failed to initialize media upload.'
    });

    var mediaId = initRes.mediaId || initRes.media_id;
    var uploadToken = initRes.uploadToken || initRes.upload_token;
    var uploadUrl = initRes.uploadUrl || initRes.upload_url;
    var storageProvider = initRes.storageProvider || initRes.storage_provider || 'local';

    var isGdriveUploadUrl = false;
    if (storageProvider === 'gdrive' && uploadUrl) {
      try {
        var uHost = new URL(uploadUrl).hostname.toLowerCase();
        isGdriveUploadUrl = (uHost === 'googleapis.com' || uHost.endsWith('.googleapis.com'));
      } catch (e) { isGdriveUploadUrl = false; }
    }

    if (isGdriveUploadUrl) {
      if (submitBtn && total === 1) submitBtn.textContent = 'Uploading to Drive…';
      var gdriveMeta = await uploadChunksToGDrive(uploadUrl, uploadBuf, mimeToUpload);
      var resolvedDriveId = (gdriveMeta && gdriveMeta.id) ? gdriveMeta.id : initRes.driveFileId;
      return await API.request('POST', '/api/media/' + encodeURIComponent(mediaId) + '/complete', {
        upload_token: uploadToken,
        drive_file_id: resolvedDriveId
      }, { throwOnError: true, errorMsg: 'Failed to complete Google Drive upload.' });
    }

    if (storageProvider === 'r2' && uploadUrl) {
      if (submitBtn && total === 1) submitBtn.textContent = 'Uploading to R2…';
      var r2PutRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': mimeToUpload,
          'Content-Length': String(uploadBuf.byteLength)
        },
        body: uploadBuf
      });
      if (!r2PutRes.ok) {
        throw new Error('Direct R2 upload failed with HTTP ' + r2PutRes.status);
      }
      return await API.request('POST', '/api/media/' + encodeURIComponent(mediaId) + '/complete', {
        upload_token: uploadToken
      }, { throwOnError: true, errorMsg: 'Failed to complete R2 upload.' });
    }

    if (submitBtn && total === 1) submitBtn.textContent = 'Uploading media…';
    var localPutRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': mimeToUpload,
        'X-Upload-Token': uploadToken
      },
      body: uploadBuf
    });
    if (!localPutRes.ok) {
      var errData = await localPutRes.json().catch(function() { return {}; });
      throw new Error(errData.error || ('Local direct upload failed with HTTP ' + localPutRes.status));
    }
    return await API.request('POST', '/api/media/' + encodeURIComponent(mediaId) + '/complete', {
      upload_token: uploadToken
    }, { throwOnError: true, errorMsg: 'Failed to complete local upload.' });
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    var alertBox = document.getElementById('media-submit-alert');
    var submitBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('media-submit-btn'));
    var tabModeLink = document.getElementById('tab-mode-link');
    var isLinkMode = tabModeLink && tabModeLink.classList.contains('active');
    var urlInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-url-input'));
    var dateInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-date-input'));
    var albumSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('media-album-select'));
    var newAlbumInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-new-album-input'));
    var titleInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-title-input'));
    var captionInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-caption-input'));
    var contributorInput = /** @type {HTMLInputElement|null} */ (document.getElementById('media-contributor-input'));

    if (alertBox) alertBox.innerHTML = '';

    var dateTaken = dateInput ? dateInput.value.trim() : '';
    if (!dateTaken) {
      if (alertBox) alertBox.innerHTML = '<div class="alert alert-error">Please provide the approximate date the photo or video was taken.</div>';
      return;
    }

    var chosenAlbum = 'General Community Moments';
    if (albumSelect) {
      if (albumSelect.value === '__NEW__') {
        chosenAlbum = (newAlbumInput && newAlbumInput.value.trim()) ? newAlbumInput.value.trim() : 'New Album';
      } else {
        chosenAlbum = albumSelect.value;
      }
    }

    /** @type {Record<string, any>} */
    var payload = {
      date_taken: dateTaken,
      album: chosenAlbum,
      title: titleInput ? titleInput.value.trim() : '',
      caption: captionInput ? captionInput.value.trim() : '',
      contributor_name: contributorInput ? contributorInput.value.trim() : ''
    };

    var publishCheckbox = /** @type {HTMLInputElement|null} */ (document.getElementById('media-publish-immediately'));
    if (isManagerUser() && publishCheckbox && !publishCheckbox.checked) {
      payload.publish_immediately = false;
    }

    if (isLinkMode) {
      var url = urlInput ? urlInput.value.trim() : '';
      if (!url) {
        if (alertBox) alertBox.innerHTML = '<div class="alert alert-error">Please enter a valid YouTube or external image URL.</div>';
        return;
      }
      payload.url = url;
    } else if (state.selectedFiles.length === 0) {
      if (alertBox) alertBox.innerHTML = '<div class="alert alert-error">Please select at least one photo or video file from your camera roll or desktop.</div>';
      return;
    }

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = isLinkMode ? 'Copying & Saving Media…' : 'Uploading Media…';
      }

      if (isLinkMode) {
        var res = await API.submitMedia(payload);
        if (res && res.item) {
          GalleryUI.saveMySubmission({
            id: res.item.id,
            title: res.item.title || payload.title || 'Submission #' + res.item.id,
            token: res.delete_token,
            date_taken: res.item.date_taken || payload.date_taken,
            media_type: res.item.media_type || 'youtube',
            file_url: res.item.file_url,
            is_approved: res.is_approved
          });
        }
        if (alertBox) {
          var alertClass = res.requires_approval ? 'alert-info' : 'alert-success';
          var takedownHtml = (res && res.item) ? (
            '<div style="margin-top: 8px;">' +
              '<button type="button" class="btn btn-outline btn-xs btn-immediate-takedown" data-id="' + res.item.id + '" data-type="' + (res.item.media_type || 'photo') + '" style="color: var(--danger); border-color: #fca5a5; font-size: 0.78rem; padding: 4px 10px;">' +
                '🗑️ Take down this submission' +
              '</button>' +
            '</div>'
          ) : '';
          var defaultMsg = (res.requires_approval || res.is_approved === 0)
            ? '✓ Media saved as hidden from the public timeline.'
            : '✓ Media uploaded and published live to gallery!';
          alertBox.innerHTML = '<div class="alert ' + alertClass + '" style="font-weight: 600;">' +
            API.escapeHtml(res.message || defaultMsg) + takedownHtml + '</div>';
          var immediateBtn = alertBox.querySelector('.btn-immediate-takedown');
          if (immediateBtn) {
            immediateBtn.addEventListener('click', function() {
              GalleryUI.handleDeleteMedia(immediateBtn.getAttribute('data-id'), immediateBtn.getAttribute('data-type'));
            });
          }
        }
        if (urlInput) urlInput.value = '';
        if (titleInput) titleInput.value = '';
        if (captionInput) captionInput.value = '';
        if (newAlbumInput) newAlbumInput.value = '';
        updateLivePreview();
        await loadGalleryData();
        if (!res.requires_approval) {
          var targetSlug = slugify(chosenAlbum);
          setTimeout(function() { GalleryUI.jumpToAlbum(targetSlug); }, 350);
        }
        return;
      }

      var batch = state.selectedFiles.slice();
      var succeeded = [];
      var failed = [];
      for (var i = 0; i < batch.length; i++) {
        try {
          var itemRes = await uploadSingleFile(batch[i], payload, submitBtn, i, batch.length);
          succeeded.push(itemRes);
          if (itemRes && itemRes.item) {
            GalleryUI.saveMySubmission({
              id: itemRes.item.id,
              title: itemRes.item.title || payload.title || batch[i].name || ('Submission #' + itemRes.item.id),
              token: itemRes.delete_token,
              date_taken: itemRes.item.date_taken || payload.date_taken,
              media_type: itemRes.item.media_type || 'photo',
              file_url: itemRes.item.file_url,
              is_approved: itemRes.is_approved
            });
          }
        } catch (fileErr) {
          failed.push({ entry: batch[i], error: (fileErr && fileErr.message) ? fileErr.message : 'Upload failed' });
        }
      }

      if (failed.length === 0) {
        var firstRes = succeeded[0];
        if (alertBox) {
          if (succeeded.length === 1 && firstRes) {
            var oneClass = firstRes.requires_approval ? 'alert-info' : 'alert-success';
            var oneTakedown = (firstRes.item) ? (
              '<div style="margin-top: 8px;">' +
                '<button type="button" class="btn btn-outline btn-xs btn-immediate-takedown" data-id="' + firstRes.item.id + '" data-type="' + (firstRes.item.media_type || 'photo') + '" style="color: var(--danger); border-color: #fca5a5; font-size: 0.78rem; padding: 4px 10px;">' +
                  '🗑️ Take down this submission' +
                '</button>' +
              '</div>'
            ) : '';
            var oneMsg = (firstRes.requires_approval || firstRes.is_approved === 0)
              ? '✓ Media saved as hidden from the public timeline.'
              : '✓ Media uploaded and published live to gallery!';
            alertBox.innerHTML = '<div class="alert ' + oneClass + '" style="font-weight: 600;">' +
              API.escapeHtml(firstRes.message || oneMsg) + oneTakedown + '</div>';
            var oneBtn = alertBox.querySelector('.btn-immediate-takedown');
            if (oneBtn) {
              oneBtn.addEventListener('click', function() {
                GalleryUI.handleDeleteMedia(oneBtn.getAttribute('data-id'), oneBtn.getAttribute('data-type'));
              });
            }
          } else {
            alertBox.innerHTML = '<div class="alert alert-success" style="font-weight: 600;">✓ Uploaded ' + succeeded.length + ' of ' + batch.length + ' files and published live to gallery!</div>';
          }
        }
        clearSelectedFiles();
        if (titleInput) titleInput.value = '';
        if (captionInput) captionInput.value = '';
        if (newAlbumInput) newAlbumInput.value = '';
        updateLivePreview();
        await loadGalleryData();
        if (firstRes && !firstRes.requires_approval) {
          var albumSlug = slugify(chosenAlbum);
          setTimeout(function() { GalleryUI.jumpToAlbum(albumSlug); }, 350);
        }
      } else {
        var failedEntries = [];
        var errNames = [];
        for (var fIdx = 0; fIdx < failed.length; fIdx++) {
          failedEntries.push(failed[fIdx].entry);
          errNames.push(failed[fIdx].entry.name + ' (' + failed[fIdx].error + ')');
        }
        state.selectedFiles = failedEntries;
        updateSelectedFilesLabel();
        updateLivePreview();
        if (succeeded.length > 0) {
          await loadGalleryData();
        }
        if (alertBox) {
          alertBox.innerHTML = '<div class="alert alert-error">Uploaded ' + succeeded.length + ' of ' + batch.length + ' files. Failed (' + failed.length + '): ' + API.escapeHtml(errNames.join(', ')) + '</div>';
        }
      }

    } catch (err) {
      if (alertBox) {
        alertBox.innerHTML = '<div class="alert alert-error">' + API.escapeHtml(err.message || 'Failed to submit media.') + '</div>';
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '🚀 Submit to Community Gallery';
      }
    }
  }

  function populateAlbumSelectOptions() {
    var select = /** @type {HTMLSelectElement|null} */ (document.getElementById('media-album-select'));
    if (!select) return;

    var curVal = select.value;
    var html = '<option value="General Community Moments">General Community Moments</option>';

    if (state.galleryAlbums && state.galleryAlbums.length > 0) {
      for (var i = 0; i < state.galleryAlbums.length; i++) {
        var a = state.galleryAlbums[i].album;
        if (a && a !== 'General Community Moments') {
          html += '<option value="' + API.escapeHtml(a) + '">' + API.escapeHtml(a) + '</option>';
        }
      }
    }

    html += '<option value="__NEW__">➕ Create New Album...</option>';
    select.innerHTML = html;
    if (curVal) select.value = curVal;
  }


  GalleryUI.setupSubmissionForm = setupSubmissionForm;
  GalleryUI.populateAlbumSelectOptions = populateAlbumSelectOptions;
})();
