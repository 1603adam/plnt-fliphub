# Changelog

## 2.6.7 — Urgent requests, instant editing, live ClickUp sync

* Urgent requests without a website assignee come first and are highlighted in the list, table and board, with one count and filter.
* Fields open at once; autosave keeps focus and caret; clearing a date, number or priority is now really saved.
* An open task is read from ClickUp itself and merged field by field; real conflicts show both values.
* Hero recovery runs without anybody's computer once it is configured; the runner dependency error and the lease defects are fixed.
* Details, measurements and limits: `UPGRADE_2.6.7.md`.

## 2.6.6 — Emergency functional correction, workspace usability and hero image recovery

* Tasks workspace rebuilt as a split panel: sticky toolbar, persistent workflow navigation (All active tasks, New, In Planning, Request, Pending Form, Ready, Running, Pause, Killed) with accurate counts and semantic colours, compact rows, board with independently scrolling lanes, and the original table kept as Table view. The long accordion layout was removed.
* Exactly one Killed control (the two duplicated Show killed toggles were deleted); COMPLETE is not a workflow option and its tasks are neither merged into the Killed count nor modified.
* Ranked local search index (name, SKU, MY/SG domain, URL, marketer, assignee, category), debounced ~180 ms, independent of rendered rows, with status-restricted notices, an 'additional matches in Killed' hint and a real Clear filters action.
* Marketer task creation: new operation-scoped `CLICKUP_CREATE_ROLES` (default admin), `assertCreator()` guard, server-enforced self-assignment, `IMPERSONATION_NOT_ALLOWED`, fail-closed on invalid configuration, master switch still disables every write; idempotency unchanged.
* Hero recovery: a JavaScript-rendered or ambiguous page is stored with `browser_required` so the rendered-browser utility picks it up instead of repeating the same static extraction; pages without candidates keep their previous outcome.
* Customer portal: manual Load more removed, the next batch is appended automatically through IntersectionObserver with bounded preloading, search covers the entire catalogue, sorting is Recently added / A–Z / Z–A (Images first removed), heroes are contain-rendered and the placeholder is quiet.
* Version 2.6.6 asset keys everywhere so browsers cannot reuse stale 2.6.5 JavaScript or CSS.

# PLNT FlipHub 2.6.1 — final stabilisation
- **Duplicate tasks:** durable create lifecycle (reserved / executing / completed / rejected / uncertain), content-bound request IDs, name guard, administrator reconciliation with a recovery panel. Fixes the audit case.
- **Editing:** People fields written as `{add, rem}`; multiple website assignees; no false conflicts for checkboxes, dropdowns, dates, line endings.
- **Destinations:** expired, parked and unrelated pages are excluded from publication and restored automatically.
- **Hero:** symptom photos, phone variants, cut-outs, dead sibling hosts and order-form photos handled; queue order by customer impact; 292 of 294 published products have an image on the real websites (local run).
- **Messaging:** concurrent account linking made safe; quieter polling.
- Portfolios, website cards, empty-field wording, system figures, status colours. Details: `UPGRADE_2.6.1.md`.

# PLNT FlipHub 2.6.0 — hero recovery, task editing, exact previews and internal messages
- **Hero queue:** on Workers Free with production-sized data the queue computed a batch of 0 in every run and imported nothing. Each run now serves one queue, and a hero turn always makes progress. Products without any image come first; READY / PAUSE have reserved turns; doubtful live images are reassessed in parallel.
- **Hero selection:** decorative builder slots, problem photos, package posters and expired-domain pages are no longer chosen; Elementor section posters are read from the page stylesheet. Unclear pages go to review. Nine wrong images live on 31 Dec 2026 are covered.
- **Hero coverage** on Overview and Settings → Images, with a reason per missing product.
- **Tasks:** renamed Tasks / Tugasan; View, Edit, Preview and ClickUp actions in every row; `edit=1` links; products added from another ClickUp list are editable; server reason shown to a read-only administrator; buttons also appear after entering through `/`.
- **ClickUp writes:** a request ID is mandatory for creation, an upstream 5xx is treated as uncertain, first writes are create-only in R2, saved and new tasks are readable at once, and saving no longer damages `meta.recent`.
- **Messages (new):** team groups, direct messages, replies, unread badge, task cards, account linking. Polling, not realtime.
- **Preview / Compare:** shared exact viewports (360, 390, 430, 768, 1280), Fit in both directions, true 100%.
- **Portfolios:** every project reachable; recent unknown identities are not labelled former employees.
- **Customer Portal:** one full-width View Website action per card.
- **Release safety:** all pages load `?v=2.6.0` scripts and styles; the Worker starts in the local Workers runtime again. Details: `UPGRADE_2.6.0.md`.

# PLNT FlipHub 2.5.0 — corrective update (in place, version unchanged)
- **Public portal restored:** the last commit had deleted the portal dictionary, `t()`, `esc()`, `catLabel()` and `catClass()` from `portal.js` (`ReferenceError: t is not defined`, nothing rendered). Restored verbatim; regression-tested.
- **Hero pipeline:** stale automatic results can no longer overwrite a manual choice or a newer image (conditional commit); a valid hero is carried across a website URL change with persisted backoff; resumable bulk recovery with a persisted cursor and honest counters; fairness slot for READY/PAUSE on the Free profile; inline-CSS hero detection and footer-banner penalty; same-product cross-market public fallback (`altKey`).
- **Public portal images:** explicit `/i/{pid}` and `/i/{pid}/hero` routes, exponential bounded retry on its own timer (works when the catalogue returns 304), in-place placeholder replacement without duplicates.
- **ClickUp writes:** administrator-only by default and fail-closed on invalid `CLICKUP_WRITE_ROLES`; already-applied changes are not conflicts; atomic create-task reservation, uncertain-outcome recovery (`CREATE_UNCERTAIN`), in-isolate mutex.
- **Employee workspace:** portfolios render again (translation helper was shadowed); image-modal `hasImg` scope fixed; website status filter and its control agree (nine real choices); unsaved-edit guard on in-app navigation; consistent semantic status colours; Settings bulk recovery shows real progress.
- **Tests:** 126 Node tests and a 17-scenario real-Chromium suite (`tests/e2e-251.mjs`). See `UPGRADE_2.5.0_CORRECTIVE.md`.

# PLNT FlipHub 2.5.0 — 31 December 2026 (final stabilisation & functional completion, in-place patch of 2.4.2)
- **Hero stabilisation:** strict binary magic-byte validation (blocks HTML/SVG disguised as `image/*`), multi-candidate download failover (403/404/invalid bytes), `Retry-After` respect on 429, `<base href>` + Elementor `data-settings` + JSON-LD + OG extraction, valid promotional hero acceptance inside hero containers, `orderjom.com` in built-in domains, last-known-good hero preservation on failed refreshes, previous-key byte snapshotting on same-extension overwrites, automatic R2 repair for missing manual-hero objects, Website Team manual hero access, direct HTTPS URL input, remove-override (`POST /api/fh/private/hero/clear-override`), controlled Bulk Recovery (`POST /api/fh/private/hero/recover`), `requestPriority(..., true)` bypass for explicit user retries, 10 real Settings → Images diagnostic counts with search/filters/per-product table, and Customer Portal bounded background thumbnail preloader + one-shot broken-image neutral fallback.
- **ClickUp editing stabilisation:** intentional in-page **Edit Details** mode inside Task Details showing all supported editable fields (including empty ones) and read-only computed fields; full support for `start_date`, `due_date`, `priority`, `tags`, `currency`, `date`, `email`, `phone`, `labels`, `drop_down`, `users`, `number`, `checkbox` (`0`/`false` preserved); per-field conflict resolution (`409 CONFLICT` with Original/ClickUp/Proposed); partial-save inline field errors + retry-failed-fields-only; granular backend role & task-ownership enforcement (`admin`, optional `website_team`, optional `marketer`); persistent R2 create-task idempotency (`state/write-idempotency.json`) across Worker restarts; immediate post-write cache update + MY/SG URL-change hero revalidation; and persistent audit history (`state/activity.json`) recording previous/new values and hero actions.
- **Testing:** `tests/package.json` `test:all` now includes `v250.test.mjs`; 94/94 automated tests pass (80 original + 14 new 2.5.0 behavioural matrix tests).
- **Controlled two-way ClickUp integration:** admin-only `POST /api/fh/private/task/create` and `/task/update`, options discovery endpoint, native fields via `PUT /task`, custom fields via official field endpoints, conflict detection, partial-write 207 reporting, public-impact confirmation, bounded activity log and 30/min rate limit. Writes are disabled unless `CLICKUP_WRITE_ENABLED=1`; future roles via `CLICKUP_WRITE_ROLES` (default admin); optional `CLICKUP_TASK_TYPE_ID`. No deletion/proxy endpoints.
- **Hero recovery:** permanent queue fairness (`tick` alternation + post-verification reserve + persistent `meta.heroCursor`), unconditional repair/reassessment, stronger extraction exclusions/scoring (placeholders, Set Meriah, nav/footer/testimonial/review, main/product-hero, CSS background, lazy srcset, builder slot), safe same-site reuse, and full Settings → Images `heroDiagnostics`.
- **Customer Portal:** Load More batches of 24, genuine “Recently added” top-level PID order (product keys unchanged), category chips, professional image-unavailable state with name/category/action, no Preview for restricted embeds, maintained ETag/304 contract.
- **Task Details:** seven logical sections, filled-field highlighting with false/0 preserved, empty fields collapsed under Show all fields, safe rich text (paragraphs, lists, bold, safe links), long-text expand/collapse, header actions Edit/Preview/Compare only when eligible.
- **Portfolio:** per-person profile views with unique product vs distinct MY/SG URL stats, status splits, category bars, recent projects, searchable/filterable project grid; no invented historical completion dates or sales metrics.
- **Filters:** Websites now offers All websites + real ClickUp statuses with counts and Include Killed; legacy shortcut values remain compatible.
- **Visual system:** 8 distinct preserved theme IDs with light/dark token depth, rich sidebar gradients, neutral reading surfaces, controlled gradients, chart colours and restrained motion.
- **Tests:** original suite 80/80 + new `v250.test.mjs` 6/6 = 86/86; syntax checks pass. Playwright browser suites not run in sandbox; see `UPGRADE_2.5.0.md`.
- **Unchanged:** Worker names, Wrangler configs, R2 bucket, Access team/AUD, 5-minute cron, existing API routes, public product key contract, all existing files/paths.

## 2.6.4 — 2027-01-01
- Added: multi-stage visual hero recovery (`tests/hero-render.mjs`, `tests/hero-recover.mjs`) with URL/IP/domain/DNS security guards, desktop fallback, bounded network image inventory, perceptual dHash+SSIM comparison, exact overlay-hidden composite screenshot fallback, MY↔SG same-product fallback, attachment fallback, and 10-state audit report.
- Fixed: `public-portal/assets/portal.js` clears stale failed-image state when images appear or update and appends cache-busting retry query params without losing filters.
- Fixed: `dashboard.js` preserves exact intended retry payloads & conflict baselines per field, protects unsaved edits on field switch with Save/Discard/Continue editing, guards stale concurrent save responses, prevents picker dismissal on scroll, separates editable URL text from external-link icons, and completes modal Back/Forward/Refresh history (`shell.js`).
- Added: on-demand `GET/POST /api/fh/private/task/comments` (never stored in R2 snapshots, separate from Messages, admin write-gated) and collapsible Activity & Comments panel.
- Added: 60s `taskOptions` cache & `updateTaskDetailCache` fix in `api.js`; AVIF `ispe` dimension reading, `audit_existing` bulk recovery mode, and `screenshotFallbacks`/`processing`/`websiteNotBuilt`/`unresolvedItems` diagnostics in `worker.js` and Settings → Images (`workspace-extra.js`).
- Cleaned: removed 11 verified-unreferenced SVG files and 4 empty directories under `frontend/assets/images/`.

## 2.6.3 — 2027-01-01
- Added: one floating task workspace for every page (Tasks, Websites, Website table, Team, Overview, shared tasks, notifications), with browser Back support and focus return.
- Changed: every supported field is edited in place with the right control; the global Edit Mode button is removed ("Edit all fields" stays as an optional secondary action).
- Added: immediate save for status, people, toggles and dates; Enter to save text, Escape to cancel, Save and Cancel for multiline fields; per-field Saving / Saved / Could not save with Retry and Reload.
- Added: background sync never replaces a field being edited. Conflict detection and the authoritative ClickUp readback are unchanged.
- Added: status, marketer and website-assignee pickers directly in the Tasks table; New Task opens a compact modal and the created task opens in the workspace.
- Fixed: a task that ClickUp has but the snapshot has not collected yet can be edited at once.
- Fixed: a picker is measured and clamped before it is shown; a hidden field pencil can no longer cover the header controls.

## 2.6.2 — 2027-01-01
- Fixed: website assignee filter was empty after entering through `/` (missing `people.js`); options and cards now share one identity source.
- Fixed: the administrator belongs to All Teams, Marketers and Website Team. Direct messages stay private.
- Changed: Preview, Compare and Settings offer Phone, Tablet and Desktop only.
- Added: visible reason and settings when task editing is off; line-by-line permission state; separate messages for an invalid token and a refused write.
- Changed: the hero is the first principal picture of the page. Ratio, size and file name no longer decide. Luxana page IDs are resolved, inline Elementor styles and phone posters are read, entrance animations are not popups, purchase notices are ignored.
- Changed: READY and PAUSE products get every second free hero turn, also before their link is verified.
- Added: browser recovery utility (`tests/hero-recover.mjs`), import through the existing administrator upload route, evidence per image.
- Added: Settings → Images shows each pipeline stage separately.

## 2.4.2 — UX simplification, employee correction & hero recovery (30 Dec 2026)

Same Workers, R2 bucket, Access, secrets and cron as 2.4.1. Nothing in R2 was deleted. Quick QA remains removed.
Full summary, root causes, live audit and Windows CMD deployment steps: `SIMPLIFICATION_2.4.2.md`.

### Employee Identities & Former Employees
- **Current Website Team:** `Hasnul`, `Adam Iskandar`, `Nadeel`, `Farah`, `Arisha` (`Iskandar` → `Adam Iskandar`, `Arisya` / `ARISHA ZULFAH BINTI ABDUL RAZAK` → `Arisha`).
- **Legacy migration:** stored `config/people.json` aliases and `KNOWN_WEBSITE_TEAM` env strings migrate safely without creating duplicate cards or double-counting merged tasks.
- **Former Employees:** historical assignees outside current teams are grouped under a collapsed-by-default **Former Employees** section on Team while keeping all historical tasks and RUNNING websites intact (reclassifiable in Settings → Team Mapping).

### Simplified Navigation & Workspaces
- **Sidebar:** Overview, Websites, Compare, ClickUp Tasks, Team, Settings, and direct external Customer Portal link (`https://plnt-fliphub-public.1603adam.workers.dev/`). Desktop collapsible sidebar added.
- **Consolidated pages:** Website Links merged into Websites Table View (with MY/SG URLs, copy, and export); Asset Library moved into contextual Product Image Details modal on Websites / Details + Settings → Images; Domains, Integration & Resources moved into Settings tabs. Legacy URLs preserve Access protection and route cleanly.
- **Overview:** compact header with global search and 4 clickable summary cards (Running Products, Total Built Products, Products In Development, Website Team), recent updates/launches, and marketer/team portfolios.
- **Websites & Compare:** `+ Compare` selection directly on cards with floating comparison bar, easy 2–3 panel Compare Studio, and neutral missing-image placeholders (no endless `"Image being prepared"`).

### Hero Extraction, Public Cache & Tests
- Fixed header `<form>` boundary bug and `<img src="...">` WordPress boilerplate placeholder bug in `extractHeroCandidates()`; added `fetchpriority="high"`, extra lazy/bg attributes, Luxana product-image fallback, and `POST /api/fh/private/hero/restore`.
- **Public Worker:** strict generation compatibility (legacy+legacy OK, versioned+legacy rejected, incomplete writes fall back to `public/committed.json`), SHA-256 ETag over full visible state including image availability, and deferred Free-plan name refresh retry.
- **Tests:** `tests/v242.test.mjs` added; `npm run test:all` passes **80 / 80**; live audit across 205 missing-image production products resolved **202 / 205 (98.5%) HERO-OK**; 20 / 20 markets across 11 named live products verified **HERO-OK**.

## 2.4.1 — completion and reliability (30 Dec 2026)

Same Workers, bucket, Access and cron as 2.4.0. Nothing in R2 was deleted. Details, tests and Windows CMD steps: `COMPLETION_2.4.1.md`.

- Public catalogue names and categories refresh when the admin view changes, not only when a name is missing. Publication is triggered by that view version, so a rename is published even if the RUNNING count does not change.
- `public/catalogue.json` and `public/images.json` share a generation. The public Worker serves an image only when the product is still published and the generations match.
- Website comparison no longer strips `www` or lowercases the path. It ignores hostname case and a trailing slash, keeps the query, and treats `http`/`https` of the same page as one website. Verification grouping and hero validity use the same rule.
- Hero jobs written before logic version 2, and not already a stored image, are retried once with the current extractor. Successful and administrator-chosen images are not reset.
- Public and Compare previews no longer treat an iframe `load` event as proof the page rendered. A known embedding block never loads the frame.
- Website Directory and gallery: 5 cards from 1280 px, 6 from 1680 px.
- Quick QA stays removed. Tests that still expected it were updated.

Tests run here: `v241` 4/4, `v233` 7/7, `v232` 7/7, `worker.test` 21/21. Chromium suites were updated but not executed (Playwright is not installed). Production R2 coverage is not claimed.

## 2.4.0 — production stabilisation: hero images, Quick QA removal, customer portal (30 Dec 2026)

Same folders, Worker names, R2 bucket, Access, secrets and cron as 2.3.3. Nothing in R2 was deleted. Full report,
evidence, tests and Windows deployment steps: `STABILISATION_2.4.0.md`.

### Root causes fixed
- **Hero images waited for HTTPS verification.** `heroPhase` skipped every link without a verified HTTPS record, so
  never-checked links were never imaged. Extraction now uses the verified URL or the HTTPS candidate of an approved-domain link.
- **`http://` image URLs on approved hosts were rejected** (WordPress markup). Baja Yaramila Subur (MY, SG) and Acai Berry
  Beauty (SG) had zero candidates. They are now fetched over HTTPS (approved hosts only).
- **Raw URL comparisons** for stored heroes (trailing slash, `www.`, case) could hide a valid image. Now compared by website.
- **Customer Portal MY/SG chips had no click handler**, so SG kept the MY website (Buttercream Latte 1KG). Fixed; a stale
  preview timer can no longer show a false message.

### Quick QA removed
- Worker: API route, handler and key helpers removed. `/qa.html` and `/qa` redirect (302) to `/websites.html`.
- Frontend: module, navigation, route, page registry, buttons on cards / task menu / preview, API calls, helper, CSS,
  translations and script tags removed. `qa.html` is now a redirect page. Login text no longer mentions QA.

### Customer Portal
- Five product cards per row from 1280 px, six from 1600 px; Bahasa Melayu category names where translated.

### Tests
- Real landing pages (live sites, production extraction code): 12 of 12 markets HERO-OK for 7 published products
  (`tests/real-landing-pages.mjs`). Before the fix, Baja and Acai had zero candidates.
- Syntax of all changed JavaScript; runtime load of all 13 employee scripts; translation completeness; worker redirect
  and removed-endpoint routing. Legacy Node/Chromium suites not run (see `STABILISATION_2.4.0.md` section 6).

### Not yet verified / not done
- Stored hero counts and public image counts after production runs; Free-plan backlog drain rate; rendered-page extraction;
  ClickUp sync audit changes; requested Directory / Compare / Team / Asset Library simplifications.

## 2.3.3 — production bug fix and asset recovery (30 Dec 2026)

Targeted stabilisation based on the production observations (929 tasks, 1,638 links, 192 verified, 542 pending,
871 not checked, 21 failed, 160 stored heroes, 90 published). Same folders, pages, Workers, bindings, secrets and R2
data as 2.3.2. ClickUp stays GET-only. Nothing in R2 is deleted or reset.

### Root causes found in the code
1. **HTTPS queue starved on Workers Free.** Each run reserved ~1.9 ms of the 5 ms CPU budget for a hero import even
   after the hero step had already run, on top of fixed costs (work-list scan, index parse/commit). With ~900 tasks the
   verification batch computed to 0–3 links per run, and runs with ClickUp changes had no queue budget at all.
2. **The public catalogue is limited by verification, not by a cap.** A RUNNING product is published only when at least
   one market has a verified HTTPS link on an approved domain. With 192 verified links, ~90 products qualified.
3. **2.3.2 public projection parsed the whole admin view on every eligible run** with a CPU estimate ~30× too low —
   a risk of exceeding the Free CPU limit, which also prevents the end-of-run state from being saved.
4. **Retry records were shown as "pending"** (verificationView), hiding temporary failures inside the pending count;
   the Integration page did not show retry / domain categories, so categories did not add up to the link total.
5. **"This link uses HTTP"** was shown for HTTPS links waiting for their first check (since 2.3.1 every HTTPS link is
   verified).
6. **Team page put unknown people in Marketers** (2.3.2 gave every non-website-team person the marketer role), so
   "Adam Iskandar" / "ARISHA …" (Website Assignee field) appeared as marketers.
7. **Weekly hero re-checks replaced stored images with any automatic choice**, including low-confidence ones, and the
   2.3.2 download fallback could store a different image from the same page.

### Fixes
- Verification queue: no hero reserve once heroes ran or have no work; verification-first on 2 of 3 Free runs while
  RUNNING links wait; identical URLs verified once (MY = SG, duplicated sites) and fresh results reused; anti-starvation
  slot; per-run diagnostics (`verifyStop`, `verifyLimit`, ok/fail/reused, backlog, RUNNING backlog); throughput sampled
  also when work is waiting. Never switches to the Paid profile.
- 525 / 526 / 530 / 52x / 50x kept as distinct reasons with categories (TLS, certificate, DNS, timeout, unavailable,
  refused, not found, redirect, not HTML); `retry` is its own state; bounded backoff unchanged (1 h → 6 h → 24 h, then
  daily recheck).
- Hero identification: placement (first screen, before order/pricing/testimonial/footer), enclosing section
  (hero/banner vs. testimonial/payment/certification/pricing), aspect ratio, plus existing slot/filename/alt/lazy/
  srcset/background/JSON-LD signals. Every choice has a confidence (builder hero slot 0.95 … Open Graph only 0.4).
  Low-confidence pages go to review instead of being guessed.
- Hero reassessment: confidence, method, assessment date, suspect flag, shared-from and previous key stored per image.
  Images from weaker rules are reassessed in a rotating, batch-limited order (RUNNING first); an image is replaced only
  by a candidate with confidence ≥ 0.8 that beats the stored one; the previous file stays in R2; administrator choices
  are never replaced. MY and SG with the same source share one stored file.
- Priority: RUNNING without hero → RUNNING low-confidence → READY → PAUSE → periodic reassessment.
- Public feed: one `publicationDecision()` used by the feed and the diagnostics; a small names file
  (`state/public-names.json`) replaces parsing the admin view each run; status/link/domain changes publish at once,
  verification/hero progress at most every 10 minutes on Free; publication still requires `PUBLIC_AUTO_PUBLISH=1`.
- Integration: verification categories with a reconciliation line, queue diagnostics (eligible, never checked, due,
  retry, by status, last run, stop reason, oldest waiting, throughput, ETA), public catalogue diagnostics (unique
  RUNNING, with MY/SG, with a verified market, published, excluded, with/without hero, reason for every excluded
  RUNNING product). Private only.
- Asset Library: eligible assets by default; filters for available, missing, low confidence, awaiting verification,
  recovering, review, failed, not applicable; product coverage and market coverage shown separately; separate Reason
  and Next retry columns; Confirm / Replace / Retry actions (`POST /api/fh/private/hero/confirm`).
- Team: Marketers (native assignees), Website Production (Website Assignee field; five known members always shown),
  Other discovered assignees (never labelled former employees); administrator identity mapping by ClickUp user ID with
  suggestions (never automatic); portfolio metrics separate tasks, built products, running, MY links, SG links, total
  market links and unique websites.
- Preview: accurate pending / retry / domain texts, genuine hero + "Preview unavailable" + Open website for
  X-Frame-Options/CSP, no success claim from a cross-origin load event unless embedding was confirmed, stale handlers
  ignored when switching product or market (preview and Compare).
- Public portal: 1680 px container (6 cards/row at 1920 px, 5 at 1440 px, 3 on tablets, 2 on phones), equal card
  heights, images-first sort with A–Z option, category counts, neutral "Image coming soon" card.
- Translations: missing keys fixed (`admin.queuesOnly`, `admin.cause`, `hero.heroShort`, `marketer.other`) and an
  automated completeness test for every literal key in EN and BM.

### Tests (mock data — not production verification)
- New `tests/v233.test.mjs` (7) and `tests/e2e-233.mjs` (17 Chromium checks). Totals: Node 70/70; browser 76/76,
  42/42, 17/17. Details: `tests/RESULTS-2.3.3.md`.

## 2.3.2 — completion and stabilisation release (29 Dec 2026)

Same folders, file names, pages, private Worker name, Access policy, R2 bucket and secrets as 2.3.1. ClickUp stays GET-only.

### Hero Asset Recovery (completed)
- Import pipeline: Luxana page data first, static HTML fallback; candidates from `img` (`src`, `srcset`, `data-src`,
  `data-lazy-src`, `data-orig-file`…), `picture > source`, CSS `background-image`, Open Graph and JSON-LD product images;
  relative URLs resolved; only approved image origins; offer posters (SET TRIAL / COMBO / JIMAT, `pakej-*`), logos,
  icons, badges, testimonials, tracking pixels and icon-sized images rejected; WebP/JPEG/PNG/AVIF stored unchanged.
- Multi-method recovery: if the chosen candidate fails to download or validate, the next best candidates are tried in
  the same run before the record is marked failing. A failed attempt never removes a previously stored genuine image.
- Fair reconciliation: a rotating cursor (`state/priority.json` → `reconcileCursor`) checks every stored asset in R2 a
  few per run (4 on Free, 12 on Paid); missing objects are requeued and re-imported automatically.
- Backoff: pending/retry (30 min → 6 h → 24 h), `unavailable` rechecked every 3 days (`HERO_UNAVAILABLE_RECHECK_DAYS`),
  `review` re-analysed every 14 days (`HERO_REVIEW_RECHECK_DAYS`) while its candidates stay available to the
  administrator. Stale `importing` claims expire after 10 minutes.
- Administrator tools: Asset Library "Choose image" (candidates now come from the Luxana page data instead of the
  empty shell), original-image upload (`POST /api/fh/private/hero/upload`, validated bytes, 8 MB max), per-asset Retry
  (`POST /api/fh/private/hero/retry-one`), download of the stored original (`?download=1`).
- Alternate-market fallback on cards and in the public feed: the product's own other-market image, clearly labelled.

### Website status handling
- One normaliser for every real ClickUp status. REQUEST, PLANNING, **IN PLANNING**, **PENDING FORM** (and TO DO/DRAFT)
  are "under development": not in the default Websites directory, Compare, public catalogue, HTTPS verification or
  hero extraction; still listed under ClickUp Tasks and the Under Development view. KILL hidden by default (Show Killed
  Websites), never compared or published, assets preserved.

### Public Customer Portal (new, separate deployment)
- `integration/public-worker.js` + `wrangler.public.jsonc` + `public-portal/` (index, preview, CSS, JS). No Cloudflare
  Access on this host; it has no ClickUp token and no employee role list; it reads only `public/catalogue.json`,
  `public/images.json` and the published hero objects from the shared R2 bucket (read-only use).
- Automatic publication policy (private Worker): `PUBLIC_AUTO_PUBLISH=1` must be set explicitly by the administrator.
  Published = status RUNNING **now** (from the latest data commit, never a lagging role view), approved domain,
  verified HTTPS URL, product name. PAUSE/KILL/READY/REQUEST/PLANNING/IN PLANNING/PENDING FORM/COMPLETE are removed on
  the next sync. Public fields only: name, category, approved website URLs, market availability, genuine hero flag.
- Portal: search, category chips, market selector, EN/BM, three themes, automatic refresh (ETag poll every 60 s and
  on tab focus — removed products disappear without a reload), device preview with an honest overlay (genuine hero +
  Open website) when a website refuses embedding.

### Websites, Compare, Quick QA, Dashboard, Asset Library, Team
- Websites: product Grid by default, Visual and Table views, Show Killed Websites toggle, Under Development view,
  More menu fixed (pager selector no longer matches `<body data-page>`), minimal-move row reconciliation keeps live
  iframes during background updates.
- Compare Studio: compact toolbar (searchable picker, device, tabs on mobile, reload, fullscreen, open MY/SG), two
  equal panels, Details disclosure; eligibility unchanged (RUNNING/READY, both markets verified and distinct).
- Quick QA: six checks (open, hero, mobile, product/pricing, order form, MY/SG details), Pass/Fail/N/A, visual checks
  disabled when the website is unavailable, saved to private R2 (`state/qa/<taskId>-<MARKET>.json`), reopened after
  navigation/refresh, text report export. Inspection only — no real order.
- Dashboard: five areas (overview, statuses, marketer portfolios, website team workload, attention) with clickable
  statistics from the complete snapshot.
- Asset Library: eligible products/assets, available, missing, awaiting recovery, failed, review, coverage bar with an
  eligibility-based denominator (KILL and unbuilt excluded), filters (domain, product, market, marketer, state, health).
- Team: known marketers (Helmi, Qi Saidi, Zul Alif, Akhmal) and website team (Hasnul, Iskandar, Nadeel, Farah, Arisya)
  always listed; other discovered assignees labelled; portfolio with real hero thumbnails.

### Fixes found by the new browser tests
- Integration and Asset Library pages failed to mount (`render` missing after the 2.3.2 rewrite) — restored.
- Directory click handler: `[data-page]` matched `<body data-page>`, producing `page=NaN` URLs and swallowing the More
  menu click — now `.pg-btn[data-page]` only, More handled first.
- A requested retry on a record that already had an image could drop the image on a temporary source failure — the
  stored image is now always preserved.

### Tests
- New: `tests/v232.test.mjs` (7 Worker tests: opt-in publication, automatic RUNNING publication and PAUSE/KILL removal,
  fresh-snapshot decisions, public Worker boundaries and images, repair fairness, backoff/review, QA save/read) and
  `tests/e2e-232.mjs` (42 real-Chromium checks). Existing suites kept; `tests/e2e.mjs` line for the PAUSE/SG filter now
  checks status pills in the results container (Grid is the default layout).
- Results: see `tests/RESULTS-2.3.2.md`.

### Removed from the package
- Sandbox-only Next.js / React / PostgreSQL / Drizzle template files (never part of the deployed application).

## 2.3.1 — working release

- HTTPS verification: HTTPS links are verified like HTTP links; the scheme is no longer treated as proof of health; a known failed record is never overridden.
- Marketer filter: row clicks no longer change the global market filter (narrow selectors); saved filters are versioned so stale 2.3.0 preferences are ignored.
- Website visibility: one shared policy (`frontend/assets/js/eligibility.js`). KILL and REQUEST/PLANNING are hidden by default in Websites, gallery and Website Links; explicit Archived and Under Development views.
- Compare: shared eligibility (RUNNING/READY, both markets verified and embeddable, distinct URLs); dropdown and selection revalidate on background updates.
- Quick QA picker uses the same eligibility rules.
- Gallery no longer forces the MY market.
- Hero cards show status-aware placeholders instead of "Pending import" wording.
- Tests: `tests/v231.test.mjs` (14 new). Stale expectations in three existing test files were corrected to the documented behaviour (listed in tests/RESULTS-2.3.1.md).


## PLNT FlipHub 2.3.0 — Complete import, any-domain websites, domain management, HTTPS causes, directories

Builds on 2.2.1 in place: same folders, file names, pages, URLs, Worker `plnt-fliphub-api`, Access policy, R2 bucket,
secrets, `wrangler.jsonc` settings (comments only) and GitHub/Workers Builds deployment. ClickUp stays read-only (GET).
No framework, SQL, local server or paid service was added. Everything below was tested against mocks only
(see `tests/RESULTS-2.3.md`); nothing has been verified on the live deployment yet.

### Root causes found and fixed
- **Only ~99 of ~881 tasks imported.** Without `include_timl=true`, ClickUp's list endpoint returns only tasks whose
  *home* list is 901815189131; tasks added to the list from other lists are left out. Your fix (`include_timl`) is kept.
  The mock ClickUp never modelled this, so the tests could not catch it; it now does (98 home-list tasks of 881).
  The admin overview reports total tasks and home-list tasks separately so a regression is visible at once.
- **Websites on other domains were silently dropped.** `normalizeTask` passed MY/SG links through the approved-domain
  filter, so any link outside kedaisini.com / grabsini.com / ordersini.co was discarded at import. Links on any
  domain are now kept (credentials stripped, http/https only, bare hosts normalised); values that are not links are
  flagged `invalid` instead of disappearing. Unapproved domains are listed but **never fetched**.
- **"HTTPS unavailable · HTTP 525 · Checked 4 d ago".** 525/526 were recorded as generic failures; after 3 attempts a
  record became `failed` and was rechecked only every 7 days. Now: 525 → `ORIGIN_TLS_HANDSHAKE`, 526 →
  `ORIGIN_CERT_INVALID`, 520–524 → `ORIGIN_ERROR_<n>`, 403/429 → `AUTOMATION_REFUSED_<n>`, 404/410 →
  `PAGE_NOT_FOUND_<n>`, DNS/timeout/TLS kept separately. Failed records are rechecked on a schedule
  (`VERIFY_FAILED_RECHECK_HOURS`, default 24) and the next check time is shown. Certificate validation is never bypassed.
- **Indefinite "HTTPS check pending".** Verification now orders by priority (records being viewed → recently updated
  RUNNING → RUNNING → READY → PAUSE → others; never-checked before re-checks); records waiting on an unapproved
  domain say so (`domain_pending`) instead of "pending".
- **Hero "unavailable" was permanent** (never rechecked). It is now rechecked every 3 days; a new `retry` state shows
  scheduled retries with the next attempt time.
- **A replaced hero image deleted the old one first.** Nothing is deleted any more; the new image is written and
  validated (format, size, dimensions, content hash) before the index points to it.
- **Admin overview ignored the change journal** (raw `data.json`), so recent edits were missing from its counts.

### New
- **Domain registry and management** (`domains.html`, admin): registered domains computed with the Public Suffix
  List (`integration/psl.js`, 10,637 rules, version 2026-12-23; e.g. `shop.example.com.my` → `example.com.my`,
  each `*.vercel.app` project is its own domain). Per domain: links, MY, SG, running/paused/killed, first/last found,
  HTTPS summary, approval. Approved / Pending review / Blocked are stored in R2 (`config/domains.json`) and take effect
  without a redeploy. Only registered domains can be approved; IPs, internal names and public suffixes are refused.
  Approval never publishes anything publicly.
- **Website Links directory** (`links.html`, all employees, role-filtered): one row per MY/SG link on any domain;
  search, market/status/website-status/approval/domain filters, sorting, pagination, CSV/JSON/print export with safe
  columns only (no SKU, cost, remarks, credentials).
- **Customer View** (`customer-view.html`, authenticated): RUNNING products with a verified HTTPS website, category
  filter, MY/SG switch, customer-safe fields only. The public catalogue rules are unchanged.
- **Employee directory** (Team page, admin): known marketers (Helmi, Qi Saidi, Zul Alif, Akhmal) and Website Team
  (Hasnul, Iskandar, Nadeel, Farah, Arisya; `KNOWN_WEBSITE_TEAM`) always listed, even with zero tasks; other assignees
  found in ClickUp listed as **unconfirmed** (nobody is marked as a former employee automatically); matched by ClickUp
  user ID; optional admin display names and groups (`config/people.json`). No login accounts are created.
- **Notifications** (Dashboard, admin): status, assignee, marketer and link changes, new website tasks, new domains,
  HTTPS lost/restored, hero needs attention. Not generated for the first import; deduplicated; read state per user;
  monitoring start date shown.
- **Embedding detection:** the verifier records X-Frame-Options / CSP `frame-ancestors`. Sites that refuse framing get a
  compact fallback (stored hero image, domain, Open Website) instead of a blank iframe. No proxy, no header removal.
- **R2 layout for new images:** `products/<domain>/<subdomain>/<market>/hero.<ext>` (+ `thumbnail.webp` with an Images
  binding). Existing `heroes/…` objects keep working and are not moved or deleted. A missing object reported by the image
  endpoint is queued for repair and re-imported.
- **Measured throughput** (`state/throughput.json`): remaining-time estimates appear only after enough samples.
- Record fields added: due date, home list, Shopee link (https `shopee.*` only), content brief (link or text).

### Changed files
`integration/worker.js`, `integration/psl.js` (new), `frontend/assets/js/{api,config,i18n,preview,shell}.js`,
`frontend/assets/js/insights.js` (new), `frontend/assets/css/components.css`, all employee HTML pages (one script tag),
new pages `frontend/{links,customer-view,domains}.html`, docs, `tests/` (mocks, new `v23.test.mjs`, updated assertions).

### Not done in this release (honest list)
- QA checklist simplification (§18), optional ClickUp comments (§17), a third "Grid" layout in the Websites directory
  (the homepage gallery is the grid view), hero confidence scores per candidate (§9; the existing review flow and rules
  remain), dashboard charts with click-through beyond the existing metrics.
- Nothing was deployed. Live ClickUp counts, live HTTPS/hero statistics and Free-plan CPU on Cloudflare are unverified.

## PLNT FlipHub 2.2.1 — Sync recovery fix, Workers Free profile, real hero discovery

Targeted audit and bug-fix release on top of 2.2. No rebuild, no interface redesign. Worker name, URL, R2 bucket,
Access policy, secrets, marketer mapping, private endpoints and `wrangler.jsonc` settings are unchanged (comments only).

### Fixed: automatic recovery after a ClickUp outage (the failing test)
- **Root cause (real bug, not only a test race).** While ClickUp was down, the "stale" version request started a
  request-triggered background run (`waitUntil`). When the scheduled run fired while that run was still in flight,
  `runTick()` returned the in-flight run instead of running, so **the scheduled run was silently swallowed**
  (in another isolate the R2 lock made it skip with `LOCKED`). The in-flight run had started under failing conditions,
  so `consecutiveFailures` stayed at 1. Reproduced deterministically: the delivered 2.2.0 Worker failed to recover in
  10 of 12 forced interleavings; 2.2.1 recovered in 12 of 12 (both profiles). See `tests/RESULTS-2.2.1.md`.
- **Fix.** `scheduled()` now uses `runScheduledTick()`: it waits for an in-flight run in the same isolate, waits (no
  CPU) for another isolate's R2 lease to clear, and then always performs **its own** run.
- A due full reconciliation is now always preceded by the cheap incremental pass, so data becomes current (and the
  failure state clears) even when a run's budget only allows part of the reconciliation.
- A run in which every ClickUp request succeeds clears the failure state; "Last successful sync" moves only when the
  data is actually current.
- The original test is unchanged (still asserts 0 failures after recovery) and passed 25/25 repeated runs; a new
  regression test forces the in-flight interleaving.

### New: Workers Free operating profile (default)
Official limits checked on developers.cloudflare.com (page updated 17 Dec 2026): Workers Free = **10 ms CPU per
invocation** (HTTP and Cron), **50 external subrequests**, **1,000 calls to Cloudflare services (R2)** per invocation.
- `FLIPHUB_PLAN` (dashboard variable, default `free`; set `paid` on Workers Paid for larger batches).
- Every scheduled run works against an estimated-CPU budget (default 5 ms, calibrated against per-run V8 profiles of
  the real Worker) plus caps on external requests (40) and R2 calls (800), and saves progress in R2 after every step.
- **Small resumable steps:** one ClickUp page per run; snapshot assembly split into merge → diff → write runs;
  role views split into admin view → other roles; HTTPS checks and hero imports in small batches; queues take turns.
- **Order:** ClickUp synchronization first, then views of changed data, then HTTPS verification / hero import.
- **Change journal:** a ClickUp edit now writes only the affected detail shards + `snapshot/delta.json` +
  `snapshot/changes.json` (no full dataset rewrite); the journal is compacted after 150 tasks or at reconciliation.
  Journal + compaction produce exactly the same dataset version as a full reconciliation (tested).
- **Compact server-side state:** HTTPS/hero indexes stored compactly (schema 3, upgraded automatically from 2.2);
  role views no longer embed HTTPS/hero states (they are merged when served, cached per version), so queue progress
  never forces view rebuilds; queues read a compact `state/links.json` instead of the dataset.
- **No duplicate work:** re-seen tasks in the incremental overlap window are recognised from `meta.recent` without
  loading the dataset; request-triggered fallback runs only synchronize on Free; one run at a time (isolate + R2 lease).
- Full reconciliation every 6 h on Free (30 min on Paid).
- **Measured, not guaranteed:** see "Limitations" below and `tests/RESULTS-2.2.1.md`.

### Fixed: HTTPS verification and hero images on the real PLNT landing pages
- **Root cause.** PLNT landing pages on kedaisini.com / grabsini.com / ordersini.co are Luxana order forms: the HTML
  the server sends is an empty application shell (`<title>Luxana</title>`, no images). The landing page HTML built in
  BCL is loaded by the browser from Luxana's public page data
  (`https://form.luxana.app/api/order-forms/slug/<host>`, field `data.html_preset_content`). 2.1/2.2 searched the
  empty shell, found nothing, and cards stayed on Pending/Loading or ended Unavailable. On realistic pages the
  delivered 2.2.0 imported 19 heroes (static pages only) and left 457 at `NO_CANDIDATES`; 2.2.1 imports 653, all
  of them the correct hero.
- Hero discovery now reads Luxana page data first (approved host `form.luxana.app`, GET only, only the HTML field is
  used), falling back to the page's own HTML for non-Luxana pages.
- Builder image slots are recognised (`data-lmnraw` decoded): the **`hero.*` slot** is the product hero poster.
  Popup/toast images (`pakej-*`, `alert-set-*`, `.tsm-al-*`), logos, icons, badges, payment/courier marks, tracking
  pixels, testimonials and decorative images are excluded. Also handled: `src`, `data-src`, `data-lazy-src`,
  `data-orig-file`/`data-large-file` (WordPress originals), `srcset`/`data-srcset` (largest), `<picture><source>`,
  CSS backgrounds and Open Graph.
- **Verified on the four live pages** (toothachespray, kerepekngaku, purehairtonic, kunyitgummies .kedaisini.com,
  20 Dec 2026, using the exact extraction code of this Worker): HTTP links redirect to working HTTPS pages; the
  pages allow embedding; on every page the `hero.*` slot was chosen (1254×1254 WebP originals on `cdn.luxana.app`)
  with 5–8 popup images correctly skipped.
- Images are stored unchanged (original quality) in the existing private R2 bucket and served only through the
  authorized image endpoint with the real MIME type.

### Administrator diagnostics
- Asset Library: new **Image diagnostics** table — product, market, state, precise reason (e.g. "no Luxana page data
  for this domain", "landing page returned HTTP 404", "several possible hero images", "the landing page has no
  images"), where it searched (Luxana page data / page HTML), skipped popup images, attempts, next retry, links.
- Integration page shows the operating profile, CPU budget, and each run's estimated CPU and R2 calls.
- Admin task detail shows the hero slot, source URL and markup source; review candidates stored per item.
- EN/BM texts added for every new state and reason (432 keys each).

### Tests (local; mocked ClickUp, R2, Access and websites)
- Mocks rebuilt on the real page structure (empty Luxana shell + page-data API, URL-encoded slots, popup images
  first, WordPress-style static pages). Fixture with the observed live markup and real hero file names.
- New `tests/free-plan.test.mjs` (9 tests), `tests/measure-cpu.mjs` (per-run V8 profile of Worker CPU), browser
  suite now runs under both profiles and checks the acceptance criteria.

### Limitations (read before choosing a plan)
- **Workers Free compatibility is designed and measured locally, not verified on Cloudflare.** Median Worker CPU per
  run 3.2 ms, p95 5.8 ms (881 tasks). A few **one-time** runs reach 9–13 ms in the local profile (first snapshot
  write after deployment, first admin-view build, first hero import in a fresh process). Cloudflare may stop a run
  that exceeds 10 ms; progress is saved per step and the next run retries, but a step that always exceeds the limit
  would not complete. **If the Integration page shows the first snapshot not completing, use Workers Paid** (set
  `FLIPHUB_PLAN=paid`). Workers Paid removes these limits for this workload.
- On Free the first complete snapshot takes ~12 scheduled runs (~1 hour with the 5-minute cron); the first HTTPS/hero
  backlog for ~900 products takes days (RUNNING/READY first). Paid processes it within hours.
- Luxana's page-data endpoint is not a documented public API; if Luxana changes it, hero import falls back to the
  page HTML and the Asset Library shows the reason.

## PLNT FlipHub 2.2 — Shared snapshot, automatic sync, practical daily use

### Performance and synchronization
- **Shared server-side snapshot in the existing private R2 bucket (`FLIPHUB_ASSETS`).** Employee pages no longer page through ClickUp. Pages read one role-filtered view (`/api/fh/private/snapshot`); task details read one record (`/api/fh/private/task`). Measured locally: page loads went from ~5.7–6.9 s and 9–11 ClickUp calls to ~0.2–0.3 s and **0** ClickUp calls (see `tests/RESULTS-2.2.md`).
- **Cloudflare Cron Trigger (`*/5 * * * *`) + `scheduled()` handler.** Incremental sync (`date_updated_gt`) every 5 minutes, full reconciliation every 30 minutes (detects archived/deleted tasks). Runs with every browser closed.
- **Safety:** a complete page sequence (final page confirmed by `last_page`) is required before the snapshot is replaced; failed/incomplete runs keep the last complete snapshot, retry with backoff and resume from staged pages; a sudden drop of more than 50% needs a second full sync to confirm. Runs are deduplicated in-isolate and across isolates with an etag-guarded R2 lock.
- **Version polling:** the browser checks a tiny version endpoint every ~45 s while visible and downloads data only when it changed; changed rows update in place (live previews are not reloaded).
- **Request fallback:** if the cron has not run for 2 intervals, the next request starts one controlled background run.

### Marketer assignment fix
- Native ClickUp **assignees = marketers**, matched by verified user ID: Helmi 294686500, Qi Saidi 101408963, Zul Alif 113557103, Akhmal 113526868. Display suffixes such as "| Digital Marketer" no longer cause "Unassigned". Multiple marketers are all shown. Unknown assignees are labelled **unmapped assignee** and never attributed to someone else. Administrator mappings in `config/marketer-users.json` are preserved and merged; an ID that belongs to another verified marketer is ignored and reported.
- **Website Assignee** custom field stays separate (website production). Role authorization for marketers uses confirmed IDs only.

### Website verification and hero images (automatic background queues)
- **HTTPS verification** for HTTP links on kedaisini.com, grabsini.com, ordersini.co: bounded HEAD/GET, redirect chain must stay on approved hosts, results stored in R2 (`verification/{taskId}/{MY|SG}.json` + `state/verification-index.json`) with original URL, verified URL, status, HTTP status, response time, timestamp and failure reason. Reused until the URL changes or 7 days pass; retries with backoff; KILL websites are skipped. ClickUp URLs are never modified.
- **Hero image import**: the landing page is inspected, a clearly dominant genuine image is downloaded from approved hosts and stored as `heroes/{taskId}/{MY|SG}/original.{ext}` (real format kept); thumbnails are generated only if the Images binding exists, otherwise the original is used and labelled. Ambiguous pages retry and then go to **Review required**; unchanged images are never downloaded again; 2.1 objects are reused.
- Clear states: Image available, Pending import, Importing, Review required, Image unavailable, Not applicable. No permanent "Loading hero image".

### Interface
- One shared employee shell with History API routing between the existing physical pages (URLs unchanged), keep-alive pages (Dashboard ⇄ Websites is instant and does not reload previews), Back/Forward, direct links and refresh restore filters.
- **Homepage for employees** = internal Website Gallery (RUNNING by default, search, MY/SG, marketer filter, real heroes, previews, Dashboard button). Public catalogue unchanged and still gated by `PUBLIC_APPROVAL_FIELD_ID`; no Retry button when it is not configured.
- **Compact View is the default directory** (one product per row: thumbnail, name, SKU, ClickUp status colour, marketer, website assignee, MY/SG, updated, Preview + overflow menu). Optional Visual View: one showcase per row with hero, square live preview, MY/SG switch, Full Preview. Lazy, concurrency-limited, sandboxed iframes.
- Horizontal filter bar (Search, Marketer, Status, Market) + Advanced panel (Website Assignee, Niche, Domain, Availability, Health).
- Task details show all approved fields incl. Product Cost as text, Remarks with line breaks, TikTok, HTML/Pixel order form, created/updated; PW/Username never fetched or shown.
- ClickUp workflow statuses and colours come from ClickUp (any future status works); website technical health is shown separately.
- Compact topbar sync indicator (Connected / Updating / Updated N min ago / Connection interrupted / Showing last available data, plus last success and next scheduled sync). **Sync Now and other routine manual buttons removed**; recovery controls only on the admin Integration and Asset Library pages (bounded to one manual refresh per minute).
- Sidebar: Workspace (Dashboard, Websites, Tasks, Team), Tools (Compare, Quick QA, Resources), Administration (Asset Library, Integration, Settings).
- Quick QA: six checks — 2 automatic (website opens, hero loads) and 4 manual; previews are sandboxed so forms cannot be submitted.
- Compact visual redesign readable at 100% zoom, persistent desktop sidebar, full-width workspace, mobile layouts without horizontal scrolling, light/dark and all 8 themes checked for ≥ 4.5:1 text contrast.
- Full English / Bahasa Melayu coverage (407 keys), language switches instantly in the shell and persists.

### Removed
- `frontend/assets/js/local-assets.js` and `ASSET_MANIFEST.json` (stale manifest pointing to missing files) and empty `assets/products/` placeholders.

### Configuration
- `wrangler.jsonc`: added `triggers.crons`. Worker name, `preview_urls: false`, `keep_vars: true`, vars, assets and R2 binding unchanged.
- New optional tuning variables (defaults built in): `SYNC_INTERVAL_MINUTES`, `FULL_RECONCILE_MINUTES`, `SYNC_MAX_PAGES_PER_RUN`, `TICK_FETCH_BUDGET`, `VERIFY_BATCH`, `HERO_BATCH`, `VERIFY_TTL_HOURS`, `TICK_BUDGET_MS`, `VERIFY_SKIP_STATUSES`, `HERO_ELIGIBLE_STATUSES`.


## PLNT FlipHub 2.0 — Employee Access Fix & Live Integration Prep

### Fixed
- **Employee Access infinite loading bug:** Replaced missing `FH.languageButtons()` call in `assets/js/auth.js` with `FH.app.languageButtons()`, wrapped `initLoginPage()` in `try/catch/finally` with a 5-second timeout cap (`authTimeoutMs: 5000`, `healthTimeoutMs: 3500`), handled Cloudflare Access cross-origin redirects (`redirect: "manual"` / `opaqueredirect`) in `assets/js/api.js`, and removed duplicate mode-check triggers in `assets/js/app.js`. The loading spinner now always terminates cleanly within 5 seconds.

### Added / Updated
- **Dual Employee Access UI (`login.html` / `auth.js`):** Separated **Demo Access** (username, password, show/hide toggle, inline validation errors, Back to Home, quick-fill cards for all 10 demo accounts) from **Connected Access** (displays `"Connected access is not yet configured for this preview."` when unconfigured on offline/preview origins, or authenticates via Cloudflare Access when deployed).
- **Cloudflare Access & Role Bindings (`integration/worker.js`, `wrangler.jsonc`):** Wired `CF_ACCESS_TEAM_DOMAIN` (`https://billowing-bread-61b2.cloudflareaccess.com`), `CF_ACCESS_AUD` (`34566cfa4eac002328a1bc4f84ec3093d976888141db4689d9e8ac4baa388b9b`), `FLIPHUB_EMPLOYEE_ROLES` (`admin`, `marketer`, `website_team`), and `/api/fh/private/session` alongside `/api/fh/me`.
- **Full Sync Counters & Auto-Sync (`api.js`, `dashboard.js`, `workspace-extra.js`):** Added live page/task/website/RUNNING/PAUSE/KILL/READY counters, failed page tracking, next scheduled sync indicator, overlap-safe configurable auto-sync interval in Settings, and observed assignment + status change detection.
- **Website Health & HTTPS Batch Verification (`api.js`, `dashboard.js`):** Added `healthStatus` (`available`, `https_pending`, `unavailable`, `missing`), Website Health filter, and controlled on-demand batch HTTPS verification without altering ClickUp tasks.
- **Admin Marketer Mapping & Asset Library (`workspace-extra.js`):** Added admin-only ClickUp marketer user ID mapping preview + `MARKETER_USERS_JSON` export on `marketers.html`, and an admin-only Website Asset Library discovery queue & manifest exporter on `integration.html`.
- **Deployment & Source-of-Truth Tooling:** Added `scripts/sync-preview.mjs` (`public/` preview mirror + optional `--public-dist`), `PLNT-FlipHub/.gitignore`, `PLNT-FlipHub/DEPLOYMENT_CHECKLIST.md`, and updated `PLNT-FlipHub/CLOUDFLARE_SETUP.md`.
