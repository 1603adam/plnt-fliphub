# PLNT FlipHub 2.6.3 — Interactive Task Workspace

Built in place on 2.6.2. **Nothing was committed, pushed or deployed; no GitHub or Cloudflare change was made by this update.**
Production already has `CLICKUP_WRITE_ENABLED=1` and `CLICKUP_WRITE_ROLES=admin`; nothing new has to be configured.

## 1. What changed
| Area | Before | Now |
|---|---|---|
| Editing a field | A global **Edit Details** button switched the whole page into an editing form, then Save applied everything. | Click the value itself (or its pencil, or the whole field box) and edit that one field. There is no Edit Mode. |
| Where a task is opened | Navigating to a separate page lost filters, sorting and scroll position. | A floating **task workspace** above the page. The list stays visible behind a dimmed overlay and is exactly as it was on close. |
| Saving | One save for all fields. | Drop-downs, people, toggles and dates save at once; text saves with Enter (Ctrl+Enter for multiline); Esc cancels. A long text editor has Save and Cancel. The old value stays until ClickUp confirms, then a small "Saved" mark appears. |
| Failures | One generic message. | The field itself says "Could not save" with the server's reason and a **Retry**; what you typed is kept. A conflict offers **Reload**. |
| Tasks table | "Edit details" link per row. | The status badge, marketer cell and website-assignee cell open a small picker right on the row; the product name opens the workspace. **Create task** opens a compact modal; the new task appears in the list and opens in the workspace. |
| Version | 2.6.2 | 2.6.3 everywhere (`config.js`, every HTML asset link, Worker version). |

### Field types and controls
Text (product name, SKU, links) · coloured status drop-down · priority with flags · searchable multiple employee selector for marketers and website assignees · category drop-down · numeric / currency input · date picker · toggle for HTML Order Form, Pixel Order Form and Request Sample · expandable multiline editor for description, remarks and content brief · searchable tag selector with new tags.
Real ClickUp option IDs, user IDs and field types are used. Marketers are sent as ClickUp **user IDs**; website assignees as `{add, rem}`. Only the approved editable fields are ever shown or sent, and every rule is checked again on the server.

### The task workspace
- Opens from the Tasks table, Websites cards, Website table, employee portfolios, Overview and recent projects, shared task cards and notifications; one controller (`FH.taskModal`) serves every page.
- Header: product name (editable), status (editable), SKU, Open in ClickUp, full screen, close. Sections and field grouping are the existing ones.
- Filled fields are tinted with stronger values; empty fields stay quiet and are still clickable to add a value. "Show all fields" is unchanged.
- Escape cancels an open field first, then closes. Closing with an unsaved text edit asks first. Focus goes back to the row, card or link that opened it.
- The workspace puts `?task=<id>` in the address: browser Back closes it; a reload or a shared address opens it again. Links marked `data-full-page` and the old `task-details.html` page still work as before.
- Desktop: about 88% of the width, up to 1500 px. Phone: a full-screen sheet. Pickers are clamped inside the screen.
- The page behind cannot scroll while the workspace is open.

### Improvements to existing behaviour that were needed on the way
- A task created a moment ago (in ClickUp, not yet in the synced snapshot) can be edited at once: field options load from the list record and the server validates against the live task.
- The field pencil can no longer cover the options in the header; a picker is measured and clamped before it is shown.

## 2. Files
**New:** `tests/e2e-263.mjs`, `UPGRADE_2.6.3.md`.
**Changed:** `integration/worker.js` (version), `frontend/assets/js/{dashboard,shell,editor,config,i18n}.js`, `frontend/assets/css/{components,layout}.css`, version strings in `frontend/*.html` and `public-portal/*.html`, `tests/{e2e-251,e2e-260,e2e-262,mocks}.mjs`, `tests/package.json`, and the documentation files.
**Unchanged:** directory structure, filenames, routes, Worker names, Wrangler files, Access, R2 layout, ClickUp endpoints, hero logic, messaging, public portal.

## 3. Test results
| Check | Result |
|---|---|
| Node suites (`npm run test:all`, 15 files) | 170 / 170 |
| Browser suite 2.5.1 (existing) | 17 / 17 |
| Browser suite 2.6.0 (existing) | 21 / 21 |
| Browser suite 2.6.2 (existing) | 11 / 11 |
| Browser suite 2.6.3 (new, 14 scenarios) | 14 / 14 |
| JavaScript syntax (all frontend and integration files) | pass |
| `next typegen`, `tsc --noEmit`, `next build` | pass |

The new suite drives the real Worker and the real frontend in Chromium with mock ClickUp, Access and R2: opening a task from the Tasks table with the list still behind it, renaming in place, the coloured status picker, the searchable marketer selector (ClickUp user IDs), website assignee as `{add, rem}`, filling an empty SKU, adding a website link, multiline remarks with Save and Cancel, a 502 on save with the typed value kept and a working Retry, a background refresh during an edit, Escape in two steps, closing with filters and scroll position intact and focus back on the row, browser Back, New Task through the modal with a double click creating one task, status / marketer / assignee pickers in the table, a read-only marketer refused by the server (403 `WRITE_ROLE_NOT_ALLOWED`), and the phone sheet at 390 × 844.

Changed existing tests, each because the requirement changed: the global Edit button is gone (`e2e-251`, `e2e-260`, `e2e-262`), a task now opens in the workspace instead of a new page, and the release version is 2.6.3 (`v262`). No assertion was relaxed.

## 4. Deployment
`git push origin main` (private Worker through Workers Builds), then `npx wrangler deploy --config wrangler.public.jsonc`. Check `/api/fh/health` shows `2.6.3` and reload open tabs once. No variable or secret changed. Roll back with Cloudflare → Deployments → previous version, or `git revert`.

## 5. Not done / limits
- **Task comments:** the existing ClickUp integration has no comments endpoint and no write permission for one, so the workspace shows FlipHub's own activity history (edits, hero changes) and does not invent comments. General employee Messages stay separate.
- **Bulk edit:** kept as a secondary "Edit all fields" button inside the workspace and on the task page; ordinary editing never needs it.
- **Production checks:** everything behind Cloudflare Access (real write permission, real employee accounts) is still unverified from here.
