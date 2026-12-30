# PLNT FlipHub 2.4.0 — production stabilisation (hero images, Quick QA removal, public portal)

Same folders, file names, Worker names (`plnt-fliphub-api`, `plnt-fliphub-public`), R2 bucket (`plnt-fliphub-assets`),
Cloudflare Access, secrets, bindings, cron and `wrangler*.jsonc` as 2.3.3. ClickUp stays read-only (GET only).
No R2 object was deleted or reset. No new database, framework or Cloudflare service was added.

## 1. Status legend
- **Implemented** — code changed in this package.
- **Tested locally** — run in this sandbox (syntax, runtime module load, routing, translations).
- **Tested against real landing pages** — the production extraction code run on live product websites (read-only).
- **Requires production deployment** — only takes effect after the Workers are redeployed.
- **Not verified / not done** — listed in section 6.

## 2. Root causes found (evidence)

| # | Symptom reported | Root cause (file) | Evidence | Status |
|---|---|---|---|---|
| RC1 | Working landing pages show "Image coming soon"; hundreds of products never get a hero | `heroPhase` skipped every link whose HTTPS verification record was not `verified` (`if (!verify.https_url) continue;`). Never-checked and pending links were therefore never imaged, so a slow or starved verification queue blocked image import completely. (`integration/worker.js`) | Code path reviewed; production report: 871 unchecked, 542 pending links | Implemented, requires production deployment |
| RC2 | Baja Yaramila Subur (MY and SG) and Acai Berry Beauty (SG): no image | WordPress pages write `http://` image URLs on approved hosts (`bajabanggasubur.kedaisini.com`, `sgacaiberry.kedaisini.com`). The image policy accepted HTTPS only, so every candidate was dropped (`host-not-approved`). | Live HTML inspected: 10 `http://` image URLs on Baja; before the fix 0 candidates on both pages | Implemented, tested against real landing pages |
| RC3 | A valid stored hero could be treated as missing | Stored hero validity compared raw URL strings (`website_url === url`); a trailing slash, `www.` or case difference marked the image as stale and hid it from the public feed. | Code review (hero queue, publication) | Implemented (hardening), requires production deployment |
| RC4 | Buttercream Latte 1KG: switching to SG kept the MY website | The Customer Portal rendered MY/SG chips with **no click handler**, so the SG preview and "Open website" link could never change. | `public-portal/assets/portal.js` had no `data-pv-m` listener | Implemented, tested locally (syntax, logic) — requires public Worker redeploy |
| RC5 | Quick QA still present | Routes, page registry, nav, buttons, API, module, CSS, translations, login text | Repository search | Implemented, tested locally |
| RC6 | Category names untranslated; only ~4 cards per row | No translation map; grid minimum 236 px | `portal.js`, `portal.css` | Implemented, tested locally |

Checked and **not** the cause:
- **Akar Booster:** the production extraction code selects the correct WordPress hero (`ChatGPT-Image-Aug-3-2026-02_39_02-PM.png`, 1.9 MB, confidence 0.85). Its missing image is most likely RC1 (without a verification record the code never reached this link; the production queue state is not visible from the sandbox, so this is inferred from the code).
- **Mr Organik Spray, Racun Rumput Tabur:** correct static heroes (0.85); most likely the same RC1 cause (inferred from the code).
- **Basil Whitening ToothPaste, Buttercream Latte 1KG:** client-rendered shells; the Luxana page data (`html_preset_content`) contains the builder hero (0.95 / 0.85). Same RC1 cause for Basil; Buttercream is already published with an image.
- **Testimonial screenshots** ("Ulasan pelanggan") are correctly excluded.
- **Raw translation keys** `admin.cause` and `admin.queuesOnly`: both are defined in English and Bahasa Melayu in this codebase; the completeness scan resolves them. Not reproduced in the code (could only be an older deployment).

## 3. What changed

### Hero extraction and storage (`integration/worker.js`)
- New `upgradeHttpsImage()`: an `http://` image URL on an approved domain or image host is fetched as its HTTPS equivalent. Other hosts are still rejected.
- Hero extraction uses the verified HTTPS landing URL when present, otherwise the HTTPS candidate of an approved-domain link. A successful extraction no longer waits for the verification queue. Failures keep the existing bounded retry and backoff.
- New `websiteKey()` / `sameWebsite()`: website comparisons ignore `www.`, letter case and a trailing slash (hero queue, stored-hero validity, publication).
- Existing protections kept: only approved hosts, 8 MB limit, real WebP/JPEG/PNG/AVIF bytes, previous stored image kept on failure, administrator choices never overwritten, shared file for MY/SG with the same source.
- Version constant set to 2.4.0.

### Quick QA removed
- Worker: `/api/fh/private/qa` route, `handleQaReviews`, QA key helpers, `/qa.html` page-role entry, `qa.js` asset entry removed. `/qa.html` and `/qa` now return **302 → /websites.html** (the destination is still Access-protected). Legacy API path returns 404.
- Frontend: `assets/js/qa.js` deleted; `qa.html` is now a small redirect page to the Website Directory; navigation entry, route, page registry entry, Quick QA buttons (directory cards, task menu, preview actions), `qaGet`/`qaSave` API calls, `qaEligible` helper, login-page text, QA CSS and all QA translation keys removed; `<script src="assets/js/qa.js">` removed from every page.
- Shared website preview, authentication and website health code untouched.

### Customer Portal (`public-portal/`)
- MY/SG chips now switch the market: iframe source, Open Website link and state follow the chosen market. A stale load timer from the previous market can no longer show a false "preview cannot be shown" message.
- Category names shown in Bahasa Melayu when a translation exists (EN fallback; names stay as stored).
- Grid: 5 cards per row from 1280 px, 6 from 1600 px; 3–4 on tablets; unchanged on phones.

### Other
- `frontend/assets/js/config.js` version 2.4.0; login headline without "QA".
- `tests/real-landing-pages.mjs` (new): live real-page extraction check (section 4).
- Release page in the Next.js shell updated; package ZIP at `public/plnt-fliphub-2.4.0.zip`.

## 4. Tests performed and results

| Test | How | Result |
|---|---|---|
| Real landing pages (production extraction code, live sites) | `node tests/real-landing-pages.mjs` (run in this sandbox, 2026-12-30) | **12 / 12 markets HERO-OK** for 7 published products: Akar Booster MY+SG, Acai Berry Beauty SG, Baja Yaramila Subur MY+SG, Mr Organik Spray MY+SG, Racun Rumput Tabur MY, Basil Whitening ToothPaste MY+SG (Luxana builder slot 0.95), Buttercream Latte 1KG MY+SG (Luxana 0.85). Every selected image was downloaded and validated as a real image. |
| Same test before the fix (diagnostic run) | Same extraction code path, previous logic | Baja MY/SG and Acai SG: **0 candidates** (`http://` images rejected). Akar and Mr Organik: correct candidate, but never queued (RC1). |
| Not in the public catalogue | Caramel Macchiato 1KG, Kopi Hazelnut 1KG | **Not tested** — not published; no ClickUp access from the sandbox. |
| Syntax | `node --check` on `integration/worker.js` and every `frontend/assets/js/*.js`, `public-portal/assets/portal.js` | Pass |
| Runtime load of employee modules | All 13 scripts (config, storage, i18n, theme, app, api, auth, eligibility, preview, dashboard, workspace-extra, insights, shell) executed in a DOM-stubbed VM | All load; `FH.eligibility` present; page registry has no `qa` |
| Translation completeness | 455 literal `t("…")` keys checked in EN and BM | No missing keys except dynamic prefixes (`market.`, `reason.`, …) |
| Worker routing | Worker `fetch()` with a fake ASSETS binding | `/qa.html` → 302 `/websites.html`; `/qa` → 302; `/api/fh/private/qa` → 404 |

Not run in this package (see section 6): the older Node/Chromium suites in `tests/` (`worker.test.mjs`, `free-plan`, `v23`–`v233`, `e2e*.mjs`). They need `tests/node_modules` (Playwright, sharp) and some still contain Quick QA cases, which were removed from the product. Do not treat them as a 2.4.0 pass.

## 5. Deployment

### Files
- Replace the repository contents with the ZIP contents (same paths). Keep the `.git` folder.
- No new secrets, bindings or variables are required. `PUBLIC_AUTO_PUBLISH` stays as it is.

### Windows CMD
```bat
cd /d C:\path\to\plnt-fliphub
git add -A
git commit -m "PLNT FlipHub 2.4.0 stabilisation"
git push origin main
```
- The private Worker (`plnt-fliphub-api`) is deployed by the GitHub Workers Builds integration on push. Manual alternative: `npx wrangler deploy`.
- The public Worker (`plnt-fliphub-public`) serves changed portal files and must be deployed separately:
```bat
npx wrangler deploy --config wrangler.public.jsonc
```
- Optional real-page check on the PC:
```bat
node tests\real-landing-pages.mjs
```

### Cloudflare configuration
- None required. Both Workers must be redeployed (private for extraction and QA redirect, public for the portal).

### Post-deployment verification
1. `https://plnt-fliphub-api.1603adam.workers.dev/api/fh/health` shows version 2.4.0.
2. Signed in as administrator: `https://plnt-fliphub-api.1603adam.workers.dev/qa.html` redirects to the Website Directory.
3. Integration page, Hero processing: the backlog should fall and "valid stored heroes" should rise over the next 30–60 minutes (Free plan: the cron processes a few products per 5-minute run).
4. Public catalogue: `https://plnt-fliphub-public.1603adam.workers.dev/api/public/catalogue` — the count of products with `"image": true` should rise. Akar Booster image endpoint: `/i/pada1282267591c40` (returns 404 until its hero is stored).
5. Customer Portal in an incognito window: open Buttercream Latte 1KG, switch MY/SG — the Open Website link changes with the market.

## 6. Limitations, not yet verified, not done

**Requires production verification (not proven from the sandbox):**
- Hero files actually stored in R2 and the public image counts. The sandbox cannot read the private R2 bucket, ClickUp or Cloudflare logs. The extraction results above are proven; storage and publication are not.
- Backlog drain rate on Workers Free. Hero import now starts for all eligible built links, so the queue is longer but still bounded (default `HERO_BATCH` 3 imports per 5-minute tick, shared with ClickUp sync and HTTPS checks). Expect days, not hours, for the full backlog on Free. For faster drain use Workers Paid (`FLIPHUB_PLAN=paid`) or review `HERO_BATCH` only after measuring CPU limits.

**Not implemented in this pass:**
- Rendered-page (headless browser) extraction. This project has no Browser Rendering binding; JavaScript-only pages still fall back to the Luxana page data and the administrator-assisted selection in the Asset Library.
- Full ClickUp sync audit and rewrite. The current engine already uses `include_closed=true`, `include_timl=true`, page-by-page retrieval until `last_page`, staged full reconciliation and replaces the snapshot only after a complete run. It was reviewed, not changed; completeness must be confirmed in Integration after deployment.
- Admin reconciliation report with omission reasons for every RUNNING product (2.3.3 diagnostics remain).
- Requested UI simplifications for the Website Directory, Compare, Team and Asset Library (sections 18, 20, 21, 22 of the brief). Not changed in this pass.
- Domain inventory expansion beyond the 2.3.3 registry, and the 2.3.3 identity mapping were not re-audited.

**Website-origin repair (cannot be fixed by FlipHub):**
- Websites returning 525 / 526 / 530 at their origin, parking pages, and sites that block automated requests. These are reported as failures, never as verified.

**Data not in the sandbox:**
- Caramel Macchiato 1KG and Kopi Hazelnut 1KG are not in the published catalogue; their landing pages were not tested.

**Legacy tests:**
- `tests/v232.test.mjs`, `tests/e2e-232.mjs`, `tests/mocks.mjs` and `tests/e2e.mjs` still contain Quick QA checks; they are kept for history and must be updated before they are used as a gate.

**Data retention:**
- Existing Quick QA objects in R2 (`state/qa/*.json`) were left in place, as required (no R2 deletion). They are no longer read or written.
