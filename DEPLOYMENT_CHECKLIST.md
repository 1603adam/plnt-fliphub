# Deployment checklist — 2.6.4
- [ ] `git push origin main`, then `npx wrangler deploy --config wrangler.public.jsonc`
- [ ] `/api/fh/health` reports `2.6.4`
- [ ] Verify task modal Back / Forward / Refresh, URL click-to-edit vs open icon, inline retry payloads, and Activity & Comments
- [ ] Verify Settings → Images shows 4 recovery actions and unresolved failures table
- [ ] Run `cd tests && npm run heroes -- --only all` (dry run) then `--apply` to clear remaining hero backlog

---

# Deployment checklist — 2.6.3
- [ ] `git push origin main`, then `npx wrangler deploy --config wrangler.public.jsonc`
- [ ] `/api/fh/health` shows 2.6.3; reload open FlipHub tabs once
- [ ] Open a task from Tasks: workspace above the list, no Edit Mode button
- [ ] Click a name, status, marketer, assignee, SKU and remarks; each saves in place
- [ ] Change a status and a marketer straight in the Tasks table
- [ ] Create a task: compact modal, then the workspace; the row appears in the list

---

# Deployment checklist — 2.6.2
- [ ] `git push origin main`, then `npx wrangler deploy --config wrangler.public.jsonc`
- [ ] `/api/fh/health` shows 2.6.2
- [ ] Websites filter, Preview devices, Messages groups (`UPGRADE_2.6.2.md` section 5)
- [ ] Hero recovery: dry run, then `--apply`
- [ ] Editing settings, one agreed test task

---

## 2.6.1 — what to deploy
Both Workers; no new bindings, secrets or variables; do not delete R2 objects.
1. `git push origin main`, then `npx wrangler deploy --config wrangler.public.jsonc`.
2. `/api/fh/health` shows 2.6.1; portal cards show only *View Website*; Settings → Images → System figures moves within 15 minutes.
3. With ClickUp writes enabled, test one agreed task first.

## 2.6.0 — what to deploy

**Both Workers need a redeploy.** No new bindings, secrets or variables. Do not delete R2 objects.

1. `git push origin main` deploys the private Worker (Workers Builds). Then run `npx wrangler deploy --config wrangler.public.jsonc`.
2. `/api/fh/health` shows `2.6.0`.
3. Overview → Genuine hero images: "Last recovered" changes within about 15 minutes and the number of products without a hero falls during the day.
4. Portal cards show only *View Website*.
5. Messages opens for the administrator and shows All Teams.
6. ClickUp editing stays off until `CLICKUP_WRITE_ENABLED=1` is set. Try it on one agreed test task first.

# Deployment Checklist — PLNT FlipHub 2.5.0

> In-place patch of 2.4.2. Same deployment root, Worker names, Wrangler configs, R2 bucket, Access, cron and existing env names. Do not delete R2 objects or reset sync. No automatic deploy was performed by this task.

## Before
- [ ] Back up/note current Worker deployment for rollback.
- [ ] Confirm `FLIPHUB_ASSETS`, Access config, ClickUp token and existing role allowlist remain intact.
- [ ] Review `UPGRADE_2.5.0.md` (root cause, security, migration compatibility, limitations).

## Deploy
- [ ] Private: `npx wrangler deploy` (or GitHub Workers Builds).
- [ ] Public: `npx wrangler deploy --config wrangler.public.jsonc`.
- [ ] Optional, only if editing is intended: set private Worker variable `CLICKUP_WRITE_ENABLED=1`; optionally `CLICKUP_WRITE_ROLES=admin`, `CLICKUP_TASK_TYPE_ID`. Ensure token has write permission.
- [ ] Do not change Worker names, routes, bindings, bucket or Access audience/team domain.

## After
- [ ] `/api/fh/health` version `2.5.0`; public Worker read-only.
- [ ] Check Settings → Images diagnostics and wait for automatic hero backlog drain; no routine manual sync required.
- [ ] Verify public portal pagination/Recently added/missing-image cards and unchanged product field contract.
- [ ] Verify admin edit on an approved test task, conflict/partial errors, and check `state/activity.json`.
- [ ] Rollback if needed: redeploy previous 2.4.2 code; additive R2 fields are ignored by 2.4.2; do not delete R2.

# Deployment Checklist — PLNT FlipHub 2.4.2

## 2.4.2 — what to deploy
**Both Workers need a redeploy.** No new bindings, secrets or variables. Do not delete R2 objects or reset synchronisation. `PUBLIC_AUTO_PUBLISH` stays as it is.

```bat
cd /d C:\Users\1603a\plnt-fliphub
git add -A
git commit -m "PLNT FlipHub 2.4.2"
git push origin main
npx wrangler deploy --config wrangler.public.jsonc
```

## 2.4.1 — historical

## 2.4.1 — what to deploy
**Both Workers need a redeploy.** No new bindings, secrets or variables. Do not delete R2 objects or reset synchronisation. `PUBLIC_AUTO_PUBLISH` stays as it is.

```bat
cd /d C:\Users\1603a\plnt-fliphub
git add -A
git commit -m "PLNT FlipHub 2.4.1"
git push origin main
npx wrangler deploy --config wrangler.public.jsonc
```

Push deploys the private Worker through GitHub Workers Builds. The public command is required because portal files changed.

After deploy: `/api/fh/health` shows 2.4.1; `/qa.html` redirects; Integration hero backlog falls over subsequent cron runs; a ClickUp rename appears in the public catalogue without a duplicate card. Full checks: `COMPLETION_2.4.1.md` §5.

## 2.3.3 — historical

## 2.3.3 — what to deploy
**Both Workers need a redeploy.** No new bindings, secrets or variables are required; `PUBLIC_AUTO_PUBLISH` and every
dashboard setting stay as they are (`keep_vars: true`). Do not delete R2 objects, reset synchronisation or recreate
Workers — 2.3.3 reads the existing hero/verification indexes and upgrades them in place.

```bash
# from the repository root, same Cloudflare account
npx wrangler deploy                                   # private plnt-fliphub-api (or push to GitHub → Workers Builds)
npx wrangler deploy --config wrangler.public.jsonc    # public plnt-fliphub-public (portal assets changed)
```

### Files changed in 2.3.3
- `integration/worker.js` — verification queue, failure categories, hero confidence/reassessment/sharing, publication
  rule + names file, Integration/Asset Library/people diagnostics, `POST /api/fh/private/hero/confirm`.
- `integration/public-worker.js` — header comment only (version).
- `frontend/assets/js/{config,api,eligibility,insights,preview,workspace-extra,i18n}.js`, `frontend/assets/css/components.css`.
- `public-portal/index.html`, `public-portal/assets/portal.css`, `public-portal/assets/portal.js`.
- Docs: README, CHANGELOG, PROJECT_STATE, TODO, TESTING_CHECKLIST, DEPLOYMENT_CHECKLIST, CLOUDFLARE_SETUP.
- Tests: new `tests/v233.test.mjs`, `tests/e2e-233.mjs`, `tests/RESULTS-2.3.3.md`; `tests/package.json`, `tests/README.md`.

### Verify after deploying (≈ 30–60 minutes)
- [ ] Private host still redirects to Cloudflare Access; public host opens without login.
- [ ] Integration → Verification queue shows processed links and a stop reason for recent runs.
- [ ] Integration → Public customer catalogue: published equals "eligible now"; excluded products have reasons.



## 0. What is in this package
Same repository layout as before (`frontend/`, `integration/`, `tests/`, `wrangler.jsonc`, docs) plus, new in 2.3.2:
`integration/public-worker.js`, `wrangler.public.jsonc`, `public-portal/` (index.html, preview.html, assets/portal.css,
assets/portal.js), `tests/v232.test.mjs`, `tests/e2e-232.mjs`, `tests/RESULTS-2.3.2.md`. No file was renamed or moved.
Copy the package over the repository root (`git add -A`, commit, push).

## 1. Private employee Worker `plnt-fliphub-api` (existing)
- [ ] Push to GitHub → Workers Builds runs `npx wrangler deploy` (Cron Trigger `*/5 * * * *` registered from `wrangler.jsonc`).
      Manual alternative from the repository root: `npx wrangler deploy`.
- [ ] Secrets unchanged: `CLICKUP_API_TOKEN`, `FLIPHUB_EMPLOYEE_ROLES`. R2 binding `FLIPHUB_ASSETS` → `plnt-fliphub-assets` unchanged.
- [ ] Optional variables (Settings → Variables): `PUBLIC_AUTO_PUBLISH=1` (enable automatic publication — company decision),
      `HERO_UNAVAILABLE_RECHECK_DAYS`, `HERO_REVIEW_RECHECK_DAYS`, `FLIPHUB_PLAN=paid` (only on Workers Paid).
- [ ] Verify: open `/integration.html` as administrator → recent runs; `/assets.html` → coverage bar and categories;
      `/websites.html` → product grid, marketer filter, Show Killed Websites.

## 2. Public customer Worker `plnt-fliphub-public` (new, separate — no Cloudflare Access)
```bash
# from the repository root (same account, same R2 bucket)
npx wrangler deploy --config wrangler.public.jsonc
```
- [ ] First deployment creates the Worker `plnt-fliphub-public` with the static assets from `public-portal/` and the
      R2 binding `FLIPHUB_ASSETS` → `plnt-fliphub-assets` (read-only use by code).
- [ ] Do **not** add this Worker to the Cloudflare Access application — customers must reach it without a login.
      Keep the Access policy on `plnt-fliphub-api` exactly as it is.
- [ ] Variable `EMPLOYEE_PORTAL_URL` (in `wrangler.public.jsonc`): the private portal URL used by the small "Employee access" link.
- [ ] Verify in a private/incognito window: the catalogue opens with no login; products appear only after
      `PUBLIC_AUTO_PUBLISH=1` is set on the private Worker and a scheduled run has passed (≤ 5 minutes on Paid,
      first complete feed after the snapshot and views exist on Free).
- [ ] `https://<public-host>/api/fh/private/snapshot` must return 404 (private APIs are not served by this Worker).

## 3. Rollback
- Private Worker: Cloudflare dashboard → Deployments → roll back to the previous version. R2 data is forward/backward
  compatible; nothing is deleted by 2.3.2.
- Public Worker: delete or roll back `plnt-fliphub-public`; the private application is unaffected.


## A. Before committing
- [ ] Operating profile chosen (`CLOUDFLARE_SETUP.md` §1): Workers Free = nothing to set; Workers Paid = set variable `FLIPHUB_PLAN=paid`.
- [ ] `FLIPHUB_EMPLOYEE_ROLES` entries have `marketerKey` (helmi / qisaidi / zulalif / akhmal) or `teamMemberKey` (ClickUp user ID).
- [ ] Current deployment noted for rollback.

## B. Commit to the existing GitHub repository

### 2.3.0 (from your current 2.2.1 repository)
The package has the same layout as your repository root (`frontend/`, `integration/`, `tests/`, `wrangler.jsonc`, docs).
Copy it over the repository root; no file is deleted or renamed.
- Changed: `integration/worker.js`, `wrangler.jsonc` (comments only), `frontend/assets/js/{api,config,i18n,preview,shell}.js`,
  `frontend/assets/css/components.css`, the employee HTML pages (one added script tag), docs, `tests/`.
- New: `integration/psl.js`, `frontend/assets/js/insights.js`, `frontend/links.html`, `frontend/customer-view.html`,
  `frontend/domains.html`, `tests/v23.test.mjs`, `tests/RESULTS-2.3.md`.
- Your repository also tracks an old `plnt-fliphub.rar`; it is not part of the app. Removing it is optional
  (`git rm plnt-fliphub.rar`) and has no effect on the deployment.

```bash
git checkout -b fliphub-2.3.0
# copy the package contents over the repository root
git status                      # review: only the files listed above
git add -A
git commit -m "FlipHub 2.3.0: complete import, any-domain websites with domain approval, HTTPS causes, directories"
git push -u origin fliphub-2.3.0   # open a pull request and merge into the branch Workers Builds deploys
```
Rollback: revert the merge commit (`git revert -m 1 <merge-commit>`) and push, or use Cloudflare **Deployments → Rollback**
(see `CLOUDFLARE_SETUP.md` §7). R2 data needs no cleanup for a rollback to 2.2.1.

### Earlier: 2.2.1
Replace the contents of `PLNT-FlipHub/` with the 2.2.1 folder.

**Coming from 2.2 (already deployed):** no files to delete. Changed: `integration/worker.js`, `wrangler.jsonc`
(comments only), `frontend/assets/js/{config,i18n,workspace-extra}.js`, docs, `tests/`. New: `tests/free-plan.test.mjs`,
`tests/measure-cpu.mjs`, `tests/fixtures/live-pages.mjs`, `tests/RESULTS-2.2.1.md`.

**Coming from 2.1 — files to delete** (removed in 2.2):
- `PLNT-FlipHub/ASSET_MANIFEST.json`
- `PLNT-FlipHub/frontend/assets/js/local-assets.js`
- `PLNT-FlipHub/frontend/assets/products/grabsini/.gitkeep`
- `PLNT-FlipHub/frontend/assets/products/ordersini/.gitkeep`

**New files**: `frontend/assets/js/shell.js`, `tests/` (local tests, not deployed).

Using git:
```bash
git checkout -b fliphub-2.2.1
# copy the 2.2.1 PLNT-FlipHub folder over the old one
# (only if the repository still has 2.1: git rm the four files listed above)
git add -A PLNT-FlipHub
git commit -m "FlipHub 2.2.1: sync recovery fix, Workers Free profile, Luxana hero discovery"
git push -u origin fliphub-2.2.1   # then merge to the branch Workers Builds deploys
```
Using GitHub in the browser: open `PLNT-FlipHub/` (from 2.1: delete the four files above first), then **Add file → Upload files** and drag the 2.2.1 folders (`frontend`, `integration`, `tests`) and root files (`wrangler.jsonc`, `*.md`, `.gitignore`) keeping their paths.

Never commit: ClickUp token, employee email list, `.env`, Access cookies, ClickUp exports.

## C. After the Workers Build succeeds (live checks)
**2.3.0 additions:** `/api/fh/health` → `version: "2.3.0"`; then the 10 manual checks in `TESTING_CHECKLIST.md`.
- [ ] **Settings → Trigger events** shows cron `*/5 * * * *`.
- [ ] `/api/fh/health` → `version: "2.2.1"`, `configured.r2: true`; `snapshot.ready: true` within 5 min (Paid) or ~1 h (Free, or immediately if a 2.2 snapshot already exists).
- [ ] `/integration.html` (admin): **Operating profile** is what you chose; last successful sync is recent; ~881 tasks; **Last run** shows ClickUp calls, estimated CPU and R2 calls.
- [ ] **Free profile only:** Workers & Pages → `plnt-fliphub-api` → **Logs** (or Observability) for the scheduled runs: no "Exceeded CPU Limit" / Error 1102. If they appear repeatedly, set `FLIPHUB_PLAN=paid` on Workers Paid, or lower `FREE_TICK_CPU_MS` to 3–4.
- [ ] Open Dashboard → Websites → Tasks → Dashboard: switches instantly; DevTools Network shows no `/private/snapshot` calls while switching.
- [ ] Topbar shows **Connected · Updated …** and **Next HH:MM**.
- [ ] Change a test task in ClickUp (e.g. status) → it appears in FlipHub without refreshing (Paid ~5–6 min; Free ~5–10 min).
- [ ] Each marketer account sees only their own tasks; a task with "Qi Saidi | Digital Marketer" shows Qi Saidi.
- [ ] A website-team account sees only its Website Assignee tasks (plus unassigned).
- [ ] Incognito: `/dashboard.html`, `/api/fh/private/snapshot`, `/assets/js/shell.js`, `/api/fh/private/assets/...` are blocked.
- [ ] `/integration.html` as a marketer → 403.
- [ ] **Real pages:** RUNNING products on toothachespray / kerepekngaku / purehairtonic / kunyitgummies .kedaisini.com show **Verified HTTPS**, their live preview loads in Websites → Visual view and Preview, and their card shows the hero poster (the same image as the top of the landing page) once imported. Refresh the page and navigate away and back: previews and images stay.
- [ ] **Asset Library → Image diagnostics:** anything listed has a readable reason (e.g. no hero slot, no images, page returned an error). No card says "Loading".
- [ ] Homepage `/` as an employee shows the Website Gallery; logged out shows "Public catalogue not published" without Retry.
- [ ] No response contains the ClickUp token or PW/Username values (spot-check task details).

## D. If something is wrong
Rollback from **Deployments** (see `CLOUDFLARE_SETUP.md` §7).
