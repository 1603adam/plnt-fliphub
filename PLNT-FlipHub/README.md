# PLNT FlipHub 2.0

**Discover. Preview. Connect.** — an integrated product website management, monitoring, visual preview and quality assurance platform for **PLNT.co**.

This is an individual Computer Science internship functional prototype. It complements **ClickUp** (official tasks, statuses, assignments and campaigns) and **Luxana** (landing pages and commerce). It does not replace either system and never writes to ClickUp.

## Core technologies
- **Frontend:** HTML5, CSS3, vanilla JavaScript, Fetch API, CSS transitions/animations and 3D transforms, LocalStorage for non-sensitive preferences and simulated demo data. One physical HTML file per page; classic scripts; no React, Next.js, Vue, Angular, PHP, SQL, npm build or local server needed.
- **Backend intermediary:** Cloudflare Worker (`integration/worker.js`) with Workers Static Assets (`ASSETS` binding), Cloudflare Access JWT verification and ClickUp API V2 (read-only).
- **Existing Worker preserved:** `https://plnt-fliphub-api.1603adam.workers.dev` · Workspace `90181243587` · List `901815189131`.
- **Images:** All 14 demo products have original hero posters stored locally under `assets/products/kedaisini/{product}/{my|sg}/` plus `assets/heroes/`, `assets/thumbnails/` and `ASSET_MANIFEST.json`.

## Quick start — Offline Demo Mode
1. Open `index.html` directly in a modern browser (Chrome, Edge, Firefox or Safari). No terminal, npm, build step or server is required. The local preview inside this workspace is served at `/` and also works.
2. Choose **English** or **Bahasa Melayu** on the first-visit screen (change it anytime in the header, Settings or `settings.html`).
3. Browse the public catalogue (`index.html`) and directory (`explore.html`). Each homepage card shows a live website iframe on the left (about 65%) and the original hero poster on the right (about 35%).
4. Open **Preview** for phone/tablet/desktop viewport sizing, zoom, fullscreen, reload and copy URL; open **Compare** for side-by-side MY/SG previews and the manual checklist.
5. Open **Employee Access** (`login.html`) and use any demo account. The shared demo password is **`FlipHubDemo2026`**.

### Demo accounts (simulated data only)
| Team | Usernames | Role |
| --- | --- | --- |
| Marketing | `helmi`, `qisaidi`, `zulalif`, `akhmal` | Marketer |
| Website Team | `hasnul`, `iskandar`, `nadeel`, `farah`, `arisya` | Website Team |
| Demonstrator | `admin` | Admin / Demonstrator |

Demo login works offline with simulated data only and never grants access to connected ClickUp records. In connected mode, authentication is performed by **Cloudflare Access** and roles are enforced on the Worker.

## Operating modes
- **DEMO:** Uses the 14 simulated products, 28 exact `*.kedaisini.com` URLs, local hero posters and browser-local QA/requests/messages/notifications. All simulated statuses, QA scores, requests and notifications are labelled in the interface. External live website previews still need an internet connection.
- **CONNECTED:** Activated only after a real successful response from `/api/fh/health` on the approved HTTPS deployment. Employee identity and roles come from the Worker after Cloudflare Access JWT verification. ClickUp data is read-only. Public catalogue publication stays disabled until an administrator configures a verified `PUBLIC_APPROVAL_FIELD_ID` (or until the separate public demo is deployed, as the company currently requires).

## Main pages
Public: `index.html`, `explore.html`, `preview.html`, `compare.html`, `login.html`, `404.html`.
Employee: `dashboard.html`, `websites.html`, `campaigns.html`, `tasks.html`, `task-details.html`, `marketers.html`, `marketer-profile.html`, `website-team.html`, `requests.html`, `messages.html`, `notifications.html`, `qa.html`, `reports.html`, `resources.html`, `settings.html`, `integration.html`.

## Demo reference data
- **14 products / 28 URLs** exactly as supplied, including the `losyenpatiherba` record with the internal "100th Website" milestone shown only in employee interfaces.
- **Marketer assignments** (reference data): Helmi 3 products / 6 websites; Qi Saidi 4 / 8; Zul Alif 2 / 4; Akhmal 5 / 10.
- **Demo statuses** are simulated: Rempah ZeroCal is PAUSE and Key Holder Islamic is KILL so hidden-campaign behaviour can be demonstrated; the other 12 are RUNNING and appear in the public demo catalogue.
- **No Website Assignee values are invented** in Demo Mode. Connected mode uses the verified ClickUp `Website Assignee` custom field.
- **SKU, product cost, total variants, state status, HTML/Pixel order form states** are left unavailable in Demo Mode because they are not verified. Connected mode resolves them from the allowlisted ClickUp fields.

## Folder structure
```
PLNT-FlipHub/
├── index.html … integration.html          (22 physical pages)
├── assets/css/{themes,base,layout,components,animations,responsive}.css
├── assets/js/{config,storage,i18n,theme,demo-data,workspace-data,app,api,auth,preview,catalogue,qa,notifications,collab-pages,dashboard,workspace-extra}.js
├── assets/images/{branding,logos,icons,backgrounds,placeholder}/
├── assets/products/kedaisini/{product}/{my|sg}/{hero,thumbnail}.webp
├── assets/heroes/ · assets/thumbnails/
├── integration/worker.js
├── wrangler.jsonc · .assetsignore
├── ASSET_MANIFEST.json
├── CLOUDFLARE_SETUP.md
├── TESTING_CHECKLIST.md
├── PROJECT_DOCUMENTATION.md
└── PROJECT_STATE.md · TODO.md · CHANGELOG.md
```

## Configuration (frontend)
`assets/js/config.js` contains only non-sensitive settings: API base path `/api/fh`, timeouts, page/group sizes, approved domains (`kedaisini.com`, `grabsini.com`, `ordersini.co`), approved image hosts and the existing Worker URL for reference. **No ClickUp token, Access secret or internal tool URL belongs in the public configuration.**

## Security summary
- No token in HTML, JS, CSS, URLs, LocalStorage or logs. The Worker reads `env.CLICKUP_API_TOKEN` only.
- Worker validates the Cloudflare Access JWT signature, issuer, audience and expiry against the team's signing keys, then maps the verified identity to a server-side role allowlist. Missing role configuration denies access by default.
- `/api/fh/private/*`, employee HTML pages and employee-only script assets require a valid verified role.
- The PW custom field is never requested or returned; free text/descriptions/comments are not exposed; only allowlisted fields are normalised.
- Public catalogue returns only explicitly approved RUNNING records and public fields.

## Documentation
- `CLOUDFLARE_SETUP.md` — browser-only backup, Workers Builds Git connection, variables, Access issuer/audience, verification, rollback.
- `TESTING_CHECKLIST.md` — what is implemented, tested, simulated and still requires live verification.
- `PROJECT_DOCUMENTATION.md` — architecture, data flow, field mapping, design system, limitations and future work.
- `PROJECT_STATE.md`, `TODO.md`, `CHANGELOG.md` — continuity files for the next development session.
