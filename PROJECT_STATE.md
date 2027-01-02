# PLNT FlipHub — project state (2.6.7)

Not deployed. Node 243/243, new browser suites 14/14 and 2/2, both Wrangler dry runs pass. Report and open points: `UPGRADE_2.6.7.md`.

---

# PLNT FlipHub — project state (2.6.4)

Version **2.6.4**, working tree ready on top of 2.6.3. Nothing committed, pushed or deployed.
Verified: Node `test:all` 177/177, Chromium suites 17/17, 21/21, 11/11, 14/14, 9/9, both Wrangler dry runs PASS. Full report: `UPGRADE_2.6.4.md`.

---

# PLNT FlipHub — project state (2.6.3)

Version **2.6.3**, changes in the working tree on top of the 2.6.2 work. Nothing committed, pushed or deployed.
Production already has `CLICKUP_WRITE_ENABLED=1` and `CLICKUP_WRITE_ROLES=admin`.
Verified: Node 170/170, browser suites 17/17, 21/21, 11/11 and 14/14 (new), `next build` pass. Report, tests and limits: `UPGRADE_2.6.3.md`.

---

# PLNT FlipHub — project state (2.6.2)

Version **2.6.2**, changes in the working tree on top of `6e66a15`. Not deployed, not pushed, no live data changed.
Measured production state, results and open points: `UPGRADE_2.6.2.md`. Administrator actions: `TODO.md`.

---

# PLNT FlipHub — project state (2.6.1)

Version **2.6.1**, committed locally on `release/2.6.1`. Not deployed, not pushed, no live data changed.
Verified results, measured hero coverage, open points and readiness table: `UPGRADE_2.6.1.md`. Administrator actions: `TODO.md`.

---

# PLNT FlipHub — project state

_Version **2.6.0**, prepared on 31 December 2026 from revision `6c503d2`. **Not deployed and not pushed. No live ClickUp task and no
production R2 object was changed.**_

## Verified locally
| Check | Result |
|---|---|
| Node suites (`npm run test:all`, 13 files) | **143 / 143** (126 existing + 17 new) |
| Existing Chromium suite (`test:browser:251`) | **17 / 17** |
| New Chromium suite (`test:browser:260`) | **16 / 16**, with separate sign-ins |
| Bundled private Worker in the local Cloudflare runtime (`workerd` with its R2 simulator) | **12 / 12**: scheduled run, access rules, 30 simultaneous messages, one request ID = one message, 8 simultaneous creations = one task, editing a task from another list |
| `wrangler deploy --dry-run`, both configurations | pass, same bindings and variables as before |
| Hero selection against all 296 live products | 281 confident, 7 low confidence, 8 need a person or a website repair |

## Not verified
- Behaviour on Cloudflare after deployment: CPU use, import speed, real Access logins of several employees.
- Real ClickUp writes. They stay off until `CLICKUP_WRITE_ENABLED=1`, and the token's write permission is unknown.

## Structure
- `integration/worker.js` private Worker · `integration/messaging.js` messages · `integration/shared.js` constants · `integration/public-worker.js` customer portal.
- `frontend/` employee application · `public-portal/` customer application · `tests/` suites.
- Navigation: Overview, Websites, Compare, Tasks, Team, Messages, Settings, Customer Portal.

Details and open points: `UPGRADE_2.6.0.md`. Actions for the administrator: `TODO.md`.

---

_Earlier state (2.5.0):_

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
