# Changelog

## PLNT FlipHub 2.0 — Employee Access Fix & Live Integration Prep

### Fixed
- **Employee Access infinite loading bug:** Replaced missing `FH.languageButtons()` call in `assets/js/auth.js` with `FH.app.languageButtons()`, wrapped `initLoginPage()` in `try/catch/finally` with a 5-second timeout cap (`authTimeoutMs: 5000`, `healthTimeoutMs: 3500`), handled Cloudflare Access cross-origin redirects (`redirect: "manual"` / `opaqueredirect`) in `assets/js/api.js`, and removed duplicate mode-check triggers in `assets/js/app.js`. The loading spinner now always terminates cleanly within 5 seconds.

### Added / Updated
- **Dual Employee Access UI (`login.html` / `auth.js`):** Separated **Demo Access** (username, password, show/hide toggle, inline validation errors, Back to Home, quick-fill cards for all 10 demo accounts) from **Connected Access** (displays `"Connected access is not yet configured for this preview."` when unconfigured on offline/preview origins, or authenticates via Cloudflare Access when deployed).
- **Cloudflare Access & Role Bindings (`integration/worker.js`, `wrangler.jsonc`):** Wired `CF_ACCESS_TEAM_DOMAIN` (`https://billowing-bread-61b2.cloudflareaccess.com`), `CF_ACCESS_AUD` (`34566cfa4eac002328a1bc4f84ec3093d976888141db4689d9e8ac4baa388b9b`), `FLIPHUB_EMPLOYEE_ROLES` (`admin`, `marketer`, `website_team`), and `/api/fh/private/session` alongside `/api/fh/me`.
- **Full Sync Counters & Auto-Sync (`api.js`, `dashboard.js`, `workspace-extra.js`):** Added live page/task/website/RUNNING/PAUSE/KILL/READY counters, failed page tracking, next scheduled sync indicator, overlap-safe configurable auto-sync interval in Settings, and observed assignment + status change detection.
- **Website Health & HTTPS Batch Verification (`api.js`, `dashboard.js`):** Added `healthStatus` (`available`, `https_pending`, `unavailable`, `missing`), Website Health filter, and controlled on-demand batch HTTPS verification without altering ClickUp tasks.
- **Admin Marketer Mapping & Asset Library (`workspace-extra.js`):** Added admin-only ClickUp marketer user ID mapping preview + `MARKETER_USERS_JSON` export on `marketers.html`, and an admin-only Website Asset Library discovery queue & manifest exporter on `integration.html`.
- **Deployment & Source-of-Truth Tooling:** Added `scripts/sync-preview.mjs` (`public/` preview mirror + optional `--public-dist`), `PLNT-FlipHub/.gitignore`, `PLNT-FlipHub/DEPLOYMENT_CHECKLIST.md`, and updated `PLNT-FlipHub/CLOUDFLARE_SETUP.md`.
