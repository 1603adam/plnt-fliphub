# PLNT FlipHub 2.5.0 — Corrective Update, Verification and Honest Status Report

_Version stays **2.5.0**. In-place changes to the existing repository. Nothing was deployed, nothing was pushed, no production
R2 object was written and no live ClickUp task was touched. Every ClickUp call in the tests is answered by `tests/mocks.mjs`._

## 1. Executive summary

The uploaded repository was audited, run, and then exercised in a **real Chromium browser** for the first time. That browser run
found a defect that no existing test could see: **the public customer portal does not render at the current repository HEAD**,
because the last commit (`1f51ac9 "sekejap"`) deleted the portal's translation dictionary, `t()`, `esc()`, `catLabel()` and
`catClass()` from `public-portal/assets/portal.js`. The browser reported `ReferenceError: t is not defined`; the grid never
rendered. The deleted block is restored verbatim from the previous commit (`aa2899f`) and is now covered by a regression test.

In addition, the hero-image queue, the hero index, create-task idempotency, the write-role defaults, the employee portfolios,
the website status filter, the image-management modal and the public image recovery were each traced to a root cause, corrected
and covered by tests that run real code (not source-string checks).

| Measure | Result |
|---|---|
| Node regression suites (`cd tests && npm run test:all`, 12 files) | **126 / 126 pass** |
| Real-Chromium end-to-end suite (`npm run test:browser:251`) | **17 / 17 pass** (Chromium 133, local mock harness) |
| `wrangler deploy --dry-run` private (`wrangler.jsonc`) | **pass** — 530.55 KiB, 64 assets, R2 + Access vars + cron intact |
| `wrangler deploy --dry-run` public (`wrangler.public.jsonc`) | **pass** — 9.76 KiB, 5 assets |
| `next typegen`, `tsc --noEmit`, `next build` (unused scaffold) | **pass** |
| Files removed from the original repository | **none** |

## 2. Architecture preservation

Unchanged: directory layout, all HTML routes, both Wrangler configs, Worker names, R2 bucket and binding, Cloudflare Access,
the `*/5 * * * *` cron, vanilla HTML/CSS/JS, the module split, all 8 themes, EN/BM, the version string, `.gitignore`, and every
existing test. The Next.js `src/` scaffold is untouched. No dependency was added to the production architecture.

**Modified (21 files):** `integration/worker.js`, `integration/public-worker.js`, `public-portal/assets/portal.js`,
`frontend/assets/js/app.js`, `dashboard.js`, `i18n.js`, `preview.js`, `shell.js`, `workspace-extra.js`,
`frontend/assets/css/components.css`, `themes.css`, `tests/README.md`, `tests/package.json`, `tests/server.mjs`,
`tests/v231.test.mjs`, `tests/v250.test.mjs`, `tests/v250-corrective.test.mjs`, `tests/worker.test.mjs`,
`CHANGELOG.md`, `CLOUDFLARE_SETUP.md`, `PROJECT_STATE.md`.
**Added (4):** `tests/v251.test.mjs`, `tests/v251-hero.test.mjs`, `tests/e2e-251.mjs`, `UPGRADE_2.5.0_CORRECTIVE.md`.
**Deleted:** none.

## 3. Defects found, root causes, fixes and evidence

| # | Problem | Root cause | Fix | Evidence |
|---|---|---|---|---|
| 1 | Public portal blank in a browser | "sekejap" commit deleted `DICT`, `t`, `esc`, `catLabel`, `catClass` | Restored verbatim from `aa2899f` | browser suite; `portal dictionary` test checks every `data-i` key in both languages |
| 2 | Employee portfolios failed to open | In `projectRow(t)` the task parameter shadowed the translation helper `t()` → `TypeError: t is not a function` for **every non-empty portfolio** | parameter renamed | v251 portfolio test; browser: all 9 people + a former employee open |
| 3 | Image modal threw on candidate / direct URL | `hasImg` was local to `renderModal()` but read by separate click handlers (`ReferenceError`) | state held on the modal (`st.hasImg`), refreshed each render | v251 source contract; **browser: select candidate, direct URL, upload, restore, clear override, retry, MY/SG** |
| 4 | Write access wider than documented | `clickupWriteRoles()` defaulted to `admin,website_team,marketer` **and fell back to that list when the variable held only invalid values** (fail-open) | default `admin`; unusable explicit value → nobody (fail-closed) | v251 write-configuration test (7 configurations) |
| 5 | False `409 CONFLICT` | no already-applied rule (remote == proposed) | already-applied → `200 {unchanged, alreadyApplied}`, nothing written; genuine conflicts still return original / latest / proposed | v251 conflict test; corrective suite |
| 6 | Possible duplicate tasks | the idempotency marker was written long after the check; uncertain outcomes expired into a fresh create | atomic etag-conditional reservation just before ClickUp; task id bound as soon as it exists; uncertain outcome → `409 CREATE_UNCERTAIN` with recovery text; reservation failure **fails closed**; in-isolate mutex per requestId | concurrency test (3 simultaneous → exactly 1 task); browser double-click → exactly 1 task |
| 7 | Stale automatic hero overwrote newer data | `commitIndex()` wrote unconditionally after seconds of fetching | every automatic result is committed against the entry it was computed from, inside the same conditional R2 update; manual wins; out-of-order keeps the newer image; a failure never replaces a valid hero stored meanwhile | 4 v251-hero tests |
| 8 | Hero lost when a task's website URL changed | failure path dropped the reference; `heroDue` retried a changed URL every tick | same-product hero carried (flag `last_known_good`, bounded 14 days), persisted backoff, previous-key chain | unit tests + existing 429 scenario (assertion updated, see §5) |
| 9 | Bulk recovery re-queued the same first group; unbounded R2 `head` loop | rescanned from record 0 every call | deterministic order + persisted cursor; reports newly queued / already queued / already valid / skipped / deferred / remaining / complete / next run; `verify_r2` bounded to 40 | test: 10-per-call passes reach the whole catalogue, none queued twice |
| 10 | RUNNING backlog starved READY/PAUSE on Free (batch of 1–2) | the oldest-item rotation needed a batch ≥ 3 | one slot every fourth run goes to READY/PAUSE | code path (no dedicated test) |
| 11 | Inline CSS-background hero ended "ambiguous" | scored 9, tied with a later `footer-banner.jpg` (footer rule only looked at the enclosing element) | hero-section background weight; filename placement penalty; decorative pattern/texture backgrounds ignored | 4 extraction tests on realistic markup |
| 12 | Cross-market public fallback never worked | the hint loop required a product to both have and not have an image; and it pointed at *another product* | manifest carries a **same-product** `altKey`; the public Worker no longer honours the cross-product `alt` | public-serving test: fallback served; other product's artwork → 404 |
| 13 | Public image recovery | fallback URL built by rewriting another URL; a "loaded" image could never be reported failed; a failed image stayed failed until the catalogue changed (an HTTP 304 never retried) | explicit `/i/{pid}` and `/i/{pid}/hero?t=` builders; error never ignored; exponential cooldown (30 s → 10 min, 6 attempts per image version); retry sweep on its own 20 s timer; recovered image replaces its placeholder in place (no duplicate) | 3 VM tests + browser test with a controlled clock |
| 14 | Website directory status filter | control and filtering disagreed (a hidden synthetic filter could be active under "All Statuses"); unfinished work hidden | nine real choices, `All Statuses` capitalisation, unfinished work visible, Kill hidden until chosen | v251 + v231 + browser |
| 15 | Unsaved edits lost on in-app navigation | `beforeunload` does not fire for History-API navigation | `FH.navGuard` consulted by `shell.navigate()` | browser: navigation blocked, user asked first |
| 16 | Status colours not consistent | pills used ClickUp's own colour | semantic tokens: New slate · In Planning violet · Request rose · Pending Form amber · Ready blue · Running emerald · Pause orange · Kill muted red (light + dark); unknown statuses keep ClickUp's colour | browser: each status a distinct colour |
| 17 | Settings bulk-recovery gave no progress | toast said only "started" | toast shows real counts and "still to inspect" | browser |

Also corrected: an untranslated-key audit (`admin.queuesOnly`, `admin.cause` exist in EN and BM), ClickUp user IDs are
**strings by design** (identifiers, not numbers; the failing fixture asserted a number).

## 4. Hero image coverage — what is and is not known

* **Production coverage has not been measured.** No production data was read. Do not quote any percentage from this report.
* In the local fixtures (140 mock tasks) the automatic pipeline imported heroes for most built products and published
  46 RUNNING products, 42 with an image. These are **fixture numbers only**.
* Extraction was verified on 9 realistic landing-page shapes (WordPress, Elementor JSON, inline CSS background, lazy-load,
  srcset/picture, `<base href>`, protocol-relative, promo-poster-in-hero, popup, junk-only).
* **Cannot be solved here:** pages whose artwork is injected only by JavaScript at runtime. They are recorded as
  `CLIENT_RENDERED` / `NO_CANDIDATES`, the previous valid hero is kept, and the administrator can pick a candidate, paste an
  approved URL or upload an image. Adding a rendering service would be a new production dependency and was not done.

## 5. Test changes — and why they are justified

No test was deleted and no meaningful assertion was weakened. Changes, each with its reason:

* `v250-corrective`: id assertion now `String(id)` (ids are strings by design); portfolio test selects the intended person by
  stable ClickUp id (it previously opened the first card); status-dropdown test now checks real filtering, not only markup;
  write-role fixture sets `CLICKUP_WRITE_ROLES` explicitly (the default is now admin-only, as documented).
* `v231`: "Websites default" expectations updated — *All Statuses* now includes unfinished work (brief §14); added `M.links` to
  the VM stub that mirrors the real helper.
* `worker.test`: a KILL'd product that has stored artwork now reports `stored` (preserved, not counted as live coverage).
* `v250`: the "fresh 429" scenario actually changes the URL of a task that already owned a hero; it now asserts the hero is
  **carried** with `last_error: IMAGE_HTTP_429` and the `Retry-After` backoff (≥ 6 900 000 ms) — the backoff assertion is intact.
* `server.mjs` (harness): the Request scheme follows the browser `Origin`, so the Worker's real same-origin check stays active.

`tests/e2e.mjs`, `e2e-232.mjs`, `e2e-233.mjs` are older browser suites for earlier UI revisions (e.g. a `data-view="visual"`
toggle that no longer exists). They are kept, untouched, and are not part of `test:all`.

## 6. Production configuration

Keep every existing variable, secret and binding. Nothing new is mandatory.

| Setting | Purpose |
|---|---|
| `FLIPHUB_EMPLOYEE_ROLES` (secret) | must list the administrator's Cloudflare Access email with `role: "admin"` |
| `CLICKUP_WRITE_ENABLED=1` | **only** when you authorise real ClickUp edits. Unset = read-only |
| `CLICKUP_WRITE_ROLES` | optional. Unset = **admin only**. Extra roles must be listed: `admin,website_team`. A typo grants nobody anything |
| `PUBLIC_AUTO_PUBLISH=1` (private Worker) | automatic RUNNING publication to the public portal |
| `FLIPHUB_PLAN` | unset = Free profile (default). `paid` only if you upgrade |
| `IMAGES` binding | optional thumbnails; the validated original is served without it |

## 7. Deployment

```bash
git add -A && git commit -m "2.5.0 corrective update" && git push      # Workers Builds deploys plnt-fliphub-api
npx wrangler deploy --config wrangler.jsonc --keep-vars               # or manually: private Worker
npx wrangler deploy --config wrangler.public.jsonc                    # public Worker (fixes the blank portal)
```
Both Workers are compatible with each other and with the previous version in either order. The public portal fix is
independent: deploy `wrangler.public.jsonc` first if you only want the portal back.

## 8. Rollback

Cloudflare → Workers → `plnt-fliphub-api` / `plnt-fliphub-public` → Deployments → previous version → Rollback, or
`git revert` the commit and redeploy. R2 changes are additive and ignored by older code: `public/images.json` entries may carry
`altKey` / `altMarket`; `state/priority.json` gains `bulkCursor` / `bulkAt`; `state/write-idempotency.json` records may carry
`uncertain` / `reason`. Hero index entries use only fields that already existed. **Do not delete the bucket or any object.**
Note that rolling the **public** Worker back to the HEAD version brings back the blank portal.

## 9. Status checklist

**Fixed and verified locally (Node and/or real Chromium):** items 1–9, 11–17 in §3; ClickUp pagination, snapshot preservation
and automatic cron behaviour (existing suites, unchanged and passing, incl. > 100 tasks); administrator-only writes and
cross-site rejection; public privacy (no internal field in `/api/public/catalogue`, private API unreachable from the public host);
no horizontal overflow at 390 / 768 px (employee pages and portal); 8 themes render distinct surfaces in light and dark.

**Implemented, covered only by code review / indirect tests:** the READY/PAUSE fairness slot (#10).

**Implemented but NOT verified on Cloudflare:** everything. Free-plan CPU cost of the new commit guard and bulk scan was not
measured on Cloudflare (local mock only).

**Not done / only partly done (be aware before presenting):**
* A queue-progress panel with *delayed by cooldown / blocked / last progress* counts. Bulk recovery now reports real progress and
  the existing Settings → Images diagnostics remain, but that dedicated panel was not built.
* An Overview card for hero coverage, and a redesign of Task Details / the themes beyond the status colours: the existing
  2.5.0 sections, populated-field highlighting and per-theme gradients were verified visually and left as they are.
* Domain discovery: the existing 2.3 domain registry and approval flow are unchanged and were not re-audited against
  all historical ClickUp links.
* Browser **Back** button is not guarded for unsaved edits (in-app links and tab close are).
* The first-ever write of `state/write-idempotency.json` is not conditional; the in-isolate mutex covers a double-click, but two
  *different* isolates racing on that very first record are not excluded.
* Screenshots were reviewed for 4 of 13 pages; dark mode for one theme.
* Production hero coverage, public product count and employee portfolio counts: **not measured**.

**Requires the website owner / administrator:** sites with invalid origin TLS (525/526/530), sites that forbid framing, and
removed source images cannot be fixed by FlipHub; they are reported as such.
