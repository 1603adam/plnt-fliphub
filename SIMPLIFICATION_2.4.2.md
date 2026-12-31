# PLNT FlipHub 2.4.2 — UX Simplification, Employee Correction & Hero Recovery

Same folders, file names, Worker names (`plnt-fliphub-api`, `plnt-fliphub-public`), R2 bucket (`plnt-fliphub-assets`),
Cloudflare Access, secrets, bindings, cron and `wrangler*.jsonc` as 2.4.1. ClickUp stays read-only (GET only).
No R2 object was deleted or reset. Quick QA remains permanently removed.

## 1. Corrected Employee Identities & Former Employees
- **Current Marketers (4):** `Helmi`, `Qi Saidi`, `Zul Alif`, `Akhmal` (native ClickUp task assignees).
- **Current Website Team (5):** `Hasnul`, `Adam Iskandar`, `Nadeel`, `Farah`, `Arisha` (Website Assignee custom field).
  - Replaced `Iskandar` → `Adam Iskandar` and `Arisya` → `Arisha`.
  - Confirmed canonical aliases merged automatically without duplicating task counts:
    - `Iskandar` → `Adam Iskandar`
    - `Adam Iskandar` → `Adam Iskandar`
    - `Arisya` → `Arisha`
    - `Arisha` → `Arisha`
    - `ARISHA ZULFAH BINTI ABDUL RAZAK` → `Arisha`
  - Legacy stored aliases in `config/people.json` and `KNOWN_WEBSITE_TEAM` env var are migrated safely on read and write.
- **Former Employees:** Remaining historical assignees outside the confirmed current teams are grouped under **Former Employees** (collapsed by default on Team, searchable when expanded, editable in Settings → Team Mapping). Historical portfolios and RUNNING websites stay intact and eligible for the public catalogue.

## 2. Combined & Removed Navigation Items
Primary employee sidebar (`frontend/assets/js/shell.js`) consolidated to:
- **WORKSPACE:** `Overview` (`dashboard.html`), `Websites` (`websites.html`), `Compare` (`compare.html`), `ClickUp Tasks` (`tasks.html`), `Team` (`team.html`)
- **ADMINISTRATION / PREFERENCES:** `Settings` (`settings.html`)
- **EXTERNAL:** `Customer Portal` (`https://plnt-fliphub-public.1603adam.workers.dev/`)

Removed as standalone primary nav items & combined:
- **Asset Library** → moved into **Websites** (card secondary menu → **Image details / Replace / Retry / Restore** modal) & **Settings → Images** (`assets.html` redirects to `websites.html?images=1`).
- **Website Links** → moved into **Websites Table View** with clickable MY/SG URLs, copy buttons & safe CSV/JSON exports (`links.html` redirects to `websites.html?view=compact`).
- **Customer View** → replaced by direct external **Customer Portal** link (`customer-view.html` routes to the real public portal).
- **Domains**, **Integration**, **Resources** → consolidated into **Settings** tabs (`General`, `ClickUp & Sync`, `Website Health`, `Images`, `Domains`, `Team Mapping`). Legacy URLs (`integration.html`, `domains.html`, `resources.html`) preserve Access authorization and route to the corresponding Settings tab.

## 3. Public Manifest, Cache & Name Refresh Fixes
- **Strict generation compatibility (`integration/public-worker.js`):** two legacy documents (neither has `generation`) remain compatible during migration; two versioned documents match only when `generation` equals; one versioned + one legacy document are rejected. During an incomplete write over a previously committed `public/committed.json`, the last valid publication stays served intact.
- **Full-state ETag (`integration/public-worker.js`):** SHA-256 validator over `{ enabled, generation, imgGeneration, updatedAt, products, images }`. Newly available images invalidate the ETag immediately (no stale `304 Not Modified`).
- **Free-plan deferred names refresh (`integration/worker.js`):** `publicPhase()` no longer marks `publicSig` complete if `admin.json` is behind `dataVersion` or lacks CPU budget; deferred updates automatically complete on subsequent cron runs without another ClickUp edit.

## 4. Hero Image Recovery & Live Audit Evidence
- **HTML boundary & placeholder fixes (`integration/worker.js`):**
  1. Order/pricing/footer boundary now starts at or after the first content `<img>` (header `<form>` / nav keywords previously pushed `belowBoundary` onto every image on WordPress sites like `sgberrywellness.grabsini.com`).
  2. Literal WordPress boilerplate `<img src="...">` placeholders are skipped instead of stealing the first-image score (fixed `sambalbilis.kedaisini.com`, `114revelationv4.kedaisini.com`, etc.).
  3. Recognizes `fetchpriority="high"`, `data-background-image`, `data-image`, `data-src-webp`, first-screen CSS `background-image`, and Luxana `data.products[].image` when a client-rendered order form lacks `html_preset_content`.
  4. `HERO_LOGIC` bumped to `3` to automatically retry old failed/pending jobs once without resetting valid or manual images; `POST /api/fh/private/hero/restore` lets admins restore a previous hero file.
  5. Hero extraction no longer runs on links whose HTTPS check already returned `failed` or `retry` (such as `REDIRECT_NOT_ALLOWED`), while never-checked `pending` links still process without waiting for the HTTPS queue.
- **Live public catalogue audit (30 Dec 2026 13:55 UTC, 286 published products: 81 with image, 205 without):**
  - Read-only production extractor check across **all 205 missing-image products**: **202 / 205 (98.5%) HERO-OK**.
  - **2** genuine client-rendered empty shells with no Luxana preset or product image (`applegummy.ordersini.co`, `rempahayammaduop.ordersini.co`) and **1** genuinely ambiguous 8-candidate page (`solatsempurna.grabsini.com`) — these represent real external website limitations, resolvable via Image Details manual upload/selection.
  - Named live products verified **HERO-OK** (20 / 20 markets across 11 live products): Akar Booster, Baja Yaramila Subur, Mr Organik Spray, Racun Rumput Tabur, Acai Berry Beauty, Basil Whitening ToothPaste, Buttercream Latte 1KG, Chocolate Hazelnut 1KG, Dr Gut Probiotic Plus 30 vegetable capsules, Garlic Spread Chef Ustazah, Oxyenergy White Tomato.

## 5. Automated Test Results
- `cd tests && npm run test:all` → **80 / 80 PASS** (`v231`, `v232`, `v233`, `v241`, `v242`, `worker.test`, `v23`, `free-plan.test`).
- Translation completeness (EN + BM literal keys): **PASS**.
- Runtime VM load of all 13 frontend modules: **PASS**.
- Syntax checks (`node --check` on both Workers and all JS modules): **PASS**.
- Chromium browser suites (`e2e.mjs`, `e2e-232.mjs`, `e2e-233.mjs`) were updated to reflect the simplified navigation, Team structure, Settings tabs, and clean placeholders, and **were not executed in this sandbox** (Playwright is not installed here).

## 6. Deployment Instructions (Windows CMD)
No new secrets, bindings, or environment variables are needed. Existing R2 assets and `PUBLIC_AUTO_PUBLISH=1` stay intact.

```bat
cd /d C:\Users\1603a\plnt-fliphub
git add -A
git commit -m "PLNT FlipHub 2.4.2"
git push origin main
npx wrangler deploy --config wrangler.public.jsonc
```

## 7. Post-Deployment Verification Checklist
1. `https://plnt-fliphub-api.1603adam.workers.dev/api/fh/health` returns `"version": "2.4.2"`.
2. Employee sidebar shows only: Overview, Websites, Compare, ClickUp Tasks, Team, Settings, and Customer Portal.
3. Team shows Current Marketers (4), Current Website Team (`Hasnul`, `Adam Iskandar`, `Nadeel`, `Farah`, `Arisha`), and collapsed Former Employees.
4. Websites Grid displays clean cards without `"Image being prepared"`, `+ Compare` adds products to the floating bar, and Table View shows MY/SG URLs with copy/open actions.
5. Clicking `...` → **Image details** on a product opens candidates, upload, retry, confirm, and restore previous image.
6. Public Customer Portal (`https://plnt-fliphub-public.1603adam.workers.dev/`) updates images automatically as the Free-plan cron drains the backlog (expect gradual progress every 5 minutes).
