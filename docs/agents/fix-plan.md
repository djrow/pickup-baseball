# Security, Correctness & Hygiene Fix Plan

> **Execution rule (paste into each fresh chat):** Read only the listed line ranges in one parallel batch, apply all edits in one parallel batch without re-reading edited files, then run only the listed `Verify` commands.

---

## Wave 1a — Edge-Cache Hardening & `TURN` Bug Fix
**Target model:** Hydrogen Low or Neon Low

### Exact Changes
1. **`src/app/edge-cache.js`**
   - **`isUnauthenticatedPublicGet(c)` (`L32-41`):**
     - Change `if (method !== 'GET' && method !== 'HEAD') return false;` → `if (method !== 'GET') return false;` (stops `HEAD` from poisoning `GET` cache entries with an empty body).
     - Delete `L39` (`if (c.env && (c.env.TURN_ICE_SERVERS_JSON || c.env.TURN_ICE_SERVERS)) return false;`).
   - **Canonical query-key allowlist & memory cap:**
     - Add `const MAX_EDGE_CACHE_ENTRIES = 200;` and `buildCanonicalCacheKey(rawUrl, pathname)`:
       - `/api/events`: keep only `filter` (`past` | `all`), sorted.
       - `/api/media`: keep only `type` (`photo` | `video` | `youtube` | `all`), `album`, `order` (`asc` | `desc`), `status` (`approved`), sorted.
       - `/api/events/:id`, `/api/config/public`, `/feed.xml`, `/api/feed.xml`: strip all query parameters.
     - Use `buildCanonicalCacheKey(c.req.url, pathname)` for both `publicEdgeMemoryCache` and `caches.default`.
     - Before writing to `publicEdgeMemoryCache`, sweep expired entries; if `size >= MAX_EDGE_CACHE_ENTRIES`, evict oldest key (`keys().next().value`).
   - **Respect `private` / `no-store` (`L100-133`):**
     - If `existingCc` contains `private` or `no-store` (case-insensitive), skip caching and do not append `s-maxage=60`.
   - **`purgePublicEdgeCache`:** When purging `/api/events` or `/api/media`, also delete matching prefix keys from `publicEdgeMemoryCache` (e.g., `/api/media?album=...`).
2. **`tests/core/turn-relay.test.js`**
   - Import `clearPublicEdgeMemoryCache` from `../../src/app/edge-cache.js` and call it right before the `GET /api/config/public` fetch around `L155` so changing `TURN_ICE_SERVERS_JSON` across subtests does not hit a cached isolate entry.
3. **`tests/core/cache-batching.test.js`**
   - Add regression subtests verifying:
     1. `HEAD /api/events` followed by `GET /api/events` returns a non-empty valid JSON body.
     2. Sending 250 unique cache-busting query strings (`GET /api/events?x=0..249`) keeps `getPublicEdgeMemoryCacheSize() <= 200` (in fact `1` due to query normalization).
     3. Edge cache still hits when `TURN_ICE_SERVERS_JSON` is set.

### Verify
- `VERIFY_SUITES=cache-batching,turn-relay npm run test:quiet`
- `npm run lint && npm run typecheck`

### Re-plan if
- Any existing test relies on un-allowlisted query params on `/api/events` or `/api/media` returning distinct unauthenticated responses.

---

## Wave 1b — Google Drive Authorization, Upload Binding & Walk-Up Clip Security
**Target model:** Neon Low (recommended) or Hydrogen Low

### Exact Changes
1. **`src/app/gdrive.js`**
   - **`uploadGDriveBytes(env, { fileName, mimeType, bytes, appProperties })` (`L167-175`):** Accept optional `appProperties` and forward it into `initGDriveResumableSession(env, { fileName, mimeType, fileSize: payload.byteLength, appProperties })`.
   - **`SAFE_STREAM_MIME_TYPES` (`L381-396`):** Add `'audio/mp3'`, `'audio/mp4'`, `'audio/x-m4a'`, `'audio/aac'`, `'audio/wav'`, `'audio/x-wav'` so valid walk-up audio clips play inline in `<audio>` instead of downloading as `application/octet-stream`.
   - **Guard `process.env` (`L41, 53, 61, 106`):** Replace `env || process.env || {}` with `env || (typeof process !== 'undefined' && process.env ? process.env : {})`.
2. **`src/app/routes/auth/profile-media.js`**
   - **Audio magic-byte helper (`isValidAudioBuffer(bytes, mimeType)`):**
     - `audio/mpeg` / `audio/mp3`: `ID3` (`0x49 0x44 0x33`) OR MPEG frame sync (`bytes[0] === 0xFF && (bytes[1] & 0xE0) === 0xE0`).
     - `audio/mp4` / `audio/x-m4a`: `ftyp` at offset `4..7` (`0x66 0x74 0x79 0x70`).
     - `audio/aac`: ADTS sync (`bytes[0] === 0xFF && (bytes[1] & 0xF6) === 0xF0`) OR `ID3` OR `ftyp` at offset 4.
     - `audio/wav` / `audio/x-wav`: `RIFF` at `0..3` AND `WAVE` at `8..11`.
     - `audio/ogg`: `OggS` (`0x4F 0x67 0x67 0x53`).
     - `audio/webm`: EBML header (`0x1A 0x45 0xDF 0xA3`).
   - **`POST /walkup-clip` (`L496-557`):** Reject with `400` if `!isValidAudioBuffer(bytes, mimeType)`; pass `appProperties: { kind: 'walkup_clip', userId: String(user.id) }` to `uploadGDriveBytes`.
   - **`GET /walkup-clip/:fileId` (`L559-572`):**
     - Before streaming, verify authorization via **either**:
       1. `getGDriveFileMetadata(c.env, fileId)` returns `meta.appProperties?.kind === 'walkup_clip'` AND `ALLOWED_WALKUP_AUDIO_MIMES.has(String(meta.mimeType || '').toLowerCase())`, **OR**
       2. Legacy compatibility fallback: `BASEBALL_DB` has a row in `users` or `batting_practice_signups` whose `walkup_song` references `/api/auth/walkup-clip/${fileId}` (parameterized `LIKE`), AND `meta` exists with an allowed audio MIME.
     - Otherwise return `404` (`{ error: 'Audio clip not found.' }`).
     - Stream with `streamGDriveFile(c.env, fileId, c.req.header('range') || '', meta.mimeType || 'audio/mpeg', null, { useEdgeCache: false, cacheControl: 'private, max-age=3600' })`.
3. **`src/app/storage/gdrive.js`**
   - **`finalizeUpload(env, opts)` (`L89-111`):**
     - Validate `driveFileId` against `/^[A-Za-z0-9_-]{8,128}$/`.
     - Accept optional `expectedDriveFileId`, `expectedAppProperties` (e.g. `{ mediaId }` or `{ attachmentId }`), and `allowedMimeTypes` (`Set<string>`).
     - If `expectedDriveFileId` is present and `driveFileId !== expectedDriveFileId`, return `{ ok: false, error: 'Google Drive file ID does not match initialized upload session.' }`.
     - Check `meta = await getGDriveFileMetadata(env, driveFileId)`:
       - If `expectedAppProperties` is supplied, require every key/value to match `String(meta.appProperties?.[k] || '') === String(v)`.
       - If `GDRIVE_ROOT_FOLDER_ID` / `GDRIVE_FOLDER_ID` is configured in `env` and `meta.parents.length > 0`, require `meta.parents.includes(rootFolderId)`.
       - If `allowedMimeTypes` is supplied and `meta.mimeType` is present, require `allowedMimeTypes.has(meta.mimeType.toLowerCase())` (or allow `application/octet-stream` when `opts.isEncrypted` is true).
4. **`src/app/routes/media/gallery.js`**
   - **`POST /init` (`L409-415`):** Remove `body.storage_provider` override; always resolve provider from `c.env` (using `const envObj = c.env || (typeof process !== 'undefined' && process.env ? process.env : {});`).
   - **`POST /:id/complete` (`L621-666`):**
     - Guard `typeof process !== 'undefined'` (`L246, 622, 711`).
     - Extract `existingDriveId = extractGoogleDriveFileId(row.original_url || '')` and reject non-matching or malformed `requestedDriveId` (`/^[A-Za-z0-9_-]{8,128}$/`).
     - Pass `expectedDriveFileId: existingDriveId || undefined`, `expectedAppProperties: { mediaId: String(id) }`, and `allowedMimeTypes: ALLOWED_MEDIA_MIME` to `adapter.finalizeUpload`.
     - Replace `SELECT * FROM media_items` (`L658`) with explicit public-safe columns (omit `file_data`, `upload_token_hash`, `r2_key`, `delete_token`).
5. **`src/app/routes/media/attachments.js`**
   - **`POST /:id/complete` (`L303-331`):** Validate `requestedDriveId` format (`/^[A-Za-z0-9_-]{8,128}$/`), pass `expectedDriveFileId: attachment.drive_file_id || undefined`, `expectedAppProperties: { attachmentId: id }`, `allowedMimeTypes: ALLOWED_ATTACHMENT_MIME_TYPES`, and `isEncrypted: Boolean(attachment.is_encrypted)` to `adapter.finalizeUpload`.
6. **Test Mocks & Regressions**
   - **`tests/helpers/mock-gdrive.js`:** Store `appProperties: metadata.appProperties || {}` and `parents: Array.isArray(metadata.parents) ? metadata.parents : []` in `sessions` (`L68-73`), propagate them to `this.files` on upload completion, and include `parents` and `appProperties` in `GET /drive/v3/files/:id`.
   - **`tests/core/gallery-direct-upload.test.js`:**
     - In Test 6 (`L217-246`) & Test 7 (`L269-278`): set `process.env.STORAGE_PROVIDER = 'gdrive'` / `'r2'` (restored in `finally`) instead of passing `body.storage_provider`, and include `appProperties: { mediaId: String(mediaId) }` in `mockDrive.service.files.set(...)`.
     - Add regression tests: (a) client `body.storage_provider: 'local'` is ignored when `STORAGE_PROVIDER=r2`; (b) `POST /api/media/:id/complete` with a foreign `drive_file_id` (wrong/missing `appProperties`) returns `400`.
   - **`tests/core/walkup-youtube.test.js`:** Add tests verifying: (a) `GET /api/auth/walkup-clip/:foreignId` (e.g. a waiver PDF ID without `kind: 'walkup_clip'`) returns `404`; (b) a valid uploaded MP3/M4A clip streams with `200`, audio `Content-Type`, and `Cache-Control: private, max-age=3600`; (c) spoofed non-audio bytes with `audio/mpeg` MIME are rejected with `400`.

### Verify
- `VERIFY_SUITES=gallery-direct-upload,walkup-youtube,clubhouse-waiver npm run test:quiet`
- `npm run lint && npm run typecheck`
- Run `pre-commit-audit` before committing Wave 1.

### Re-plan if
- Any browser/clubhouse upload client omits `drive_file_id` or relies on `POST /api/media/:id/complete` returning `item.delete_token` (check `public/js/gallery.js` before trimming `item` columns).

---

## Wave 2 — Medium Security, Rate Limits, Token Hashing & Walk-Up Erasure
**Target model:** Hydrogen Low or Neon Low

### Exact Changes
1. **`src/app/inbound-email.js`**
   - Add `getFirstHeaderCaseInsensitive(headers, name)` (returns `Array.isArray(v) ? String(v[0] || '').trim() : String(v || '').trim()`).
   - In `verifyInboundEmailAuth(receivedEmail)` (`L169-181`): read only the single topmost `Authentication-Results` header via `getFirstHeaderCaseInsensitive`, require `spf=pass`, `dkim=pass`, `dmarc=pass`, AND reject if any of `/\b(?:spf|dkim|dmarc)=(?:fail|softfail|permerror|temperror)\b/i` appear in it.
2. **`src/app/routes/auth/profile-media.js`**
   - Add `checkRateLimit` (when `db` available):
     - `GET /music-search`: `music_search:${user.id}`, `30` req / `60s`.
     - `GET /music-preview`: `music_preview:${user.id}`, `30` req / `60s`.
     - `GET /youtube-search`: `yt_search:${user.id}`, `20` req / `60s`.
     - `POST /avatar`: `avatar_upload:${user.id}`, `10` req / `600s`.
   - On `PUT /profile` (`L85-105`), if the user's previous `walkup_song` contained a `/api/auth/walkup-clip/<oldId>` that differs from the new value (and isn't referenced by any other row), best-effort call `deleteGDriveFile(c.env, oldId)`.
3. **`src/app/erasure.js`**
   - During user erasure, extract any `/api/auth/walkup-clip/<fileId>` from the user's `users.walkup_song` and `batting_practice_signups.walkup_song` rows and best-effort call `deleteGDriveFile(env, fileId)` when `isGDriveConfigured(env)`.
4. **`src/app/routes/media/gallery.js`**
   - Hash `delete_token` as `'sha256:' + await sha256Hex(rawDeleteToken)` before storing in `media_items.delete_token` (returning `rawDeleteToken` once to the uploader).
   - In `handleMediaDelete`, match `existing.delete_token` via `sha256:` hash comparison (`constantTimeEqual`) first, with a constant-time fallback for legacy plaintext tokens (`!existing.delete_token.startsWith('sha256:')`).
5. **`src/app/routes/chat/messages.js`**
   - Guard `parent_id` (`L109-120`): if `isNaN(parentId) || parentId <= 0`, return `c.json({ messages: [], channel })`.
   - Normalize CRLF line endings to LF.
6. **Regression Tests**
   - `tests/core/inbound-email-announcements.test.js`: Array of two `Authentication-Results` headers (`[failedMtaHeader, forgedPassHeader]`) must fail auth.
   - `tests/core/weather-gallery.test.js`: Verify new `media_items.delete_token` is `sha256:`-hashed in DB and still deletes via raw token; verify legacy plaintext `delete_token` still works.
   - `tests/core/two-tier-erasure.test.js`: Verify Drive walk-up clip deletion on user erasure.

### Verify
- `VERIFY_SUITES=inbound-email-announcements,weather-gallery,two-tier-erasure,auth-rbac,walkup-youtube npm run test:quiet`
- `npm run lint && npm run typecheck`
- Run `pre-commit-audit` before committing Wave 2.

### Re-plan if
- `tests/core/auth-rbac.test.js` or `tests/core/profile` hits the new `avatar_upload` rate limit because `checkRateLimit` is triggered >10 times in one test (ensure `checkRateLimit` respects test-mode default behavior unless `enforceInTest: true`).

---

## Wave 3 — Self-Hosted Node, Session Cap, Express Parity, Docker & Config Cleanup
**Target model:** Hydrogen Low or Neon Low

### Exact Changes
1. **`src/d1-sqlite.js`**
   - Define `MAX_NODE_JSON_BODY_BYTES = 2 * 1024 * 1024` (2 MB) and `MAX_NODE_UPLOAD_BODY_BYTES = 75 * 1024 * 1024` (75 MB).
   - Select the 75 MB limit only when `req.originalUrl` matches `/^\/api\/(?:media(?:\/\d+\/upload)?|attachments\/[^/]+\/upload|auth\/(?:avatar|walkup-clip))(?:[/?]|$)/i`; apply 2 MB everywhere else.
2. **`src/app/security/session.js`**
   - Add `const MAX_SESSION_CACHE_ENTRIES = 1000;`. In `setSessionInCache` (`L83-92`), sweep expired entries when `sessionMemoryCache.size >= MAX_SESSION_CACHE_ENTRIES`, and evict oldest if still at cap.
3. **`src/server.js` & `public/sw.js`**
   - In `src/server.js`: add `app.disable('x-powered-by');`, delete lines `46-47` (dead `/uploads/avatars` static mount), and add a `setHeaders` callback on `express.static(public)` mirroring `Cache-Control` from `public/_headers` (`/sw.js`, `/css/*`, `/js/*` → `public, max-age=0, must-revalidate`; `/i18n/*` → `public, max-age=86400, stale-while-revalidate=604800`).
   - In `public/sw.js` (`L148`): remove `|| url.pathname.startsWith('/uploads/')`.
4. **`src/app/config.js` & `src/app/index.js`**
   - Move `DEFAULT_MAILING_LIST_SHEET_ID = '1luZsEVs65bOjMt9RbUWnKHGsNAIbFzAXjVyG04oRZd4'` from `src/app/index.js` (`L234`) into `config.js` (`pickup-baseball` preset only; empty string for generic forks) and read `resolveConfig(c.env).MAILING_LIST_SHEET_ID` in `src/app/index.js`.
5. **`Dockerfile`**
   - Replace `npm ci --only=production` with `npm ci --omit=dev`.
   - In the runtime stage, `RUN mkdir -p /app/data && chown -R node:node /app` before `USER node`.
   - Add `HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`.
6. **`package.json` & `wrangler.toml`**
   - Remove whichever `workerd@1.20261113.1` or `workerd@1.20261117.1` entry is not present in `package-lock.json`.
   - Update `wrangler.toml` `compatibility_date` to `"2026-11-01"` (verify with `npm run test:workerd:quiet`).

### Verify
- Full release gate: `npm run check:quiet && npm run map:check && npm run security:scan:quiet`
- Targeted check on `config.test.js` and `cache-batching.test.js` (confirming `MAILING_LIST_SHEET_ID` preset isolation and `sessionMemoryCache` cap).

### Re-plan if
- Bumping `compatibility_date` changes any Miniflare/`workerd` behavior in `tests/workerd/*.test.js` (keep `"2024-10-22"` and note separately if it triggers an unrelated Workers change).
- Any test sends >2 MB JSON to a non-upload route (e.g., encrypted DR backup restore or large E2EE payload — check `backup-dr.test.js` first).

---

## Wave 4 — Bloat Reduction (Completed)
- **Wave 4a:** Trimmed `public/sw.js` `STATIC_ASSETS` to the core home + game-day event shell (`index.html`, `event.html`, `404.html` + their CSS/JS + manifest/icons), deferring other pages, page-only bundles, and GIFs to on-demand caching; upgraded `checkPwaAssetSync` in `scripts/security-scan/static-checks.js` to enforce core-shell precache parity and `?v=` parity across all HTML files.
- **Wave 4b–4d:** Split all 14 UI/CSS files >1,100 LOC into modular files all <=1,013 LOC (`style/*`, `clubhouse/*`, `api/{theme-banner,media-calendar}`, `crypto/storage`, `weather/{drainage,render}`, `app/calendar`, `event/roster`, `admin/events-create`, `profile/{walkup-player,walkup-picker}`, `gallery/{render,upload}`, `clubhouse/{shell-controls,reactions,composer,bp-dj,directory-mod}`).
