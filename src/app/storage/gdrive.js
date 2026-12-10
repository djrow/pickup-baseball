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
 * Google Drive v3 Storage Provider Adapter (Ticket #68 / ADR-0008)
 * Wraps OAuth2 Google Drive resumable uploads, metadata verification, and chunked streaming.
 */

import {
  isGDriveConfigured,
  initGDriveResumableSession,
  getGDriveFileMetadata,
  uploadGDriveBytes,
  streamGDriveFile,
  deleteGDriveFile,
  getGDriveStorageQuota
} from '../gdrive.js';

export const MAX_GDRIVE_BYTES = 500 * 1024 * 1024; // 500 MB max per Google Drive asset

export const gdriveStorageAdapter = {
  name: 'gdrive',

  /**
   * Initialize a Drive v3 resumable upload session.
   * @param {Record<string, any>|null|undefined} env
   * @param {{
   *   kind: 'media' | 'attachments' | 'gifs' | 'waivers',
   *   fileName: string,
   *   mimeType: string,
   *   fileSize: number,
   *   origin?: string,
   *   metadata?: Record<string, any>
   * }} opts
   */
  async uploadInit(env, opts) {
    const { fileName, mimeType, fileSize, origin, metadata = {} } = opts;

    if (fileSize > MAX_GDRIVE_BYTES) {
      return { ok: false, error: 'File size exceeds Google Drive 500 MB limit.' };
    }

    if (!isGDriveConfigured(env)) {
      return { ok: false, error: 'Google Drive storage is not configured or unavailable.' };
    }

    const { sessionUri, driveFileId } = await initGDriveResumableSession(env, {
      fileName,
      mimeType,
      fileSize,
      origin: origin || '',
      appProperties: metadata
    });

    return {
      ok: true,
      storageProvider: 'gdrive',
      uploadMode: 'gdrive_resumable',
      uploadUrl: sessionUri,
      driveFileId,
      objectKey: null,
      expiresInSec: 86400,
      headers: {}
    };
  },

  /**
   * Finalize and verify Drive file metadata.
   * @param {Record<string, any>|null|undefined} env
   * @param {{
   *   driveFileId: string,
   *   expectedSize?: number,
   *   mimeType?: string,
   *   expectedDriveFileId?: string,
   *   expectedAppProperties?: Record<string, string>,
   *   allowedMimeTypes?: Set<string>,
   *   isEncrypted?: boolean
   * }} opts
   */
  async finalizeUpload(env, opts) {
    const {
      driveFileId,
      expectedSize = 0,
      mimeType = '',
      expectedDriveFileId,
      expectedAppProperties,
      allowedMimeTypes,
      isEncrypted = false
    } = opts;
    if (!driveFileId || !/^[A-Za-z0-9_-]{8,128}$/.test(String(driveFileId))) {
      return { ok: false, error: 'Valid driveFileId is required for Google Drive upload finalization.' };
    }
    if (expectedDriveFileId && driveFileId !== expectedDriveFileId) {
      return { ok: false, error: 'Google Drive file ID does not match initialized upload session.' };
    }

    const meta = await getGDriveFileMetadata(env, driveFileId);
    if (!meta) {
      return { ok: false, error: 'Google Drive file metadata could not be verified.' };
    }

    if (expectedAppProperties && typeof expectedAppProperties === 'object') {
      const actualProps = (meta.appProperties && typeof meta.appProperties === 'object') ? meta.appProperties : {};
      for (const [k, v] of Object.entries(expectedAppProperties)) {
        if (String(actualProps[k] || '') !== String(v)) {
          return { ok: false, error: 'Google Drive file metadata does not match initialized upload.' };
        }
      }
    }

    const rootFolderId = env && (env.GDRIVE_ROOT_FOLDER_ID || env.GDRIVE_FOLDER_ID);
    if (rootFolderId && Array.isArray(meta.parents) && meta.parents.length > 0 && !meta.parents.includes(rootFolderId)) {
      return { ok: false, error: 'Google Drive file is outside the configured storage folder.' };
    }

    if (allowedMimeTypes && meta.mimeType) {
      const normalizedMime = String(meta.mimeType).split(';')[0].trim().toLowerCase();
      const allowed = allowedMimeTypes.has(normalizedMime) || (isEncrypted && normalizedMime === 'application/octet-stream');
      if (!allowed) {
        return { ok: false, error: 'Google Drive file MIME type is not allowed.' };
      }
    }

    const verifiedSize = Number(meta.size || expectedSize);
    if (verifiedSize > MAX_GDRIVE_BYTES) {
      return { ok: false, error: 'File size exceeds Google Drive 500 MB limit.' };
    }

    return {
      ok: true,
      verifiedSize,
      verifiedMimeType: meta.mimeType || mimeType,
      driveFileId
    };
  },

  /**
   * Stream file from Google Drive.
   * @param {Record<string, any>|null|undefined} env
   * @param {{
   *   driveFileId: string,
   *   mimeType?: string,
   *   rangeHeader?: string,
   *   reqUrl?: string,
   *   isPublic?: boolean,
   *   cacheControl?: string
   * }} opts
   */
  async getDownloadTarget(env, opts) {
    const { driveFileId, mimeType, rangeHeader, reqUrl, isPublic, cacheControl } = opts;
    const response = await streamGDriveFile(
      env,
      driveFileId,
      rangeHeader,
      mimeType || 'application/octet-stream',
      isPublic ? reqUrl : null,
      { useEdgeCache: Boolean(isPublic), cacheControl }
    );
    return {
      type: 'stream',
      response
    };
  },

  /**
   * Direct upload raw bytes (small asset: GIF, waiver).
   * @param {Record<string, any>|null|undefined} env
   * @param {{
   *   fileName: string,
   *   mimeType: string,
   *   bytes: Uint8Array
   * }} opts
   */
  async putObject(env, opts) {
    const { fileName, mimeType, bytes } = opts;
    const driveFileId = await uploadGDriveBytes(env, {
      fileName,
      mimeType,
      bytes
    });
    return {
      storageProvider: 'gdrive',
      driveFileId
    };
  },

  /**
   * Best-effort Drive file deletion.
   * @param {Record<string, any>|null|undefined} env
   * @param {{
   *   driveFileId?: string
   * }} opts
   */
  async deleteObject(env, opts) {
    const { driveFileId } = opts;
    if (driveFileId) {
      await deleteGDriveFile(env, driveFileId);
    }
  },

  /**
   * Report Google Drive storage quota and health.
   * @param {Record<string, any>|null|undefined} env
   */
  async getStorageStatus(env) {
    return await getGDriveStorageQuota(env);
  }
};
