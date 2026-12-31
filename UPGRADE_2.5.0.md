# PLNT FlipHub 2.5.0 — Final Stabilisation & Functional Completion Report

_Version kept as **2.5.0** (unreleased production candidate; in-place stabilisation of the verified 2.4.2 Cloudflare Workers + R2 + vanilla JS architecture). Local changes only; **not pushed to GitHub, not deployed, and zero live ClickUp data modified.**_

## A. Executive Summary
Completed a thorough inspection, repair, completion and local verification of PLNT FlipHub 2.5.0 across both critical areas and technical stabilisation:
1. **Hero Image Reliability:** Strict binary magic-byte validation (never trusting spoofed `Content-Type` headers), multi-candidate download failover, `Retry-After` backoff on HTTP 429, `<base href>` and Elementor `data-settings` / JSON-LD / Open Graph extraction, valid promotional hero preservation (not hard-rejected by filename alone when inside hero containers), last-known-good hero preservation on failed refreshes, previous-key byte snapshotting on same-extension overwrites, missing-R2-object repair even for manual overrides, cross-market fallback, Website Team manual hero access, direct HTTPS image URL input, remove-override/restore-automatic endpoint, controlled bulk recovery (`POST /api/fh/private/hero/recover`), bounded Customer Portal background thumbnail preloading + one-shot broken-image neutral fallback, and 10 real diagnostic counts with search/filters in Settings → Images.
2. **ClickUp Field Editing:** Intentional in-page **Edit Details** mode inside Task Details displaying all supported fields (including previously empty ones) with field-type-aware controls (`short_text`, `long_text`, `url`, `email`, `phone`, `number`, `currency`, `checkbox`, `drop_down`, `labels`, `date`, `users`, `priority`, `start_date`, `due_date`, `tags`), read-only computed field visibility (`formula`, etc.), per-field conflict detection & resolution (`409 CONFLICT` with Original / Latest ClickUp / Proposed values), partial-save reporting (`207 Partial`) with inline field errors and retry-failed-fields-only, role & ownership-scoped backend enforcement (`admin`, optional `website_team`, optional `marketer`), persistent R2 create-task idempotency (`state/write-idempotency.json`) surviving Worker isolate restarts, immediate post-write cache & MY/SG hero revalidation on URL changes, and persistent audit history (`state/activity.json`) recording previous/new values and hero actions.
3. **Technical Stabilisation:** Included `v250.test.mjs` in `tests/package.json` `test:all` (94/94 automated tests passing across all 9 suites), verified 480/480 EN & BM translation keys, verified both Wrangler 4.177.0 dry runs without deploying, and audited the unused Next.js preview scaffold.

## B. Confirmed Root Causes Fixed
1. **Spoofed Content-Type bypass (`detectImageFormat`):** Previously accepted non-image bytes when an origin returned an HTML/JSON/SVG error page with `Content-Type: image/*`. Fixed to require verified binary magic headers (WebP, JPEG, PNG, AVIF).
2. **Single-candidate failure stall (`heroPhase`):** Previously only tried same-stem alternatives if the top candidate failed download/validation. Fixed to fail over across up to 4 ranked candidates when one candidate returns 403/404/non-image/invalid bytes.
3. **Promotional hero hard-exclusion (`extractHeroCandidates`):** Previously hard-excluded any image matching `set-trial/jimat/meriah/combo/bundle` or `pakej-*` outside `hero.*` slots even inside main hero sections. Fixed to hard-exclude offer posters only in popups/toasts/non-hero/pricing sections, allowing valid promotional posters inside hero containers while keeping a mild penalty outside.
4. **`Retry-After` ignored on HTTP 429 (`fetchManual` / `storeHeroImage` / `heroPhase`):** Fixed to parse `Retry-After` seconds/date and schedule `next_attempt_at = max(backoff, retryAfterMs)`.
5. **Throttled explicit repair clicks (`requestPriority`):** Previously throttled `repair` writes for 5 minutes per isolate, silently ignoring repeated Retry / Clear Override clicks. Fixed so explicit user actions pass `force: true` while passive page views remain throttled.
6. **Same-extension previous hero overwrite (`saveHeroBytes`):** Replacing `hero.png` with a new `hero.png` overwrote `originalKey` in-place, losing the previous bytes referenced by `previous_key`. Fixed to snapshot previous bytes to `.prev-<ts>.<ext>` before overwriting.
7. **Unrepairable deleted manual hero R2 objects (`heroPhase`):** `if (manualOld)` returned early even when `item.repair === true`. Fixed to re-import the missing R2 object from the admin's chosen `source_url` while keeping `manual: true`.
8. **Volatile create-task idempotency (`WRITE_IDEMPOTENCY`):** Previously in-memory only; lost on Worker restart. Fixed with persistent R2 `state/write-idempotency.json` (`in_progress` lease + `completed` result cache).
9. **Per-field `labels` conflict normalization (`normalizeComparable`):** Comma-separated remote label strings vs option ID arrays caused false conflicts. Fixed to split and normalize consistently.
10. **Customer Portal broken-image & scroll-only loading (`portal.js`):** Missing image error handler and scroll-only lazy loading left failed images broken and below-fold images unprepared. Fixed with one-shot `data-img-fallback-done` neutral placeholder fallback, in-memory image state preservation, and bounded 3-concurrent background thumbnail preloading.
11. **Disconnected 2.5.0 test suite (`tests/package.json`):** `test:all` did not run `v250.test.mjs`. Fixed and expanded to 94/94 passing tests.

## C. Modified & Added Files
- `integration/worker.js` — hero extraction/validation/failover/LKG/repair, manual hero Website Team access, `clear-override`, `recover` bulk recovery, 10 real diagnostics, full ClickUp field types & tags, role/ownership write enforcement, per-field conflicts, persistent R2 idempotency, post-write sync & hero revalidation, rich audit history.
- `integration/public-worker.js` — read-only public catalogue & top-level `recent` PID order (unchanged in stabilisation; verified).
- `frontend/assets/js/api.js` — `clearHeroOverride`, `bulkRecoverHeroes`, `taskActivity`, `taskOptions(refresh)`.
- `frontend/assets/js/editor.js` — schema-aware controls for all supported ClickUp field types, `start_date`, `tags`, read-only computed fields, partial retry, conflict messaging.
- `frontend/assets/js/dashboard.js` — Task Details intentional in-page Edit Details mode, sticky Save/Cancel bar, conflict resolution table, inline field errors, task audit history, and upgraded `openImageModal` (direct URL, remove override, confirmations, Website Team access).
- `frontend/assets/js/workspace-extra.js` — Settings → Images 10-metric diagnostics, search/filters, per-product table, Bulk Recovery button; Settings → Sync ClickUp Write Configuration & Audit History.
- `frontend/assets/js/i18n.js` — full EN + BM strings (480/480 keys verified).
- `frontend/assets/css/components.css` — responsive styles for `.td-edit-bar`, `.td-edit-grid`, `.td-edit-field.is-dirty`, `.td-conflict`, `.im-url-row`.
- `public-portal/assets/portal.js` — in-memory `imgState`, one-shot broken-image neutral fallback, visible-first loading + bounded 3-concurrent thumbnail preloader.
- `tests/package.json` — added `test:v250` and included `v250.test.mjs` in `test:all`.
- `tests/mock-r2.mjs`, `tests/mocks.mjs` — test-only `failPutPrefix`, `formOverrides`, tags endpoints, `start_date`, and extended custom field types (`date`, `currency`, `email`, `phone`, `labels`, `formula`).
- `tests/v250.test.mjs` — complete 14-test behavioural suite covering both the Hero Image Test Matrix and ClickUp Editing Test Matrix.
- Docs: `UPGRADE_2.5.0.md`, `PROJECT_STATE.md`, `TODO.md`, `CHANGELOG.md`, `DEPLOYMENT_CHECKLIST.md`, `TESTING_CHECKLIST.md`, `CLOUDFLARE_SETUP.md`.
- **Unused Next.js scaffold audit (`src/`, `package.json`, `next.config.ts`, `tsconfig.json`, `drizzle.config.json`, `postcss.config.mjs`, `eslint.config.mjs`):** Confirmed **zero** references anywhere in `wrangler.jsonc`, `wrangler.public.jsonc`, `integration/`, `frontend/`, or `public-portal/`. Safe to remove from the standalone Cloudflare Workers Git repository; kept untouched locally so the sandbox preview runtime continues to pass health checks.

## D. Supported ClickUp Fields, API Operations & Permissions
- **Standard native fields (`PUT /api/v2/task/{id}`):** `name`, `description`, `status` (real list statuses), `priority` (1–4 / clear), `start_date` (+ `start_date_time`), `due_date` (+ `due_date_time`), `marketerIds` (`assignees: { add, rem }`).
- **Tags (`POST/DELETE /api/v2/task/{id}/tag/{tag}`):** delta add/remove.
- **Custom fields (`POST/DELETE /api/v2/task/{id}/field/{fid}`):** `short_text`, `text`/`long_text`, `url` (`my_link`, `sg_link`, `tiktok_link`, `shopee_link`, `content_brief`), `email`, `phone`, `number`, `currency`, `checkbox` (preserving `false`), `drop_down`/`select` (real option IDs), `labels` (real option IDs; empty clears via `DELETE`), `date` (Unix ms), `users` (`website_assignee`). Computed/unsupported types (`formula`, `rollup`, `progress`, etc.) are surfaced as read-only.
- **Permission model (enforced server-side):**
  - Writes **OFF by default** (`CLICKUP_WRITE_ENABLED` unset).
  - `admin`: create + edit all approved fields when enabled.
  - `website_team` (only if added to `CLICKUP_WRITE_ROLES`): edit website-production fields on permitted tasks (`my_link`, `sg_link`, `website_assignee`, `html_order_form`, `pixel_order_form`, `state_status`, `remarks`, `content_brief`, `request_sample`, `launch_date`, `campaign_labels`); cannot create tasks or change status/name/pricing.
  - `marketer` (only if added to `CLICKUP_WRITE_ROLES`): edit marketing fields on confirmed owned tasks only; cannot edit other marketers' tasks (`403 TASK_OWNERSHIP_REQUIRED`) or change status/production flags (`403 FIELD_FORBIDDEN`).
  - Public customers & Former Employees: strictly rejected (`401`/`403`).

## E. Testing Report
- **Command executed:** `cd tests && npm run test:all`
- **Passing:** **94 / 94** (80 original 2.4.2 regression tests + 14 new 2.5.0 behavioural matrix tests). **Failing:** **0**.
- **Syntax checks (`node --check`):** PASS on both Workers, all frontend/portal JS modules, and all test files.
- **Translation check:** 480/480 keys present in both EN and BM.
- **Wrangler 4.177.0 dry runs:** PASS (`wrangler.jsonc`: 63 assets, 507.08 KiB; `wrangler.public.jsonc`: 5 assets, 8.71 KiB). No deploy executed.
- **Not executed (disclosed):** Playwright/Chromium browser E2E suites and visual screenshots (Playwright binary not installed in sandbox), live landing-page scraping against external production servers, and real live ClickUp writes (intentionally not run to avoid mutating production data).

## F. Deployment Preparation (Do Not Execute Without Approval)
1. Back up the current production Worker versions and R2 state (do not delete any R2 objects).
2. Deploy Private Worker: `npx wrangler deploy --config wrangler.jsonc --keep-vars` (or via GitHub Workers Builds after review).
3. Deploy Public Worker: `npx wrangler deploy --config wrangler.public.jsonc`.
4. Verify `/api/fh/health` reports `version: "2.5.0"` and `/api/public/health` responds healthy.
5. Monitor automatic hero recovery across 5-minute cron ticks via Settings → Images diagnostics; run **Bulk recover missing/failed** if desired.
6. Safe sequence to enable real ClickUp writes:
   - Step 1: Confirm the server `CLICKUP_API_TOKEN` secret has write permission on Workspace `90181243587` / List `901815189131`.
   - Step 2: Set `CLICKUP_WRITE_ENABLED=1` on the **private** Worker (`plnt-fliphub-api`) only (leave `CLICKUP_WRITE_ROLES` unset = `admin` only).
   - Step 3: Verify an edit on an explicitly approved test task in Task Details (Edit Details → Save Changes → confirm authoritative ClickUp update + Audit History).
   - Step 4: Only after verifying admin edits, optionally add `website_team` or `marketer` to `CLICKUP_WRITE_ROLES`.

## G. Rollback Instructions
1. Redeploy the previous 2.4.2 Worker code (or restore the local pre-stabilisation snapshot at `/tmp/fliphub-pre-stabilise-backup` / `PLNT-FlipHub-2.5.0-CORRECTED.zip` predecessor).
2. Unset `CLICKUP_WRITE_ENABLED` on `plnt-fliphub-api` if writes were enabled.
3. Do **not** delete or purge R2 objects — all 2.5.0 R2 keys (`state/activity.json`, `state/write-idempotency.json`, additive `hero-index` fields, top-level `recent` in `public/catalogue.json`) are additive and safely ignored by 2.4.2.
