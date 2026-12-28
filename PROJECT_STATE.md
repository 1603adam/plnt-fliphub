# PLNT FlipHub — Project State

_Last updated: 28 Dec 2026 — version 2.3.0 (not deployed yet). No tokens, passwords, cookies or employee emails are stored in this repository._

## Current version
2.3.0: complete ClickUp import (`include_timl`), websites on any domain kept with administrator approval (Domains page,
Public Suffix List), real HTTPS failure causes (525/526/DNS/timeout) with scheduled rechecks, embedding detection with a
compact fallback, new R2 image layout `products/<domain>/<subdomain>/<market>/`, missing-image repair, Website Links
directory with export, authenticated Customer View, employee directory, notifications.

2.2.1: sync recovery fix, Workers Free operating profile (default; `FLIPHUB_PLAN=paid` for Paid), change journal,
compact state indexes, hero discovery from Luxana page data (`hero.*` slot), Asset Library image diagnostics.

2.2.0: shared R2 snapshot, Cron Trigger sync, verified marketer IDs, HTTPS verification and hero import queues, app shell.

## Deployment
- Worker `plnt-fliphub-api` (unchanged name and URL). Repository root = this folder (`wrangler.jsonc` at the root,
  `main: integration/worker.js`, assets `./frontend`). Deploy through the existing GitHub → Workers Builds connection.
- Secrets in Cloudflare only: `CLICKUP_API_TOKEN`, `FLIPHUB_EMPLOYEE_ROLES`.
- New R2 objects (created automatically): `config/domains.json`, `config/people.json`, `state/domains.json`,
  `state/priority.json`, `state/notifications.json`, `state/notification-reads/…`, `state/throughput.json`,
  `products/…` images.

## Verification status
- Local, mocked upstreams: 21/21 Worker, 9/9 Free profile, 11/11 2.3 tests; 76/76 (Free) and 75/75 (Paid) browser
  checks — `tests/RESULTS-2.3.md`.
- **Not verified:** the live deployment of 2.3.0, the real task count after deployment, real domain list, real
  HTTPS/hero statistics, Free-plan CPU on Cloudflare.

## Production numbers (fill in after deploying)
| Item | Value | Where to read it |
|---|---|---|
| Tasks imported / home-list tasks | | Integration → Snapshot |
| Unique links (MY / SG) | | Domains → Domains found |
| Domains approved / pending | | Domains |
| HTTPS verified / failed / pending | | Integration → Verification |
| Hero images available / pending / review | | Asset Library |

## Key files
- `integration/worker.js` — Worker (sync, queues, domain registry, API, page gating); `integration/psl.js` — Public Suffix List
- `frontend/assets/js/shell.js` — app shell/router; `api.js` — snapshot store; `dashboard.js` — gallery, dashboard,
  directory, details, preview/compare; `workspace-extra.js` — team, resources, settings, integration, asset library;
  `insights.js` — Website Links, Customer View, Domains, employee directory, notifications; `qa.js`; `preview.js`;
  `catalogue.js` — homepage/public; `i18n.js` — EN/BM
- `tests/` — local harness and tests (not deployed)

## Open items
See `TODO.md` and the "Not done in this release" list in `CHANGELOG.md`.
