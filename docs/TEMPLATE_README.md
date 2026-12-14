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

## Customizing Look & Feel (Upstream-Safe)

Keep all group-specific changes in the override files below rather than editing core files so future `upstream/main` merges stay clean:

1. **Colors, Fonts & Theme (`public/css/custom.css`):**
   Override CSS tokens for light and dark mode (loaded after core styles):
   ```css
   :root {
     --primary: #1d4ed8;       /* main brand color */
     --on-primary: #ffffff;    /* text on primary buttons */
     --accent: #0ea5e9;        /* secondary highlight */
     --bg: #f8fafc;            /* page background */
     --surface: #ffffff;       /* cards & panels */
     --text: #0f172a;          /* main text */
   }

   [data-theme="dark"] {
     --primary: #3b82f6;
     --bg: #0f172a;
     --surface: #1e293b;
     --text: #f8fafc;
   }
   ```
   *(Inspect any element in browser DevTools → **Styles** to find the exact `--variable` name it uses.)*

2. **Logo & App Icons (`public/logo.svg`, `public/icons/`):**
   - Replace `public/logo.svg` with your group's SVG logo (keep the same filename).
   - Replace the PNGs in `public/icons/` for browser tabs and mobile home-screen installs.

3. **Copy & Terminology (`public/i18n/custom.json`):**
   Override any UI label by key without editing HTML or JS:
   ```json
   {
     "en": {
       "nav.clubhouse": "Lounge",
       "events.title": "Upcoming Meetups"
     }
   }
   ```

4. **Name & Visible Features (`site.config.js`):**
   Set your group's identity and toggle sections on/off:
   ```js
   export const SITE_CONFIG = {
     COMMUNITY_NAME: 'New Group',
     SITE_TITLE: 'New Group',
     SITE_DESCRIPTION: 'Local community hub for New Group.',
     FEATURE_WAIVER: false,
     FEATURE_DONATE_PAGE: true
   };
   ```

5. **In-App Admin Controls (No Code Required):**
   Manage events, waitlists, default volunteer duties, Clubhouse channels, member roles/moderators, announcements, gallery items, and custom waiver text directly in the UI.

6. **Preview & Publish:**
   - Run `npm start` to preview locally (hard-refresh `Ctrl+Shift+R` after CSS edits).
   - Commit and push to `origin/main`, then deploy with `npm run deploy` (or `npx wrangler pages deploy public --project-name <your-project> --branch main`).

---

## Downstream Upgrade Workflow

```bash
git fetch upstream
git merge upstream/main
```
