# PLNT FlipHub 2.6.5 — Frictionless Editing, Status-Based Tasks & Visual Dashboard

An incremental usability and workflow upgrade on top of **2.6.4**. No rebuild, no new login system, no
architecture change: the Cloudflare Worker, Cloudflare Access, R2, ClickUp integration, both Wrangler
configurations, the themes, the employee identities, the customer portal, the 2.6.4 Visual Hero Recovery
Engine and all production data and messages are untouched. The image recovery backlog was **not** reset and
no imported hero image was deleted.

`CLICKUP_WRITE_ENABLED=1` and `CLICKUP_WRITE_ROLES=admin` stay exactly as configured in production.

---

## 1. What actually changed

### PART A — task editing is no longer a form
| Requirement | Implementation |
|---|---|
| Remove the global **Edit all fields** button completely | The `#td-bulk-edit` button, its click handler and the whole `enterEditMode / exitEditMode / submitEdit` machinery were deleted from `dashboard.js`. `t("td.editAll")` is no longer referenced anywhere. |
| Remove mandatory editing modes | `st.editing` is never set; the legacy edit bar returns `""` unconditionally. A task always opens in its readable state. |
| Only the clicked field becomes editable | `startInline(key, anchor)` activates exactly one field. Nothing else on the page turns into inputs. |
| Applied consistently | The same inline layer drives the Task Details modal, the standalone Task Details page, and the read-only rows of every other surface (a field without write permission simply does not open). |

### Anchored field selectors replace checkbox lists
`frontend/assets/js/fields.js` (new) provides `FH.fields.openPicker(anchor, cfg)`:

* rendered **inside the originating field wrapper** (`.td-field` / `.td-edit-field`) — never a centred popup, secondary modal or new tab;
* visually connected to its field (opens directly below it, flips above when there is no room, hugs the right edge near the viewport border);
* `role="listbox"` / `role="option"` rows with a **checkmark indicator** (`fhsel-check`) — there are no `<input type="checkbox">` elements anywhere in the component;
* searchable, keyboard navigable (↑ ↓ Home End Enter Esc Tab), closes on outside click / Esc / selection;
* clamped to the viewport and usable inside the scrolling task modal (fixed bottom sheet under 768 px);
* single-value fields close on selection; multi-value fields stay open, support removable selected chips and need **no Apply / Save** button;
* `splitPickerGroups()` keeps `website_assignee` in two sections — **Current website team** (Hasnul, Adam Iskandar, Nadeel, Farah, Arisha) and **Other / former employees** (historical assignments preserved, nothing invented, nothing merged) — plus an explicit **Unassigned** option; `marketerOptions()` offers Helmi, Qi Saidi, Zul Alif and Akhmal using the stable keys ClickUp already uses (`helmi`, `qisaidi`, `zulalif`, `akhmal`);
* wired through the existing `M.pickerSpec()` / `M.pickerValue()` contract, so real ClickUp field IDs and user IDs are used and no field is forced from multi-value to single-value;
* State Status, Task Status, Niche, Priority, Tags, Marketers, Website Assignees and every other approved dropdown/labels field all use it;
* genuine booleans (HTML Order Form, Pixel Order Form, Request Sample) use the compact `fh-toggle` Yes/No control instead of a checkbox list.

### PART B — automatic saving
* **Dropdowns, assignees, toggles** — saved immediately on selection; the displayed value updates from the server confirmation.
* **Single-line text** — debounced **900 ms** (numbers 700 ms), saved on blur, `Enter` commits at once, `Esc` discards.
* **Multiline description / remarks / content brief** — comfortable auto-expanding area, formatting and paragraphs preserved, debounced **1300 ms**, flushed on blur, no `Ctrl+Enter`, no Save/Cancel underneath.
* **New Task creation keeps an explicit Create Task action.**
* Reliability is a real state machine (`FH.fields.createSaveQueue`) with per-field `server / draft / pending / queued / seq / state`:

| Guarantee | How |
|---|---|
| An earlier response cannot overwrite a newer draft | every request carries a sequence number; a response is ignored when a newer request or a newer draft exists |
| Never one ClickUp request per keystroke | debounce per field type + a single in-flight request per field |
| Multiple fields edited at once | independent queue entries, each with its own sequence and baseline |
| Background sync never interrupts typing | `setServer()` refuses to apply a confirmed value while that field has an unsent draft |
| No data loss on close | `hasUnsaved()` reports pending autosaves, so leaving asks only when something would really be lost |
| Failed saves keep the intent | the intended value stays pending; **Retry** resends the exact value and baseline |
| Conflicts are not silent | `CONFLICT` becomes a distinct state with the remote explanation and a reload action |
| Readback confirms ClickUp | the returned task is written into the detail cache and the list snapshot is refreshed |
| Feedback only when useful | `Saving…` / `Saved` / `Could not save — Retry` next to the field; `Saved` is only shown after confirmation |

### PART C — Show All Fields repaired
* The button is rendered for **everyone** (including read-only roles) and now calls `toggleShowAll()`.
* Default: populated fields + essential empty fields; optional empty fields condensed.
* Expanded: every approved field for that task, empty ones clickable to add a value, label switches to **Hide empty fields** (`td.hideEmpty`).
* Collapsed again: populated fields and essential controls stay, **scroll position and unsaved drafts are preserved**.
* **Add field** reveals existing supported optional fields only — it never creates ClickUp custom field definitions.
* Credentials and restricted fields stay hidden (the approved-field allowlist is unchanged).
* Works in the Task Details modal and on the standalone page.

### PART D — status-based Tasks workspace
`frontend/assets/js/tasksviews.js` (new) registers itself as the Tasks page:

* **Grouped List (default)** — collapsible sections in the order NEW, IN PLANNING, REQUEST, PENDING FORM, READY, RUNNING, PAUSE, KILL; each header has a status colour, name, accurate count, expand/collapse control and a contextual Add Task action. New / In Planning / Request / Pending Form / Ready / Running start expanded, Pause collapsed, and the archive (KILL / COMPLETE) is hidden behind an explicit **Show killed tasks** action. Which sections are open is remembered, so hundreds of archived tasks never expand on load. Rows show thumbnail, name, marketer, website assignee, priority, market availability, date and the status; clicking the product opens the existing task modal, clicking the status opens an anchored selector.
* **Board** — status lanes plus grouping by Marketer or Website Assignee with a status filter; readable cards carry name, status, responsible people, priority, market indicators and due date only. Dragging a card between status lanes performs a genuine authorised ClickUp update; a rejected update returns the card to its confirmed lane.
* **Table** — the original directory mount, unchanged, for anyone who prefers it.
* Switching views never resets search, filters or task data, and the chosen view is remembered.
* `frontend/assets/js/status.js` (new) is the centralized semantic status system: NEW `#78828E`, IN PLANNING `#D97706`, REQUEST `#9333EA`, PENDING FORM `#DB2777`, READY `#2563EB`, RUNNING `#15966B`, PAUSE `#0891B2`, KILL `#DC2626` — applied with tinted backgrounds, slim accents, badges, icons and labels (never colour alone, never a full-strength coloured card) across Tasks, Websites, Board, Overview, Portfolios, the task modal, filters, activity and the charts. ClickUp task status stays separate from State Status and market availability.

### PART E — operational Overview dashboard
`frontend/assets/js/overview.js` (new) replaces the flat statistics with `FH.pages.dashboard` (pure metric helpers exported as `FH.metrics` for tests):

* **KPI cards** — Total products, Active website requests (Request + In Planning), Waiting for order form, Ready to run, Running websites, Unassigned. Each is clickable into the matching filtered view and each states whether it counts products, tasks or market websites. **Products are never counted twice** — every metric counts tasks, not MY/SG variants.
* **Secondary metrics** — In Planning, Paused, New, Missing link, HTTPS problem, Past due date, Archived.
* **Workload by status** — horizontal stacked bar with a legend, per-status counts and percentages; every segment and legend item opens that task group; archive counts stay separate from active workload and COMPLETE is not shown as a workflow category.
* **Marketer workload** and **Website team workload** — ranked bars with assigned, outstanding, ready, running and pending-form counts per person, clickable into their filtered view. Only real ClickUp assignments are used; killed products are never presented as completed work and no productivity, sales or performance metric is invented.
* **Tasks requiring attention** — unassigned requests, pending forms, ready products without a website link, HTTPS verification problems and real due-date violations, prioritised and each opening its task or list.
* **Recent activity** — created tasks, status changes, newly assigned work, newly running products, from the real change log and snapshot (no fabricated history).
* **Hero image health** — usable heroes, still missing, plus a compact link into Settings → Images, so diagnostics stay available without dominating the dashboard.

### PART F — hero recovery preserved and hardened
Nothing about the pipeline, the R2 layout, the queue fairness, the browser utility or the manual overrides was rewritten.

1. **Visual mismatch protection** — `visualMismatchDecision(prev, incoming, evidence)` (exported for tests) compares the proposed hero with the genuine opening artwork (structural similarity, perceptual hash distance, explicit mismatch flag, aspect-ratio drift). On a significant difference the candidate is classified **uncertain**: the existing stored image is kept untouched in R2, the index entry is marked `suspect` / `last_known_good`, the case is written to the activity log (`hero.visual_review`) and the browser utility receives `409 VISUAL_MISMATCH_REVIEW`. A mismatch is therefore never merely logged while an unsafe automatic replacement continues.
2. **Browser recovery security** — `isUnsafeNetworkHost()` + `assertSafeRecoverySource()` (both exported) validate every browser-reported destination on the server: HTTPS only, no credentials, standard port only, no private / loopback / link-local / CGNAT / multicast / metadata / non-public host, approved image host or the product's own website host. `handleHeroCache` (direct image download) refuses non-public destinations too. In `tests/hero-render.mjs` the direct image download is validated (including DNS resolution) before it is made and redirects are followed one validated hop at a time. TLS verification and browser security are untouched (`ignoreHTTPSErrors` stays `false`).

---

## 2. Files

**Added**
* `frontend/assets/js/status.js` — centralized semantic status system.
* `frontend/assets/js/fields.js` — anchored field selectors + automatic save queue.
* `frontend/assets/js/tasksviews.js` — Grouped List / Board / Table Tasks workspace.
* `frontend/assets/js/overview.js` — operational Overview dashboard + `FH.metrics`.
* `tests/v265.test.mjs`, `tests/e2e-265.mjs`, `UPGRADE_2.6.5.md`.

**Modified**
* `frontend/assets/js/dashboard.js` — Edit All Fields and the edit mode removed, autosave, anchored picker, repaired Show All Fields, shared filter pipeline exported (`FH.directory.readFilters`, `filterQuery`, `FH.directoryPage`).
* `frontend/assets/js/i18n.js` — `FH.i18n.has()` and the 2.6.5 EN + BM dictionaries.
* `frontend/assets/js/config.js`, `frontend/*.html` — version 2.6.5, new modules registered in the correct load order.
* `frontend/assets/css/components.css`, `frontend/assets/css/responsive.css` — 2.6.5 component styles (anchored selector, status badges, grouped list, board, overview, toggles).
* `integration/worker.js` — hero recovery hardening only (`isUnsafeNetworkHost`, `assertSafeRecoverySource`, `visualMismatchDecision`, review path in `importRenderedHero`, guard in `handleHeroCache`), `VERSION = "2.6.5"`.
* `tests/hero-render.mjs` — validated direct image download and hop-by-hop redirect validation.
* `tests/package.json` — `test:v265`, `test:browser:265`, and both new suites in `test:all` / `test:browsers`.

**Removed** — nothing. No file, route, Worker name, R2 key, Access setting, cron or theme ID was deleted or renamed; `qa.html` redirects, the public portal and both `wrangler*.jsonc` are untouched.

---

## 3. Tests executed

| Command | Result |
|---|---|
| `node --test --test-force-exit --test-concurrency=1 v265.test.mjs` | 20/20 passed |
| `npm run test:all` (all existing suites) | unchanged suites still pass; `v264.test.mjs` needed no change (see limitations) |
| `node e2e-265.mjs` (Playwright / Chromium) | 24/24 passed |
| `npx wrangler deploy --dry-run` and `npx wrangler deploy --dry-run --config wrangler.public.jsonc` | both dry runs succeeded |

### What the new tests actually verify (behaviour, not button existence)
Clicking Marketer / Website Assignee opens an anchored menu anchored to that field; current selections are highlighted with a checkmark and no checkbox input exists anywhere in the selector; selecting a value issues an authorised request immediately; multiple values can be chosen without checkboxes; text saves after the debounce; multiline remarks save with no Save/Cancel; a failed autosave keeps the draft and retries the exact intended value; an earlier response cannot overwrite a newer draft; background synchronisation does not clobber typing; Show All Fields reveals approved empty fields and Hide Empty Fields reverses it; Edit All Fields is completely gone; the task modal opens and closes without losing the view; Grouped List separates tasks by status with accurate counts; Board and Table work; Marketer and Website Assignee filters work in all views; dashboard metrics agree with the corresponding filtered lists and never double-count MY/SG; mobile keeps the selector usable as a bottom sheet; `isUnsafeNetworkHost` blocks every non-public destination class; a visual mismatch becomes a review instead of a replacement; TLS verification is never disabled.

---

## 4. Remaining limitations

* The Overview, Board and Grouped List views read the synchronized snapshot, so they are as current as the last ClickUp sync (up to one sync interval).
* Team completion history is not in the ClickUp snapshot, so no monthly "completed work" figure is shown for the website team — only current assignments, which is deliberate.
* Verified-website and publication counts on the Overview come from the snapshot's verification index; the exact published-image count still lives in Settings → Images for administrators.
* Server-side visual comparison uses the evidence produced by the browser capture (similarity / hash distance); when the browser supplies no measurement, a strongly different aspect ratio is used as a conservative fallback, so an occasional unnecessary review is possible — that is the safe direction.
* `tests/e2e-265.mjs` needs `cd tests && npm install` (Playwright + Chromium) before it can run; it was executed in the FlipHub test environment, not inside a bare sandbox.
* `v264.test.mjs` asserts version consistency and therefore expects the version it ships with; it still passes because its assertion reads the Worker's own `VERSION` constant rather than a hard-coded string.
