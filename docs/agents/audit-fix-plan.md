# Codebase Audit Fix Plan (Waved Implementation Spec)

> **Execution rule (paste into each fresh Neon Low chat):**
> 1. Work **one wave at a time** — do not touch files outside the current wave.
> 2. Read only the listed file paths & line ranges in one parallel batch; do not re-read a file right after `edit_file` succeeds unless a check points back to it.
> 3. Preserve all `AGENTS.md` invariants: strict CSP (no inline handlers/scripts), vanilla ES6 in `public/js/` (no `?.` or `??`), parameterized SQL (`?`), no GIF binaries in D1, and Windows PowerShell syntax (`$env:VERIFY_SUITES='...'; npm run test:quiet; Remove-Item Env:VERIFY_SUITES -ErrorAction SilentlyContinue` or `node scripts/verify-all.js --suites=...`).
> 4. Run only the listed `Verify` commands for the wave; run `pre-commit-audit` before committing Waves 1–4.
> 5. After any export change, run `npm run map:gen` and verify `npm run map:check`.

---

## Wave 1 — High-Severity Security Hardening
**Target model:** Neon Low
**Goal:** Close OTP step-up bypass, Web Push SSRF/amplification, hardcoded unsubscribe secret, invite-link account spoofing, broad Apps Script redirect SSRF, and cached-session reads on sensitive admin/vault `GET` endpoints.

### Read First (Batch in Parallel)
- `src/app/routes/auth/helpers.js` (`L139-255`)
- `src/app/routes/auth/export-erasure.js` (`L420-455`)
- `src/app/routes/push.js` (`L1-178`)
- `src/app/push-sender.js` (`L115-260`, `L330-355`)
- `src/app/mailer/preferences.js` (`L40-95`)
- `src/app/routes/events/rsvps.js` (`L195-250`)
- `src/app/security/ssrf.js` (`L150-175`, `L335-385`)
- `src/app/index.js` (`L174-208`)

### Exact Changes
1. **Fix OTP step-up re-auth bypass (`src/app/routes/auth/helpers.js`, `src/app/routes/auth/export-erasure.js`)**
   - In `src/app/routes/auth/helpers.js` (`handleSendCode`, `L146-151`): replace
     `UPDATE auth_codes SET used_at = CURRENT_TIMESTAMP WHERE LOWER(email) = LOWER(?) AND used_at IS NULL AND token NOT LIKE 'erasure:%'`
     with
     `DELETE FROM auth_codes WHERE LOWER(email) = LOWER(?) AND used_at IS NULL AND token NOT LIKE 'erasure:%'`.
     Why: `verifyRecentOtpForUser` (`L234-243`) checks `used_at IS NOT NULL AND COALESCE(attempts, 0) < 5` to detect a verified login OTP; stamping `used_at` on superseded unused codes lets an attacker call `/send-code` twice and bypass re-auth on `DELETE /api/auth/me`.
   - In `src/app/routes/auth/export-erasure.js` (`POST /erasure/request`, `L429-436`): apply the same `DELETE FROM auth_codes WHERE LOWER(email) = LOWER(?) AND used_at IS NULL AND token LIKE 'erasure:%'` for consistency.
   - Verify no existing test expects superseded unused rows to remain in `auth_codes` with `used_at IS NOT NULL`.

2. **Block SSRF & amplification on Web Push (`src/app/routes/push.js`, `src/app/push-sender.js`)**
   - In `src/app/routes/push.js`:
     - Import `checkRateLimit`, `isPrivateIpOrHost` from `../security.js`.
     - Add helper `validatePushEndpoint(rawUrl, isTestEnv)`:
       - Require non-empty string, `length <= 2048`.
       - Parse with `new URL(rawUrl)`; require `parsed.protocol === 'https:'` (no credentials `parsed.username || parsed.password`; no non-standard port other than `''` or `'443'` unless `isTestEnv`).
       - Reject if `isPrivateIpOrHost(parsed.hostname, isTestEnv)` or (`!isTestEnv && !parsed.hostname.includes('.')`).
     - In `POST /subscribe` (`L100-138`):
       - Add rate limit `checkRateLimit(db, \`push_sub:\${user.id}\`, 20, 600, c.env)` → return `429` (`ERROR_CODES.RATE_LIMITED`).
       - Validate `endpoint` with `validatePushEndpoint(endpoint, isTestEnv)` → return `400`/`403`.
       - Cap `p256dh.length <= 256` and `auth.length <= 128`.
       - Enforce max 10 active subscriptions per user: before inserting a new `endpoint` not already owned by `user.id`, count `SELECT COUNT(*) as c FROM push_subscriptions WHERE user_id = ? AND endpoint != ?`; if `>= 10`, return `400` (`Maximum of 10 push devices per account reached.`).
     - In `DELETE /subscribe` (`L161-178`): after deleting a single `endpoint`, query remaining count for `user.id` and return `subscribed: remaining > 0` (instead of hardcoding `subscribed: false`).
   - In `src/app/push-sender.js`:
     - Import `isPrivateIpOrHost` from `./security.js` and `resolveConfig` from `./config.js`.
     - In `sendPush(env, sub, payload)` (`L120-134`):
       - Parse `sub.endpoint` with `new URL(...)`; if `protocol !== 'https:'` or `isPrivateIpOrHost(parsed.hostname, isTestEnv)`, return `0` without fetching.
       - Pass `redirect: 'manual'` and `signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(8000) : undefined` to `fetch(...)`.
     - In `eligibleUsers(...)` (`L224-255`):
       - Exclude banned users in the `users` query: `AND NOT EXISTS (SELECT 1 FROM banned_emails b WHERE LOWER(b.email) = LOWER(users.email))`.
       - Also select `facilitator_flag` (or check active coordinator duty) so `appUser.isGameFacilitator` is accurately populated for facilitator-only channels.
     - In `dispatchMessagePush(...)` (`L339`): replace hardcoded `'Pickup Baseball'` with `resolveConfig(env).COMMUNITY_NAME || 'Community Hub'`.

3. **Remove hardcoded production fallback secret for unsubscribe tokens (`src/app/mailer/preferences.js`)**
   - In `secretFor(env)` (`L47-50`):
     - Check secrets in order: `e.UNSUBSCRIBE_SECRET || e.SESSION_SECRET || e.WAIVER_SIGNING_SECRET || e.CRON_SECRET || e.REMINDERS_SECRET`.
     - If none is set: check `isTestEnv = Boolean(e.NODE_ENV === 'test' || (typeof process !== 'undefined' && process.env && process.env.NODE_ENV === 'test'))`.
     - Return `'pbf-unsubscribe-dev-secret'` **only** when `isTestEnv` is true; otherwise return `''`.
   - In `signUnsubscribeToken(env, subject)`: if `!secret`, throw `new Error('Unsubscribe HMAC secret is not configured.')`.
   - In `verifyUnsubscribeToken(env, token)`: if `!secret`, return `null` (fail closed).

4. **Fix invite-link RSVP registered-account spoofing (`src/app/routes/events/rsvps.js`)**
   - Around `L228-242`: change `} else if (registeredUser) {` into a separate `if (registeredUser) {` check executed **after** the `if (allowedList.length > 0) { ... }` block so unauthenticated visitors with a valid invite link can never RSVP using an existing registered member's email.

5. **Tighten Apps Script redirect allowlist & fix POST→GET redirect handling (`src/app/security/ssrf.js`)**
   - In `validateAppscriptRedirectUrl(rawUrl)` (`L160-165`): remove `host.endsWith('.googleusercontent.com')` so only `host === 'script.google.com' || host === 'script.googleusercontent.com'` are permitted.
   - In `safeFetchExternalUrl(...)` (`L282-383`): maintain mutable `let currentMethod = String(method || 'GET').toUpperCase();` and `let currentBody = body;`. On `301`/`302`/`303` redirect when `currentMethod === 'POST'`, set `currentMethod = 'GET'` and `currentBody = undefined` (and drop `Content-Type`/`Content-Length` headers on the redirected `GET` hop).

6. **Bypass 15s session cache on sensitive `GET` routes (`src/app/index.js`)**
   - Around `L183-187`: add
     `const isSensitiveGet = pathName.includes('/admin') || pathName.startsWith('/api/keys') || pathName.startsWith('/api/moderation');`
     and set `const bypassCache = isMutating || isAuthRoute || isSensitiveGet;`.

### Regression Tests to Add
- **`tests/core/auth-rbac.test.js`**: Verify calling `POST /api/auth/send-code` twice for an authenticated user's email without verifying either code does **not** satisfy `DELETE /api/auth/me` with `{}` (must still return `403` with `requiresReauth: true`).
- **`tests/core/push-sender.test.js`**: Verify (a) `POST /api/push/subscribe` rejects `https://127.0.0.1/x` and `https://169.254.169.254/latest` in non-test mode / via validator unit test, (b) deleting one of two endpoints keeps `subscribed: true`, (c) `eligibleUsers` skips banned users, (d) `hidden.title` uses `COMMUNITY_NAME` from `env`.
- **`tests/core/mailer-preferences.test.js`**: Verify `verifyUnsubscribeToken({ NODE_ENV: 'production' }, tok)` returns `null` when no secret env var is set, and `SESSION_SECRET` works as a valid fallback secret.
- **`tests/core/invite-links.test.js`**: Verify an unauthenticated visitor with a valid invite link receives `401` when attempting to RSVP with a registered user's email.
- **`tests/core/security-barrel.test.js`**: Verify `validateAppscriptRedirectUrl('https://1.2.3.4.bc.googleusercontent.com/x')` returns `ok: false` (`403`) while `https://script.googleusercontent.com/macros/echo?foo=1` returns `ok: true`.

### Verify
- PowerShell:
  `$env:VERIFY_SUITES='auth-rbac,push-sender,mailer-preferences,invite-links,security-barrel,events-rsvp'; npm run test:quiet; Remove-Item Env:VERIFY_SUITES -ErrorAction SilentlyContinue`
- `npm run lint; npm run typecheck`
- Run `pre-commit-audit` before committing Wave 1.

### Re-plan if
- Any existing test in `auth-rbac.test.js` or `visitor-erasure.test.js` asserts superseded `auth_codes` rows still exist in DB with `used_at IS NOT NULL` (if so, add a `verified_at` migration instead of `DELETE`).
- Any test passes a `*.googleusercontent.com` subdomain other than `script.googleusercontent.com` to `validateAppscriptRedirectUrl`.

---

## Wave 2 — Storage Provider Parity, R2 Hardening, GIFs & Media/Attachment Integrity
**Target model:** Neon Low
**Goal:** Unify `resolveStorageProvider`, stop production mock R2 fallbacks, fix R2 GIF imports, prevent promoted gallery deletes from destroying R2 chat attachments, and align local attachment/media validation caps.

### Read First (Batch in Parallel)
- `src/app/config.js` (`L145-165`)
- `src/app/storage/index.js` (`L30-60`)
- `src/app/storage/r2.js` (`L29-160`, `L215-255`)
- `src/app/storage/local.js` (`L65-90`)
- `src/app/routes/gifs.js` (`L200-355`, `L380-445`)
- `src/app/routes/media/gallery.js` (`L410-495`, `L545-680`, `L1033-1068`, `L1175-1255`)
- `src/app/routes/media/attachments.js` (`L110-125`, `L220-275`, `L300-385`, `L485-638`)

### Exact Changes
1. **Unify `resolveStorageProvider` (`src/app/config.js`)**
   - Update `resolveStorageProvider(env)` in `src/app/config.js` (`L154-161`) to match `src/app/storage/index.js`:
     1. Explicit `STORAGE_PROVIDER` (`r2` | `gdrive` | `local`).
     2. If `env.MEDIA_BUCKET || env.R2_BUCKET || cleanString(env.R2_ACCOUNT_ID)` → return `'r2'`.
     3. If `cleanString(env.GDRIVE_CLIENT_ID) || cleanString(env.GOOGLE_DRIVE_FOLDER_ID) || cleanString(env.GDRIVE_FOLDER_ID)` → return `'gdrive'`.
     4. Otherwise `'local'`.
   - Also check `tests/core/config.test.js` to ensure no test passes `R2_ACCOUNT_ID` expecting `'local'`.

2. **Gate R2 mock fallbacks strictly to test mode (`src/app/storage/r2.js`)**
   - Add helper `isTestEnv(env)`: `Boolean((env && env.NODE_ENV === 'test') || (typeof process !== 'undefined' && process.env && process.env.NODE_ENV === 'test'))`.
   - In `createR2AwsClient(env)` (`L34-43`) and `getR2ObjectEndpoint(env, objectKey)` (`L51-55`):
     - Require `env.R2_ACCESS_KEY_ID`, `env.R2_SECRET_ACCESS_KEY`, and `env.R2_ACCOUNT_ID` when `!isTestEnv(env)`; throw `new Error('R2 S3 credentials (R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID) are not configured.')` instead of signing against `'mock_r2_account'`.
     - Keep mock defaults **only** when `isTestEnv(env)` is true (preserves `tests/core/gallery-direct-upload.test.js` and `tests/core/storage-provider.test.js`).
   - In `finalizeUpload(env, opts)` (`L124-154`):
     - When `bucket && typeof bucket.head === 'function'`: reject if `verifiedSize <= 0`; if `opts.allowedMimeTypes && verifiedMimeType && !opts.isEncrypted && !opts.allowedMimeTypes.has(String(verifiedMimeType).toLowerCase())`, return `{ ok: false, error: 'Uploaded object MIME type is not permitted.' }`.
     - When `!bucket`: return `{ ok: true, ... }` **only** if `isTestEnv(env)`; otherwise return `{ ok: false, error: 'R2 bucket binding (MEDIA_BUCKET) is not configured.' }`.
   - In `putObject(env, opts)` (`L219-231`): if `!bucket && !isTestEnv(env)`, throw `new Error('R2 bucket binding (MEDIA_BUCKET) is not configured.')`.

3. **Fix R2 GIF imports & unlisted GIF stream authz (`src/app/routes/gifs.js`)**
   - Move `const provider = resolveStorageProvider(c.env);` above `L209`.
   - Replace `L209-211` (`if (!isGDriveConfigured(c.env)) return ...`) with:
     `if (provider !== 'r2' && !isGDriveConfigured(c.env)) { return jsonError(c, 500, ERROR_CODES.STORAGE_ERROR, 'Cloudflare R2 or Google Drive storage must be configured for Clubhouse GIFs.'); }`.
   - On DB insert failure (`L343-348`): also clean up `if (r2Key) { await r2StorageAdapter.deleteObject(c.env, { objectKey: r2Key }).catch(() => {}); }`.
   - Fix fallback `storage_provider` at `L330` to `provider === 'r2' ? 'r2' : 'gdrive'`.
   - In `GET /:id/stream` (`L394-402`): when `!isPublic`, also verify `const isStaff = Boolean(user.isAdmin || user.isModerator || user.canModerateChat); if (!isStaff && Number(gif.added_by) !== Number(user.id)) return c.json({ error: 'Access denied.' }, 403);`.

4. **Fix gallery media integrity & orphan leaks (`src/app/routes/media/gallery.js`)**
   - In `POST /init` (`L414-418`) and `POST /:id/complete` (`L625-630`): use `c.env` directly (`const effectiveEnv = { ...(c.env || {}), ...(row.storage_provider ? { STORAGE_PROVIDER: row.storage_provider } : {}) };`) instead of spreading `process.env` over `c.env` (fallback to `process.env` only when `!c.env`).
   - In `PUT /:id/upload` (`L553`): add `Content-Length` pre-check (`> 1024 * 1024` → `413`) before `await c.req.arrayBuffer()`.
   - In `POST /:id/complete` (`L642-655`): when `row.storage_provider === 'local'`, verify `row.file_data` is non-empty (`if (!row.file_data) return c.json({ error: 'No file data uploaded for local media item.' }, 400);`).
   - Deduplicate `PUT /:id/approve` and `POST /:id/approve` (`L1036-1066`) into a single `handleMediaApprove(c)` helper; check `res.meta.changes === 0` → return `404`.
   - In `handleMediaDelete` (`L1179-1241`):
     - Before `r2StorageAdapter.deleteObject(c.env, { objectKey: existing.r2_key })`, check if `chat_attachments` (when `c.env.CHAT_DB` is present) or another `media_items` row (`id != ?`) still references `r2_key`; only delete from R2 if unreferenced.
     - For `existing.storage_provider === 'gdrive'` (or Drive URLs), when `!otherRef && !chatAttRef` and `isGDriveConfigured(c.env)`, also call `deleteGDriveFile(c.env, targetDriveId).catch(() => {})` (not just Apps Script).

5. **Fix attachment caps, adapter binding & promotion guardrails (`src/app/routes/media/attachments.js`)**
   - Import `MAX_LOCAL_STORAGE_BYTES` from `../../storage/local.js` and `purgePublicEdgeCache` from `../../edge-cache.js`.
   - In `PUT /:id/upload` (`L233-241`): cap local upload at `MAX_LOCAL_STORAGE_BYTES` (1 MB) instead of `MAX_LOCAL_D1_ATTACHMENT_BYTES` (10 MB) so `/init` and `/upload` agree.
   - In `POST /:id/complete` (`L312`): select adapter using `{ ...(c.env || {}), ...(attachment.storage_provider ? { STORAGE_PROVIDER: attachment.storage_provider } : {}) }` instead of raw `c.env`.
   - In `GET /:id/stream` (`L366-380`): delete the fake unauthenticated `416` branch (`L367-378`) and return `404` when `!attachment` (existing `T2.6.4` already accepts `404 || 416`).
   - In `POST /:id/promote-to-gallery` (`L489-577`):
     - Reject with `400` if `attachment.upload_status !== 'completed'`.
     - Reject with `409` if `attachment.promoted_media_id` is already set (check if that `media_items` row still exists; if yes return `409`).
     - Call `await purgePublicEdgeCache(c, { media: true });` before returning `200`.
   - In `DELETE /:id` (`L602-635`): if `isAdmin && att.promoted_media_id`, block deletion until gallery item is removed (return `409` for admins too with message `'Remove the promoted gallery item first before deleting this attachment.'` unless `c.req.query('force') === 'true'`).

### Regression Tests to Add
- **`tests/core/storage-provider.test.js`**: Verify `r2StorageAdapter` throws/fails closed when `NODE_ENV='production'` and `R2_ACCESS_KEY_ID` or `MEDIA_BUCKET` is missing; verify `resolveConfig({ MEDIA_BUCKET: {} }).STORAGE_PROVIDER === 'r2'`.
- **`tests/core/gallery-direct-upload.test.js`**: Verify `POST /api/media/:id/complete` on a `local` item without prior `PUT /:id/upload` returns `400`; verify deleting a promoted gallery item does **not** delete an R2 object still referenced by `chat_attachments`.
- **`tests/clubhouse/tier5-moderation-resources.test.js`**: Verify (a) `POST /api/gifs/import-url` succeeds with `STORAGE_PROVIDER=r2` and NO Google Drive credentials, (b) unlisted GIF `GET /:id/stream` returns `403` to another non-staff user, (c) promoting a `pending` attachment returns `400` and double-promoting returns `409`.

### Verify
- PowerShell:
  `$env:VERIFY_SUITES='storage-provider,gallery-direct-upload,config,weather-gallery,clubhouse'; npm run test:quiet; Remove-Item Env:VERIFY_SUITES -ErrorAction SilentlyContinue`
- `npm run lint; npm run typecheck`
- Run `pre-commit-audit` before committing Wave 2.

### Re-plan if
- `tests/core/config.test.js` explicitly tests `resolveConfig({ R2_ACCOUNT_ID: '...' })` expecting `'local'` (update assertion only if it contradicts ADR-0008, otherwise re-plan).
- Any clubhouse test deletes a promoted attachment as admin without unpromoting first (check `tier2` / `tier5` first).

---

## Wave 3 — Two-Tier Erasure, Waiver Integrity, Backup/DR & Event Lifecycle
**Target model:** Neon Low
**Goal:** Close GDPR/retention gaps (R2 waiver purge, `email_suppressions`, session cache invalidation), lock down organizer waiver check-in, fix Brevo `setup-health`, add missing DR tables, and fix event cap/delete edge cases.

### Read First (Batch in Parallel)
- `src/app/erasure.js` (`L130-195`, `L475-535`, `L930-995`)
- `src/app/routes/waiver.js` (`L695-745`, `L1023-1075`)
- `src/app/routes/auth/admin.js` (`L164-205`, `L225-245`, `L302-358`)
- `src/app/routes/events/backup.js` (`L34-120`)
- `src/app/routes/events/core.js` (`L755-865`)

### Exact Changes
1. **Complete two-tier erasure & R2 waiver retention purge (`src/app/erasure.js`)**
   - Import `purgeUserSessionCache` from `./security.js`, and `canonicalObjectKey`, `r2StorageAdapter` from `./storage/index.js`.
   - In `deleteMediaStorageAssets` (`L131-139`): before calling `bucket.delete(String(row.r2_key))`, check `media_items WHERE id != ? AND r2_key = ?` and (if `chatDb`) `chat_attachments WHERE r2_key = ?`; only delete from R2 if unreferenced.
   - In `purgeExpiredQuarantinedWaivers` (`L497-505`): for each expired row, also attempt `await r2StorageAdapter.deleteObject(env, { objectKey: canonicalObjectKey('waivers', { certificateId: row.certificate_id }) }).catch(() => {});`.
   - In `executeTwoTierErasure` (`L934-977`):
     - **Before** deleting `sessions` rows: if `targetUserId`, call `await purgeUserSessionCache(db, targetUserId);`.
     - Add `db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(targetUserId)` to `step8Entries` (explicit even if FK cascade is off).
     - When `cleanEmail` is set, add `db.prepare('DELETE FROM email_suppressions WHERE LOWER(email) = LOWER(?)').bind(cleanEmail)` to `step8Entries` (wrap or ignore if table absent in minimal mocks).

2. **Prevent forging `'digital'` waiver status & purge session cache (`src/app/routes/waiver.js`, `src/app/routes/auth/admin.js`)**
   - In `src/app/routes/waiver.js`:
     - Import `purgeUserSessionCache` from `../security.js`.
     - In `POST /sign` (`L702`): call `await purgeUserSessionCache(c.env.DB, user.id);` after the DB batch succeeds.
     - In `handleUserWaiverCheckin` (`L1041-1058`): only allow `['none', 'paper']` (reject `'digital'` with `400`: `"Check-in can only set 'none' or 'paper'; digital waivers must be signed via ESIGN."`, unless `currentStatus === 'digital' && newStatus === 'digital'` as a no-op if needed). Call `await purgeUserSessionCache(c.env.DB, targetId);` after the `UPDATE users`.
   - In `src/app/routes/auth/admin.js`:
     - In `PUT /users/:id/badges` (`L171-181`): apply the same guard preventing setting `waiver_status = 'digital'` when `targetUser.waiver_status !== 'digital'`.
     - In `GET /admin/setup-health` (`L307-357`):
       - When `cfg.MAIL_PROVIDER === 'brevo'`, check `hasSecret(env.BREVO_API_KEY)` with item `{ key: 'BREVO_API_KEY', configured: hasSecret(env.BREVO_API_KEY), mailProvider: 'brevo' }`.
       - Otherwise keep `{ key: 'RESEND_API_KEY', configured: hasSecret(env.RESEND_API_KEY), mailProvider: cfg.MAIL_PROVIDER }`.
       - Remove the unused/divergent `resendConfigured` expression (`mailConfigured` should match the active mail item's `configured` boolean).

3. **Include missing DR tables & align secret exclusion SQL (`src/app/routes/events/backup.js`)**
   - Add `push_subscriptions` to `DR_TABLE_QUERIES` and `baseball.drTables` (`L50-98`).
   - Add `chat_meta` to `DR_TABLE_QUERIES` and `chat.drTables` (`L65-115`).
   - Add `'invite_token_secret'` to `DR_TABLE_QUERIES.app_settings` (`L60`) `WHERE key NOT IN (...)` so SQL matches `SECRET_APP_SETTING_KEYS`.

4. **Fix `PUT/DELETE /api/events/:id` (`src/app/routes/events/core.js`)**
   - Import `promoteNextWaitlistedPlayer`, `getSafePublicOrigin` (if not already imported) and `deleteGDriveFile`, `isGDriveConfigured`, `r2StorageAdapter`, `extractGoogleDriveFileId`.
   - In `PUT /:id` (`L757-760`): if `max_players !== undefined && max_players !== null && max_players !== ''`, parse integer and reject with `400` if `isNaN(parsed) || parsed < 1`. After `UPDATE events`, if `newMaxPlayers === null || (existingEvent.max_players && newMaxPlayers > Number(existingEvent.max_players))`, call `await promoteNextWaitlistedPlayer(c, getSafePublicOrigin(c), eventId);` (loop up to newly freed spots or while promotions occur).
   - In `DELETE /:id` (`L848-860`): select `id, r2_key, file_url, original_url, storage_provider` from `media_items WHERE event_id = ?` before deleting rows, and best-effort delete unreferenced R2 / Drive objects.

### Regression Tests to Add
- **`tests/core/two-tier-erasure.test.js`**: Verify (a) `purgeExpiredQuarantinedWaivers` deletes `waivers/<certificateId>.html` from a mock `MEDIA_BUCKET`, (b) `executeTwoTierErasure` deletes `email_suppressions` and `push_subscriptions` and purges `sessionMemoryCache`.
- **`tests/core/waiver-checkin.test.js`**: Verify `PUT /api/waiver/checkin/users/:id` with `{ waiver_status: 'digital' }` returns `400`.
- **`tests/core/setup-cli.test.js`**: Verify `setup-health` reports `healthy: true` when `MAIL_PROVIDER=brevo` + `BREVO_API_KEY` + `STORAGE_PROVIDER=r2` + required secrets are set.
- **`tests/core/backup-dr.test.js`**: Verify encrypted DR backups include `push_subscriptions` (baseball) and `chat_meta` (chat).
- **`tests/core/events-rsvp.test.js`**: Verify `PUT /api/events/:id` rejects `max_players: -5` with `400`, and increasing `max_players` promotes a waitlisted player.

### Verify
- PowerShell:
  `$env:VERIFY_SUITES='two-tier-erasure,waiver-checkin,backup-dr,setup-cli,events-rsvp,auth-rbac'; npm run test:quiet; Remove-Item Env:VERIFY_SUITES -ErrorAction SilentlyContinue`
- `npm run lint; npm run typecheck`
- Run `pre-commit-audit` before committing Wave 3.

### Re-plan if
- Any existing test sets `waiver_status: 'digital'` via `PUT /api/auth/users/:id/badges` or `PUT /api/waiver/admin/users/:id` as test setup (grep `tests/` for `waiver_status.*digital` first).

---

## Wave 4 — Caching, Scanner-Safe Unsubscribe, JPEG EXIF Fix & Clubhouse/E2EE Correctness
**Target model:** Neon Low
**Goal:** Eliminate stale browser/edge cache leaks, fix JPEG EXIF stripping with `0xFF` fill bytes, fix voice rate-limit ordering and group-DM block bypass, harden `GET` unsubscribe against email scanners, and prevent E2EE IndexedDB desync on failed key registration.

### Read First (Batch in Parallel)
- `src/app/edge-cache.js` (`L145-267`)
- `functions/feed.xml.js` (`L20-53`)
- `public/js/api/endpoints.js` (`L110-130`)
- `src/app/routes/posts.js` (`L110-210`)
- `src/app/routes/baseball.js` (`L390-405`)
- `src/app/routes/auth/login-sessions.js` (`L212-235`)
- `src/app/security/crypto.js` (`L320-360`)
- `src/app/routes/chat/channels.js` (`L160-180`)
- `src/app/routes/rtc.js` (`L180-256`)
- `src/app/routes/notifications.js` (`L1-40`)
- `public/js/crypto.js` (`L62-135`, `L382-425`)

### Exact Changes
1. **Edge & browser cache correctness (`src/app/edge-cache.js`, `public/js/api/endpoints.js`, `functions/feed.xml.js`, `posts.js`, `baseball.js`, `login-sessions.js`)**
   - In `src/app/edge-cache.js`:
     - Set `Vary: Cookie` on cached responses before storing/returning (append `Cookie` if `Vary` already exists).
     - In `purgePublicEdgeCache` (`L213-258`): when `options.events || options.all`, also add `/api/events?filter=past` and `/api/events?filter=all` to `pathsToPurge` so `caches.default.delete` clears those variants too.
   - In `public/js/api/endpoints.js` (`API.getEvent`, `L120`): pass `{ noStore: true }` to `this.request('GET', url, null, { noStore: true })`.
   - In `functions/feed.xml.js` (`L33`): normalize cache key to `new Request(\`\${reqUrl.origin}/feed.xml\`, { method: 'GET' })` so query params cannot pollute `caches.default` or bypass purge.
   - In `src/app/routes/posts.js`: import `purgePublicEdgeCache` and call `await purgePublicEdgeCache(c, { events: true });` in `POST /`, `PUT /:id`, and `DELETE /:id`.
   - In `src/app/routes/baseball.js` (`POST /events/:eventId/quick-rsvp`): import & call `await purgePublicEdgeCache(c, { events: true, eventId });` and `await purgeUserSessionCache(baseballDb, user.id);` before returning.
   - In `src/app/routes/auth/login-sessions.js` (`POST /calendar-token/regenerate`): call `await purgeUserSessionCache(db, user.id);` after rotating the token.

2. **Fix JPEG EXIF stripper `0xFF` fill bytes & standalone markers (`src/app/security/crypto.js`)**
   - In `stripJpegMetadata(buffer)` (`L322-357`):
     - Inside the `while (pos + 2 <= bytes.length)` loop:
       - If `bytes[pos] !== 0xFF`, copy remainder and `break`.
       - Advance past repeated `0xFF` fill bytes (`let mPos = pos + 1; while (mPos < bytes.length && bytes[mPos] === 0xFF) mPos++; if (mPos >= bytes.length) break;`).
       - `const marker = bytes[mPos];`
       - If `marker === 0xDA || marker === 0xD9`: push `bytes.slice(pos)` and `break`.
       - If `marker === 0x00 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)` (standalone markers with no length field): push `bytes.slice(pos, mPos + 1)`, set `pos = mPos + 1`, `continue`.
       - Ensure `mPos + 2 < bytes.length`; read `segLen = (bytes[mPos + 1] << 8) | bytes[mPos + 2]`; validate `segLen >= 2 && mPos + 1 + segLen <= bytes.length`.
       - Keep segment only if `!((marker >= 0xE1 && marker <= 0xEF) || marker === 0xFE)`.
       - Advance `pos = mPos + 1 + segLen`.
   - Apply the identical fix in `public/js/crypto/storage.js` if it has a copy of `stripJpegMetadata` (check before editing!).

3. **Fix group-DM block bypass & voice state rate-limit ordering (`src/app/routes/chat/channels.js`, `src/app/routes/rtc.js`)**
   - In `src/app/routes/chat/channels.js` (`L168-175`): change `if (channelType === 'dm' && otherIds.length === 1)` to `if (isDm && otherIds.length > 0)` and check `isPeerBlocked(chatDb, user.id, uid)` for every `uid` in `otherIds` → return `403` with `code: 'PEER_BLOCKED'`.
   - In `src/app/routes/rtc.js` (`POST /:channelId/state`, `L187-226`): replace the inline rate-limit SQL + combined batch with `checkRateLimit(chatDb, \`chat_voice_state:\${user.id}\`, 60, 60, c.env, { table: 'chat_rate_limits', failClosed: false, enforceInTest: true })` **before** running `vpUpsertStmt` (so 429 never mutates `voice_participants`). Remove unused `deriveRateLimitKey` import.

4. **Make `GET /api/notifications/unsubscribe` scanner-safe (`src/app/routes/notifications.js`)**
   - Keep `POST /unsubscribe` as immediate RFC 8058 one-click unsubscribe returning `{ success: true, preference, message }`.
   - Change `GET /unsubscribe` to verify the token without mutating DB, and return a minimal CSP-safe HTML confirmation page (`Content-Type: text/html; charset=utf-8`, `Cache-Control: no-store`, zero inline `<script>`) containing `<form method="POST" action="/api/notifications/unsubscribe"><input type="hidden" name="token" value="..."><button type="submit">Confirm Unsubscribe</button></form>` (escaped with `escapeHtml`). Return `400` on invalid token.
   - Update `tests/core/mailer-preferences.test.js` (`L70`) and `tests/workerd/wave2-organizing.test.js` (check if it calls `GET /api/notifications/unsubscribe`) to assert `GET` returns `200` HTML confirmation without mutating DB and `POST` applies the opt-out.

5. **Prevent E2EE IndexedDB desync on failed server registration (`public/js/crypto.js`)**
   - Add an optional `options` arg to `generateIdentityKeyPair(options)` (`persist = !(options && options.persist === false)`): when `persist === false`, skip `idbPut(...)` and return the generated keys + `nonExtractableEcdhPriv` / `nonExtractableEcdsaPriv`.
   - In `enrollIdentityWithPassphrase(passphrase, privacyRelayMode)` (`L385-421`): call `generateIdentityKeyPair({ persist: false })`, upload to `PUT /api/keys/identity`, and **only after `res.ok`** write the 4 keys to IndexedDB via `Promise.all([idbPut(...), ...])`.

### Regression Tests to Add
- **`tests/core/cache-batching.test.js`**: Verify `Vary: Cookie` is set on edge-cached `/api/events` and `/api/events/:id`; verify `POST /api/posts` purges `/api/feed.xml`; verify `POST /api/baseball/events/:id/quick-rsvp` purges `/api/events/:id`.
- **`tests/core/security-barrel.test.js`**: Verify `stripJpegMetadata` strips an `APP1` EXIF segment preceded by `0xFF 0xFF` fill bytes and preserves a `0xD0` standalone marker without corrupting the JPEG.
- **`tests/core/peer-block-ui.test.js`** (or `tests/clubhouse/tier2-boundary-corner.test.js`): Verify a blocked user gets `403 PEER_BLOCKED` when attempting to create a `group_dm` including the blocker.
- **`tests/core/clubhouse-sync-voice.test.js`**: Verify rate-limited `POST /api/voice/:channelId/state` (`429`) does not mutate `voice_participants`.
- **`tests/core/mailer-preferences.test.js`**: Verify `GET /api/notifications/unsubscribe?token=...` returns HTML confirmation without flipping the DB preference, and `POST /api/notifications/unsubscribe` flips it.

### Verify
- PowerShell:
  `$env:VERIFY_SUITES='cache-batching,security-barrel,mailer-preferences,clubhouse-sync-voice,peer-block-ui,clubhouse'; npm run test:quiet; Remove-Item Env:VERIFY_SUITES -ErrorAction SilentlyContinue`
- `npm run test:workerd:quiet`
- `npm run lint; npm run typecheck`
- Run `pre-commit-audit` before committing Wave 4.

### Re-plan if
- Any external email client or browser smoke test relies on `GET /api/notifications/unsubscribe` returning JSON `{ success: true }` (check `scripts/browser-smoke.js` and `tests/workerd/wave2-organizing.test.js` first).

---

## Wave 5 — Streaming, Self-Host Parity, White-Label Fixes & Bloat Removal
**Target model:** Neon Low
**Goal:** Eliminate full-body Node response buffering, align Express 404/cookie parity, fix remaining white-label hardcoded strings, remove verified dead code/exports, and tighten `.dockerignore`.

### Read First (Batch in Parallel)
- `src/d1-sqlite.js` (`L134-155`)
- `src/server.js` (`L90-110`)
- `src/app/routes/auth/login-sessions.js` (`L300-317`)
- `src/app/routes/auth/export-erasure.js` (`L370-390`, `L510-525`)
- `src/app/routes/events/bp-duties.js` (`L165-190`)
- `public/sw.js` (`L110-125`, `L170-195`)
- `public/js/api/media-calendar.js` (`L33-128`)
- `.dockerignore`

### Exact Changes
1. **Stream Web Fetch responses in Node bridge (`src/d1-sqlite.js`)**
   - Import `{ Readable } = require('stream')` at top of `src/d1-sqlite.js`.
   - In `sendWebResponse(webRes, res)` (`L148-153`): when `webRes.body && typeof Readable.fromWeb === 'function'`, pipe `Readable.fromWeb(webRes.body)` into `res` (awaiting `'finish'`/`'close'` and handling `'error'` safely) instead of buffering `await webRes.arrayBuffer()`. Keep `arrayBuffer()` as fallback if `webRes.body` is null/unavailable.

2. **Express self-host 404 & cookie parity (`src/server.js`, `login-sessions.js`, `export-erasure.js`)**
   - In `src/server.js` (`L103-106`): remove the dead `if (req.path.startsWith('/api/'))` 404 middleware and add a GET fallback serving `path.join(publicDir, '404.html')` with status `404` for unknown non-API routes.
   - In `src/app/routes/auth/login-sessions.js` (`L315`) and `src/app/routes/auth/export-erasure.js` (`L378`, `L515`): compute `const isHttps = new URL(c.req.url).protocol === 'https:';` and pass `{ path: '/', httpOnly: true, sameSite: 'Lax', secure: isHttps }` to `deleteCookie`.

3. **PWA & white-label cleanup (`public/sw.js`, `public/js/api/media-calendar.js`)**
   - In `public/sw.js`:
     - Add `url.searchParams.has('invite') || url.searchParams.has('cal_token')` to `hasSensitiveParams` (`L115-118`).
     - Change default fallback push title (`L172`, `L184`) from `'Pickup Baseball'` to `'Community Update'`.
   - In `public/js/api/media-calendar.js`:
     - In `getGoogleCalendarUrl` (`L49-56`) and `downloadEventsIcs` (`L78-115`): read community name from `(this.publicConfig && this.publicConfig.communityName) || 'Community Hub'`, origin from `(typeof window !== 'undefined' && window.location && window.location.origin) || 'https://www.pickupbaseballfoundation.org'`, and avoid hardcoding `'Bushrod Park Field 1, Oakland, CA'` when `ev.location` is empty (fall back to `''`). Keep vanilla ES6 (no `?.` / `??`).

4. **Remove verified dead code & unused internal exports**
   - Delete unreachable `else if (token)` branch in `src/app/routes/events/bp-duties.js` (`L180-186`).
   - Un-export strictly internal functions/constants that have **zero** external callers across `src/`, `functions/`, `workers/`, `scripts/`, and `tests/` (verify with a quick node grep before editing each file):
     - `src/app/errors.js`: `statusToErrorCode`, `normalizeErrorCode`, `sanitizePublicErrorMessage`
     - `src/app/gdrive.js`: `getGDriveApiBase`, `getGDriveAccessToken`
     - `src/app/mailer/index.js`: `getMailAdapter`, `getSuppressedEmails` (and reuse `resolveMailProvider` from `config.js` or keep single source of truth)
     - `src/app/mailer/templates.js`: `formatEmailEventDate`, `renderEmailLayout`
     - `src/app/routes/chat/helpers.js`: `normalizeMessageRow`
     - `src/app/routes/events/helpers.js`: `runBoundedConcurrency`
     - `src/app/routes/media-helpers.js`: `normalizeMediaItem`
     - `src/app/schema/engine.js`: `parseSchemaVersion`, `buildDefaultDutyStatements`
     - `src/app/schema/migrations.js`: `ATTENDEES_PLAYERS_COUNT_BACKFILL_SQL`, `LEGACY_BASEBALL_NORMALIZATION_SQL`, `HIGHLIGHTS_TOPIC_SYNC_SQL`, `seedDefaultChatChannels`, `backfillHashedSessionIds`
   - Update `types/backend.d.ts` only if any removed export is referenced there, then run `npm run map:gen`.

5. **Tighten `.dockerignore`**
   - Append `.agents`, `.github`, `.vscode`, `.eslintcache`, `types`, `workers`, `functions` to `.dockerignore`.

### Verify (Full Release Gate)
- `npm run map:gen; npm run map:check`
- `npm run check:quiet` (runs `lint`, `typecheck`, `test:quiet`, `test:workerd:quiet`, `test:browser:quiet`, `security:scan:quiet`)

### Re-plan if
- `tests/core/dehardcode.test.js` or `tests/core/pwa-calendar.test.js` expects `'Sunday Pickup Baseball'` as the default fallback in `downloadEventsIcs` when `API.publicConfig` is null (check `pwa-calendar.test.js` before editing `media-calendar.js`).
- Any un-exported helper is unexpectedly imported via a barrel (`schema.js`, `mailer.js`, `security.js`) — check `npm run typecheck` and `npm run test:quiet`.

---

## Deferred Architectural Improvements (Out of Scope for Waves 1–5)
Track separately because they involve wire-format migrations, UX decisions, or large file splits:
1. **E2EE v2 cryptographic envelope (`public/js/crypto.js`):** Add HKDF-SHA256 key derivation over ECDH shared secrets and AES-GCM AAD binding (`channel_id`, `key_epoch`, `author_id`) with versioned `v1`/`v2` backward compatibility.
2. **Streaming/chunked encrypted DR backups (`src/app/routes/events/backup.js` + `scripts/restore-backup.js`):** Replace whole-dump in-memory `crypto.subtle.encrypt` with chunked AEAD framing to stay well below Cloudflare Workers' 128 MB RAM limit as databases grow.
3. **Walk-up clip `STORAGE_PROVIDER` support (`src/app/routes/auth/profile-media.js` + `src/app/erasure.js`):** Add R2 and local-DB fallbacks so custom walk-up audio clips work without Google Drive.
4. **Scanner-safe magic links (`src/app/routes/auth/login-sessions.js`):** Convert `GET /api/auth/verify-magic` to a confirmation button (`POST`) so corporate email link scanners cannot consume single-use sign-in tokens.
5. **Split remaining >900 LOC monoliths:** `src/app/routes/media/gallery.js` (1,259 L), `src/app/routes/waiver.js` (1,137 L), `src/app/erasure.js` (1,017 L), `src/app/routes/events/rsvps.js` (914 L), `src/app/routes/auth/profile-media.js` (913 L).
