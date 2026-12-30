# PLNT FlipHub — project state

_Last updated: 30 Dec 2026 — version **2.3.3** (targeted production fix; prepared in a sandbox, not deployed by this session)._
_No tokens, passwords, cookies or employee e-mails are stored in this repository._

## Production observations that drove 2.3.3 (reported by the administrator, not measured here)
929 tasks · 1,638 links · 454 built products · 90 published · 192 verified · 542 pending · 871 not checked · 21 failed ·
160 stored heroes · 1,858 asset records. Root causes and fixes: `CHANGELOG.md` (2.3.3).

## Architecture (unchanged)
- `integration/worker.js` — private Worker `plnt-fliphub-api` (Access, ClickUp GET-only, R2 `FLIPHUB_ASSETS`, cron */5).
- `integration/public-worker.js` + `wrangler.public.jsonc` + `public-portal/` — public Worker `plnt-fliphub-public`.
- `frontend/` — employee app (HTML5, CSS3, vanilla JS). `tests/` — mock harness, Node suites, Chromium suites.

## Verification status (local mocks + real Chromium; NOT production)
Node 70/70 (worker 21, free-plan 9, v23 11, v231 15, v232 7, v233 7) · browser 76/76 + 42/42 + 17/17.

## New R2 objects / fields (created automatically, nothing deleted)
`state/public-names.json`; hero index fields `cf` (confidence), `mn` (manual), `sp` (suspect), `as` (assessed),
`sf` (shared from), `pk` (previous key); verification records keep `reason` and add `category`.

## Configuration
Unchanged: `PUBLIC_AUTO_PUBLISH`, secrets, bindings, cron. Optional new variables (private Worker):
`HERO_REASSESS_DAYS` (21), `HERO_REASSESS_WEAK_DAYS` (7).

## After deploying — read these numbers in Integration (do not estimate them)
| Item | Where |
|---|---|
| Verification: eligible, never checked, due, retry, processed last run, stop reason | Integration → Verification queue |
| Throughput + ETA (after ~30 min of runs) | Integration → Verification queue |
| RUNNING / with verified market / published / excluded + reasons | Integration → Public customer catalogue |
| Product coverage and market asset coverage | Asset Library |

## Open items
See `TODO.md`.
