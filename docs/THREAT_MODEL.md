# OWASP Threat Model & ASVS Level 2 Compliance Matrix

**Platform:** Sunday Pickup Baseball (`pickup-baseball`)  
**Scope:** Unified Hono API (`src/app/`), Dual D1/SQLite Databases (`BASEBALL_DB`, `CHAT_DB`), Vanilla ES6 PWA (`public/`), Cloudflare Pages Functions (`functions/`), Node.js Self-Host Bridge (`src/server.js`, `src/d1-sqlite.js`), Reminder Worker (`workers/cron-reminders/`), and Ops Scripts (`scripts/`).  
**Companion Docs:** [SECURITY_WHITEPAPER.md](SECURITY_WHITEPAPER.md), [AGENT_MAP.md](AGENT_MAP.md), [DEVELOPMENT_NARRATIVE.md](DEVELOPMENT_NARRATIVE.md).

---

## 1. System Scope, Assets & Trust Boundaries

### Protected Assets
| Asset | Sensitivity | Storage & Protection |
|---|---|---|
| **Member PII** (email, name, bio, RSVPs, push endpoints) | High | `BASEBALL_DB` (`users`, `attendees`, `push_subscriptions`); shrouded from public views via `src/app/policy.js`; erasable via `src/app/erasure.js`. |
| **Session & Capability Tokens** (session cookies, RSVP edit tokens, OTPs, calendar tokens) | Critical | SHA-256 hashed at rest in D1; `HttpOnly; SameSite=Lax; Secure` cookies; short-lived OTPs deleted on supersede. |
| **E2EE Private Keys & Channel Keys** | Critical | Client-side Web Crypto non-extractable keys in IndexedDB (`public/js/crypto.js`); passphrase-encrypted vault (`PBKDF2` 600k + AES-GCM) in `CHAT_DB.user_crypto_keys`. |
| **ESIGN Liability Waivers** | High (Legal) | `BASEBALL_DB.waivers` with SHA-256 provenance seal; archived to R2/Drive; quarantined on erasure until statutory retention expires, then purged. |
| **Community Media, GIFs & Walk-Up Clips** | Medium | Stored in configured `STORAGE_PROVIDER` (`gdrive` or `r2`); EXIF/GPS stripped on JPEG upload; unlisted/private items access-controlled. |
| **Operational Secrets** (`SESSION_SECRET`, `WAIVER_SIGNING_SECRET`, `UNSUBSCRIBE_SECRET`, `CRON_SECRET`, `UPLOAD_SECRET`) | Critical | Cloudflare Secrets / `.dev.vars` / Apps Script Properties (never committed to git). |

### Trust Boundaries
1. **TB-1 (Untrusted Browser ↔ Edge/Server):** Strict CSP (`public/_headers`), HSTS preload, `Sec-Fetch-Site` + `Origin`/`Referer` CSRF guard, preview-origin lockout, rate limiting.
2. **TB-2 (Unauthenticated Visitor ↔ Authenticated Member ↔ Staff/Admin):** 4-tier RBAC (`requireAuth`, `requireOrganizer`, `requireModerator`, `requireAdmin`), bidirectional peer blocks, invite-list enforcement.
3. **TB-3 (Hono API ↔ Dual Databases `BASEBALL_DB` / `CHAT_DB`):** 100% parameterized SQL (`.prepare(...).bind(...)`), separate operational/chat databases, fail-closed authz checks.
4. **TB-4 (Hono API ↔ External Services):** SSRF guard (`isPrivateIpOrHost`, pinned Node IP, Apps Script redirect allowlist) for media/GIF imports, Web Push endpoints, Google Drive/R2, Resend/Brevo, and Open-Meteo.

---

## 2. Data Flow Diagram

```mermaid
flowchart TD
  Visitor["Untrusted Browser / PWA (public/)"]
  Edge["Cloudflare Pages / Express 5 (CSP, HSTS, CSRF, Edge Cache)"]
  API["Unified Hono API (src/app/)"]
  BDB[("BASEBALL_DB (D1 / SQLite)")]
  CDB[("CHAT_DB (D1 / SQLite)")]
  Storage["Storage Provider (Google Drive or Cloudflare R2)"]
  Mail["Mail Provider (Resend / Brevo)"]
  Push["Web Push Endpoints (VAPID / aes128gcm)"]
  Cron["Cron Worker (workers/cron-reminders)"]

  Visitor -- "HTTPS + Cookie (TB-1)" --> Edge
  Edge -- "Validated Request" --> API
  API -- "Parameterized SQL (TB-3)" --> BDB
  API -- "Parameterized SQL (TB-3)" --> CDB
  API -- "OAuth2 / Presigned S3 (TB-4)" --> Storage
  API -- "HTTPS API (TB-4)" --> Mail
  API -- "SSRF-Guarded HTTPS POST (TB-4)" --> Push
  Cron -- "CRON_SECRET Bearer" --> API
```

---

## 3. STRIDE Threat & Mitigation Register

| STRIDE | Threat Scenario | Mitigation & Code Reference | Verification |
|---|---|---|---|
| **Spoofing** | Unauthenticated visitor uses an invite link to RSVP with a registered member's email | `registeredUser` check runs unconditionally after invite-list check (`src/app/routes/events/rsvps.js`) → `401`. | `tests/core/invite-links.test.js` |
| **Spoofing** | Corporate email scanner pre-fetches single-use magic link or unsubscribe link | `GET /api/auth/verify-magic` and `GET /api/notifications/unsubscribe` render CSP-safe `POST` confirmation forms without mutating DB (`login-sessions.js`, `notifications.js`). | `tests/core/auth-rbac.test.js`, `tests/workerd/wave2-organizing.test.js` |
| **Tampering** | Forging `'digital'` ESIGN waiver status via organizer check-in or admin badge endpoint | Rejected with `400` unless already `'digital'` (`src/app/routes/waiver.js`, `src/app/routes/auth/admin.js`); digital waivers require cryptographic provenance seal. | `tests/core/waiver-checkin.test.js` |
| **Tampering** | XSS / script injection via user bio, chat message, or gallery metadata | Zero inline scripts/handlers, strict CSP (`script-src 'self'`), `API.escapeHtml`/`esc` and `API.safeUrl` across `public/js/`. | `npm run lint`, `npm run security:scan:quiet` |
| **Tampering** | SQL injection in dynamic filters or IDs | 100% parameterized `.prepare(...).bind(...)` queries; numeric ID validation (`!id \|\| isNaN(id) \|\| id <= 0`). | `scripts/security-scan.js` |
| **Repudiation** | Unaudited consent changes, waiver check-ins, or erasure actions | `consent_records` audit log (`src/app/consent.js`), structured PII-scrubbed JSON logs with `X-Request-Id` (`src/app/errors.js`), sealed `waivers` rows. | `tests/core/two-tier-erasure.test.js` |
| **Info Disclosure** | Leaking private messages or PII via DB compromise or cache | Client-side Web Crypto E2EE (`public/js/crypto.js`), `Vary: Cookie` on edge-cached responses (`edge-cache.js`), `no-store` on sensitive routes, `sw.js` excludes sensitive query params, JPEG EXIF/GPS stripped (`security/crypto.js`, `crypto/storage.js`). | `tests/core/cache-batching.test.js`, `tests/core/security-barrel.test.js` |
| **Info Disclosure** | Unauthorized access to unlisted GIFs, private event media, or Drive files outside folder | Uploader/staff check on `GET /api/gifs/:id/stream` (`gifs.js`), `rootFolderId` containment even on empty `parents` (`storage/gdrive.js`), `UPLOAD_SECRET` + folder-scoped `delete` in `scripts/google-drive-uploader.gs`. | `tests/clubhouse/tier5-moderation-resources.test.js` |
| **Info Disclosure** | SSRF via Web Push endpoints, GIF/media URL imports, or Apps Script redirects | `isPrivateIpOrHost` + HTTPS/port-443 check on push endpoints (`routes/push.js`, `push-sender.js`), strict `script.google.com` / `script.googleusercontent.com` allowlist & `POST`→`GET` redirect handling (`security/ssrf.js`). | `tests/core/push-sender.test.js`, `tests/core/security-barrel.test.js` |
| **Denial of Service** | D1 bloat or push/API amplification | GIFs & >1 MB binaries blocked from D1 (`gallery.js`, `attachments.js`, `gifs.js`); max 10 push devices/user + rate limits (`routes/push.js`); voice state rate limit evaluated before DB upsert (`routes/rtc.js`); Node response streaming (`src/d1-sqlite.js`). | `tests/core/storage-provider.test.js`, `tests/core/clubhouse-sync-voice.test.js` |
| **Elevation of Privilege** | Bypassing OTP step-up re-auth on `DELETE /api/auth/me` by calling `/send-code` twice | Superseded unused `auth_codes` rows are `DELETE`d instead of stamped with `used_at` (`auth/helpers.js`, `auth/export-erasure.js`). | `tests/core/auth-rbac.test.js` |
| **Elevation of Privilege** | Stale 15s session cache serving revoked/demoted roles on admin/vault `GET` endpoints | Cache bypassed on all mutating routes, `/api/auth`, `/admin`, `/api/keys`, `/api/moderation` (`src/app/index.js`); explicit `purgeUserSessionCache` on role/waiver/erasure mutations. | `tests/core/auth-rbac.test.js` |

---

## 4. OWASP ASVS 4.0 Level 2 Verification Matrix

| ASVS Area | Control Summary | Status | Implementation & Evidence |
|---|---|---|---|
| **V2: Authentication** | CSPRNG 6-digit OTP & magic links, hashed at rest, 5-attempt lockout, scanner-safe `POST` magic link, step-up re-auth on account deletion. | **Pass** | `src/app/routes/auth/{helpers,login-sessions,export-erasure}.js` |
| **V3: Session Management** | SHA-256 hashed session IDs in D1, `HttpOnly; SameSite=Lax; Secure` cookies, 5-session cap, 4h `shared_device` TTL, `logout-other-devices`, cache bypass on sensitive routes. | **Pass** | `src/app/security/session.js`, `src/app/index.js`, `src/app/routes/auth/login-sessions.js` |
| **V4: Access Control** | Deny-by-default RBAC (`requireAuth`/`requireOrganizer`/`requireModerator`/`requireAdmin`), object-level ownership checks, bidirectional peer blocks (including `group_dm`), unlisted GIF & invite-only event isolation. | **Pass** | `src/app/security/guards.js`, `src/app/routes/chat/{channels,blocks}.js`, `src/app/routes/gifs.js` |
| **V5: Validation & Sanitization** | Strict CSP (`script-src 'self'`), `API.escapeHtml`/`esc`, `API.safeUrl`, parameterized SQL, positive integer validation on IDs & `max_players`, magic-byte validation on uploads, newline stripping in `scripts/setup.js`. | **Pass** | `public/_headers`, `src/app/routes/media-helpers.js`, `scripts/security-scan.js` |
| **V6: Cryptography** | Web Crypto SHA-256/HMAC-SHA256, constant-time comparison, fail-closed unsubscribe HMAC secret in production, ECDH P-256 + AES-GCM-256 E2EE with non-extractable keys & PBKDF2 600k vault. | **Pass** *(v2 AAD/HKDF deferred)* | `src/app/security/crypto.js`, `src/app/mailer/preferences.js`, `public/js/crypto.js` |
| **V7: Error Handling & Logging** | 9-code structured error taxonomy (`X-Request-Id`), PII-scrubbed JSON logs, generic public 500 messages, safe `.json().catch(() => ({}))` on upstream mail errors. | **Pass** | `src/app/errors.js`, `src/app/mailer/{resend,brevo}.js` |
| **V8: Data Protection** | Roster PII shrouding (`policy.js`), two-tier erasure + quarantined waiver retention purge (D1 + R2/Drive), JPEG EXIF/GPS stripping, `Vary: Cookie` & `no-store` cache discipline, encrypted DR backups. | **Pass** *(chunked DR deferred)* | `src/app/policy.js`, `src/app/erasure.js`, `src/app/edge-cache.js`, `src/app/routes/events/backup.js` |
| **V9: Communications** | TLS 1.3 + HSTS preload (`max-age=31536000; includeSubDomains; preload`), `upgrade-insecure-requests`, HTTPS-only push/Apps Script/external fetches. | **Pass** | `public/_headers`, `src/app/security/ssrf.js`, `src/app/routes/push.js` |
| **V12: Files & Resources** | Magic-byte & MIME allowlist verification, size caps (1 MB local D1, 50 MB R2), Drive `rootFolderId` containment, `Content-Disposition: attachment` for PDF/SVG/non-media, `X-Content-Type-Options: nosniff`. | **Pass** | `src/app/routes/media/{gallery,attachments}.js`, `src/app/storage/{r2,gdrive}.js`, `src/app/gdrive.js` |
| **V14: Configuration** | Zero inline scripts, strict security headers (`COOP`, `CORP`, `COEP`, `X-Frame-Options: DENY`), preview-origin lockout, fail-closed R2/unsubscribe config in production, automated 6-gate release verification. | **Pass** | `public/_headers`, `src/app/index.js`, `src/app/config.js`, `npm run check:quiet` |

---

## 5. Continuous Verification

Run the full 6-gate release check after any change touching trust boundaries:
```powershell
npm run check:quiet
```
This executes `lint`, `typecheck`, `test:quiet` (Node E2E), `test:workerd:quiet` (Cloudflare `workerd`/Miniflare parity), `test:browser:quiet` (30/30 headless CDP checks), and `security:scan:quiet` (14 static security & invariant checks).
