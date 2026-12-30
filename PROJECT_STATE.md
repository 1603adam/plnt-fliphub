# PLNT FlipHub — project state

_Last updated: 30 Dec 2026 — version **2.4.1** (completion and reliability). Prepared in a sandbox; deployment and production R2 verification are still pending. See `COMPLETION_2.4.1.md`._
_No tokens, passwords, cookies or employee e-mails are stored in this repository._

## Architecture (unchanged)
- `integration/worker.js` — private Worker `plnt-fliphub-api` (Cloudflare Access, ClickUp GET-only, R2 `FLIPHUB_ASSETS`, cron every 5 minutes).
- `integration/public-worker.js` + `wrangler.public.jsonc` + `public-portal/` — public Worker `plnt-fliphub-public` (no login, sanitised RUNNING catalogue only).
- `frontend/` — employee app (HTML5, CSS3, vanilla JS). Quick QA was removed in 2.4.0.
- `tests/` — mock harness (2.3.x suites), `real-landing-pages.mjs` (live landing-page check, 2.4.0).
- `src/`, `package.json`, `next.config.ts` — Next.js release-package page only (not served by Cloudflare).

## Verified where (2.4.0)
| Area | Implemented | Tested locally | Tested against real landing pages | Needs production deployment |
|---|---|---|---|---|
| Hero extraction (`http://` upgrade, extraction decoupled from HTTPS verification) | yes | syntax, logic | 12 / 12 markets HERO-OK (7 products) | yes (private Worker) |
| Quick QA removal and `/qa.html` redirect | yes | runtime load, routing | — | yes |
| Customer Portal MY/SG switch, categories, grid | yes | syntax, logic | — | yes (public Worker) |
| Stored-hero and publication URL comparison | yes | logic | — | yes |

Full detail: `STABILISATION_2.4.0.md`.

## Numbers
- Not measured in this sandbox. Read them in **Integration** after deployment (ClickUp, HTTPS verification, hero processing, public publishing, scheduled processing).
- Public catalogue observed on 30 Dec 2026 07:00 UTC (before 2.4.0): 124 published products, 43 with images, 81 without.

## Open items
See `TODO.md`.
