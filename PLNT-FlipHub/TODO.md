# PLNT FlipHub 2.0 — TODO

## Completed & Verified in Sandbox
- [x] Fixed Employee Access infinite `"Checking connected session..."` bug (`FH.app.languageButtons()` call, `try/catch/finally`, <= 5s `AbortController` timeout, Access redirect handling, no duplicate `detectMode()`).
- [x] Separated **Demo Access** (password toggle, inline validation, 10 accounts, Back to Home) and **Connected Access** (`"Connected access is not yet configured for this preview."` when unavailable).
- [x] Added canonical `website_team` role across Worker (`FLIPHUB_EMPLOYEE_ROLES`), `auth.js`, `dashboard.js`, `qa.js`, `notifications.js`, `collab-pages.js`, `workspace-extra.js`.
- [x] Configured Worker (`integration/worker.js`) + `wrangler.jsonc` with `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `/api/fh/private/session`, and `FLIPHUB_EMPLOYEE_ROLES` (default-deny).
- [x] Added full sync progress counters (page, tasks, websites, RUNNING/PAUSE/KILL/READY, failed pages, next sync time), configurable auto-sync interval in Settings, Website Health filter + controlled HTTPS verification batch, Admin Marketer ID Mapping review, and Admin Website Asset Library discovery queue.
- [x] Established `PLNT-FlipHub/` as single source of truth + `scripts/sync-preview.mjs` to sync `public/` and generate `public-dist/`, plus `.gitignore` and `DEPLOYMENT_CHECKLIST.md`.
- [x] Verified syntax checks, 22 Employee Access tests, Worker JWT/role tests with `CF_ACCESS_TEAM_DOMAIN`/`CF_ACCESS_AUD`/`FLIPHUB_EMPLOYEE_ROLES`, translation audit (547 keys), link audit (0 broken), and live preview server HTTP 200 across all 22 pages.

## Remaining — Cloudflare Admin / Live Environment
- [ ] Back up existing `plnt-fliphub-api` Worker source and bindings in Cloudflare Dashboard.
- [ ] Upload `PLNT-FlipHub/` to a private GitHub repository and connect via Cloudflare Workers Builds (browser-only).
- [ ] Configure `FLIPHUB_EMPLOYEE_ROLES` secret/encrypted JSON with real company emails (`admin`, `marketer`, `website_team`).
- [ ] Verify real Cloudflare Access sign-in, `/api/fh/me`, `/api/fh/private/session`, `/integration.html` (admin only), and full ClickUp list pagination.
- [ ] Verify HTTPS upgrade batch on the HTTP ClickUp links and review unresolved marketer assignments on `marketers.html` (`MARKETER_USERS_JSON`).
- [ ] Delete temporary `FLIPHUB_TEST_KEY` after live verification passes.
- [ ] Optional: configure R2 `HERO_BUCKET` for runtime asset caching and deploy separate public-safe `public-dist/` bundle when public publication is approved.
