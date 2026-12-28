# PLNT FlipHub 2.3.0

Internal website directory, live preview and quick QA for **PLNT.co**, built on read-only **ClickUp** data through the existing Cloudflare Worker `plnt-fliphub-api`, protected by **Cloudflare Access**.

- **2.3.0:** imports every task on the list (including tasks from other lists), keeps websites on any domain with an administrator approval step (Domains page), shows the real cause of HTTPS failures (e.g. HTTP 525) with scheduled rechecks, and adds the Website Links directory, Customer View, employee directory and notifications. See `CHANGELOG.md` and `tests/RESULTS-2.3.md`.
- **2.2.1:** runs on Workers Free by default (small resumable background steps; set `FLIPHUB_PLAN=paid` on Workers Paid), recovers automatically after ClickUp outages, and imports real hero posters from Luxana page data. See `CHANGELOG.md` and `tests/RESULTS-2.2.1.md`.
- **Frontend:** HTML5, CSS3, vanilla JavaScript; the existing physical pages in `frontend/`, joined by one shared app shell (`assets/js/shell.js`) using the History API.
- **Backend:** `integration/worker.js` (Cloudflare Worker + Workers Static Assets). ClickUp is called with GET only.
- **Storage:** the existing private R2 bucket `FLIPHUB_ASSETS` holds the sanitized task snapshot, HTTPS verification results and hero images. No SQL or extra database.
- **Background work:** Cron Trigger every 5 minutes (`wrangler.jsonc`) — ClickUp sync, HTTPS verification, hero image import. Requires the Workers Paid plan.

## How data flows
1. Cron → Worker reads ClickUp (incremental every 5 min, full every 30 min) → keeps only approved fields → writes a complete snapshot to R2 (never a partial one).
2. The Worker builds role-filtered views: admin, one per marketer, one per website-team member.
3. A browser loads its view once (`/api/fh/private/snapshot`), then checks `/api/fh/private/snapshot/version` about every 45 s while visible and downloads again only when something changed.
4. Task details and previews load one record (`/api/fh/private/task?id=`).

## Pages
- Employee: `index.html` (Website Gallery for signed-in employees), `dashboard.html`, `websites.html`, `links.html`, `tasks.html`, `task-details.html`, `team.html`, `compare.html`, `qa.html`, `preview.html`, `customer-view.html`, `resources.html`, `settings.html`; admin: `domains.html`, `integration.html`, `assets.html`.
- Public: `index.html` (public catalogue, disabled until `PUBLIC_APPROVAL_FIELD_ID` is approved), `public-preview.html`, `public-compare.html`, `login.html`, `404.html`.

## Security
- Every private API call and employee page verifies the Access JWT (RS256, issuer, audience, expiry) and the role allowlist `FLIPHUB_EMPLOYEE_ROLES`; responses are role-filtered, cached views included.
- Private responses are `no-store` (images `private`); nothing private goes to a public CDN cache or to browser localStorage.
- PW, Username, descriptions, comments and the ClickUp token are never stored or returned.
- Live previews use sandboxed iframes (form submission blocked).

## Documentation
- `CHANGELOG.md` — what changed in 2.2
- `CLOUDFLARE_SETUP.md` — plan, roles, deploy, optional settings, rollback
- `DEPLOYMENT_CHECKLIST.md` — commit steps and live verification
- `TESTING_CHECKLIST.md` and `tests/RESULTS-2.2.md` — what was tested and what still needs live checks
- `PROJECT_DOCUMENTATION.md` — architecture, endpoints, R2 layout, states
