# Testing Checklist — PLNT FlipHub 2.0

Legend: **Verified** = run and passed in this workspace; **Implemented** = code complete and reviewed, needs browser/deployment confirmation; **Simulated** = intentionally browser-local demo behaviour; **Future** = not built.

## A. Static integrity & offline operation
- [x] **Verified** 22 physical HTML files exist (public + employee) and all relative CSS/JS/asset links resolve locally.
- [x] **Verified** No React, Next.js, Vue, Angular, PHP, SQL, npm build, local server or terminal command is needed for the static frontend. (The preview sandbox wraps the static files only to host them; `PLNT-FlipHub/` is the direct-open/upload folder.)
- [x] **Verified** Index page has a polished first-visit language screen; opening `index.html` directly with `file://` skips API calls and uses local JS data and local hero images.
- [x] **Verified** All JavaScript files pass `node --check`; no build-time syntax errors.
- [x] **Verified** Local image assets: 28 original `1254×1254` hero posters and 28 generated `640×640` thumbnails under `assets/products/kedaisini/…`, `assets/heroes/`, `assets/thumbnails/`; `ASSET_MANIFEST.json` contains 28 entries with dimensions, source URLs, local paths, status and timestamps.
- [x] **Verified** All 28 supplied product URLs appear exactly in `assets/js/demo-data.js`; 14 products, marketer reference counts (Helmi 3/6, Qi Saidi 4/8, Zul Alif 2/4, Akhmal 5/10), and `losyenpatiherba` milestone are present.

## B. Public catalogue & preview
- [ ] **Implemented** Homepage shows exactly one large product card per row on desktop: live iframe left (~65%) and original hero poster right (~35%); stacks on mobile; no marketer names; 6 per page with Load More.
- [ ] **Implemented** Controlled iframe queue: visible previews load first with concurrency limit 2; off-screen previews wait via IntersectionObserver; timeout/unavailable state offers Retry and Open Website. (Cross-origin content cannot be inspected; no claim is made that every internal lazy image has loaded.)
- [ ] **Implemented** Explore directory search, niche filter, MY/SG availability filter, pagination (18 per page), market-specific Preview buttons and Open Website links.
- [ ] **Implemented** Preview page devices: Phone 390×844, Tablet 768×1024, Desktop 1440×900; Fit/Actual/zoom; fullscreen; reload; copy URL; MY/SG switch; insecure HTTP shows “Verify HTTPS” instead of embedding.
- [ ] **Implemented** Compare page: independent MY/SG iframes, hero poster cards, device selector, independent reload/open/expand links, mobile MY/SG tabs, missing-market state and persisted 7-item manual checklist.
- [ ] **Implemented** About/routing/404 state handling: missing product IDs, unavailable markets, missing hero images and blocked-frames show honest states; no 404 due to missing optional fields.

## C. Language, themes & accessibility
- [ ] **Implemented** English/Bahasa Melayu switcher in header, Settings and first-visit screen; language preference persisted under `fliphub.lang`; language is independent from MY/SG market.
- [x] **Verified** Literal translation-key audit across all JS files (no missing EN/BM literal keys after fixes); ClickUp status names, product names, SKU and URLs intentionally remain untranslated.
- [ ] **Implemented** System/Light/Dark mode and 8 themes (PLNT Botanical, Ocean Blue, Royal Purple, Sunset Amber, Rose Quartz, Midnight Navy, Graphite, Mint Technology); default light palette is Botanical Studio and default dark palette is Botanical Midnight as specified; preferences persisted.
- [ ] **Implemented** No box-shadow usage for layout/decoration (only outline-based phone/tablet frame rings), no pulse animations, `prefers-reduced-motion` rules, contrast-safe status ink colours and visible focus rings.
- [ ] **Implemented** Responsive breakpoints for 1920, 1440, ~1024, ~768, ~430, ~390, ~360; tables scroll inside wrappers; no horizontal overflow expected. Needs final visual pass in browser.

## D. Employee workspace — Demo Mode
- [ ] **Implemented** 10 demo usernames with password `FlipHubDemo2026`; demo sessions stored only in `fliphub.demo.session`; demo login never used in connected mode.
- [x] **Verified** Static logic audit: demo accounts list contains `helmi`, `qisaidi`, `zulalif`, `akhmal`, `hasnul`, `iskandar`, `nadeel`, `farah`, `arisya`, `admin`; password check is demo-only.
- [ ] **Implemented** Dashboard computes all totals from loaded records: imported tasks, website links, Running/Pause/Kill, no-website-link tasks, marketer coverage, website assignee coverage, status breakdown, campaigns by marketer, MY/SG availability, domain distribution, sync activity; no hardcoded totals.
- [ ] **Implemented** Websites directory: search, marketer, status, market, niche, assignee, domain, hero-state filters; Grid/List/Table views; pagination; website team scoping (assigned + unassigned shared queue only).
- [ ] **Implemented** Campaigns: official status read-only in connected mode; demo marketers/admin can simulate RUNNING↔PAUSE↔KILL with a reason; simulated history stored locally; notifications sent locally to website team + admin.
- [ ] **Implemented** Tasks directory: search (name/task ID/SKU), filters (marketer/status/assignee/niche/market/domain/updated), Grid/List/Table, all approved fields, Open in ClickUp only for connected tasks (disabled with tooltip for simulated demo tasks).
- [ ] **Implemented** Task details: overview fields, MY/SG link panels with HTTPS/HTTP indicators, hero poster + hero status, manual hero override, connected candidate extraction, optional R2 cache for admin, QA summary, requests summary, hero market switch.
- [ ] **Implemented** Marketers page + profile: reference marketer groups, counts, 5 hero thumbnails, unresolved/unverified assignees table with no guessing; profile links `marketer-profile.html?id=<key>`.
- [ ] **Implemented** Website team page: personal work queue for website role; team coverage (demo accounts show 0 assigned websites and a clear notice; connected uses verified Website Assignee values); unassigned shared queue; requests queue.
- [x] **Verified (Worker unit test)** Marketer identification uses stable ClickUp user IDs when `MARKETER_USERS_JSON` is configured, otherwise exact username/name matching only; unknown assignees remain `marketer: null`; ambiguous matches are not guessed.
- [x] **Verified (Worker unit test)** Website assignee resolution uses the verified custom field ID; task assignees are kept separate.

## E. QA, requests, messages, notifications
- [ ] **Implemented** QA page with 16 checks in 5 groups, Pass/Fail/Not tested and notes; score = passed ÷ (passed + failed) × 100; NOT TESTED excluded; `Not reviewed` when nothing tested; no automatic pass claim from iframe load.
- [ ] **Implemented** QA save locally, printable `.report-print` sheet, JSON export, simulated “Assign QA review” notification; marketer read-only; website team/admin edit.
- [ ] **Implemented** Requests: list/search/status/category/assignee filters, create modal, detail modal with statuses Open / In Progress / Resolved / Closed, assign to website team, simulated notifications on create/resolve/close; clearly labelled browser-local simulation.
- [ ] **Implemented** Messages: contextual threads by website + recipient, sender/recipient/product/market/timestamp, simulated new-message notification; no online indicators or cross-device claims.
- [ ] **Implemented** Notification centre: category groups (campaign/request/QA/messages/system), All/Unread, category filter, mark one/all read, individual unread badges in sidebar/topbar; observed status changes from connected refresh are session-only and marked “Observed on refresh”.
- [ ] **Implemented** Reports: metrics, CSS bar charts, QA coverage, request summary, sync activity, JSON snapshot export and print; no sales statistics or invented values.
- [ ] **Implemented** Resources page lists the three approved internal tools only for employees; URLs live only in protected `workspace-data.js` and are not loaded by public pages; links open with `noopener noreferrer`.
- [ ] **Implemented** Settings: theme/mode, language, homepage group size, directory page size, account panel (demo switcher in demo; server identity in connected), admin-only Reset Demo Data with confirmation; no token input.

## F. Connected Mode & Worker security
- [x] **Verified (36 automated Worker tests in Node with mocked ClickUp/Access keys)**
  - Health exposes configured booleans only; token never returned.
  - Access JWT signature/issuer/audience/expiry verified; missing JWT → 401; unknown identity → 403; missing role allowlist → 403 `ROLES_NOT_CONFIGURED`; missing Access config → 503 `ACCESS_NOT_CONFIGURED`.
  - Employee HTML page requires verified role; admin page (`integration.html`) denied to marketer; private script `workspace-data.js` requires JWT.
  - `/api/fh/private/tasks` and legacy `/tasks` return pagination metadata (`page`, `last_page`, `next_page`), summary, and normalised allowlisted fields.
  - Marketer match, website assignee field, dropdown label resolution, form states, SKU/cost/variants resolution verified on fixtures.
  - PW field/value and ClickUp token never appear in task responses; raw upstream error text not returned.
  - `/api/fh/schema` resolves and validates the HTML Order Form ID from field definitions; admin-only.
  - Non-GET methods rejected with 405.
  - Public catalogue requires explicit `PUBLIC_APPROVAL_FIELD_ID`; returns only approved RUNNING tasks; excludes SG HTTP link, employees, SKU, cost and PW; no ClickUp calls when publication is disabled.
  - On-demand HTTPS verification upgrades an HTTP link only after HEAD/GET verification through approved redirects.
  - R2 cache returns `501 R2_NOT_CONFIGURED` when no bucket is bound; external network failures return sanitized 502/504.
- [ ] **Implemented** Frontend connected mode: auto-detects via `/api/fh/health`; `CONNECTED` shown only after a real success; `/api/fh/me` supplies server-verified role; demo sessions ignored in connected mode.
- [ ] **Implemented** Progressive task sync: page 0 upward using `last_page`/`next_page`, dedupe by task ID, Cancel button, Retry/partial banners, refresh failure keeps prior data and marks stale, 5-minute auto-refresh only on dashboard/reports while tab visible.
- [ ] **Implemented** Request timeouts (12 s), retries with backoff for 429/5xx, no simultaneous page requests, bounded pages (200 private / 30 public), `RATE_LIMITED` handling.
- [ ] **Implemented** Integration page (admin): connection status, mode, API base, existing Worker URL, last synced, imported tasks, pages, partial/error, Test Connection, Sync Now, verified role/identity, field mapping table, schema-resolved HTML Order Form ID, endpoint list, required non-secret env names. No token field.
- [ ] **Requires live verification** Real Cloudflare Access login, real `EMPLOYEE_ROLES_JSON` mapping, real ClickUp list pagination against all records, cancellation during a live slow response, and R2 cache (if configured). Not performed here because no employee email list, Access session, or secrets were available, and no deployment was made.
- [ ] **Implemented** Removal of temporary diagnostics is documented; the new Worker contains no Basic Auth and does not read `FLIPHUB_TEST_KEY`.
- [ ] **Requires admin action** Delete `FLIPHUB_TEST_KEY` after successful verification.

## G. Hero assets & live websites
- [x] **Verified** Existing 28 original hero poster files were inspected visually on a contact sheet in the previous development phase and are unchanged in content (only re-foldered); thumbnails generated from originals with ImageMagick; manifest hashes recorded.
- [ ] **Implemented** Employee hero asset state filter and badges: Bundled / Manual or candidate / Pending; connected extraction endpoint inspects `<img>`, lazy attributes, `srcset`, `<picture><source>`, CSS background images and `og:image` fallback; no screenshots, no AI-generated posters.
- [ ] **Requires live verification** Candidate extraction against live ClickUp tasks not among the bundled 14; Luxana pages that render hero images only via JavaScript may yield no candidates from static HTML and will honestly show “No hero candidates / manual selection required”.
- [ ] **Implemented** External live previews use native iframes with HTTPS-only approved domains; blocked/hung frames show Retry + Open Website; no attempt is made to bypass X-Frame-Options/CSP; no CSS is injected into external sites.
- [ ] **Requires live verification** Visual confirmation that selected MY/SG pages permit iframe embedding in the company's browsers/network.

## H. Not claimed / Future
- Real-time ClickUp webhooks: **Future**.
- Server-side shared requests/messages/push notifications across computers: **Future**.
- Luxana API integration: **Future**; not connected in this version.
- Hardware device emulation: **not claimed**; Preview uses CSS viewport sizing only.
- Automated visual/functional website testing inside cross-origin iframes: **not claimed**; QA is a genuine manual checklist.
