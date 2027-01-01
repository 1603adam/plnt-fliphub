# Cloudflare Setup — PLNT FlipHub 2.3.3

Everything below is done in GitHub and the Cloudflare Dashboard. No local server is needed.

> **Preserved resources — do not change**
> - Worker `plnt-fliphub-api` · `https://plnt-fliphub-api.1603adam.workers.dev`
> - ClickUp Workspace `90181243587` · List `901815189131`
> - Access team domain `https://billowing-bread-61b2.cloudflareaccess.com` · AUD `34566cfa…388b9b`
> - Secret `CLICKUP_API_TOKEN`, R2 binding `FLIPHUB_ASSETS` → bucket `plnt-fliphub-assets`, `preview_urls: false`, `keep_vars: true`
>
> Do not recreate the Worker, rotate the ClickUp token, change the deployment URL or disable Cloudflare Access.

## 1. Choose the operating profile (Workers Free or Workers Paid)
2.2.1 synchronizes ClickUp in a **Cron Trigger** every 5 minutes and works in small resumable steps.

Official limits (developers.cloudflare.com/workers/platform/limits, checked 20 Dec 2026): **Workers Free** allows
10 ms CPU per invocation (HTTP and Cron), 50 external subrequests and 1,000 calls to Cloudflare services (R2) per
invocation. **Workers Paid** allows 30 s CPU by default and 10,000 subrequests.

| | Workers Free (default, `FLIPHUB_PLAN` unset or `free`) | Workers Paid (`FLIPHUB_PLAN=paid`) |
|---|---|---|
| Per run | estimated CPU budget 5 ms, ≤ 40 external requests, ≤ 800 R2 calls | larger batches, whole snapshot in one run |
| First complete snapshot | ~12 scheduled runs (~1 hour) | first run |
| ClickUp edits visible | next run (+ one run for other roles' views) | next run |
| Full reconciliation | every 6 h | every 30 min |
| First HTTPS/hero backlog (~900 products) | days (RUNNING/READY first) | hours |
| Verified on Cloudflare | **no** — measured locally only (median 3.2 ms, p95 5.8 ms; a few one-time steps 9–13 ms) | not on Cloudflare either; no CPU risk for this workload |

**Recommendation for the internship demo:** start on Free. After deploying, open `/integration.html` as admin
within ~1 hour: **Tasks in snapshot** should show the full count and **Last run** should show recent runs. If the
first snapshot does not complete (the job page number stops advancing) or Cloudflare's Worker logs show
"Exceeded CPU Limit" (Error 1102), switch to Workers Paid and set `FLIPHUB_PLAN=paid` (Settings → Variables;
`keep_vars` keeps it across deploys). No code change is needed.

## 2. Before deploying
1. **Back up**: Workers & Pages → `plnt-fliphub-api` → Deployments — note the current deployment so you can roll back.
2. **Settings → Bindings**: confirm `FLIPHUB_ASSETS` is bound to `plnt-fliphub-assets`. It is reused for the snapshot; no new bucket or database is needed.
3. **Settings → Variables and Secrets**: confirm `CLICKUP_API_TOKEN` and `FLIPHUB_EMPLOYEE_ROLES` exist (do not reveal values).

## 3. Employee roles (`FLIPHUB_EMPLOYEE_ROLES`, secret)
Role filtering depends on these keys. Check every entry:

```json
{
  "admin@your-company":   { "role": "admin",        "name": "Amir" },
  "helmi@your-company":   { "role": "marketer",     "name": "Helmi",    "marketerKey": "helmi" },
  "qi@your-company":      { "role": "marketer",     "name": "Qi Saidi", "marketerKey": "qisaidi" },
  "zul@your-company":     { "role": "marketer",     "name": "Zul Alif", "marketerKey": "zulalif" },
  "akhmal@your-company":  { "role": "marketer",     "name": "Akhmal",   "marketerKey": "akhmal" },
  "web1@your-company":    { "role": "website_team", "name": "Aina",     "teamMemberKey": "<ClickUp user ID of this person>" }
}
```
- `marketerKey` must be exactly `helmi`, `qisaidi`, `zulalif` or `akhmal`. Marketers only see tasks where their **verified ClickUp user ID** is a native assignee.
- `teamMemberKey` should be the person's **ClickUp user ID** as used in the *Website Assignee* field (username or display name also work, but the ID is safest). Website team members see tasks assigned to them plus tasks with no Website Assignee (unchanged from 2.1).
- Unknown emails are denied. A marketer without `marketerKey` (or website team member without `teamMemberKey`) gets "role mapping required".
- Removing an email takes effect on the next request; an open browser shows **Access removed** within one poll (~45 s).

## 4. Deploy through the existing GitHub repository
Workers Builds is already connected with root directory `PLNT-FlipHub`. Commit the new files (see `DEPLOYMENT_CHECKLIST.md`) and the build runs `npx wrangler deploy`, which also registers the Cron Trigger from `wrangler.jsonc`.

After the build finishes, check **Workers & Pages → `plnt-fliphub-api` → Settings → Trigger events**: there should be one cron `*/5 * * * *`. If it is missing, add it there manually with the same schedule.

## 5. Optional settings
| Variable / binding | Default | Purpose |
| --- | --- | --- |
| `IMAGES` binding (Cloudflare Images) | not set | Real 640 px WebP thumbnails. Without it the stored original is used and labelled "Original used as thumbnail". Enable by adding an Images binding named `IMAGES` (and uncommenting it in `wrangler.jsonc`). |
| `SYNC_INTERVAL_MINUTES` | 5 | Keep equal to the cron schedule (used for "next sync" and stale detection). |
| `FLIPHUB_PLAN` | `free` | `free` (small steps for Workers Free) or `paid` (larger batches). |
| `FREE_TICK_CPU_MS` | 5 | Free profile: estimated CPU budget per run (2–9). Lower it if Cloudflare reports CPU-limit errors. |
| `FULL_RECONCILE_MINUTES` | free 360 / paid 30 | How often a full pass detects archived/deleted tasks. |
| `TICK_FETCH_BUDGET` | free 40 / paid 150 | External requests per background run (ClickUp + HTTPS checks + image downloads). |
| `VERIFY_BATCH` / `HERO_BATCH` | free 10 / 3 · paid 80 / 12 | HTTPS checks and hero imports per run. |
| `VERIFY_TTL_HOURS` | 168 | Re-verify successful HTTPS results after 7 days. |
| `MARKETER_USERS_JSON` | not set | Extra ClickUp user IDs per marketer (the 4 verified IDs are built in). The admin Team page saves the same mapping to R2. |
| `PUBLIC_APPROVAL_FIELD_ID` | not set | Keep empty: the public catalogue stays disabled until publication is approved. |
| `VERIFY_FAILED_RECHECK_HOURS` | 24 | 2.3: how often a failed HTTPS check (e.g. HTTP 525) is tried again. |
| `KNOWN_WEBSITE_TEAM` | `Hasnul,Iskandar,Nadeel,Farah,Arisya` | 2.3: first names always shown in the employee directory (matched to ClickUp names; IDs are learned from ClickUp). |
| Domain approvals | — | 2.3: managed on the **Domains** page and stored in R2 `config/domains.json`; no variable or redeploy needed. `APPROVED_DOMAINS` remains the built-in list (kedaisini.com, grabsini.com, ordersini.co). |

## 6. First run after deployment
1. **Paid:** the first run builds the snapshot within 5 minutes. **Free:** about 12 scheduled runs (~1 hour); pages show "Preparing first snapshot… This page updates by itself." meanwhile. Nobody needs to press anything.
2. Open `/integration.html` as admin: **Operating profile**, **Last successful sync**, **Tasks in snapshot ≈ 881**, **Last run** with ClickUp calls, estimated CPU and R2 calls.
3. HTTPS verification and hero import then work through the backlog automatically (RUNNING first, then READY, then PAUSE). Hero images are read from the landing page HTML that Luxana serves at `https://form.luxana.app/api/order-forms/slug/<host>` (read-only GET; no configuration needed). Progress and per-product reasons are on **Asset Library → Image diagnostics**.

## 7. Rollback
Workers & Pages → `plnt-fliphub-api` → **Deployments** → previous deployment → **Rollback**. 2.2/2.2.1 only add R2 keys (`snapshot/`, `sync/`, `state/`, `verification/`); 2.1 ignores them, and existing hero objects are left in place. 2.2.1 reads the 2.2 indexes and upgrades them to the compact format on their next write. **Rolling back from 2.2.1 to 2.2:** first delete `state/hero-index.json` and `state/verification-index.json` in the R2 bucket (2.2 cannot read the compact format); 2.2 then rebuilds hero state from the stored images and re-verifies links automatically. Rolling back to 2.1 needs no cleanup. **Rolling back from 2.3.0 to 2.2.1:** no cleanup; 2.2.1 ignores the new R2 objects and reads the 2.3 hero index (new images carry their `products/…` key explicitly). Links on newly approved domains simply stop being shown, as before.


## 8. Public Customer Portal (new in 2.3.2) — separate Worker, no login
The customer catalogue runs on its **own** Worker so the private employee Worker can stay fully behind Cloudflare Access.

| Item | Value |
|---|---|
| Worker name | `plnt-fliphub-public` (from `wrangler.public.jsonc`) |
| Entry point | `integration/public-worker.js` |
| Static files | `public-portal/` (index.html, preview.html, assets/portal.css, assets/portal.js) |
| R2 binding | `FLIPHUB_ASSETS` → the existing bucket `plnt-fliphub-assets` (the code only reads `public/catalogue.json`, `public/images.json` and published hero objects; it never writes, lists or deletes) |
| Secrets | none — no ClickUp token, no Access configuration, no employee roles |
| Variables | `EMPLOYEE_PORTAL_URL` (link target of the small "Employee access" button) |
| Access | **not** protected — do not add this Worker to the Access application |

### 8.1 Deploy
```bash
npx wrangler login                      # once, same Cloudflare account
npx wrangler deploy --config wrangler.public.jsonc
```
The command prints the public URL (`https://plnt-fliphub-public.<account>.workers.dev`). A custom domain can be
attached later in Workers → Settings → Domains & Routes without any code change.

### 8.2 Enable automatic publication (company decision)
On the **private** Worker `plnt-fliphub-api` → Settings → Variables and Secrets, add `PUBLIC_AUTO_PUBLISH = 1`
(kept by `keep_vars`). From the next scheduled run the private Worker writes `public/catalogue.json` and
`public/images.json`:
- published: products whose ClickUp status is **RUNNING now**, on an approved domain, with a verified HTTPS website;
- removed automatically when the status becomes PAUSE, KILL, READY, REQUEST, PLANNING, IN PLANNING, PENDING FORM or
  COMPLETE, or when the website fails verification;
- fields: product name, category, approved website URLs, market availability, genuine hero image — nothing else.
Set the variable to `0` (or remove it) to unpublish everything on the next run.

### 8.3 What the public portal can and cannot do
- It can show published products, search/filter them, switch EN/BM and themes, open the website, and preview it in a
  device frame. If a website refuses embedding (X-Frame-Options / CSP), the preview shows the genuine stored hero and an
  **Open website** button — FlipHub never strips those protections.
- It cannot reach `/api/fh/*`, employee pages or private images; such paths return 404 on the public host.

## 9. Variables added by 2.3.2 (private Worker, optional)
`PUBLIC_AUTO_PUBLISH` (unset/0 = off), `HERO_UNAVAILABLE_RECHECK_DAYS` (3), `HERO_REVIEW_RECHECK_DAYS` (14).

## 10. Variables added by 2.3.3 (private Worker, optional)
`HERO_REASSESS_DAYS` (21) — how often confident hero images are re-checked against their page;
`HERO_REASSESS_WEAK_DAYS` (7) — re-check interval for low-confidence images. Defaults suit Workers Free; nothing else
changes. Both Workers must be redeployed for 2.3.3 (see DEPLOYMENT_CHECKLIST.md).


## 9. PLNT FlipHub 2.5.0 — optional new variables (private Worker only)
No new secrets/bindings/DB are required. Existing Worker names, R2 bucket and Access settings are unchanged.
- `CLICKUP_WRITE_ENABLED` — default OFF. Set `1` only when the administrator explicitly authorizes ClickUp editing. The API token must have write permission for the configured Workspace/List; otherwise FlipHub returns `CLICKUP_WRITE_FORBIDDEN`.
- `CLICKUP_WRITE_ROLES` — optional comma-separated allowlist of roles (`admin`, `marketer`, `website_team`), default `admin`. Future roles remain read-only unless explicitly enabled here.
- `CLICKUP_TASK_TYPE_ID` — optional numeric ClickUp custom task type. When unset, the private Worker discovers it from the first task in the configured List (fallback `0` = Task).
The public Worker remains read-only and receives no ClickUp credentials. Activity records are stored in R2 `state/activity.json` (last 200, field names only).

## Enabling administrator ClickUp writes (2.5.0 corrected)
Writes are **off** until you decide otherwise; nothing else needs to change.
1. Confirm the `CLICKUP_API_TOKEN` secret belongs to a ClickUp user allowed to edit the List `901815189131`.
2. On `plnt-fliphub-api` → Settings → Variables and Secrets add `CLICKUP_WRITE_ENABLED = 1` (kept by `keep_vars`).
3. Leave `CLICKUP_WRITE_ROLES` **unset**. Unset means administrator only. Only the Cloudflare Access email mapped to `role: "admin"` in `FLIPHUB_EMPLOYEE_ROLES` can edit or create tasks.
4. Open a Task Details page → **Edit Details**; change a field on a task you are happy to modify; Save; confirm the change in ClickUp and in Settings → Sync → Activity.
5. Extra roles are explicit: `CLICKUP_WRITE_ROLES = admin,website_team`. An invalid value (for example a typo) now allows **nobody**; it never widens access. Former employees shown in portfolios never receive access from being displayed.
To switch writes off again, delete `CLICKUP_WRITE_ENABLED`.

## Messaging accounts (2.6.0)

No new binding, secret or variable is needed. To let an employee use Messages:

1. Add the email to the Cloudflare Access policy of the private Worker.
2. Add it to `FLIPHUB_EMPLOYEE_ROLES`: marketers with `marketerKey` (`helmi`, `qisaidi`, `zulalif`, `akhmal`), website team members with `teamMemberKey` (their ClickUp user ID, or `hasnul`, `adamiskandar`, `nadeel`, `farah`, `arisha`).
3. Open **Messages → Accounts** as administrator. If the account is not linked automatically (for example because only a ClickUp ID is configured), choose the employee.

Removing an account from the allowlist ends its access at once. Messages are stored under `messages/` in the private bucket.

Optional: `HERO_LANE_CPU_MS` (default 7.5, allowed 4–9.5) limits the estimated CPU of a hero turn on Workers Free.
