# PLNT FlipHub 2.6.7 — urgent requests, instant editing, live ClickUp sync

Nothing was deployed and no production task, image or setting was touched. All tests use the mocked ClickUp, Access and R2.

## What was wrong, and what changed
| Problem | Cause | Change |
|---|---|---|
| Urgent requests were not visible | The list views never contained the ClickUp priority | One normalised value (1 to 4, or none) is sent to every view. `status.js` holds the only ranking, used by list, table, board, count and filter |
| Fields opened late | The task loaded first, then the field options, and every save discarded the options again | Options are loaded once after sign-in and reused; known task data is shown at once |
| Typing was interrupted after an autosave | The editor closed and the whole task was redrawn | Only changed parts are updated; the open editor keeps focus and caret |
| Edits in ClickUp did not appear | The task was read from the stored snapshot, and an open editor postponed all updates | `GET /api/fh/private/task/live` reads ClickUp; values are merged per field |
| A newer value could be overwritten or reverted | The conflict baseline was taken at save time; a full older snapshot was loaded after each save | The baseline is the value the person started from; older answers and snapshots are refused |
| Clearing a date, number or priority was never sent | `null` also meant "nothing to save" in the queue | Clearing is sent, and "No priority" can be chosen |
| The remote hero runner could not start | Playwright is installed in `tests/`, the runner looked next to itself | It is resolved from `tests/`; the browser is installed by that same version |
| Hero queue defects (unreleased module) | A lease could be used for another task; abandoned leases never ended; uncertain images would have been stored; publication was not checked again | Corrected and tested |

Request order: urgent + unassigned, high + unassigned, urgent + assigned, high + assigned, other unassigned, other assigned. Oldest first
by ClickUp creation date, then task ID. ClickUp's task data has no time of entering Request, so none is invented. In "All active tasks" the
urgent unassigned requests lead and every other status keeps its order. A task whose Website Assignee field was not delivered is not called unassigned.

## Measured (local Chromium, mocked ClickUp)
| | 2.6.6b | 2.6.7 |
|---|---|---|
| Field editable after opening, no delay | 84 to 119 ms | 8 to 14 ms |
| Same, task and options each 1.5 s slow | 3,048 to 3,067 ms | 9 to 17 ms |
| Same, all reads 2.5 s slow | not measured | 15 to 17 ms; field opens in under 40 ms, picker in 2 ms |
| Save confirmed with 1.5 s / 3 s of network time | not measured | 1.9 to 2.8 s / 3.6 s |
| Worker CPU per run, 881 tasks, median / p95 | 8.69 / 15.09 ms | 8.45 / 14.05 ms |

The first opening right after sign-in can still wait for the options. Real saves take as long as ClickUp takes.
An open, visible task is read about every 15 s (`liveTaskMs` in `config.js`), at once on focus and after a save. A change made in ClickUp is
normally visible within about 17 s. Reads are shared for 2 s and limited to 40 a minute per Worker instance (`LIVE_READS_PER_MINUTE`).

## Tests
| Command (in `tests/`) | Result |
|---|---|
| `npm run test:all` | 243 passed, 0 failed, 0 skipped (226 old, 17 new) |
| `npm run test:browser:267` | 14 / 14 |
| `npm run test:browser:267:runner` | 2 / 2, including `npm ci` in a clean copy |
| `test:browser:265`, `test:browser:266b` | 18 / 18 and 7 / 7 |
| Wrangler dry run, both configurations | passed |

**Older browser suites fail on 2.6.6b as well.** 251, 260, 262, 263 and 264 expect the table as first view or controls that earlier releases
removed (Save, Edit all fields, the old pop-up). They were left unchanged. With the table preselected in temporary copies, each scenario had the
same result on 2.6.6b and 2.6.7: 251 13 of 17, 260 15 of 21, 262 11 of 11, 263 8 of 14, 264 7 of 9.
233 passes 16 of 16 on both versions. 232 and the oldest suite (`test:browser`) stop at their first screens on both versions, so they check nothing.

Four assertions in old Node tests were updated on purpose: the version, the typing delay (now 0.7 s and 0.8 s), and that an
open editor no longer postpones updates. Screenshots: `tests/evidence-2.6.7/`.

## Files
- Changed: `integration/worker.js`, `autohero.js`, `recovery-runner.mjs`; `frontend/assets/js/` api, config, dashboard, fields, i18n, status, tasksviews;
  `components.css`; version numbers in all pages and the portal; `.github/workflows/hero-recovery.yml`; `tests/package.json` and four old tests; `src/app/page.tsx`.
- Added: `tests/v267.test.mjs`, `tests/e2e-267.mjs`, `tests/e2e-267-runner.mjs`, `tests/evidence-2.6.7/`, this file.
- Removed: none.

## Deploy
1. Private Worker: `npx wrangler deploy`. Public Worker: `npx wrangler deploy --config wrangler.public.jsonc` (only its version numbers changed).
2. No new variable is required. Priority appears after the next one or two scheduled runs, when the stored lists are rebuilt once.
3. Unattended hero recovery is off until it is set up: `AUTOMATED_HERO_RECOVERY.md`.

Rollback: deploy the previous version of both Workers. Stored data stays compatible; `state/auto-hero/*` is simply not read. Delete nothing.

## To check after deployment
- Change one agreed task in ClickUp while it is open in FlipHub, then the other way round.
- ClickUp's request limit with several people working. One open task uses about 4 requests a minute.
- CPU errors in the Cloudflare dashboard on Workers Free: local figures are not Cloudflare figures.
- The Access service token and the first scheduled hero run.
- A signed ClickUp webhook was not added. Polling works without it.
