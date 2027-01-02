## PLNT FlipHub 2.6.7 — Urgent requests, instant editing and live ClickUp sync

**2.6.7:** urgent unassigned requests first in every task view, fields that open at once, an open task that follows ClickUp, and optional unattended hero recovery. Report: `UPGRADE_2.6.7.md`.

# PLNT FlipHub 2.6.4 — Final Stabilization, Visual Hero Recovery & Repository Cleanup

**2.6.4:** multi-stage visual hero recovery engine (security validation, desktop fallback, bounded network inventory, perceptual dHash+SSIM verification, labelled composite screenshot fallback, MY↔SG market fallback), public portal auto-recovery without reload, fixed inline retry payloads & unsaved-changes guard, separated URL click-to-edit vs open icon, full task modal Back/Forward/Refresh history, on-demand ClickUp task comments panel, Settings → Images 4 recovery actions & unresolved breakdown, and unused SVG cleanup. Full report: `UPGRADE_2.6.4.md`.

# PLNT FlipHub 2.6.3 — Interactive Task Workspace

**2.6.3:** a task opens in a floating workspace above the page (filters, sorting and scroll position stay), and every editable field is changed in place — no Edit Mode button. Status, marketers and website assignees can also be changed straight in the Tasks table. Report: `UPGRADE_2.6.3.md`.

# PLNT FlipHub 2.6.2 — Production Functionality Fix

**2.6.2:** the website assignee filter lists the whole team; Preview has Phone, Tablet and Desktop; the administrator sees all three group conversations; disabled task editing explains itself; hero images follow the first principal picture of the page, and a browser utility recovers the backlog (`cd tests && npm run heroes -- --help`). Report, activation, deployment and rollback: `UPGRADE_2.6.2.md`.

# PLNT FlipHub 2.6.1 — Final Stabilisation

**2.6.1:** task creation can no longer be repeated after a crash; Website Assignee and other fields save correctly; expired websites are not published; more real hero images. Report, deployment and rollback: `UPGRADE_2.6.1.md`.

# PLNT FlipHub 2.6.0 — Hero Recovery, Task Editing & Internal Messages

**2.6.0:** the hero-image queue makes progress on Workers Free again and picks the real opening artwork; tasks are editable from the Tasks list, including products added from other ClickUp lists; Preview uses exact phone, tablet and desktop viewports; employees can message each other in team groups and direct chats; customers see one *View Website* action. Root causes, evidence, deployment and open points: `UPGRADE_2.6.0.md`.

# PLNT FlipHub 2.5.0 — Interactive Workspace, Visual Experience & Two-Way ClickUp Integration

**2.5.0 (corrected in-place patch of 2.4.2):** controlled admin-only ClickUp create/edit (server-side write gate, OFF by default), structured filled-first Task Details with safe Markdown, employee portfolio profiles with achievements, real ClickUp status filters, paginated Customer Portal with genuine “Recently added” sorting, full hero-recovery fairness + diagnostics, and a premium token-based visual system while preserving all existing Worker names, R2 keys, Access, cron, routes and theme IDs. See `UPGRADE_2.5.0.md` for root cause, security, deploy/rollback and limitations. No file was deleted or renamed; the existing Next.js preview scaffold is untouched.

# PLNT FlipHub 2.4.2

Internal website directory and live preview platform for **PLNT.co**, built on read-only **ClickUp** data through the existing Cloudflare Worker `plnt-fliphub-api`, protected by **Cloudflare Access** — plus, since 2.3.2, a separate **public customer catalogue** Worker (`plnt-fliphub-public`, no login) that serves only the sanitized RUNNING catalogue the private Worker publishes.

- **2.4.2 (this release):** simplified navigation (Overview, Websites, Compare, ClickUp Tasks, Team, Settings, Customer Portal), corrected employee identities (`Adam Iskandar`, `Arisha`) & collapsed Former Employees, contextual Product Image Details modal with restore, floating Compare selection bar, strict public generation & ETag cache fixes, and WordPress hero extraction boundary/placeholder fixes. See `SIMPLIFICATION_2.4.2.md`.
- **2.4.1:** public names and categories stay current, catalogue and image manifest share a generation, URL identity no longer merges different pages, old failed hero jobs are retried once, previews do not claim success from a blank iframe. See `COMPLETION_2.4.1.md`.
- **2.4.0:** production stabilisation — hero images no longer wait for HTTPS verification, `http://` image URLs on approved hosts are fetched over HTTPS, Customer Portal MY/SG switch fixed, 5–6 cards per row, Quick QA removed (legacy `/qa.html` redirects). See `STABILISATION_2.4.0.md` for root causes, tests, limitations and Windows CMD deployment.
- **2.3.3:** production fixes — HTTPS queue progress on Workers Free (no idle hero reserve, verification-first while RUNNING links wait, identical URLs once, diagnostics with stop reason/throughput/ETA), 525/526/530 categories, confidence-based hero identification and rotating reassessment (wrong images replaced only by confident candidates, previous files kept, admin choices preserved), complete public projection with a reason for every excluded RUNNING product, Team classification + identity mapping, Asset Library eligible view, accurate preview states, wider public catalogue. See `CHANGELOG.md`, `tests/RESULTS-2.3.3.md`.
- **2.3.2:** Hero Asset Recovery completed (multi-candidate import, rotating R2 reconciliation, automatic repair, bounded backoff, administrator review/upload), public Customer Portal on a separate Worker with automatic RUNNING publication (explicit opt-in `PUBLIC_AUTO_PUBLISH=1`) and automatic PAUSE/KILL removal, status rules for every real ClickUp status (incl. `IN PLANNING`, `PENDING FORM`), Websites product grid, Compare Studio, 6-check Quick QA saved in private R2, Asset Library with real coverage, five-area Dashboard, Team portfolios. See `CHANGELOG.md`, `tests/RESULTS-2.3.2.md`.
- **2.3.1:** HTTPS links verified like HTTP links (no `https_original` shortcut), marketer-filter click fix, shared visibility policy (`frontend/assets/js/eligibility.js`), Compare eligibility, alternate-market hero fallback.
- **2.3.0:** imports every task on the list (including tasks from other lists), keeps websites on any domain with an administrator approval step (Domains page), shows the real cause of HTTPS failures (e.g. HTTP 525) with scheduled rechecks, and adds the Website Links directory, Customer View, employee directory and notifications. See `CHANGELOG.md` and `tests/RESULTS-2.3.md`.
- **2.2.1:** runs on Workers Free by default (small resumable background steps; set `FLIPHUB_PLAN=paid` on Workers Paid), recovers automatically after ClickUp outages, and imports real hero posters from Luxana page data. See `CHANGELOG.md` and `tests/RESULTS-2.2.1.md`.
- **Frontend:** HTML5, CSS3, vanilla JavaScript; the existing physical pages in `frontend/`, joined by one shared app shell (`assets/js/shell.js`) using the History API.
- **Backend:** `integration/worker.js` (private Cloudflare Worker + Workers Static Assets, ClickUp GET only) and `integration/public-worker.js` (public catalogue Worker, read-only R2, no ClickUp token, no Access config — deployed with `wrangler.public.jsonc`, static files in `public-portal/`).
- **Storage:** the existing private R2 bucket `FLIPHUB_ASSETS` holds the sanitized task snapshot, HTTPS verification results and hero images. No SQL or extra database.
- **Background work:** Cron Trigger every 5 minutes (`wrangler.jsonc`) — ClickUp sync, HTTPS verification, hero image import. Requires the Workers Paid plan.

## How data flows
1. Cron → Worker reads ClickUp (incremental every 5 min, full every 30 min) → keeps only approved fields → writes a complete snapshot to R2 (never a partial one).
2. The Worker builds role-filtered views: admin, one per marketer, one per website-team member.
3. A browser loads its view once (`/api/fh/private/snapshot`), then checks `/api/fh/private/snapshot/version` about every 45 s while visible and downloads again only when something changed.
4. Task details and previews load one record (`/api/fh/private/task?id=`).

## Deploy
- Private employee Worker: push to GitHub (Workers Builds runs `npx wrangler deploy`) or `npx wrangler deploy` from the repository root.
- Public customer Worker: `npx wrangler deploy --config wrangler.public.jsonc` (one-time setup in `CLOUDFLARE_SETUP.md` §8).
- Publication is OFF until the administrator sets `PUBLIC_AUTO_PUBLISH=1` on the **private** Worker.

## Pages
- Employee: `index.html` (Website Gallery for signed-in employees), `dashboard.html`, `websites.html`, `links.html`, `tasks.html`, `task-details.html`, `team.html`, `messages.html`, `compare.html`, `qa.html`, `preview.html`, `customer-view.html`, `resources.html`, `settings.html`; admin: `domains.html`, `integration.html`, `assets.html`.
- Public (private Worker host): `index.html` (employee gallery when signed in; otherwise a short public state), `login.html`, `404.html`, legacy `public-preview.html` / `public-compare.html`.
- Public customer portal (public Worker host, `public-portal/`): `index.html` (catalogue), `preview.html` (device preview with genuine hero fallback).

## Security
- Every private API call and employee page verifies the Access JWT (RS256, issuer, audience, expiry) and the role allowlist `FLIPHUB_EMPLOYEE_ROLES`; responses are role-filtered, cached views included.
- Private responses are `no-store` (images `private`); nothing private goes to a public CDN cache or to browser localStorage.
- PW, Username, descriptions, comments and the ClickUp token are never stored or returned.
- Live previews use sandboxed iframes (form submission blocked).

## Documentation
- `CHANGELOG.md` — what changed in each release (2.3.2 at the top)
- `CLOUDFLARE_SETUP.md` — plan, roles, deploy, optional settings, rollback
- `DEPLOYMENT_CHECKLIST.md` — commit steps and live verification
- `TESTING_CHECKLIST.md` and `tests/RESULTS-2.3.2.md` — what was tested (mocks + real Chromium) and what still needs live checks
- `PROJECT_DOCUMENTATION.md` — architecture, endpoints, R2 layout, states
