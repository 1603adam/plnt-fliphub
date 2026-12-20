# PLNT FlipHub — Project State (Continuity File)

_Last updated: urgent Employee Access fix & final deployment preparation completed. No API tokens, passwords, Access cookies or private credentials are stored in this file._

## 1. Project objective
PLNT FlipHub 2.0 — an individual Computer Science internship functional prototype: a specialised visual product website management, monitoring, live preview, MY/SG comparison and manual quality assurance platform for **PLNT.co**, powered by authorised read-only **ClickUp** data via an existing **Cloudflare Worker** and Cloudflare Access. ClickUp remains authoritative; FlipHub is strictly read-only towards ClickUp and does not connect to the Luxana API in this version.

## 2. Current architecture & single source of truth
- **Canonical project directory:** `PLNT-FlipHub/` (22 physical HTML pages, classic JS bundles, CSS design system, local hero/thumbnail assets, `integration/worker.js`, `wrangler.jsonc`, `.assetsignore`, `.gitignore`, documentation).
- **Sandbox preview mirror:** `public/` is strictly generated from `PLNT-FlipHub/` via `node scripts/sync-preview.mjs` so there is one source of truth and zero conflicting edits. End users never need to run this script or any local server.
- **Existing Cloudflare Worker (preserved, not redeployed):**
  - Name: `plnt-fliphub-api`
  - Base URL: `https://plnt-fliphub-api.1603adam.workers.dev`
  - Workspace ID: `90181243587` | List ID: `901815189131`
  - Access Team Domain (`CF_ACCESS_TEAM_DOMAIN`): `https://billowing-bread-61b2.cloudflareaccess.com`
  - Access Audience (`CF_ACCESS_AUD`): `34566cfa4eac002328a1bc4f84ec3093d976888141db4689d9e8ac4baa388b9b`
  - Existing bindings preserved: `CLICKUP_API_TOKEN` (Secret), `CLICKUP_WORKSPACE_ID`, `CLICKUP_LIST_ID`, `FLIPHUB_TEST_KEY` (temporary diagnostic secret), `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`.
  - Role allowlist binding: `FLIPHUB_EMPLOYEE_ROLES` (supports `admin`, `marketer`, `website_team`; denies unknown identities by default).

## 3. Root cause fixed — Employee Access infinite loading
- **Cause:** `assets/js/auth.js` called `FH.languageButtons()` instead of `FH.app.languageButtons()` inside `renderLoginShell()`, throwing an unhandled `TypeError` inside `async initLoginPage()` after `detectMode()` resolved. Additionally, `initLoginPage()` lacked `try/catch/finally` and a 5s timeout cap around session checks, leaving `#login-root` stuck on `"Checking connected session..."`.
- **Fix:** Fixed `FH.app.languageButtons()`, wrapped `initLoginPage()` in `try/catch/finally` with a 5s `AbortController`/promise timeout (`authTimeoutMs: 5000`, `healthTimeoutMs: 3500`), handled cross-origin Cloudflare Access redirects cleanly, separated **Demo Access** (with show/hide password toggle, validation errors, Back to Home, and 10 demo accounts) from **Connected Access** (shows `"Connected access is not yet configured for this preview."` when unconfigured on preview/file://), and prevented duplicate initialization in `app.js`.

## 4. Important file paths
- Canonical root: `PLNT-FlipHub/`
- Public pages: `index.html`, `explore.html`, `preview.html`, `compare.html`, `login.html`, `404.html`
- Employee pages: `dashboard.html`, `websites.html`, `campaigns.html`, `tasks.html`, `task-details.html`, `marketers.html`, `marketer-profile.html`, `website-team.html`, `requests.html`, `messages.html`, `notifications.html`, `qa.html`, `reports.html`, `resources.html`, `settings.html`, `integration.html`
- Core JS: `assets/js/{config,storage,i18n,theme,demo-data,workspace-data,app,api,auth,preview,catalogue,qa,notifications,collab-pages,dashboard,workspace-extra}.js`
- Worker & deploy config: `PLNT-FlipHub/integration/worker.js`, `PLNT-FlipHub/wrangler.jsonc`, `PLNT-FlipHub/.assetsignore`, `PLNT-FlipHub/.gitignore`
- Preview sync / public bundle helper: `scripts/sync-preview.mjs`
- Assets: `ASSET_MANIFEST.json` (28 verified entries), `assets/products/kedaisini/...`, `assets/heroes/`, `assets/thumbnails/`, `assets/images/`
- Docs: `README.md`, `CLOUDFLARE_SETUP.md`, `DEPLOYMENT_CHECKLIST.md`, `TESTING_CHECKLIST.md`, `PROJECT_DOCUMENTATION.md`, `PROJECT_STATE.md`, `TODO.md`, `CHANGELOG.md`

## 5. Completed features
- **Dual Employee Access (`login.html`):** Immediate Demo Access (`helmi`, `qisaidi`, `zulalif`, `akhmal`, `hasnul`, `iskandar`, `nadeel`, `farah`, `arisya`, `admin` / `FlipHubDemo2026`, password show/hide toggle) + Connected Access (Cloudflare Access JWT + `FLIPHUB_EMPLOYEE_ROLES` supporting `admin`, `marketer`, `website_team`).
- **Worker API (`integration/worker.js`):** `/api/fh/health`, `/api/fh/me`, `/api/fh/private/session`, `/api/fh/public/catalogue`, `/api/fh/private/tasks`, `/tasks`, `/api/fh/schema`, `/schema`, `/test`, `/api/fh/private/verify-https`, `/api/fh/private/hero/candidates`, `/api/fh/private/hero/cache`, `/api/fh/assets/...`, plus edge protection on employee HTML pages and private scripts.
- **Paginated Sync & Auto-Refresh:** `next_page` until `last_page`, deduplication by task ID, live sync banner (current page, loaded tasks, website count, Running/Pause/Kill/Ready counts, failed pages, last sync, next scheduled sync), configurable interval in Settings (default 5 min, overlap-protected), observed status/assignment change detection.
- **Website Health & HTTPS Upgrade:** Preserves original URL, builds HTTPS candidate for `kedaisini.com`/`grabsini.com`/`ordersini.co`, on-demand & controlled batch verification, Website Health filter (`Available`, `HTTPS verification pending`, `Preview unavailable`, `Missing URL`).
- **Admin Marketer ID Mapping Review (`marketers.html`):** Matched vs Unverified counts, unresolved assignee list, admin-only ID mapping preview & `MARKETER_USERS_JSON` export.
- **Admin Website Asset Library (`integration.html`):** Preserves 28 original heroes & 28 thumbnails, shows total websites, available/pending heroes, thumbnails generated, failed extractions, controlled batch discovery queue, retry failed, R2 caching when `HERO_BUCKET` is configured or manifest export.

## 6. Verification status
- **Passed here:**
  - All 16 JS files & `integration/worker.js` pass Node syntax check.
  - 22 Employee Access unit/timeout/redirect tests passed (404 preview fallback, 3.5s hanging request abort, Access redirect, show/hide toggle, invalid password, all 10 demo accounts across `marketer`/`website_team`/`admin`).
  - 8 Worker tests with `CF_ACCESS_TEAM_DOMAIN` (`https://billowing-bread-61b2.cloudflareaccess.com`), `CF_ACCESS_AUD`, `FLIPHUB_EMPLOYEE_ROLES`, `website_team` role access/denial, `/api/fh/private/session`, and `PW`/token stripping passed.
  - Translation audit: 547 literal keys, 0 missing EN/BM; 22 HTML pages, 0 broken links; public pages clean of internal links/private JS.
  - Next preview wrapper builds (`next typegen`, `tsc --noEmit`, `npm run build`, `build_and_start`) and serves HTTP 200 across all 22 HTML pages.
- **Pending live deployment / admin verification:**
  - Uploading `PLNT-FlipHub/` to a private GitHub repo, connecting `plnt-fliphub-api` via Cloudflare Workers Builds, setting `FLIPHUB_EMPLOYEE_ROLES` in Cloudflare Dashboard, verifying real Access login & full ClickUp pagination, deleting temporary `FLIPHUB_TEST_KEY`, and browser responsive pass across 360–1920px.
