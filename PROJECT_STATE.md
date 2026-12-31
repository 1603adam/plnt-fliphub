# PLNT FlipHub — project state

_Last updated: 31 December 2026 — version **2.5.0** (final stabilisation & functional completion of the unreleased 2.5.0 in-place patch). Local implementation and automated verification complete; **not deployed, not pushed to GitHub, and zero live ClickUp data modified.**_

## Architecture (preserved from 2.4.2)
- `integration/worker.js` — private Worker `plnt-fliphub-api` (Cloudflare Access RS256 + role allowlist, ClickUp REST API, R2 `FLIPHUB_ASSETS`, `*/5 * * * *` cron, multi-stage hero pipeline + failover + LKG + bulk recovery + 10 real diagnostics, controlled ClickUp create/edit with per-field conflicts + persistent R2 idempotency + audit history).
- `integration/public-worker.js` — public Worker `plnt-fliphub-public` (read-only, sanitized RUNNING catalogue, `/api/public/catalogue`, `/i/<pid>`, top-level `recent` order).
- `frontend/` — employee app (same simplified navigation: Overview, Websites, Compare, ClickUp Tasks, Team, Settings, Customer Portal). Includes intentional in-page Edit Details mode inside Task Details, upgraded Image Details modal (direct URL, remove override, Website Team access, confirmations), Settings → Images diagnostics + Bulk Recovery, and 8 preserved themes × light/dark modes.
- `public-portal/` — separate customer catalogue with Load More (24), Recently added, bounded 3-concurrent thumbnail preloader, and one-shot neutral fallback on broken images.
- `tests/` — all 9 Node suites (`v231`, `v232`, `v233`, `v241`, `v242`, `worker.test`, `v23`, `free-plan`, `v250`) wired into `npm run test:all`.

## Verification Evidence
- `cd tests && npm run test:all`: **94 / 94 PASS** (80 original + 14 new 2.5.0 behavioural matrix tests).
- `node --check`: PASS across all Workers, frontend/portal JS, and tests.
- EN/BM i18n completeness: **480 / 480** keys present.
- Wrangler 4.177.0 dry runs (`wrangler.jsonc` & `wrangler.public.jsonc`): **PASS** (no deployment executed).
- Playwright browser E2E & live production checks (Cloudflare Access, live landing pages, approved test ClickUp task write): **pending administrator execution after deployment**.

## Corrective update (2.5.0, in place) — latest status
- Node suites: **126 / 126**. Real-Chromium suite `tests/e2e-251.mjs`: **17 / 17** (local mock harness). Both Wrangler dry-runs pass. Nothing deployed or pushed.
- The public portal was blank at repository HEAD (deleted dictionary) and is restored; deploy `wrangler.public.jsonc` to fix production.
- Production hero coverage, public product count and Free-plan CPU on Cloudflare are **not measured**. See `UPGRADE_2.5.0_CORRECTIVE.md` for what is verified and what is not.
