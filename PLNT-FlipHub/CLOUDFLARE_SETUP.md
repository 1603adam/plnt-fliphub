# Cloudflare Setup — Browser-Only Deployment Guide

No local terminal commands, CMD, or local servers are needed. Every deployment step runs inside your browser using **GitHub** and the **Cloudflare Dashboard**.

> **Preserved Existing Resources**
> - Worker name: `plnt-fliphub-api`
> - Worker URL: `https://plnt-fliphub-api.1603adam.workers.dev`
> - ClickUp Workspace ID: `90181243587`
> - ClickUp List ID: `901815189131`
> - Cloudflare Access Team Domain: `https://billowing-bread-61b2.cloudflareaccess.com`
> - Cloudflare Access Audience (AUD): `34566cfa4eac002328a1bc4f84ec3093d976888141db4689d9e8ac4baa388b9b`
> - Existing bindings: `CLICKUP_API_TOKEN` (Secret), `CLICKUP_WORKSPACE_ID`, `CLICKUP_LIST_ID`, `FLIPHUB_TEST_KEY` (temporary secret), `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`
>
> **Do not recreate the Cloudflare account, rotate `CLICKUP_API_TOKEN`, or disable Cloudflare Access.**

---

## 1. Back Up Existing Worker Before Migrating
1. Open **Cloudflare Dashboard → Workers & Pages → `plnt-fliphub-api`**.
2. Click **Edit code** and copy the current working Worker code into a private local text file as your rollback backup.
3. Under **Settings → Variables and Secrets**, confirm the existing variable names (do not expose secret values).

---

## 2. Create a Private GitHub Repository (Browser-Only)
1. Sign in to GitHub in your browser and click **New repository**.
2. Set repository visibility to **Private** (e.g. `plnt-fliphub`).
3. Upload the contents of `PLNT-FlipHub/` directly through GitHub's web uploader (**Add file → Upload files**), preserving folder paths:
   - Root HTML files (`index.html`, `login.html`, `dashboard.html`, etc.)
   - `assets/` (CSS, JS, local hero images, thumbnails, logos)
   - `integration/worker.js`
   - `wrangler.jsonc`, `.assetsignore`, `.gitignore`
   - Documentation (`README.md`, `CLOUDFLARE_SETUP.md`, etc.)
4. **Never upload or commit**:
   - `CLICKUP_API_TOKEN` or `FLIPHUB_TEST_KEY`
   - Real employee email allowlist JSON (`FLIPHUB_EMPLOYEE_ROLES`)
   - `.env` files, Access cookies, or live ClickUp exports

---

## 3. Connect Existing Worker via Cloudflare Workers Builds
1. Open **Cloudflare Dashboard → Workers & Pages → `plnt-fliphub-api` → Settings → Builds**.
2. Click **Connect a repository**, authorize GitHub, and select your private `plnt-fliphub` repository.
3. Configure build settings:
   - **Root directory**: `/` (the root containing `wrangler.jsonc`)
   - **Build command**: *(leave blank — zero npm/compilation needed)*
   - **Deploy command**: `npx wrangler deploy` *(runs inside Cloudflare's hosted environment; you never run it locally)*
4. Save build settings without overriding secrets yet.

---

## 4. Configure Environment Bindings & `FLIPHUB_EMPLOYEE_ROLES`
Open **Worker → Settings → Variables and Secrets** and verify/preserve existing bindings:

| Binding Name | Type | Value / Purpose |
| --- | --- | --- |
| `CLICKUP_API_TOKEN` | **Secret** | Existing ClickUp token *(keep intact)* |
| `CLICKUP_WORKSPACE_ID` | Text | `90181243587` |
| `CLICKUP_LIST_ID` | Text | `901815189131` |
| `CF_ACCESS_TEAM_DOMAIN` | Text | `https://billowing-bread-61b2.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | Text | `34566cfa4eac002328a1bc4f84ec3093d976888141db4689d9e8ac4baa388b9b` |
| `FLIPHUB_EMPLOYEE_ROLES` | **Secret / Encrypted Text** | Authorised email → display name + role allowlist *(see below)* |
| `MARKETER_USERS_JSON` | Text *(optional)* | Verified ClickUp user IDs for `helmi`, `qisaidi`, `zulalif`, `akhmal` |
| `PUBLIC_APPROVAL_FIELD_ID` | Text *(optional)* | Verified ClickUp custom field ID for public catalogue gating *(leave empty to keep auto-publication disabled)* |

### Example `FLIPHUB_EMPLOYEE_ROLES` (use real PLNT.co / intern emails in Cloudflare only)
```json
{
  "intern-admin@example.com": { "role": "admin", "name": "Intern Admin" },
  "marketer1@example.com": { "role": "marketer", "name": "Helmi", "marketerKey": "helmi" },
  "developer1@example.com": { "role": "website_team", "name": "Hasnul", "teamMemberKey": "hasnul" }
}
```
- **Allowed roles**: `admin`, `marketer`, `website_team`.
- Unknown authenticated identities or missing `FLIPHUB_EMPLOYEE_ROLES` are **denied by default**.
- `admin` is required for `integration.html`, `/api/fh/schema`, Marketer ID mapping review, and Asset Library caching.

---

## 5. Deploy & Verify Connected Authentication
1. Trigger deployment from **Workers Builds** in Cloudflare Dashboard.
2. While signed in via Cloudflare Access, visit:
   - `https://plnt-fliphub-api.1603adam.workers.dev/api/fh/health` → `success: true`, `configured.clickup: true`, `configured.access: true`, `configured.roles: true`
   - `/api/fh/me` (and `/api/fh/private/session`) → returns your verified email, display name, and mapped role
   - `/login.html` → **Connected Access** shows your verified session and opens `dashboard.html`
   - `/integration.html` → opens for `admin`, returns `403` for `marketer` or `website_team`
   - `/tasks?page=0&summary=true` → returns paginated ClickUp tasks without `PW`
3. In an incognito/unauthenticated browser, verify `/dashboard.html`, `/api/fh/private/tasks`, `/api/fh/private/session`, and `/assets/js/workspace-data.js` are blocked (`401`/`403` or Access login prompt).

---

## 6. Clean Up Temporary Diagnostic Authentication
Only **after** Step 5 passes completely:
1. Delete the temporary **`FLIPHUB_TEST_KEY`** secret in Worker Settings.
2. Keep `CLICKUP_API_TOKEN`, `CLICKUP_WORKSPACE_ID`, `CLICKUP_LIST_ID`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, and `FLIPHUB_EMPLOYEE_ROLES`.

---

## 7. Separate Public Catalogue Deployment (Do Not Expose Protected Worker)
Because Cloudflare Access protects the `plnt-fliphub-api` Worker:
- **Employee Connected Deployment**: stays on `plnt-fliphub-api` behind Cloudflare Access.
- **Public Customer Catalogue**: upload only the strictly public files (`index.html`, `explore.html`, `preview.html`, `compare.html`, `404.html`, `assets/css/`, `assets/images/`, `assets/products/`, `assets/heroes/`, `assets/thumbnails/`, and public JS files with `publicOnly: true` in `config.js`) to separate static hosting. Never upload `workspace-data.js`, `auth.js`, `dashboard.js`, `integration/`, or employee HTML files to an unprotected public host.

---

## 8. Rollback
If any issue occurs after deployment:
1. Open **Workers & Pages → `plnt-fliphub-api` → Deployments**, choose the previous working deployment, and click **Rollback**.
2. Or restore your backed-up Worker code via **Edit code**.
