# Open Clubhouse

Zero-build, zero-framework, OWASP ASVS Level 2 community hub for local groups, clubs, and pickup sports.

## What It Includes
- **Events, RSVPs & Waitlists:** Calendar views, automatic waitlist promotion, ICS calendar feeds, and hourly reminders.
- **Volunteer Duties:** Configurable per-event and default volunteer task signups.
- **E2EE Clubhouse Chat & WebRTC Voice:** Real-time channels, reactions, moderation, and optional voice rooms.
- **Photo/Video Gallery:** Pluggable storage via local filesystem, Google Drive (`gdrive`), or Cloudflare R2 (`r2`).
- **Optional ESIGN Waivers:** Configurable legal waiver text, cryptographic provenance, and two-tier GDPR erasure.
- **15 Languages:** Built-in i18n with per-instance overrides in `public/i18n/custom.json`.

---

## 2-Minute Local Quickstart

```bash
git clone <your-repo-url>
cd <your-repo-dir>
npm install
npm start
```

No `.env` file is required to boot locally: it starts **Open Clubhouse** with local SQLite in `data/`, `MAIL_PROVIDER=mock`, and `STORAGE_PROVIDER=local`.

---

## Cloudflare Free-Tier Deploy Guide

1. **Initialize instance config & secrets:**
   ```bash
   npm run setup -- --init-template
   ```
   This copies `wrangler.example.toml` → `wrangler.toml` and `site.config.default.js` → `site.config.js` (if absent) and generates `SESSION_SECRET`, `WAIVER_SIGNING_SECRET`, `INVITE_SECRET`, and `CRON_SECRET`.
2. **Create D1 databases:**
   ```bash
   npx wrangler d1 create open-clubhouse-db
   npx wrangler d1 create open-clubhouse-chat-db
   ```
   Paste the returned `database_id` values into `wrangler.toml`.
3. **Choose media storage:**
   - **`STORAGE_PROVIDER = "gdrive"` (recommended for zero card risk):** Uses Google Drive OAuth2 with no R2 billing.
   - **`STORAGE_PROVIDER = "r2"`:** Uses Cloudflare R2 (10 GB/month free, $0 egress).
4. **Deploy:**
   ```bash
   npm run deploy
   ```
5. **(Optional) Enable Web Push Notifications:**
   ```bash
   npx web-push generate-vapid-keys
   ```
   Add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (e.g. `mailto:you@example.com`) to Cloudflare Pages **Settings → Environment variables**.

---

## Preset Examples (`site.config.js`)

- **Pickup Sports:**
  ```js
  export const SITE_CONFIG = {
    COMMUNITY_NAME: 'Sunday Pickup League',
    FEATURE_WAIVER: true,
    FEATURE_BATTING_PRACTICE: true,
    FEATURE_FIELD_DRAINAGE: true
  };
  ```
- **Running Club:**
  ```js
  export const SITE_CONFIG = {
    COMMUNITY_NAME: 'Eastside Runners',
    FEATURE_WAIVER: true
  };
  ```
- **Neighborhood Mutual Aid:**
  ```js
  export const SITE_CONFIG = {
    COMMUNITY_NAME: 'Oakridge Mutual Aid',
    FEATURE_DONATE_PAGE: true
  };
  ```
- **Board Game Group:**
  ```js
  export const SITE_CONFIG = {
    COMMUNITY_NAME: 'Thursday Tabletop',
    DEFAULT_LOCATION: 'Community Center Room B'
  };
  ```

---

## Downstream Upgrade Workflow

```bash
git fetch upstream
git merge upstream/main
```
