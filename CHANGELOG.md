# Changelog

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
