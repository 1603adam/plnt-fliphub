# PLNT FlipHub 2.6.6b — Final Corrective Patch Report

Baseline: PLNT FlipHub 2.6.6 (asset version `2.6.6` preserved across pages, Worker and configs). No rebuild, no architectural change, no new framework or database, no automatic commit/push/deploy.

## 1. Corrections Applied

1. **Board column 200-task hard cap removed (`frontend/assets/js/tasksviews.js`, `components.css`)**
   - Replaced `lane.items.slice(0, 200)` with per-column incremental rendering (`BOARD_LANE_PAGE = 40`, `.fh-lane-sentinel`, per-column `IntersectionObserver` rooted at `.fh-lane-body` + passive `scroll` fallback).
   - Columns with 300+ or 1,000+ tasks remain fast initially while making every task accessible by scrolling inside that column.

2. **Board drag-and-drop repaired (`frontend/assets/js/tasksviews.js`)**
   - Added `resolveLane(target)` resolving the parent `.fh-lane` element and reading `data-fh-lane-status` from the parent lane (previously `onDrop` mistakenly read `data-fh-lane-status` from the inner `.fh-lane-body` drop zone, where it was always `null`).
   - Removed the full-card `<button class="fh-card-open">` overlay that prevented native HTML5 `dragstart` in Chromium; cards remain clickable and keyboard-accessible (`tabindex="0"`, Enter/Space).
   - `resolveStatusName()` maps canonical status keys to the real ClickUp status string. Successful drags persist via `FH.data.updateTask()`; rejected drags roll the card back to its confirmed lane.

3. **Strict server-side field allowlist for marketer task creation (`integration/worker.js`, `frontend/assets/js/api.js`, `frontend/assets/js/editor.js`)**
   - Added `MARKETER_CREATE_FIELDS` (`name, description, priority, marketerIds, sku, niche, product_cost, content_brief, total_variants, remarks, tiktok_link, shopee_link, my_link, sg_link, request_sample`) and exported `marketerCreateAllowedFields()`.
   - In `handleTaskCreate()`, marketer requests containing any protected/admin/production/unknown field (`status`, `website_assignee`, `state_status`, `html_order_form`, `pixel_order_form`, `tags`, `start_date`, `due_date`, `public_approved`, etc.) are strictly rejected with `403 FORBIDDEN_CREATE_FIELD`. Impersonation attempts are rejected with `403 IMPERSONATION_NOT_ALLOWED`.
   - `handleTaskOptions()` returns `createOnly: true` options (strictly scoped to `MARKETER_CREATE_FIELDS` and own marketer identity, `canWrite: false`, `writableFields: []`) for authorized marketers, and `api.js` + `editor.js` expose `canCreateTask` / `canCreate` so marketers can create tasks through the modal without gaining edit access. Administrator permissions are completely preserved.

4. **Hero recovery diagnostics upgraded (`integration/worker.js`)**
   - `heroCoverageReport()` now returns:
     - `recoveryStages`: explicit counts (`pendingInspection`, `staticExtractionFailed`, `browserRequired`, `imageRecovered`, `awaitingPublication`, `manualReviewRequired`, `missingR2Object`, `publicDeliveryFailed`, `externalOriginFailure`, `noValidWebsite`).
     - `browserRequired` + `browserRequiredItems` + `stages.browserRequired`.
     - `r2Validation`: `{ checkedObjects, validObjects, missingObjects, brokenKeys }` verified directly against R2 bucket listing.
     - `publicDelivery`: `{ publicationEnabled, catalogueGeneration, manifestGeneration, generationMatch, publishedProducts, publishedWithImage, publishedWithoutImage, verifiedDeliverable, deliveryFailures, awaitingPublication, failedPids }`.

5. **Stopped infinite static retries for `browser_required` jobs (`integration/worker.js`)**
   - `heroDue()` now returns `false` when `entry.browser_required && entry.state !== "available" && (entry.attempts || 0) >= 2` (unless the website URL changes or an admin sets `retry_requested`).
   - `heroPhase()` now records `logic: HERO_LOGIC` on failed/exhausted entries (previously omitted, causing `logic < HERO_LOGIC` to re-trigger static extraction on every cron tick).
   - `handleHeroUpload()` and `importRenderedHero()` clear `browser_required: false` once a valid hero is stored.

6 & 7. **Dual image verification — private AND public customer image routes (`tests/hero-recover.mjs`)**
   - Added `publicPidFor(taskId)` (matching `worker.js` 8-byte SHA-256 `pid`) and `verifyPublicDelivery(portalOrigin, taskId, expectedSha, fetchFn)`.
   - `importImage()` records `privateVerified: true` after byte-for-byte private route readback; after the end-of-run refresh, `main()` verifies recovered RUNNING products through the public customer catalogue and `/i/{pid}/hero` route and records `publicVerified` / `publicDeliveryStatus`.

8. **Accessible fallback pagination when `IntersectionObserver` is unavailable (`public-portal/assets/portal.js`, `portal.css`)**
   - Added `<nav id="pub-fallback-pager" class="pub-pager">` with `aria-label`, Previous/Next buttons, numbered pages with `aria-current="page"`, and `aria-live="polite"` status.
   - Rendered **only** when `!("IntersectionObserver" in window)` and more than one page exists; hidden via `.pub-pager[hidden] { display: none !important; }` otherwise. The normal Load More button is NOT restored.

## 2. Modified & Added Files
- **Modified:** `frontend/assets/js/tasksviews.js`, `frontend/assets/js/api.js`, `frontend/assets/js/editor.js`, `frontend/assets/css/components.css`, `integration/worker.js`, `public-portal/assets/portal.js`, `public-portal/assets/portal.css`, `tests/hero-recover.mjs`, `tests/package.json`, `src/app/page.tsx`.
- **Added:** `tests/v266b.test.mjs`, `tests/e2e-266b.mjs`, `UPGRADE_2.6.6b.md`.

## 3. Verified Administrator Command for Processing the Production Missing-Image Backlog
```bash
cd tests
npm install
npx playwright install chromium

# One-time Cloudflare Access sign-in (or set FLIPHUB_ACCESS_TOKEN):
node hero-recover.mjs --login

# 1) Dry run (no writes; resumable checkpoint saved in tests/.cache/hero-recovery/state.json):
node hero-recover.mjs --only missing --status RUNNING,READY,PAUSE --concurrency 4

# 2) Apply recovery (verifies private route byte-for-byte AND public customer route for RUNNING products):
node hero-recover.mjs --only missing --status RUNNING,READY,PAUSE --concurrency 4 --apply

# 3) Resume after interruption (run the exact same command; use --restart only to discard checkpoint):
node hero-recover.mjs --only missing --status RUNNING,READY,PAUSE --concurrency 4 --apply
```
**Production note:** No production hero images were recovered from this sandbox because production Cloudflare Access credentials and live production origins are not present here. Run the command above against production to clear the real backlog and verify live public delivery.
