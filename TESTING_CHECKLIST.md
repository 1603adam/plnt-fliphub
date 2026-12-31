# Testing Checklist — PLNT FlipHub 2.5.0

## Executed in this sandbox (31 Dec 2026)
- [x] Syntax checks (`node --check`) both Workers, all frontend JS modules, portal JS, test files — **PASS**.
- [x] Original 2.4.2 regression suite (v231, v232, v233, v241, v242, worker, v23, free-plan) — **80 / 80 PASS**.
- [x] New `tests/v250.test.mjs` — **6 / 6 PASS** (hero extraction fixtures, public recent order/contract, write gate/roles/origin, create/edit/conflict/partial/rate, UI structure).
- [x] Combined Node run — **86 / 86 PASS**.
- [x] Wrangler dry runs (private `--keep-vars --dry-run`; public `--dry-run`) — see final acceptance output; must not deploy.
- [x] No live ClickUp data changed; no deploy/push performed.
- [ ] Playwright Chromium suites and before/after screenshots across desktop/tablet/mobile and themes — **NOT RUN** (Playwright not installed in sandbox). Outstanding manual/live verification; do not treat local Node tests as production proof.
- [ ] Live Cloudflare Access + real ClickUp write token verification — requires administrator-approved test task/deployment.

## Targeted areas
### Hero
- [x] Lazy-loaded srcset / CSS background / builder hero slot / logo+placeholder+testimonial+Meriah poster fixtures.
- [x] Original queue, repair cursor, R2 repair, public projection and free-plan batch tests pass.
- [ ] Live hero coverage after deploy must be measured from Settings diagnostics; historical 301/81 evidence is pre-2.5.0.

### ClickUp writes (mocked)
- [x] Write gate off by default; unauthorized/non-admin/cross-origin rejected; public Worker read-only.
- [x] Native update, custom field update, create in configured List, duplicate requestId, conflict 409, partial 207, token permission 403, out-of-list 403, rate 429, activity log no token.
- [x] No task deletion or ClickUp proxy.
- [ ] Live write only on an explicitly approved test task; token scope must be confirmed by admin.

### Portal / UI / portfolio
- [x] Product key contract unchanged; top-level recent order; ETag invalidates on recent change; Load More/search/sort code present.
- [x] Static/UI structure checks for theme tokens, task sections, editor, portfolio and portal pagination.
- [ ] Browser screenshots and responsive/theme visual QA not run in sandbox.
- [ ] Portfolio identity/Former Employees covered by original v242 tests; browser profile interactions not run.

# Testing Checklist — PLNT FlipHub 2.4.2

## 2.4.2 — tested in this sandbox (80/80 Node + 202/205 live URL audit)
- `cd tests && npm run test:all` → **80 / 80 pass** (`v231`, `v232`, `v233`, `v241`, `v242`, `worker.test`, `v23`, `free-plan.test`)
- [x] Canonical Website Team mapping (`Iskandar` → `Adam Iskandar`, `Arisya` / `ARISHA ZULFAH...` → `Arisha`), legacy `config/people.json` & env migration, merged task counts, Former Employees preserved & reclassifiable
- [x] Simplified sidebar nav, legacy route compatibility, Quick QA permanently removed, neutral missing-image placeholders
- [x] Strict public generation compatibility, incomplete-write fallback (`public/committed.json`), SHA-256 ETag invalidation on image changes, Free-plan deferred name refresh
- [x] Hero extraction fixes (`HERO_LOGIC = 3` retry once without resetting valid heroes, header `<form>` boundary fix, `<img src="...">` boilerplate skip, `POST /api/fh/private/hero/restore`)
- [x] Live read-only extractor check across 205 missing-image products in the 286-product public catalogue: **202 / 205 HERO-OK**; 20 / 20 markets across 11 named live products **HERO-OK**
- [ ] Chromium browser suites (`e2e.mjs`, `e2e-232.mjs`, `e2e-233.mjs`) updated for 2.4.2 and **not run** (Playwright not installed in sandbox)

## 2.4.1 — historical

## 2.4.1 — tested in this sandbox (mocks; NOT production R2)
- `cd tests && node --test --test-concurrency=1 v241.test.mjs` → **4/4**
- `v233.test.mjs` → **7/7** · `v232.test.mjs` → **7/7** · `worker.test.mjs` → **21/21**
- [x] Public rename and niche change update the same pid; PAUSE removes it; RUNNING publishes it again
- [x] Trailing-slash URL change does not unpublish a verified product
- [x] `www`, path case and query string stay distinct; unapproved `http://` image hosts are not upgraded
- [x] Quick QA page redirects; GET API 404; POST API 405; `qa.js` is not served
- [x] Translation completeness after the Customer View published-count string
- [ ] Chromium suites (`e2e.mjs`, `e2e-232.mjs`, `e2e-233.mjs`) were updated for the QA removal and were **not run** (Playwright is not installed here)
- [ ] Live ClickUp count, live R2 hero count and the public image percentage after deployment

## 2.3.3 — historical

## 2.3.3 — tested locally (mocks at production size + real Chromium; NOT production)
- `cd tests && node --test --test-concurrency=1 v231.test.mjs v232.test.mjs v233.test.mjs worker.test.mjs v23.test.mjs free-plan.test.mjs` → **70/70**
- `node tests/e2e.mjs` → **76/76** · `node tests/e2e-232.mjs` → **42/42** · `node tests/e2e-233.mjs` → **17/17**
- [x] 1,060 mock tasks / >1,600 links: every eligible RUNNING product published (no cap); excluded = sum of reasons; categories reconcile
- [x] Free profile queue: progress in ≥60 % of runs with a backlog, stop reason every run, RUNNING first, KILL/REQUEST/IN PLANNING/PENDING FORM never verified, identical URLs verified once, queue drains
- [x] Wrong stored hero replaced only by a confident builder hero slot; previous file kept in R2; administrator-confirmed hero never replaced
- [x] MY = SG website: one download, one stored file shared
- [x] Identity: suggestions only; confirmed alias merges the Website Team portfolio; no website team member in Marketers
- [x] Asset Library: eligible-only categories, product and market coverage, not-applicable reasons
- [x] Translation completeness (EN + BM) for every literal key
- [x] Browser: HTTPS-pending copy, X-Frame-Options fallback with genuine hero, Team sections + alias confirmation, Asset Library default view, Integration without raw keys, portal 6/5/3/2 columns
- [ ] **Not tested here:** the live deployment, real ClickUp data, real websites (525/530 origins), real R2 contents, real Free-plan CPU



## 2.3.2 — tested locally (mocks + real Chromium; NOT production)
How to run (from a folder where `playwright` is installed, e.g. `npm i playwright sharp` in a scratch folder, then
`npx playwright install chromium`; `sharp` makes the mock CDN return real decodable images):
- `cd tests && node --test --test-concurrency=1 v231.test.mjs v232.test.mjs worker.test.mjs v23.test.mjs free-plan.test.mjs`
- `node tests/e2e.mjs` and `node tests/e2e-232.mjs`
Results (29 Dec 2026): Node **63/63**; browser **76/76** and **42/42** — `tests/RESULTS-2.3.2.md`.
- [x] Public portal opens without login; only published RUNNING products; no SKU/marketer/task-id/cost text; images via `/i/<pid>`
- [x] Publication is OFF without `PUBLIC_AUTO_PUBLISH=1`; PAUSE/KILL removed automatically; newly RUNNING product added
- [x] Public feed decisions use the latest data commit (`state/links.json`), not a lagging role view
- [x] Public Worker: no `/api/fh/*`, no employee pages; killed product's image stops being served
- [x] Private pages/APIs still 401 without Cloudflare Access; QA API 401 without session; role scoping on QA
- [x] Marketer filter helmi / qisaidi / zulalif / akhmal in All, MY, SG (grid)
- [x] KILL hidden by default; Show Killed Websites; row More menu does not change the global market filter
- [x] Compare: only eligible products in the dropdown, two equal panels
- [x] Quick QA: save → navigate → reopen keeps checks and remarks; export present
- [x] Asset Library: coverage bar, categories, per-asset Retry/Choose image; Integration and Asset Library mount
- [x] Hero repair: rotating cursor finds a deleted R2 object and re-imports it; genuine images preserved; retry on a stored image never drops it
- [x] Backoff: temporary CDN failure → image kept → automatic recovery; ambiguous pages → review with candidates
- [x] EN/BM and dark theme on both the employee app and the public portal; 390 px: no horizontal overflow
- [ ] **Not tested here:** live Cloudflare deployment, real ClickUp list, real websites/embedding from Cloudflare's network, real R2, the public workers.dev host

## Tests that could not run in this environment
- None of the local suites were skipped. Production verification (above) requires the live deployment.


## 2.3.0 — tested locally against the modified code (mocks; not production)
- [x] Worker 21/21, Free profile 9/9, 2.3 features 11/11, browser 76/76 (Free) and 75/75 (Paid) — `tests/RESULTS-2.3.md`
- [x] Mock ClickUp now behaves like the real list: 98 tasks without `include_timl`, 881 with it; the Worker imports 881
- [x] Links on other domains kept and never fetched until approved; invalid values flagged; domain approval/blocking
- [x] HTTPS causes 525/526/DNS, next check shown, failed records recover after the origin is fixed; embedding detection
- [x] Hero layout `products/…`, missing R2 object repaired, 2.2.1 index entries and `heroes/…` objects still served
- [x] Employee directory, Customer View, notifications, Website Links export (no SKU/cost/credentials)
- [x] Worker CPU per run (881 tasks, Free profile): median 3.15 ms, p95 6.32 ms vs 3.25 / 5.79 ms for 2.2.1 in the same session
- [ ] **Not tested:** live Cloudflare deployment, the real ClickUp list, real websites from Cloudflare's network, real R2

## Manual live checks after deploying (about 10; automated = covered locally, manual = do on the live site)
| # | Check | Type |
|---|---|---|
| 1 | Integration shows the same task count as the ClickUp list view, and home-list tasks < total | manual |
| 2 | Domains lists every domain found; new ones are **Pending review**; approve one and its links start verifying | manual |
| 3 | A record that showed HTTP 525 now shows the TLS-handshake reason, last check and next check | manual |
| 4 | Websites → Preview: a site that refuses framing shows the fallback card with Open Website | manual |
| 5 | Website Links: filter by domain and status; CSV export opens in Excel with no SKU/cost columns | manual |
| 6 | Customer View shows only RUNNING products with HTTPS websites; no names of employees | manual |
| 7 | Team: 4 marketers and 5 website-team members listed; other assignees marked Unconfirmed | manual |
| 8 | Dashboard notifications: change a test task status in ClickUp → a notification within ~10 minutes | manual |
| 9 | Marketer account: `/domains.html` → 403; only own tasks in Website Links | manual + automated |
| 10 | Incognito: `/links.html`, `/api/fh/private/domains`, `/assets/js/insights.js` blocked | manual + automated |
No real orders are submitted in any check.

Earlier results: `tests/RESULTS-2.2.1.md` (2.2.1) and `tests/RESULTS-2.2.md` (2.2). Reproduce with `tests/README.md`.

## 2.2.1 — tested locally against the modified code
- [x] Original 21 Worker tests: **21/21** (Paid profile pinned); the previously failing outage test **25/25** repeated runs
- [x] Root cause of the outage failure reproduced: 2.2.0 failed to recover in 10/12 forced interleavings; 2.2.1 in 0/12 (both profiles)
- [x] Free profile suite **9/9**: multi-run first snapshot within limits; background HTTPS + hero queues; ClickUp before heroes; overlapping cron in two isolates; in-flight request run + cron; outage recovery; incomplete reconciliation resumed, never partially committed; observed live page structure; change journal and compaction
- [x] Browser suite **65/65** (Free) and **64/64** (Paid), including: hero images displayed on cards through the authorized endpoint, still displayed after navigating away/back and after a full refresh; verified HTTPS site loads its live preview automatically; explicit states, never "Loading"; no routine Verify/Import buttons
- [x] Worker CPU per run profiled (881 tasks): median 3.2 ms, p95 5.8 ms; one-time steps up to 13 ms (see results §4)
- [x] Real pages (from a browser, 20 Dec 2026): toothachespray, kerepekngaku, purehairtonic, kunyitgummies — HTTPS OK, embeddable, the Worker's extraction code picks the `hero.*` slot on all four
- [ ] **Not tested:** the Worker running on Cloudflare (Free or Paid), its server-side fetches of the real pages, Luxana page data from Cloudflare's network, real R2 under concurrency

## 2.2 — earlier results

## Tested locally against the modified code (mocked ClickUp, R2, Access and product sites)
**Worker — 21/21 passed (`node --test`)**
- [x] Cron builds a complete snapshot with no browser; only GET calls to ClickUp
- [x] Repeated employee page loads: 0 ClickUp calls; version check returns `unchanged`
- [x] Concurrent first requests run one synchronization only
- [x] Incremental sync: new task, rename, status, marketer, Website Assignee, MY link, SKU
- [x] Full reconciliation removes archived tasks
- [x] ClickUp outage: last complete snapshot kept, backoff, `degraded` then `stale`, automatic recovery
- [x] Incomplete pagination never replaces the snapshot; job resumes and completes
- [x] Large drop needs confirmation by a second full sync
- [x] All four marketer IDs; "| Digital Marketer" suffix; multiple marketers; unmapped assignee never reassigned
- [x] Administrator R2 mapping preserved/merged; conflicting IDs ignored
- [x] Role filtering on snapshot, legacy pages, task details, verification and images
- [x] No token / tampered / expired / wrong audience / unknown / revoked identity → nothing returned
- [x] Direct employee page links and private scripts gated; stale manifest removed
- [x] HTTPS verification persisted in R2 with required fields; foreign redirects rejected; `www.` redirect accepted; KILL skipped; URL change re-verifies; valid results reused
- [x] Hero import to `heroes/{id}/{MY|SG}/original.{ext}`; labelled original fallback; ambiguous → Review required; no-image → Image unavailable; unchanged images not re-downloaded; admin review stores chosen image; foreign image URL rejected; KILL → Not applicable and back to RUNNING restores
- [x] 2.1 hero objects reused
- [x] Cron deduplicated across isolates (R2 lock)
- [x] Stale snapshot triggers one controlled background refresh from requests
- [x] Admin refresh bounded (1/min); retry-failed requeues
- [x] Public catalogue disabled without approval; no internal data or images exposed
- [x] No credential values in any response or R2 object; no ClickUp writes

**Browser (headless Chrome) — 56/56 passed**
- [x] Cold start shows a skeleton and finishes automatically (no spinner element)
- [x] Websites → Dashboard → Websites: 0 data requests, same live iframe kept, no preview reload, < 100 ms
- [x] Filters in URL; Back/Forward; direct links; refresh keeps filters
- [x] Task details and preview direct links fetch one record, never the full list
- [x] ClickUp change appears by itself (~20 s after the server sync with a 20 s test poll); unchanged rows untouched; new task inserted without reloading live previews
- [x] No Sync Now button for employees
- [x] Connection interrupted / Showing last available data labels; never "Connected" when stale
- [x] EN ⇄ BM switch is instant, no requests, persists; hidden pages re-render in the new language
- [x] Light, dark and all 8 themes: sampled text contrast ≥ 4.5:1
- [x] 1440×900 at 100%: no horizontal scroll, all columns visible, persistent sidebar, ≥ 13 px text
- [x] 390 px mobile: no horizontal overflow on 7 pages; advanced filters and sidebar work
- [x] Revoked session: app replaced by "Access removed", store emptied
- [x] Homepage: public state without Retry when unauthenticated; internal RUNNING gallery for employees, own tasks only
- [x] No JavaScript errors

## Not tested here — requires the live Cloudflare deployment
- [ ] Real Cloudflare Access sign-in and JWT from the real team domain
- [ ] Real ClickUp data: field types (especially Product Cost / Remarks / HTML Order Form), status colours, `date_updated_gt` behaviour for custom-field edits (the 30-minute full reconciliation covers any gap)
- [ ] Cron Trigger firing on Cloudflare and CPU usage on the actual plan (Workers Free 10 ms limit in particular)
- [ ] Real R2 conditional writes (etag lock) under production concurrency
- [ ] Real landing pages fetched by the deployed Worker (2.2.1 checked four pages from a browser; all others and the Worker's own fetches are untested)
- [ ] Cloudflare Images binding output (only if you enable it)
- [ ] Real browsers other than Chrome (Safari/Firefox) and real phones
