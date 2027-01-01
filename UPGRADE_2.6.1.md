# PLNT FlipHub 2.6.1 — final stabilisation

Built on the workspace commit of 2.6.0 (`e63a8f3`, from repository revision `6c503d2`). Same folders, routes, Worker names,
both Wrangler files, Cloudflare Access, bindings, secrets, R2 bucket and cron. **Not deployed, not pushed; no live ClickUp
task and no production R2 object was changed.** Production was only read (public catalogue, images, product websites).

## Fixed
| Problem | Root cause | Fix |
|---|---|---|
| A second ClickUp task after the Worker stopped mid-create (audit) | The in-progress marker expired after 120 s and was treated as "never happened"; old records could also be trimmed | One durable R2 record per request, written *before* ClickUp is called (reserved → executing → completed / rejected / uncertain), never expired; bound to user and content; a name guard stops a new request ID or second tab; uncertain cases are reconciled by the administrator |
| Website Assignee changes would be refused by ClickUp | People fields must be written as `{add, rem}` (ClickUp API documentation); a plain list was sent and the test mock accepted it | Correct format; the mock now refuses the old one |
| False "changed in ClickUp" conflicts | Never-set checkbox vs unchecked, dropdown ID vs name, second assignee, Malaysian date vs UTC, CRLF | Comparison by field type |
| Second website assignee dropped; ticked checkbox shown unticked while editing | Single select; value turned into text | People checklist; boolean kept |
| One employee linkable to two accounts at the same moment | Duplicate check ran before the atomic write only | Checked inside the compare-and-swap; stored duplicates resolve to the earlier link |
| Expired-domain pages (HTTP 200) counted as verified and published | Only a HEAD request was made | The start of each page is inspected; such links are excluded and rechecked daily |
| Hero posters missed or wrong | Phone variant of a poster tied with it; `transparent_background` read as decoration; symptom photos after "Pernahkah anda hadapi…?" chosen; image on a dead sibling host; order-form photos could be auto-published | Fixed; client-rendered order forms now go to review |
| `tests/real-landing-pages.mjs` did not start | Duplicate export | Rewritten: runs the whole pipeline on the live websites, read-only |

Also: queue order as requested (missing, wrong, lost file, reassessment, READY, PAUSE); a lost image file gives way to the
other market; saved changes show in lists at once; message polling stops in hidden tabs and slows when idle; portfolios show
*Currently built* and distinct websites; website cards have Edit; empty fields read *Unassigned / No link / Not set*;
Settings → Images shows measured system figures; Request is violet, In Planning indigo, Pending Form rose.

## Measured hero images (real websites, real Worker code, local R2 / ClickUp mocks)
| | Products with an image |
|---|---|
| Production today (2.5.0, 31 Dec 2026 23:00 UTC) | 77 of 296 published |
| 2.6.0 code | 286 of 296 |
| **2.6.1** | **292 of 294 published**: public route 292, employee route 292, rendered in Chromium 292, broken 0 |

The stored images of the nine products reported wrong in 2.6.0, and the six newly recovered ones, were also checked by eye.
Remaining:
- **Apple Cider Gummy, Rempah Ayam Madu**: the page is only an order form; its pictures are package options (Set Trial,
  Combo, Meriah, Jimat), which are not hero artwork. Upload an image, or add artwork to the website.
- **i, Tanah Subur**: expired domain; not published. Repair the website (it returns automatically).
- Websites to repair: the SG pages of EyeMask Anti Kedut and Spray Sakit Gigi load their picture from a host that no longer
  answers (customers see a broken image there). FlipHub uses the same file from the page's own host.
- Judgement calls you may override: Posture Support (opening picture shows back pain), Mr Bentong Hafiz Oon (opening promo
  banner), Berry Fiber V-Asia 2.0 (product introduction picture, low confidence).

These figures were reached with large batches. On Workers Free the live backlog needs an estimated one to two days, and
every verified link is inspected once; this has not been measured on Cloudflare.

## Tests
| Check | Result |
|---|---|
| `npm run test:all` (14 files) | 158 / 158 (143 earlier + 15 new) |
| `test:browser:251` (existing) | 17 / 17 |
| `test:browser:260` (extended with 5 scenarios) | 21 / 21 |
| Bundled Workers in `workerd` with its R2 simulator | 9 / 9 (concurrent create, lost answer, reconciliation, People write, account links, messages, public Worker) |
| `wrangler deploy --dry-run`, both | pass |
| CPU per scheduled run, Free profile, 881 tasks, this sandbox | median 6.9 ms, 95th percentile 15.7 ms (slower than Cloudflare hardware; 2.6.0 on an earlier sandbox: 6.5 / 14.9) |

Changed earlier tests (no assertion relaxed): `v260.test.mjs` read its "before" figure before the simulated loss had been
published; `mocks.mjs` now refuses the wrong People format and supports `date_created_gt`; `e2e-260.mjs` uses one dialog
handler for the new scenarios.

## Files
Added: `tests/v261.test.mjs`, `UPGRADE_2.6.1.md`. Removed: none. Changed: `integration/` (worker, messaging, shared),
employee scripts and styles, version strings in all HTML, tests and documentation (`git diff --stat e63a8f3`).

## Configuration
Nothing new is required. ClickUp writes stay **off**. To enable: set `CLICKUP_WRITE_ENABLED=1` on `plnt-fliphub-api`, leave
`CLICKUP_WRITE_ROLES` unset (administrator only), and test on one agreed task including Website Assignee. Public listing still
needs `PUBLIC_AUTO_PUBLISH=1`.

## Deploy and roll back
Deploy: `git push origin main` (private Worker via Workers Builds), then `npx wrangler deploy --config wrangler.public.jsonc`.
Check `/api/fh/health` shows 2.6.1, then watch Settings → Images. Roll back: Cloudflare → Deployments → previous version, or
`git revert`. New objects (`state/create/`, `messages/`) are ignored by older versions. Do not delete R2 objects.

## Limits and readiness
| Item | State |
|---|---|
| Duplicate-task protection, editing rules, messaging, portfolios, previews | Implemented; local unit, browser and runtime tests |
| Hero recovery and destination checks | Verified against the real websites; **not verified on Cloudflare** |
| Real ClickUp writes (token permission, People fields, reconciliation search) | **Unverified in production** |
| Real Cloudflare Access sign-in of several employees | **Unverified**; accounts must be added by the administrator |
| CPU and request limits of Workers Free, including the coverage report | **Unverified in production** |
| Hero images for two order-form pages, two expired domains | Requires website repair or upload |
