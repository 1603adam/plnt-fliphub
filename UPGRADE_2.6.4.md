# PLNT FlipHub 2.6.4 — Final Stabilization, Visual Hero Recovery & Repository Cleanup

Built in place on PLNT FlipHub 2.6.3. **Nothing was committed, pushed, or deployed; no GitHub or Cloudflare configuration was changed.**
Production already has `CLICKUP_WRITE_ENABLED=1` and `CLICKUP_WRITE_ROLES=admin` — no variable reconfiguration is required.

## 1. Fixed Functionality

### Phase 1 — Multi-Stage Visual Hero Recovery Engine & Portal Recovery
- **`tests/hero-render.mjs` (Stages B–E + Security):**
  - **§9 Security hardening:** Validates protocols (`http:`/`https:` only), blocks localhost, private IPv4/IPv6 (`10.x`, `172.16-31.x`, `192.168.x`), link-local/cloud metadata (`169.254.169.254`, `fe80::`, `fc00::`), obfuscated integer/hex IPs, credentials in URLs, unsafe ports, DNS rebinding to private IPs, unapproved domains, and unsafe redirects. Product contexts run isolated without admin cookies or TLS bypass (`ignoreHTTPSErrors: false`).
  - **Stage B (Mobile + Desktop fallback):** Primary mobile viewport (`390×844`); secondary desktop (`1280×800`) when mobile misses or is uncertain. Detects composite opening hero bands when multiple visuals form one hero section.
  - **Stage C (Bounded network inventory):** Records up to 60 image responses (max 8 MB each / 48 MB total) with redirect chains, MIME validation, SHA-256, and original bytes — recovering signed/redirected/cached/dynamic images directly from observed browser responses.
  - **Stage D (Deterministic visual confirmation):** 64-bit perceptual `dHash` + aspect-preserving luminance/contrast SSIM + RGB diff in Chromium `<canvas>` (zero paid AI dependency).
  - **Stage E (Exact hero-region screenshot fallback):** Temporarily hides fixed/sticky/popup/cookie/sales-alert overlays, clips tightly to the hero element or composite bounding box, restores styles, and labels strictly as `browser-screenshot` (`review: true`, never mislabelled as original).
- **`tests/hero-recover.mjs` (Stages F–G + Audit + Prioritization):**
  - Implements **10 audit classifications** (`verified_correct`, `incorrect_hero`, `missing_hero`, `broken_stored_image`, `wrong_product`, `uncertain_candidate`, `original_inaccessible`, `website_unavailable`, `screenshot_fallback`, `manually_approved`, plus `website_not_built` excluded from failures).
  - **Prioritization:** publicly published `RUNNING` → other `RUNNING` → `READY` → `PAUSE` (1:1 interleave so `READY` never starves; `COMPLETE`/archived only via `--include-archived`).
  - **Stage F:** Same-product `MY ↔ SG` fallback with `crossMarketFrom` provenance (never cross-product).
  - **Stage G:** Authorized company task attachment fallback when present on the private task record.
  - Writes `state.json`, `review.html`, and structured `report.json`.
- **`integration/worker.js`:**
  - Added AVIF `ispe` dimension parsing in `imageDimensions()`.
  - `importRenderedHero()` stores `screenshotFallback` and `crossMarketFrom` provenance in `state/hero-evidence/` and `shared_from` (`sf`) in the compact hero index, keeping `browser-screenshot` distinct from `browser-render` originals.
  - Added `"audit_existing"` mode to `handleHeroBulkRecover()` (reassesses automatic images while preserving manual overrides, LKG, and existing R2 objects).
  - Enriched `heroCoverageReport()` and `handleAdminOverview()` (`heroDiagnostics`) with `screenshotFallbacks`, `processing`, `websiteNotBuilt`, and `unresolvedItems` (exact product, market, landing URL, stage, reason).
  - Added on-demand `GET/POST /api/fh/private/task/comments` (never stored in R2 snapshots, kept separate from employee Messages, write-gated to admin with `CLICKUP_WRITE_ENABLED=1`, returns honest `supported: false` on ClickUp 401/403).
- **`public-portal/assets/portal.js`:**
  - Added cache-busting retry query parameter (`heroRetrySrc`) for bounded retries and cleared stale failed-image state automatically whenever a product newly gains an image or receives a new `iv`, patching visible cards in place without reloading or losing search/category/scroll state. Keeps only the **View Website** action on customer cards.

### Phase 2 — Task Editing, Modal History, URLs & Performance
- **`frontend/assets/js/dashboard.js`:**
  - Fixed `retryInline()` to preserve the exact intended new value and original conflict baseline in per-field `st.inlineStatuses[key].retry` (status dropdown, marketer selector, checkbox toggle, priority, dropdowns, dates, tags, URLs, multiline text) — never reconstructing retries from old confirmed server values.
  - Added `st.alive` + per-field `st.saveSeq` guards and deferred re-renders so stale or concurrent save responses never clobber another active editor.
  - Added unsaved-changes switch bar (**Save / Discard / Continue editing**) when clicking another field while holding unsaved edits.
  - Fixed `M.openPicker` scroll handling so scrolling inside `.pick-list` or immediate click auto-scroll does not prematurely dismiss the popover.
  - Separated editable URL text (`<span class="url-val" data-inline-open="...">`) from a dedicated external-link icon button (`<a class="url-ext" target="_blank">`) on `my_link`, `sg_link`, `tiktok_link`, `shopee_link`, `content_brief` URLs, and dynamic URL fields.
  - Fixed complete task modal history (`bindGlobalModalPop()` persistent listener, guarded for Node `vm` contexts): Browser **Back** closes (protecting unsaved drafts), **Forward** restores, **Refresh** / shared URL restores after auth, closing a restored modal strips `?task=` / `?taskMarket=` keeping background `?q=` filters, and focus returns to the triggering row/card.
  - Added collapsible **Activity & Comments** panel loading FlipHub audit history + ClickUp task comments on demand (keeping Messages separate).
- **`frontend/assets/js/shell.js`:** Preserves `?task=` / `?taskMarket=` during background `replaceQuery()` calls and skips redundant page reloads/Forward-stack truncation when `popstate` only toggles task modal parameters.
- **`frontend/assets/js/api.js`:** Added 60-second TTL cache for `taskOptions()` (cleared on write/create/refresh) to prevent ClickUp API rate-limit bursts during rapid table quick-editing; fixed `updateTaskDetailCache()` lookup bug so `state.tasks` updates immediately after saves; exposed `taskComments()`, `addTaskComment()`, and `clearOptionsCache()`.
- **`frontend/assets/js/workspace-extra.js`:** Added all four Settings → Images actions (**Recover Missing Images**, **Audit Existing Images**, **Retry Recoverable Failures**, **Review Uncertain Images**), `Verified screenshot fallbacks` & `Website not built` metrics, unresolved failures table, and honest note distinguishing cloud discovery vs external browser recovery.
- **`frontend/assets/css/components.css` & `i18n.js`:** Added EN/BM labels and theme-aware styles; disabled hover zoom cropping (`transform: none`) on hero card images to preserve artwork edges.

## 2. Hero Image Coverage (Honest Breakdown)
- **Live public production reading (read-only, 1 January 2027 04:45 UTC):** `296` published products, **`92` with images** (up from 77 earlier the same day via the background Workers Free queue).
- **Important distinction:** Everything behind Cloudflare Access (`READY` URLs such as *Garlic Bread Premix*, *Minyak Kelapa Dara*, *Lydimoon Keratin Hair Film*, *Instant Stain Remover Pen*, *Baja Padi 99 Pecah Anak*, *Papa Feel Toner Daki*, private R2 objects, and ClickUp write/comment scopes) cannot be read from this sandbox.
- Earlier local live-website browser audit (2.6.2, read-only against the 296 public websites): 69 correct, 9 wrong, 214 missing with real hero found, 4 needing attention (`i`, `Tanah Subur` expired domains; `EyeMask Anti Kedut` SG and `Spray Sakit Gigi` SG dead image hosts). No live production images were overwritten by this update.

## 3. Repository Cleanup & Deletion Report
**Removed (11 verified-unreferenced SVG files + 4 empty directories):**
- `frontend/assets/images/backgrounds/pattern.svg` (0 references)
- `frontend/assets/images/branding/favicon.svg` (0 references; HTML uses `logos/logo-mark.svg`)
- `frontend/assets/images/branding/logo.svg` (0 references; unused duplicate)
- `frontend/assets/images/branding/mark.svg` (0 references; unused duplicate of `logos/logo-mark.svg`)
- `frontend/assets/images/icons/hero.svg`, `preview.svg`, `qa.svg`, `sync.svg` (0 references; inline SVG sprite in `app.js`, Quick QA removed)
- `frontend/assets/images/logos/logo-full.svg` (0 references)
- `frontend/assets/images/placeholder/hero-pending.svg`, `site-unavailable.svg` (0 references; CSS/inline `.hero-ph`)

**Kept intentionally:**
- `frontend/assets/images/logos/logo-mark.svg` (referenced 22 times across HTML + `app.js`).
- `frontend/qa.html` (referenced in legacy tests/redirect checks; Worker redirects `/qa.html` → `/websites.html`).
- Legacy HTML shell entry points (`assets.html`, `links.html`, `domains.html`, `integration.html`, `customer-view.html`, `resources.html`, `public-compare.html`, `public-preview.html`, `task-details.html`) to preserve bookmarks and direct links.
- Next.js starter scaffold (`src/`, `next.config.ts`, `package.json`, `tsconfig.json`, `postcss.config.mjs`, `drizzle.config.json`, `eslint.config.mjs`) — required by the platform's managed preview build/healthcheck runtime; untouched by Cloudflare Worker bundles (`wrangler.jsonc` bundles only `integration/worker.js` and `frontend/`).
- All historical regression tests in `tests/` and documentation files.
- **Removed dependencies:** none (all existing dependencies are used by either the Worker tests or the preview runtime).

## 4. Modified & Added Files
- **Added:** `tests/v264.test.mjs`, `tests/e2e-264.mjs`, `UPGRADE_2.6.4.md`
- **Modified:** `integration/worker.js`, `frontend/assets/js/{api,config,dashboard,i18n,shell,workspace-extra}.js`, `frontend/assets/css/components.css`, `public-portal/assets/portal.js`, version strings in `frontend/*.html` & `public-portal/*.html`, `tests/{hero-render,hero-recover,mocks,e2e-262,v262.test,package.json}`, `README.md`, `PROJECT_STATE.md`, `DEPLOYMENT_CHECKLIST.md`, `CHANGELOG.md`, `tests/README.md`
- **Deleted:** 11 unreferenced SVG files listed in §3.

## 5. Actual Verification Results
| Command / Suite | Result |
|---|---|
| JS syntax checks (`frontend/assets/js/*.js`, `public-portal/assets/*.js`, `integration/*.js`, `tests/*.mjs`) | PASS |
| `cd tests && npm run test:all` (16 Node suites incl. new `v264.test.mjs`) | **177 / 177 PASS (0 failed)** |
| `cd tests && npm run test:browser:251` | **17 / 17 PASS** |
| `cd tests && npm run test:browser:260` | **21 / 21 PASS** |
| `cd tests && npm run test:browser:262` | **11 / 11 PASS** |
| `cd tests && npm run test:browser:263` | **14 / 14 PASS** |
| `cd tests && npm run test:browser:264` (new) | **9 / 9 PASS** |
| `wrangler deploy --dry-run --config wrangler.jsonc` | PASS (51 assets, 620.35 KiB / gzip 162.62 KiB) |
| `wrangler deploy --dry-run --config wrangler.public.jsonc` | PASS (5 assets, 9.76 KiB / gzip 3.30 KiB) |

Note on tests updated: `tests/e2e-262.mjs` now passes `allowTestHosts: true` for its `https://uji.test/` local test routes (so §9 domain security blocks unapproved domains by default) and checks the split `Replaced wrong images` / `Recovered genuine images` summary line; `tests/v262.test.mjs` asserts version `2.6.4`; `tests/mocks.mjs` adds mock ClickUp comment endpoints. No test assertion was weakened.

## 6. Deployment & Hero Recovery
**Deploy (after committing/pushing):**
```bash
git push origin main                                    # private Worker via Workers Builds
npx wrangler deploy --config wrangler.public.jsonc      # public Customer Portal Worker
```
Confirm `/api/fh/health` returns `"version": "2.6.4"`. No environment variables or secrets need to be changed.

**Cloud automatic vs external browser:**
- **Automatic in Cloudflare Workers (runs every 5 min with no browser open):** ClickUp sync, HTTPS verification, lightweight HTML/CSS hero discovery & import, R2 reconciliation, and public catalogue publication.
- **Requires external browser on administrator's computer (JS-rendered / redirected / composite pages & fast backlog clearing):**
```bash
cd tests
npm install
npx playwright install chromium
npm run heroes -- --login                               # one-time Cloudflare Access sign-in
npm run heroes -- --only all                            # dry run (writes nothing)
npm run heroes -- --only all --apply                    # writes after typing RECOVER
```
Review uncertain cases and labelled screenshot fallbacks in `tests/.cache/hero-recovery/review.html` and `report.json`. Add `--accept-screenshots` only after inspecting them.

## 7. Remaining Limitations
- Items behind Cloudflare Access (the six `READY` websites, live R2 integrity, real ClickUp token comment/write permissions, and multi-employee Access sign-ins) could not be tested directly from this workspace.
- Real Workers Free CPU/subrequest budgets under full live load remain governed by Cloudflare's 10 ms limit; use `npm run heroes` to clear large backlogs quickly.
- The ClickUp task comments panel returns an honest unavailable state if the production `CLICKUP_API_TOKEN` lacks comment read/write scope.
