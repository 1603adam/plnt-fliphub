# PLNT FlipHub — project state

_Last updated: 29 Dec 2026 — version **2.3.2** (final stabilisation update; not yet deployed to production by this session)._
_No tokens, passwords, cookies or employee e-mails are stored in this repository._

## What 2.3.2 is
The completion of the 2.3.x line: Hero Asset Recovery, status rules for every real ClickUp status, the public Customer
Portal on a separate Worker with automatic RUNNING publication, Websites grid, Compare Studio, Quick QA with saved
reviews, five-area Dashboard, Asset Library with real coverage, Team portfolios. Details in `CHANGELOG.md`.

## Architecture (unchanged shape)
- `integration/worker.js` — private Worker `plnt-fliphub-api` (Cloudflare Access, ClickUp GET-only, R2 `FLIPHUB_ASSETS`,
  cron every 5 minutes: sync → views → HTTPS verification → hero import → public feed projection).
- `integration/public-worker.js` + `wrangler.public.jsonc` + `public-portal/` — public Worker `plnt-fliphub-public`
  (no Access, no ClickUp token; reads `public/catalogue.json`, `public/images.json` and published hero objects only).
- `frontend/` — employee application (HTML5, CSS3, vanilla JS). Script order per page: config, storage, i18n, theme,
  app, api, auth, eligibility, preview, dashboard, workspace-extra, qa, insights, shell.
- `tests/` — local harness (mock ClickUp/R2/web/Access) + Node suites + two Chromium suites.

## Verification status (local, mocks — not production)
- Node: `v231` 15, `v232` 7, `worker` 21, `v23` 11, `free-plan` 9 → **63/63 pass**.
- Browser (real Chromium): `tests/e2e.mjs` **76/76**, `tests/e2e-232.mjs` **42/42**.
- **Not verified:** the live deployment of 2.3.2, real ClickUp data, real R2 contents, real website embedding,
  Workers Free CPU on Cloudflare, the public Worker on a real workers.dev host.

## R2 objects added by 2.3.2 (created automatically)
`public/catalogue.json`, `public/images.json`, `state/qa/<taskId>-<MARKET>.json`, `state/priority.json` fields
`reconcileCursor` / `reconcileCheckedAt`. Nothing existing is moved or deleted.

## Configuration added by 2.3.2 (all optional except the first for publication)
- Private Worker variable `PUBLIC_AUTO_PUBLISH=1` — enables automatic publication (default OFF).
- `HERO_UNAVAILABLE_RECHECK_DAYS` (3), `HERO_REVIEW_RECHECK_DAYS` (14).
- Public Worker variable `EMPLOYEE_PORTAL_URL` (link target of the small "Employee access" button).

## Production numbers (fill in after deploying)
| Item | Value | Where to read it |
|---|---|---|
| Tasks imported / home-list tasks | | Integration |
| Hero coverage (eligible denominator) | | Asset Library |
| Published products (public feed) | | `public/catalogue.json` count / public portal |
| HTTPS verified / failed / pending | | Integration |

## Open items
See `TODO.md`.
