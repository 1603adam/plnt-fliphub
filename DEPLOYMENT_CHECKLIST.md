# Deployment Checklist — PLNT FlipHub 2.2.1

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
