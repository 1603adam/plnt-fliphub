# PLNT FlipHub — project state

_Last updated: 30 Dec 2026 — version **2.4.2** (UX simplification, employee correction & hero recovery). Prepared in a sandbox; production deployment pending._

## Architecture (unchanged)
- `integration/worker.js` — private Worker `plnt-fliphub-api` (Cloudflare Access, ClickUp GET-only, R2 `FLIPHUB_ASSETS`, cron every 5 minutes).
- `integration/public-worker.js` + `wrangler.public.jsonc` + `public-portal/` — public Worker `plnt-fliphub-public` (no login, sanitised RUNNING catalogue only).
- `frontend/` — simplified employee app (Overview, Websites with Grid + Table + Image Details + Compare Bar, Compare, ClickUp Tasks, Team, Settings, external Customer Portal link). Quick QA permanently removed.
- `tests/` — 8 Node suites (`v231`, `v232`, `v233`, `v241`, `v242`, `worker.test`, `v23`, `free-plan.test` = 80/80 pass), `real-landing-pages.mjs`, Chromium suites (`e2e*.mjs`, updated for 2.4.2, require Playwright).

## Live Public Observation (30 Dec 2026 13:55 UTC, before 2.4.2 deploy)
- `https://plnt-fliphub-public.1603adam.workers.dev/api/public/catalogue`: **286** published RUNNING products (**81** with image, **205** without).
- Live read-only extractor check across all **205** missing-image products using 2.4.2 `integration/worker.js`: **202 / 205 (98.5%) HERO-OK**; 2 empty JS-only shells without Luxana presets (`applegummy.ordersini.co`, `rempahayammaduop.ordersini.co`); 1 genuinely ambiguous 8-candidate page (`solatsempurna.grabsini.com`).

## Open items
See `TODO.md` and `SIMPLIFICATION_2.4.2.md`.
