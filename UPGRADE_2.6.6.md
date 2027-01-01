# PLNT FlipHub 2.6.6 — Emergency Functional Correction, Workspace Usability & Hero Image Recovery

Release version: **PLNT FlipHub 2.6.6**. Baseline: the corrected 2.6.5b implementation in this repository.
No rebuild, no new framework, no new database, no new authentication. Existing Worker names, R2 bucket and
object keys, ClickUp IDs, employee identities, messages, manual hero overrides, queues, themes and languages are
untouched. Nothing was committed, pushed or deployed automatically.

---

## 1. Confirmed root causes

| # | Symptom reported | Root cause found in the code |
|---|---|---|
| 1 | A status with 300+ tasks pushed every other workflow status off screen | `frontend/assets/js/tasksviews.js` (2.6.5) rendered **collapsible accordion groups** in one long page. Expanding `RUNNING` inserted all its rows above `PAUSE`/`READY`. |
| 2 | Two "Show killed tasks" controls | The group toolbar had `data-fh-killed` **and** the archive section had `data-fh-show-killed`; both toggled the same filter. |
| 3 | Marketers could not create tasks | `handleTaskCreate()` began with `if (user.role !== "admin") throw CREATE_NOT_ALLOWED`, and `canCreate` was literally `user.role === "admin"`. There was no operation-scoped permission. |
| 4 | Catalogue "Load more products" was ineffective | `renderHome()` re-rendered the **whole grid** (`grid.innerHTML = …`) on every "+24", re-creating every card and image, so browsing the whole catalogue was slow and manual. |
| 5 | "Images first" sorting | `sort` defaulted to `"images"`, pushing products with missing heroes to the end instead of repairing them. |
| 6 | Search could not find products that were not rendered, and only matched name/category | Portal search used `p.name + p.category` only, and the employee workspace had no index at all — every view re-filtered the full snapshot on each keystroke without ranking. |
| 7 | Hero items retried the same failing strategy | A page whose content is JavaScript-rendered produced `CLIENT_RENDERED` and was scheduled for the *same* static HTML extraction again after backoff; nothing marked it as requiring rendered-browser recovery. |
| 8 | Placeholder noise | `neutralPlaceholder()` printed the product name in large type inside the missing-image area, duplicating the name already shown under the card. |

---

## 2. Implemented fixes

### 2.6.6 §2 — one Killed control, no duplicated archive toggle
Both `Show killed tasks` controls were deleted. `Killed` is now a first-class item in the persistent workflow
navigation (`All active tasks`, `New`, `In Planning`, `Request`, `Pending Form`, `Ready`, `Running`, `Pause`,
`Killed`) with its own accurate count. `KILL` never appears in the default active results; selecting another
status leaves the Killed view immediately. `COMPLETE` is **not** offered as a workflow option and its tasks are
not modified, merged into the Killed count, or deleted — the footer states both archive counts separately
(`Archived: N Killed · M Complete — hidden from active results`).

### 2.6.6 §3 — split-panel Tasks workspace (replaces the accordion)
* **Sticky toolbar**: global search, one Create Task button, Marketer / Website Assignee / Market filters, sort
  and a compact List · Board · Table selector (no duplicated counts beside the selector).
* **Left workflow navigation** (220 px, `position: sticky`, own scroll): every status with its count and the
  existing semantic colour. It stays visible while the results scroll, so `Pause`, `Ready` and `Running` are
  always reachable — even while a status with 300+ tasks is displayed.
* **Main results panel**: compact rows — thumbnail, name, SKU/category, Marketer, Website Assignee, MY/SG
  availability, priority, relative last-updated, coloured status badge. Clicking a row opens the existing task
  modal; filters, selected status, view and scroll position survive closing it.
* **Bounded rendering**: rows are inserted 60 at a time and the next chunk loads through an
  `IntersectionObserver` sentinel, so a 942-task status never creates 942 DOM rows.
* **Board**: independently scrolling status columns (`max-height` + own overflow), grouping by Status /
  Marketer / Website Assignee, and real authorised drag updates that return the card to its confirmed lane when
  ClickUp rejects the change.
* **Table**: the original directory mount, unchanged, still available.
* **Responsive**: under 1024 px the sidebar becomes a horizontally scrollable status strip; search and Create
  Task stay visible; no horizontal overflow.

### 2.6.6 §4 — fast task and website discovery
`FH.views.index()` builds one local index from the synchronized snapshot (name, SKU, MY/SG domains, full URLs,
marketer names, assignee names, category/niche) and `FH.views.search()` ranks matches: exact name/SKU → name
prefix → name/SKU phrase → other-field phrase → all-token match. Matching is case-insensitive and ignores
punctuation. Search is debounced (~180 ms) and never calls ClickUp per keystroke. When a status is selected, the
result pane says so and offers **Search all active tasks**; killed matches are indicated with
**"N additional matches in Killed"**. Clear search, Clear filters (which really resets every filter), a compact
result count and a helpful empty state are included.

### 2.6.6 §5 — clearer Overview hierarchy
The existing dashboard is kept; the KPI area is unchanged in structure (primary cards, secondary pills, workload
bar, per-person workload, attention list, compact hero health) and every metric still links to its filtered
view. The 2.6.6 work on the dashboard was limited to the bug fix that a background snapshot refresh could call
`canWrite` before it was defined, and removing the duplicated "Show killed" wording.

### 2.6.6 §6/§7 — real ClickUp task creation for verified marketers
* New **operation-scoped permission**: `CLICKUP_CREATE_ROLES` (default `admin`). Setting
  `CLICKUP_CREATE_ROLES=admin,marketer` lets verified marketers create tasks **without** adding them to
  `CLICKUP_WRITE_ROLES`, so they gain no edit rights over existing ClickUp tasks.
* `CLICKUP_WRITE_ENABLED=0` still disables **every** write (including creation). An explicit but unusable
  `CLICKUP_CREATE_ROLES` value **fails closed** and the response explains the required configuration.
* `assertCreator()` re-checks the same-origin guard and rate limit; the identity always comes from the verified
  Cloudflare Access JWT, never from the browser profile or the request body.
* **Marketer self-assignment is enforced on the server**: the marketer's own ClickUp user ID(s) are read from
  the marketer map and forced into `marketerIds`; a request naming another marketer is refused with
  `IMPERSONATION_NOT_ALLOWED`. Former employees cannot create (their role is not in the create list) and
  customers never reach the private endpoint.
* `session` and `task options` now report `canCreateTask` / `createReason`, so the single Create Task button is
  shown only to users who can really use it. Creation keeps its existing idempotency (request ID + lease +
  payload hash), so a double click, timeout or retry cannot create two ClickUp tasks, and success is only
  reported after ClickUp returns the created task.

### 2.6.6 §14 — hero recovery states
A page that failed static extraction with `CLIENT_RENDERED`, `LOW_CONFIDENCE` or `AMBIGUOUS` is now recorded with
`browser_required: true` (persisted in the compact index and exposed again on decode), so it is handed to the
rendered-browser strategy instead of repeating the same HTML extraction. Pages with no candidates at all keep
their previous `unavailable` outcome, and the existing `review` + candidate behaviour is unchanged.

### 2.6.6 §16 — non-square hero artwork
`.pub-media img { object-fit: contain }` with the original aspect ratio preserved (no `cover` cropping anywhere
in the portal CSS); the stored original is never resized or cropped.

### 2.6.6 §17/§18/§19 — customer catalogue
* **Load more removed**: the button, its click handler and the `.pub-more-wrap` styling are gone. The next 24
  cards are **appended** (not re-rendered) when the customer approaches the end (`IntersectionObserver`,
  `rootMargin: 600px`), existing cards and loaded images are preserved, and only the new batch is preloaded via
  the existing bounded preloader. `72 of 295 products` progress text stays visible.
* **Whole-catalogue search**: filtering happens on the complete product list *before* the render window; a
  ranked token match (exact → prefix → phrase → category → all tokens) replaces the old substring test.
* **Honest sorting**: default is `Recently added`; options are `Recently added`, `A–Z`, `Z–A`. `Images first`
  was removed from the markup, the code and the default.
* **Quiet placeholder**: neutral surface, small brand mark, small "Image unavailable" label — no oversized
  repeated product name. Products are never hidden because their image is missing.

---

## 3. Files

**Added**
* `tests/v266.test.mjs` — 13 tests for creation permissions, the split-panel workspace, ranked search, portal
  auto-loading/search/sorting/placeholder and the hero recovery states.

**Modified**
* `integration/worker.js` — `CLICKUP_CREATE_ROLES` + `assertCreator()` + server-enforced marketer self-assignment,
  `canCreateTask`/`createReason` in session and options, `browser_required` hero state, `VERSION = "2.6.6"`.
* `frontend/assets/js/tasksviews.js` — rewritten as the split-panel workspace (search index, status navigation,
  bounded rendering, board and table hosts).
* `frontend/assets/js/i18n.js` — 22 new EN + BM keys, plus `filter.all`, `filter.status`, `inline.invalid`.
* `frontend/assets/css/components.css`, `frontend/assets/css/responsive.css` — workspace layout, sticky
  navigation, responsive status strip.
* `public-portal/assets/portal.js`, `public-portal/assets/portal.css`, `public-portal/index.html` — automatic
  incremental rendering, whole-catalogue search, real sort options, quiet placeholder, contain-style heroes.
* `frontend/assets/js/config.js`, every `frontend/*.html`, `public-portal/*.html` — asset version 2.6.6 so
  browsers cannot reuse stale 2.6.5 JavaScript/CSS.
* `tests/e2e-265.mjs` — behavioural scenarios updated to the split-panel workspace and extended (single Killed
  control, status-count accuracy, Pause reachable during a long status, search, view memory, read-only role).
* `tests/v262.test.mjs`, `tests/v264.test.mjs`, `tests/v265.test.mjs` — version/asset-version expectations
  updated to 2.6.6 (no assertion was weakened or removed).
* `tests/package.json` — `test:v266` registered, and included in `test:all`.

**Removed** — no file. The obsolete accordion markup, the two Show-killed controls, the Load more button, the
Images-first option and the duplicated archive wording were removed from the code; `qa.html` redirects, the
public portal, both Wrangler configs, all historical test suites and all documentation remain.

---

## 4. Actual test results (run in this workspace)

| Command | Result |
|---|---|
| `npm run test:all` (18 Node suites incl. the new `v266.test.mjs`) | **220 / 220 passed, 0 failed, 0 cancelled** |
| `node e2e-265.mjs` (real Chromium, 18 scenarios) | **18 / 18 scenarios passed**, no page errors |
| `node --check` on every `frontend/assets/js/*.js`, `integration/*.js`, `public-portal/assets/*.js`, `tests/*.mjs` | no syntax error |
| `npx wrangler deploy --dry-run` (private Worker) | succeeded — 647.53 KiB / gzip 167.85 KiB, R2 + vars intact |
| `npx wrangler deploy --dry-run --config wrangler.public.jsonc` (public Worker) | succeeded — 9.91 KiB / gzip 3.31 KiB |
| Next.js harness validation (`next typegen`, `tsc --noEmit`, `npm run build`, `/api/health`) | see the delivery message of this turn |

Browser scenarios verified with Playwright/Chromium against the real Worker code with mock ClickUp/Access/R2:
Edit-all-fields/Save/Cancel absent, List as the default view, status navigation counts, Killed as the single
archive control, COMPLETE absent, Board/Table/List switching with remembered view, debounced search returning
matches, anchored Marketer/Website Assignee selectors with checkmarks, immediate save on selection, debounced
text save, multiline remarks, a failed save keeping the draft and retrying the intended value, Show All
Fields/Hide Empty Fields, field switching flushing a draft, Overview KPIs matching filtered lists, status
badges carrying colour + icon + label, mobile bottom-sheet selector, and a read-only website-team employee
seeing no write controls and no Create Task button.

**Not executed here (and why)**: real production hero recovery against live product websites, a real ClickUp
write, and Chromium recovery of the production backlog. This workspace has no production credentials, no
Access token and no live network path to the customer catalogue. The measurements above therefore describe
code correctness with fixtures; they are **not** evidence that the production image backlog is cleared.

---

## 5. Required production configuration

| Variable | Value | Why |
|---|---|---|
| `CLICKUP_WRITE_ENABLED` | `1` (already set) | master switch; `0` disables every write including creation |
| `CLICKUP_WRITE_ROLES` | `admin` (already set) | editing existing tasks stays administrator-only |
| `CLICKUP_CREATE_ROLES` | `admin,marketer` (**new, one-time**) | lets verified active marketers create their own tasks |

Until `CLICKUP_CREATE_ROLES` is set, creation stays administrator-only. Setting it to an unusable value fails
closed (nobody may create) and the response explains why.

---

## 6. Exact administrator command for the hero image backlog

```bash
cd tests
npm install                                   # once: playwright + sharp
npx playwright install chromium               # once

# 1) Dry run — no writes, shows what would be recovered (checkpoint kept):
node hero-recover.mjs --only missing --status RUNNING,READY,PAUSE --concurrency 4

# 2) Real recovery of the published backlog (asks for confirmation):
node hero-recover.mjs --only missing --status RUNNING,READY,PAUSE --concurrency 4 --apply

# 3) Continue later (resumable, checkpoint persisted; --restart forgets earlier progress):
node hero-recover.mjs --only missing --status RUNNING,READY,PAUSE --concurrency 4 --apply

# 4) Doubtful existing heroes, and labelled screenshots for composite opening sections:
node hero-recover.mjs --only suspicious --concurrency 3 --apply --accept-screenshots
```

One-time sign-in for the utility: `node hero-recover.mjs --login`, or set `FLIPHUB_ACCESS_TOKEN` to a
Cloudflare Access token. Priority order is built in: publicly published RUNNING products without images first,
then other published products, READY, PAUSE, suspicious heroes, then remaining eligible records. Killed products
and records without a valid website link are skipped. Results are written through the existing authenticated
import endpoint and each import is verified through the private image route.

---

## 7. Deployment

1. Confirm `CLICKUP_CREATE_ROLES=admin,marketer` on the **private** Worker (one-time; keep
   `CLICKUP_WRITE_ENABLED=1` and `CLICKUP_WRITE_ROLES=admin`).
2. Private employee Worker: `npx wrangler deploy` (or push to GitHub — Workers Builds runs the same command).
3. Public customer Worker: `npx wrangler deploy --config wrangler.public.jsonc`.
4. Hard-refresh once: every page now requests `?v=2.6.6` assets, so stale 2.6.5 JavaScript is not reused.
5. Run the recovery command in §6 for the image backlog. Publication stays off unless `PUBLIC_AUTO_PUBLISH=1`
   was already enabled; nothing in this release changes that setting.

## 8. Rollback

1. `git revert` the 2.6.6 commit (or restore the previous deployment from the Cloudflare dashboard). The Worker
   keeps the last deployed version, so a rollback is one dashboard action per Worker.
2. Optional: remove `CLICKUP_CREATE_ROLES` to return to administrator-only creation immediately (no deploy
   needed for the permission itself — the value is read from the environment at runtime; a rollback of the code
   removes its use entirely).
3. R2 objects, the hero index, the recovery queue and the checkpoint files were not modified by this release, so
   a rollback needs no data repair. Recovered images stay valid for the previous version as well.

## 9. Known remaining limitations

* The hero backlog is **not** cleared by shipping code. Image recovery still needs the administrator command in
  §6 to run against production; the Cloudflare Worker only handles the lightweight, bounded static path.
* Screenshot fallbacks for composite opening sections still require `--accept-screenshots` (or administrator
  review) — a deliberate safety choice rather than a missing feature.
* Rendering-recovery throughput is bounded by the host machine, website origins and ClickUp/import rate limits;
  `--concurrency` is capped at 8.
* The Tasks workspace index is rebuilt in the browser from the synchronized snapshot, so search reflects the last
  sync (the snapshot refresh keeps it current without a reload).
* `COMPLETE` tasks are intentionally reachable only through search/filters, not as a workflow status.
* Portal image concurrency remains bounded (existing preloader), so a 295-product catalogue still reveals images
  progressively — by design, to avoid hundreds of simultaneous image requests.
* Production verification (real ClickUp write, real website recovery, real public catalogue delivery) has not
  been performed in this workspace; it requires the production credentials listed in §5–§7.
