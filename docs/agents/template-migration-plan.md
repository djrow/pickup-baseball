# Template-ifying Migration Plan (`open-clubhouse` Upstream + `pickup-baseball` Downstream)

**Goal:** Turn `pickup-baseball` into a clean **Upstream Generic Community Hub Template (`djrow/open-clubhouse`)** + thin **Downstream `pickup-baseball` Instance** with a zero-conflict merge seam—while keeping the live `pickupbaseballfoundation.org` site rendering and behaving identically throughout the refactor.

> **Execution Rules (for each wave):**
> 1. Work **one wave at a time** inside `pickup-baseball` first (Waves 1–4); only split/seed `djrow/open-clubhouse` in Wave 5 once `npm run check:quiet` is 100% green.
> 2. Preserve all `AGENTS.md` invariants: strict CSP (zero inline scripts/handlers), vanilla ES6 in `public/js/` (no `?.`, `??`, or ESM imports), parameterized SQL (`?`), no GIF/heavy binaries in D1, `?v=<N>` query strings on all local `/js/` & `/css/` HTML tags, and `STATIC_ASSETS` registration in `public/sw.js`.
> 3. After any route/export change, run `npm run map:gen; npm run map:check`.
> 4. Keep `STORAGE_PROVIDER=gdrive` in `pickup-baseball`'s downstream `wrangler.toml` so production continues using Google Drive with zero R2 billing risk.
> 5. **Snapshot production baseline before Wave 1:** Record the exact JSON outputs of `GET /api/config` and `GET /api/waiver` from `pickup-baseball` before starting, and assert parity across Waves 1–4.

---

## Ownership & Conflict-Prevention Boundary

| Layer | Owned By | Files / Paths | Conflict Prevention Rule |
|---|---|---|---|
| **Core Engine** | Upstream (`open-clubhouse`) | `src/`, `functions/`, `workers/`, `public/js/`, `public/css/` (except `custom.css`), `public/*.html`, `public/i18n/*.json` (except `custom.json`) | Never diverge in downstream; fix bugs & add features upstream first. |
| **Config Defaults** | Upstream | `site.config.default.js`, `wrangler.example.toml`, `workers/cron-reminders/wrangler.example.toml` | Engine merges downstream `site.config.js` over `site.config.default.js`, then env vars override both. |
| **Instance Config** | Downstream (`pickup-baseball`) | `site.config.js` *(1-line `{}` stub upstream)*, `wrangler.toml`, `workers/cron-reminders/wrangler.toml` | `wrangler.toml` files are `.gitignore`d upstream and force-added (`git add -f`) once in downstream. `site.config.js` is a 1-line stub upstream so `wrangler` bundler resolves static imports cleanly. |
| **Branding, Legal & Metadata Overrides** | Downstream | `public/css/custom.css`, `public/i18n/custom.json`, `public/manifest.webmanifest`, `public/.well-known/security.txt`, `public/logo.svg`, `public/icons/*` | Upstream ships empty `custom.css` / `{}` `custom.json` stubs & neutral `Open Clubhouse` metadata/icons; downstream drops in club branding without touching core HTML/JS/15 locales. |

---

## Wave 1 — Config Seam, Clean Defaults & `wrangler.example.toml`
**Goal:** Establish the server-side `site.config.default.js` / `site.config.js` seam, remove the `pickup-baseball` preset from upstream `config.js` (moving it exclusively to downstream `site.config.js`), and separate `wrangler.example.toml` from `wrangler.toml`.

### Read First (Batch in Parallel)
- `src/app/config.js` (`L1-165`, `L260-372`)
- `wrangler.toml`
- `workers/cron-reminders/wrangler.toml`
- `.gitignore`
- `tests/core/config.test.js`

### Exact Changes
1. **Create `site.config.default.js` (Upstream defaults):**
   - Export `DEFAULT_SITE_CONFIG` with neutral `Open Clubhouse` defaults:
     - Identity: `COMMUNITY_PRESET: 'generic-community'`, `COMMUNITY_NAME: 'Open Clubhouse'`, `APP_NAME: 'Open Clubhouse'`, `CONTACT_EMAIL: ''`, `DEFAULT_LOCATION: ''`, `HANDBOOK_URL: ''`, `DONATE_URL: ''`.
     - Feature flags (all `false` in clean upstream, enabled in downstream `site.config.js`):
       - `FEATURE_WAIVER: false`
       - `FEATURE_BATTING_PRACTICE: false`
       - `FEATURE_CERTIFIED_SHIFTS: false`
       - `FEATURE_SUNDAY_PRIORITY: false`
       - `FEATURE_WALKUP_SONGS: false`
       - `FEATURE_FIELD_DRAINAGE: false`
       - `FEATURE_ART_STUDIO: false`
       - `FEATURE_DONATE_PAGE: false`
2. **Create `site.config.js` (Downstream `pickup-baseball` override):**
   - Export `SITE_CONFIG` containing all `pickup-baseball` identity, URLs, legal waiver text/form ID, and enabling all `pickup-baseball` feature flags (`FEATURE_WAIVER: true`, `FEATURE_BATTING_PRACTICE: true`, `FEATURE_WALKUP_SONGS: true`, `FEATURE_FIELD_DRAINAGE: true`, `FEATURE_ART_STUDIO: true`, `FEATURE_DONATE_PAGE: true`, etc.).
   - *(In Wave 5, upstream `open-clubhouse` replaces this file with a 1-line `export const SITE_CONFIG = {};` stub so `wrangler` bundler resolves the static import on fresh clones.)*
3. **Wire `site.config.default.js` + `site.config.js` into `src/app/config.js`:**
   - Merge precedence (lowest → highest): `DEFAULT_SITE_CONFIG` → `SITE_CONFIG` → Cloudflare/Node `env` bindings.
   - **Strict env-var coercion & non-empty override guard:** Only let `env` override `SITE_CONFIG` when `env[key] !== undefined && env[key] !== ''`, and parse booleans explicitly (`val === true || val === 'true'`) so `"false"` never coerces to `true` and empty strings never wipe `SITE_CONFIG`.
   - Remove `PRESET_PICKUP_BASEBALL` from `src/app/config.js` so no `pickup-baseball`-specific URLs/IDs live in upstream `src/`.
   - Expose all feature flags in `getPublicConfig(env)` under `features: { waiver, battingPractice, certifiedShifts, sundayPriority, walkupSongs, fieldDrainage, artStudio, donatePage }` plus `contactEmail`, `defaultLocation`, and `donateUrl`.
4. **Create `wrangler.example.toml` & `workers/cron-reminders/wrangler.example.toml`:**
   - Root `wrangler.example.toml` uses clean neutral bindings (`name = "open-clubhouse"`, `DB` + `CHAT_DB` with placeholder `database_id = "REPLACE_WITH_D1_ID"`, `STORAGE_PROVIDER = "local"`, `MAIL_PROVIDER = "mock"`).
   - Keep `c.env.BASEBALL_DB || c.env.DB` fallback throughout `src/app/` so `pickup-baseball`'s existing production `wrangler.toml` (`BASEBALL_DB`, `CHAT_DB`, `STORAGE_PROVIDER = "gdrive"`) continues working with zero migration downtime.

### Regression Tests to Add
- **`tests/core/config.test.js`:** Verify default `DEFAULT_SITE_CONFIG` disables all sport/club feature flags, `SITE_CONFIG` overrides them cleanly, `env` bindings override `SITE_CONFIG` only when non-empty (and `"false"` parses as `false`), and `pickup-baseball`'s `getPublicConfig()` output is deeply identical to the pre-migration baseline.

### Verify
- PowerShell:
  `$env:VERIFY_SUITES='config,dehardcode'; npm run test:quiet; Remove-Item Env:VERIFY_SUITES -ErrorAction SilentlyContinue`
- `npm run lint; npm run typecheck; npm run test:workerd:quiet; npm run map:gen; npm run map:check` (verifies `workerd` static import bundling of `site.config.js`)

---

## Wave 2 — Split Baseball Routes, Gate Sport Modules & Waiver Seam
**Goal:** Separate generic volunteer duties from Batting Practice, gate baseball-only API routes and UI widgets behind `config.features` (keeping Donate & Art Studio upstream behind flags), and isolate PBF's ESIGN legal waiver text.

### Read First (Batch in Parallel)
- `src/app/routes/events.js` (`L1-46`)
- `src/app/routes/events/bp-duties.js` (`L1-165`, `L470-618`)
- `src/app/routes/baseball.js` (`L1-80`)
- `src/app/routes/auth/profile-media.js` (`L565-645`)
- `src/app/routes/waiver.js` (`L1-80`)
- `public/js/event/bp.js` (`L1-60`)
- `public/js/clubhouse/bp-dj.js` (`L1-60`)
- `public/js/profile/walkup-picker.js` (`L1-60`)
- `public/js/weather/drainage.js` (`L1-60`)

### Exact Changes
1. **Split `src/app/routes/events/bp-duties.js` into two focused routers:**
   - `src/app/routes/events/duties.js`: Generic volunteer task routes (`GET/PUT /default-duties`, `POST /:id/duties`, `PUT /:id/duties/:dutyId`, `DELETE /:id/duties/:dutyId`).
   - `src/app/routes/events/bp.js`: Batting Practice routes (`GET/POST /:id/bp-order`, `PUT/DELETE /:id/bp-order/:signupId`, `POST /:id/bp-order/clear`).
   - Update `src/app/routes/events.js` to mount both `eventsDutiesRouter` and `eventsBpRouter` (preserving route precedence—e.g., `/default-duties` before `/:id/...`—and all auth/rate-limit/CSRF middleware), and delete `src/app/routes/events/bp-duties.js`.
2. **Gate baseball-specific & waiver backend endpoints behind feature flags:**
   - In `src/app/routes/events/bp.js` and `src/app/routes/baseball.js` (`quick-bp`): if `!resolveConfig(c.env).FEATURE_BATTING_PRACTICE`, return `404` (`{ error: 'Feature disabled.' }`).
   - In `src/app/routes/auth/profile-media.js`: if `!resolveConfig(c.env).FEATURE_WALKUP_SONGS`, return `404` on `POST /walkup-clip`.
   - In `src/app/routes/waiver.js`:
     - If `!resolveConfig(c.env).FEATURE_WAIVER`, return `404` on waiver endpoints.
     - Read waiver title, form version, and legal body from `resolveConfig(c.env).WAIVER_TEXT` (defaulting upstream to a clearly marked `[REPLACE WITH YOUR ORGANIZATION'S LIABILITY WAIVER]` placeholder, while `pickup-baseball`'s `site.config.js` supplies `Form 41335\\14760738.1` with an escaped backslash `\\` so ESM never treats `\1` as an octal escape, and assert waiver form version/text parity so existing signed waivers are not invalidated).
3. **Gate sport/optional UI surfaces in `public/js/` (vanilla ES6, no `?.`/`??`, always use strict `=== false` checks—never `!features.x`—so slow `/api/config` loads never hide UI):**
   - `public/js/event/bp.js`: hide BP section when `features.battingPractice === false`.
   - `public/js/clubhouse/bp-dj.js`: hide BP/DJ quick panel when `features.battingPractice === false`.
   - `public/js/profile/walkup-picker.js`: hide walk-up song section when `features.walkupSongs === false`.
   - `public/js/weather/drainage.js`: hide baseball field drainage widget when `features.fieldDrainage === false` (still show generic weather forecast).
   - `public/js/api/ui.js` / `public/js/nav-init.js`: hide Donate link when `features.donatePage === false`, Art Studio tab when `features.artStudio === false`, and Waiver link when `features.waiver === false`.

### Regression Tests to Add
- **`tests/core/events-rsvp.test.js`:** Verify `GET /api/events/:id/bp-order` returns `404` when `FEATURE_BATTING_PRACTICE=false` while `GET /api/events/default-duties` still returns `200`.
- **`tests/core/dehardcode.test.js`:** Verify `generic-community` public config disables sport/waiver/donate/art features while `pickup-baseball` keeps them enabled.

### Verify
- PowerShell:
  `$env:VERIFY_SUITES='events-rsvp,clubhouse,dehardcode,config'; npm run test:quiet; Remove-Item Env:VERIFY_SUITES -ErrorAction SilentlyContinue`
- `npm run lint; npm run typecheck; npm run map:gen; npm run map:check`

---

## Wave 3 — Downstream Theme, i18n & Public Metadata Seam + Neutral Upstream Copy
**Goal:** Eliminate merge conflicts across all 13 HTML pages, CSS files, 15 locale JSON files, and PWA metadata by introducing `public/css/custom.css` and `public/i18n/custom.json` override seams and neutralizing all upstream copy.

### Read First (Batch in Parallel)
- `public/js/api/i18n.js` (`L30-95`, plus locale loader)
- `public/sw.js` (`L15-65`)
- `scripts/bump-version.js` (`L1-90`)
- `public/manifest.webmanifest`
- `public/.well-known/security.txt`
- `public/index.html` (`L1-40`)
- `tests/core/dehardcode.test.js`

### Exact Changes
1. **Add `public/css/custom.css` override seam:**
   - Create `public/css/custom.css` (empty comment stub upstream; holds any PBF-specific CSS variable overrides downstream).
   - Add `<link rel="stylesheet" href="/css/custom.css?v=<N>">` after `themes.css` across all 13 `public/*.html` pages.
   - Register `'/css/custom.css'` in `STATIC_ASSETS` in `public/sw.js` and ensure `scripts/bump-version.js` (`npm run bump`) bumps its `?v=<N>` tag automatically. Verify both `/css/custom.css` and `/i18n/custom.json` return HTTP `200` so `cache.addAll(STATIC_ASSETS)` cannot fail Service Worker installation.
2. **Add `public/i18n/custom.json` override seam:**
   - Create `public/i18n/custom.json` (`{}` upstream; holds PBF-specific `about.*`, `nav.about_title`, `nav.org`, and baseball terminology overrides downstream).
   - In `public/js/api/i18n.js`: `await` `/i18n/custom.json` (best-effort, cached, supporting flat keys `{ "key": "val" }` or per-locale `{ "en": { ... }, "es": { ... } }`) inside the **same initialization promise** as the active locale dictionary so `API.t()` never resolves before overrides are merged (preventing a flash of neutral copy).
3. **Neutralize upstream default strings in `EN_DICT`, `public/*.html`, and public metadata:**
   - Replace PBF/Oakland/baseball-specific strings in `public/js/api/i18n.js` (`about.hero_pill`, `about.mission_p1`, `about.mission_p2`, `about.contact_desc`, `about.play_*`, `nav.about_title`, `nav.org`) with neutral `Open Clubhouse` copy, moving PBF's exact Oakland 501(c)(3) copy into `public/i18n/custom.json` so the live site renders identically.
   - Neutralize hardcoded `<title>` and meta descriptions in `public/*.html` (hydrated dynamically from `API.publicConfig.communityName` / `API.t()`). Note: non-JS crawlers and social link previews (iMessage, Slack, Discord) read static HTML; if social unfurls must show PBF branding, inject `<title>`/`<meta>` server-side in Cloudflare Pages middleware from `site.config.js` or keep downstream meta overrides.
   - Keep `public/manifest.webmanifest` and `public/.well-known/security.txt` neutral upstream (`Open Clubhouse`), with PBF's versions owned downstream.
4. **Tighten static de-hardcode guard in `tests/core/dehardcode.test.js`:**
   - Assert zero occurrences of `Pickup Baseball`, `Bushrod Park`, or `pickupbaseballfoundation.org` anywhere in `src/` or `public/js/` (excluding `site.config.js` and `public/i18n/custom.json`).

### Verify
- PowerShell:
  `$env:VERIFY_SUITES='dehardcode,pwa-calendar,i18n'; npm run test:quiet; Remove-Item Env:VERIFY_SUITES -ErrorAction SilentlyContinue`
- `npm run test:browser:quiet` (verify 30/30 headless checks & live site branding intact)
- `npm run security:scan:quiet` (exclude `public/i18n/custom.json` from locale-parity loop in `scripts/security-scan.js` if needed)

---

## Wave 4 — Zero-Config Onboarding, CI Portability & Template Docs
**Goal:** Make a fresh clone of `open-clubhouse` boot in under 2 minutes locally, pass GitHub Actions CI out of the box, and deploy cleanly to Cloudflare Pages (with explicit zero-card-risk Google Drive vs. R2 storage guidance).

### Read First (Batch in Parallel)
- `scripts/setup.js` (`L1-90`, `L380-479`)
- `.github/workflows/security.yml`
- `README.md` (`L1-100`)
- `package.json`

### Exact Changes
1. **Zero-config local boot verification (`src/server.js`):**
   - Confirm `npm install && npm start` works out of the box with no `.env` file (`Open Clubhouse`, local SQLite in `data/`, `MAIL_PROVIDER=mock`, `STORAGE_PROVIDER=local`).
2. **Make `.github/workflows/security.yml` portable for forks/templates:**
   - Read any live-scan target URL from `${{ vars.LIVE_URL }}` and skip the live edge probe when `vars.LIVE_URL` is unset so fresh `open-clubhouse` repos get green CI out of the box.
3. **Enhance `scripts/setup.js` (`npm run setup`):**
   - Add `--init-template` (or interactive prompt) that copies `wrangler.example.toml` → `wrangler.toml` (if absent), copies `site.config.default.js` → `site.config.js` (if absent), fills in `COMMUNITY_NAME` / `STORAGE_PROVIDER` / `MAIL_PROVIDER`, and generates `SESSION_SECRET`, `WAIVER_SIGNING_SECRET`, `INVITE_SECRET`, and `CRON_SECRET`.
4. **Author `docs/TEMPLATE_README.md` (branded for `Open Clubhouse`, ready for Wave 5):**
   - **What it is:** Zero-build, zero-framework, OWASP ASVS Level 2 community hub (Events/RSVPs/Waitlists, Volunteer Duties, E2EE Clubhouse Chat + WebRTC Voice, Photo/Video Gallery, Optional ESIGN Waivers, Two-Tier GDPR Erasure, 15 Languages).
   - **2-Minute Local Quickstart:** `git clone` → `npm install` → `npm start`.
   - **Cloudflare Free-Tier Deploy Guide:** `npm run setup`, D1 creation, choosing `STORAGE_PROVIDER=gdrive` (free, zero card risk) vs. `STORAGE_PROVIDER=r2` (10 GB free, \$0 egress).
   - **Preset Examples:** Pickup Sports, Running Club, Neighborhood Mutual Aid, Board Game Group (15-line `site.config.js` snippet each).
   - **Downstream Upgrade Workflow:** `git fetch upstream && git merge upstream/main`.

### Verify (Full Release Gate Before Repo Split)
- `npm run map:gen; npm run map:check`
- `npm run check:quiet` (all 6 gates: `lint`, `typecheck`, `test:quiet`, `test:workerd:quiet`, `test:browser:quiet` 30/30, `security:scan:quiet` 14/14)

---

## Wave 5 — Seed `djrow/open-clubhouse` & Re-Anchor `pickup-baseball` (Clean Branch Reset)
**Goal:** Publish the clean upstream GitHub Template repository (`djrow/open-clubhouse`) and re-anchor `pickup-baseball` on top of `upstream/main` with a 1-commit downstream layer (preserving full git history in `legacy-history`).

### Step-by-Step Runbook
1. **Create `djrow/open-clubhouse` on GitHub:**
   - Create a brand-new empty repo `https://github.com/djrow/open-clubhouse` (**not** a fork).
   - Enable **Settings → General → Template repository**.
2. **Export a clean, neutral single-commit upstream snapshot:**
   - Clone `pickup-baseball` into a temporary directory, reset downstream-owned files (`wrangler.toml` and `workers/cron-reminders/wrangler.toml` removed + added to `.gitignore`, `site.config.js` → `export const SITE_CONFIG = {};`, `public/css/custom.css` → empty stub, `public/i18n/custom.json` → `{}`, neutral `manifest.webmanifest` / `security.txt`, replace `README.md` with `docs/TEMPLATE_README.md`), run `npm run check:quiet`, and push as a single clean initial commit to `upstream/main`.
3. **Verify standalone `open-clubhouse`:**
   - Fresh clone of `djrow/open-clubhouse` → `npm install && npm start` → confirm neutral **Open Clubhouse** renders with zero baseball assets/copy and all tests pass.
4. **Re-anchor `pickup-baseball` (Option A — Clean Branch Reset):**
   ```powershell
   # 1. Preserve full existing history
   git branch legacy-history
   git push origin legacy-history

   # 2. Connect upstream remote
   git remote add upstream https://github.com/djrow/open-clubhouse.git
   git fetch upstream

   # 3. Create clean branch off upstream/main with only downstream overrides
   git checkout -b main-upstream upstream/main
   git checkout legacy-history -- wrangler.toml workers/cron-reminders/wrangler.toml site.config.js public/css/custom.css public/i18n/custom.json public/manifest.webmanifest public/.well-known/security.txt public/logo.svg public/icons/
   git add -f wrangler.toml workers/cron-reminders/wrangler.toml site.config.js public/css/custom.css public/i18n/custom.json public/manifest.webmanifest public/.well-known/security.txt public/logo.svg public/icons/
   git commit -m "Apply pickup-baseball downstream config and branding overrides"
   ```
5. **Verify zero-conflict merge seam & Cloudflare Pages Preview Deploy:**
   - Confirm every downstream-owned file is present in `main-upstream`: `wrangler.toml`, `workers/cron-reminders/wrangler.toml`, `site.config.js`, `public/css/custom.css`, `public/i18n/custom.json`, `public/manifest.webmanifest`, `public/.well-known/security.txt`, `public/logo.svg`, and `public/icons/`.
   - Run `git diff upstream/main -- src/ public/js/` → must return **empty**.
   - Run `npm run check:quiet` in `pickup-baseball` → must exit `0`.
   - Test a tiny README comment commit in `open-clubhouse` → `git fetch upstream; git merge upstream/main` in `pickup-baseball` → must auto-merge with **zero conflicts**.
   - **Preview-deploy gate:** Push `main-upstream` as a **non-default branch** first so Cloudflare Pages builds a preview URL. Smoke-test the preview URL (home page branding, event page BP + duties, waiver text/form ID, clubhouse, profile walk-up songs, Google Drive gallery media, and DevTools console for 0 CSP/404 errors).
   - Only switch the default branch to `main-upstream` once the preview is verified (keeping `legacy-history` pushed for 1-click rollback).

---

## Day-to-Day Maintenance Rule (Post-Migration)
- **All engine changes land in `djrow/open-clubhouse` first** (`src/`, `public/js/`, `public/*.html`, `scripts/`, migrations).
- Pull updates into `pickup-baseball` with `git fetch upstream; git merge upstream/main` and deploy.
- If an urgent hotfix is ever committed directly in `pickup-baseball`, `git cherry-pick` it into `open-clubhouse` immediately so branches never drift.
