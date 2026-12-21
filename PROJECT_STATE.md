# PLNT FlipHub — Project State

_Last updated: 20 Dec 2026 — version 2.2.1. No tokens, passwords, cookies or employee emails are stored in this repository._

## Current version
2.2.1: sync recovery fix (scheduled runs never swallowed), Workers Free operating profile (default; `FLIPHUB_PLAN=paid` for Paid), change journal, compact state indexes, hero discovery from Luxana page data (`hero.*` slot), Asset Library image diagnostics.

2.2.0: shared R2 snapshot, Cron Trigger sync, verified marketer IDs, automatic HTTPS verification and hero import queues, shared app shell, compact directory, internal homepage gallery, bilingual UI.

## Deployment
- Worker `plnt-fliphub-api` (unchanged name and URL), Workers Builds root `PLNT-FlipHub`, deploy `npx wrangler deploy`.
- `wrangler.jsonc`: assets `./frontend`, `run_worker_first`, `preview_urls: false`, `keep_vars: true`, R2 `FLIPHUB_ASSETS`, cron `*/5 * * * *`.
- Secrets in Cloudflare only: `CLICKUP_API_TOKEN`, `FLIPHUB_EMPLOYEE_ROLES`.

## Verification status
- Local (mocked upstreams): 21/21 Worker tests, 9/9 Free-profile tests, 65/65 (Free) and 64/64 (Paid) browser checks — `tests/RESULTS-2.2.1.md`.
- Four real landing pages checked from a browser (HTTPS, embedding, hero slot).
- Live Cloudflare deployment of 2.2.1 (and Free-plan CPU on Cloudflare): **not yet verified** — follow `DEPLOYMENT_CHECKLIST.md` §C.

## Key files
- `integration/worker.js` — Worker (sync engine, queues, API, page gating)
- `frontend/assets/js/shell.js` — app shell/router; `api.js` — snapshot store; `dashboard.js` — gallery, dashboard, directory, details, preview/compare routes; `workspace-extra.js` — team, resources, settings, integration, asset library; `qa.js`; `preview.js`; `catalogue.js` — homepage/public; `i18n.js` — EN/BM
- `tests/` — local harness and tests (not deployed)
