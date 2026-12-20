# Deployment Checklist — PLNT FlipHub 2.0

## Pre-Deployment Security & Code Checks
- [x] **No secrets in repository**: Zero ClickUp tokens, `FLIPHUB_TEST_KEY`, Access cookies, or real employee email lists exist in HTML, JS, CSS, JSON, or docs.
- [x] **Canonical source & preview separation**: `PLNT-FlipHub/` is the canonical project directory; `public/` is only a sandbox preview mirror generated from `PLNT-FlipHub/`.
- [x] **`.gitignore` & `.assetsignore` configured**: Sensitive files, `.env`, `integration/`, docs, and `public-dist/` are ignored cleanly.
- [x] **`wrangler.jsonc` verified**: Worker name `plnt-fliphub-api`, `main: "integration/worker.js"`, `ASSETS` binding, `run_worker_first` protecting employee HTML pages, private scripts, and `/api/*`.
- [x] **Existing bindings preserved**: `CLICKUP_API_TOKEN`, `CLICKUP_WORKSPACE_ID` (`90181243587`), `CLICKUP_LIST_ID` (`901815189131`), `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`.
- [x] **Employee Access dual-mode verified**: Demo Access opens immediately in offline/sandbox mode; Connected Access verifies Cloudflare Access JWT server-side (`RS256`, issuer, AUD, expiry, email claim) + `FLIPHUB_EMPLOYEE_ROLES` (`admin`, `marketer`, `website_team`).

## Cloudflare Administrator Actions (Browser-Only)
- [ ] Back up the currently running `plnt-fliphub-api` Worker source and variable names.
- [ ] Upload `PLNT-FlipHub/` to a **private** GitHub repository (excluding secrets/exports).
- [ ] Connect `plnt-fliphub-api` in **Cloudflare Dashboard → Settings → Builds** (root `/`, empty build command, `npx wrangler deploy`).
- [ ] Add `FLIPHUB_EMPLOYEE_ROLES` secret/encrypted JSON with real company emails and `admin` / `marketer` / `website_team` roles.
- [ ] Verify `/api/fh/health`, `/api/fh/me`, `/api/fh/private/session`, `/dashboard.html`, `/integration.html` (admin-only), and full `/tasks?page=...` pagination.
- [ ] Confirm unauthenticated requests to `/dashboard.html`, `/api/fh/private/tasks`, and `/assets/js/workspace-data.js` return `401`/`403`.
- [ ] Confirm `PW` field and `CLICKUP_API_TOKEN` never appear in any response.
- [ ] Delete temporary `FLIPHUB_TEST_KEY` after live verification passes.

## Optional Enhancements
- [ ] Configure `MARKETER_USERS_JSON` using ClickUp user IDs discovered on `marketers.html` (Admin Marketer ID Mapping).
- [ ] Create R2 bucket and bind `HERO_BUCKET` for persistent runtime hero asset caching.
- [ ] Deploy separate public-safe catalogue bundle (`scripts/sync-preview.mjs --public-dist`) to public static hosting when approved.
