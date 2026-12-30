# PLNT FlipHub 2.4.1 — completion and reliability

Same folders, Worker names (`plnt-fliphub-api`, `plnt-fliphub-public`), R2 bucket (`plnt-fliphub-assets`), Cloudflare Access, secrets, cron and `wrangler*.jsonc` as 2.4.0. ClickUp stays read-only. No R2 object was deleted. No new database or framework.

This release finishes the defects that 2.4.0 left in the code. It does not claim that production R2 already contains every hero. That can only be confirmed after the Workers are redeployed and the scheduled queue runs.

## 1. What was fixed

### Public names and categories stayed stale
`publicPhase()` refreshed `state/public-names.json` only when a RUNNING task had no cached name. A rename or niche change already had a name, so the public catalogue kept the old text.

Now the names file is refreshed whenever the admin view version changes. The publication signature includes that view version, so a later view rebuild republishes even if the task count did not change.

Regression test: rename a published product, change its niche, run the scheduled worker. The same public id is updated. No duplicate. PAUSE removes it. RUNNING publishes the same id again. **Passed.**

### Catalogue and image manifest could disagree
The two public files are now written with the same `generation`. The catalogue is written first, so a removed product stops being public before its image mapping is dropped. The public Worker serves an image only when the product is still published and the two generations match (files from before 2.4.1, which have no generation, still match each other).

### URL identity was too loose in 2.4.0 and too strict in older checks
`websiteKey()` now ignores only hostname letter case and a trailing slash. It keeps path case, the query string and a `www` host. `http` and `https` of the same host, path and query are the same website, because ClickUp often stores `http`.

Every verification and hero comparison that used an exact string now uses this rule, including queue grouping and reuse of a fresh verification. A trailing-slash edit does not unpublish a verified product. **Passed.**

### Failed hero jobs from older logic were stuck on their old retry schedule
Hero records now store `logic`. Jobs that are not a successful stored image, and that were written before logic version 2, are due once under the 2.4.0/2.4.1 extractor (HTTP image upgrade, extraction without waiting for the HTTPS queue). Successful images and administrator choices are not reset. After the retry, normal backoff applies, so it cannot loop forever.

### False preview success
A cross-origin iframe `load` event also fires for a blank, blocked frame.

- Public portal: a known `restricted` embed never loads the frame. `allowed` may hide the fallback. Anything else keeps an honest note and Open Website. It no longer adds `is-loaded` on every load event. Stale timers are ignored when the frame has been replaced.
- Employee Compare and the visual directory: the overlay is hidden only when the server recorded `embedPolicy === "allowed"`.

### Customer View
The employee Customer View now reports the published public count and generation next to its own role-filtered list, so a mismatch is visible. Product cards still use the authorised employee view (private hero URLs, role filter).

### Directory width
Website Directory and gallery use 5 cards from 1280 px and 6 from 1680 px. Phones stay at 2.

### Quick QA
Still removed. `/qa.html` and `/qa` redirect to `/websites.html`. GET `/api/fh/private/qa` is 404. POST is 405 (`Endpoint not approved`). `qa.js` is not served.

## 2. Tests actually run

| Suite | Result |
|---|---|
| `tests/v241.test.mjs` (URL identity, QA removal, rename/category, trailing slash) | **4 / 4 pass** |
| `tests/v233.test.mjs` | **7 / 7 pass** (includes the 1,060-task publication reconciliation) |
| `tests/v232.test.mjs` | **7 / 7 pass** after the QA test was updated to expect the removed API |
| `tests/worker.test.mjs` | **21 / 21 pass** (pagination, outage recovery, incremental sync, heroes, Access) |
| Translation completeness (EN + BM literal keys) | pass |
| `node --check` on both Workers and changed frontend scripts | pass |
| Real landing pages (`tests/real-landing-pages.mjs`) | **12 / 12 HERO-OK** on 30 Dec 2026, using the production extractor, for Akar Booster MY+SG, Acai Berry Beauty SG, Baja Yaramila Subur MY+SG, Mr Organik Spray MY+SG, Racun Rumput Tabur MY, Basil Whitening ToothPaste MY+SG, Buttercream Latte 1KG MY+SG. Re-run after this release is recommended; the extractor path is unchanged except extra lazy-load attributes. |

Not run here: Chromium suites (`e2e.mjs`, `e2e-232.mjs`, `e2e-233.mjs`). Playwright is not installed in this sandbox. Those files were updated so they no longer require Quick QA, but they were not executed.

## 3. Not fixed, and why

| Item | Status |
|---|---|
| Heroes actually stored in production R2, and the public image count rising above 43 / 124 | **Requires production deployment.** The queue will retry old failures automatically. This sandbox cannot read R2 or ClickUp. |
| Caramel Macchiato 1KG, Kopi Hazelnut 1KG, Dr Gut Probiotic Plus, Velto, Garlic Spread Ustazah, Ezy Glow White Tomato | **Not in the published catalogue** observed on 30 Dec 2026. No URLs were invented. Not verified. |
| JavaScript-only pages with no Luxana page data and no static images | **External limitation.** This project has no Browser Rendering binding and must stay on Workers Free. Fallback remains Luxana page data, then Asset Library manual selection. No fake images are generated. |
| Origin 525 / 526 / 530 | **Website-origin repair.** Reported as failures. TLS validation is not disabled. |
| Workers Free backlog speed | Still a few hero imports per 5-minute run. A large backlog takes days. Workers Paid (`FLIPHUB_PLAN=paid`) is an optional acceleration, not a requirement. |
| Full ClickUp count against the live list | The engine already pages until `last_page`, includes closed and other-list tasks, stages a full reconciliation, and refuses a partial replacement. `worker.test.mjs` covers interrupted pagination and drop protection. The live task count is **not verified** from this sandbox. |
| Compare, Team and Asset Library visual redesign | Not rebuilt. Compare already filters to eligible products. Team already separates marketers, website production and unconfirmed people, and does not auto-merge similar names. Asset Library already defaults to eligible products. Directory columns were widened. A full redesign was not required to fix the data defects. |

## 4. Deploy (Windows CMD)

No new secrets, bindings or variables. Do not delete R2 objects or reset synchronisation.

```bat
cd /d C:\Users\1603a\plnt-fliphub
git add -A
git commit -m "PLNT FlipHub 2.4.1"
git push origin main
npx wrangler deploy --config wrangler.public.jsonc
```

Pushing deploys the private Worker through the existing GitHub Workers Builds integration. The public Worker must be deployed with the second command because portal files changed. Manual private deploy, if Builds is not used: `npx wrangler deploy`.

## 5. After deployment

1. `https://plnt-fliphub-api.1603adam.workers.dev/api/fh/health` shows version **2.4.1**.
2. Signed in, `/qa.html` redirects to the Website Directory.
3. Integration: hero backlog should fall over the next scheduled runs. Old "no candidates" and "waiting for HTTPS" jobs are due again once.
4. Public catalogue `updatedAt` moves, and a renamed ClickUp product changes name without a second card.
5. `https://plnt-fliphub-public.1603adam.workers.dev/api/public/catalogue` — count of `"image": true` should rise. It will not jump to 100% in one run on Workers Free.
6. Incognito: Buttercream Latte 1KG MY/SG switch changes the Open Website link. A restricted site keeps the hero and Open Website instead of a blank success.
7. On the PC, against live sites: `node tests\real-landing-pages.mjs`
