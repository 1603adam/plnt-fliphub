# FlipHub 2.2 — test results (local, mocked upstreams)

Run on 20 Dec 2026 against the modified `integration/worker.js` and `frontend/` in this folder.
**These are local tests with mock ClickUp, mock R2 and mock product sites. They are not live Cloudflare results.**

## Worker tests (`npm run test:worker`)
```
✔ cron builds a complete snapshot with no browser and only GET calls to ClickUp (520.0798ms)
✔ employee page loads read the shared snapshot: zero ClickUp calls per load (336.599268ms)
✔ first request with no snapshot prepares it once (deduplicated) (128.477217ms)
✔ incremental sync picks up new tasks, renames, status, marketer, website assignee, links and SKU (578.369177ms)
✔ full reconciliation removes archived tasks and restores RUNNING websites (265.978476ms)
✔ ClickUp outage keeps the last complete snapshot, backs off, then recovers automatically (1364.164425ms)
✔ incomplete pagination never replaces the snapshot; the job resumes and completes (1793.220242ms)
✔ a sudden large drop requires a second full sync to confirm (562.252827ms)
✔ marketers: all four verified IDs, suffixed names, multiple marketers, unmapped assignees (130.742444ms)
✔ administrator R2 mapping is preserved and merged; conflicting IDs are ignored (113.195714ms)
✔ role filtering applies to every response, including cached views and details (145.481083ms)
✔ unauthorized, tampered, expired, wrong-audience and revoked sessions get nothing (116.766665ms)
✔ direct page links and private scripts are gated by the Worker (17.541853ms)
✔ HTTPS verification: automatic, persisted in R2, redirects validated, killed sites skipped (251.134413ms)
✔ hero images import automatically into R2; ambiguous pages need review; KILL is not applicable (17827.368115ms)
✔ legacy 2.1 hero objects in R2 are preserved and reused (117.208443ms)
✔ cron runs are deduplicated across isolates by the R2 lock (101.809824ms)
✔ stale snapshot triggers a controlled background refresh from requests (cron fallback) (149.037121ms)
✔ admin manual refresh is bounded; retry-failed requeues (187.574087ms)
✔ public catalogue stays disabled without approval and exposes no internal data (109.408272ms)
✔ no credential exposure and no ClickUp write operations anywhere (164.796479ms)
ℹ tests 21
ℹ pass 21
ℹ fail 0
ℹ duration_ms 27053.262674
```

## Browser checks in headless Chrome (`npm run test:browser`)
```
PASS cold start: first snapshot prepared automatically, skeleton (no spinner) while waiting  — 817 ms, skeleton=true
PASS cold start: no indefinite spinner element exists
PASS Dashboard opens from Websites without any snapshot download
PASS in-app navigation is immediate (< 400 ms)  — 80 ms
PASS returning to Websites keeps the same live iframe (not re-rendered)
PASS returning to Websites does not reload previews  — 0 extra site loads
PASS Websites → Dashboard → Websites made 0 API data requests
PASS return to Websites is immediate (< 300 ms)  — 87 ms
PASS filters are reflected in the URL  — http://127.0.0.1:8787/websites.html?q=Sunscreen&status=RUNNING
PASS Back returns to Websites with search and status preserved
PASS Forward returns to Tasks
PASS direct link applies filters (status=PAUSE, market=SG)  — 50 rows
PASS page refresh keeps the same filters
PASS direct task-detail link does not download the full task list  — /api/fh/private/session /api/fh/private/task?id=86c255x /api/fh/private/snapshot/version
PASS task detail shows remarks/cost with line breaks preserved
PASS task detail never shows PW/Username values
PASS direct preview link does not download the full task list
PASS ClickUp change appears without pressing anything (version poll)  — 19518 ms after the server sync
PASS unchanged rows are not rebuilt during the update
PASS new ClickUp task is present in the store
PASS visual view: new task inserted without reloading existing live previews  — 0 site loads (new row only)
PASS no Sync Now button for employees
PASS lost connection shows 'Connection interrupted' and keeps data  — Connection interruptedShowing data from 11:54
PASS server-side stale data is labelled 'Showing last available data', never 'Connected'  — Showing last available dataUpdated just nowNext 12:20
PASS language switches immediately (sidebar, title) without reload  — Laman web
PASS language switch makes no data requests
PASS filters/buttons translated
PASS hidden pages re-render in the new language when shown
PASS language persists after reload
PASS light mode: text contrast ≥ 4.5:1 on all sampled text  — {"ratio":4.93,"cls":"result-count","text":"Administrator · 883 "} of 48
PASS dark mode applies immediately
PASS dark mode: text contrast ≥ 4.5:1 on all sampled text  — {"ratio":6.54,"cls":"t-meta","text":"Detected from ClickU"} of 48
PASS theme ocean (dark): sampled 48 text elements  — {"ratio":6.32,"cls":"t-meta","text":"Detected from ClickU"}
PASS theme purple (dark): sampled 48 text elements  — {"ratio":5.94,"cls":"t-meta","text":"Detected from ClickU"}
PASS theme amber (dark): sampled 48 text elements  — {"ratio":6.39,"cls":"t-meta","text":"Detected from ClickU"}
PASS theme rose (dark): sampled 48 text elements  — {"ratio":6.58,"cls":"t-meta","text":"Detected from ClickU"}
PASS theme navy (dark): sampled 48 text elements  — {"ratio":6.35,"cls":"t-meta","text":"Detected from ClickU"}
PASS theme graphite (dark): sampled 48 text elements  — {"ratio":6.72,"cls":"t-meta","text":"Detected from ClickU"}
PASS theme mint (dark): sampled 48 text elements  — {"ratio":7.5,"cls":"t-meta","text":"Detected from ClickU"}
PASS 1440×900 at 100%: no horizontal scrolling, all directory columns visible, sidebar persistent  — {"doc":0,"table":0,"cols":8,"sidebar":"sticky"}
PASS directory text is readable without zooming (≥ 13px)  — 13px
PASS mobile 390px: no horizontal overflow on /  — 0px
PASS mobile 390px: no horizontal overflow on /dashboard.html  — 0px
PASS mobile 390px: no horizontal overflow on /websites.html  — 0px
PASS mobile 390px: no horizontal overflow on /tasks.html  — 0px
PASS mobile 390px: no horizontal overflow on /team.html  — 0px
PASS mobile 390px: no horizontal overflow on /settings.html  — 0px
PASS mobile 390px: no horizontal overflow on /qa.html  — 0px
PASS mobile: advanced filters open as a compact panel
PASS mobile: sidebar opens from the menu button
PASS revoked session: access-removed screen replaces the app
PASS revoked session: no task data remains in the page or store
PASS unauthenticated homepage shows the public state without internal data or a Retry button  — /api/fh/private/session /api/fh/public/catalogue
PASS authenticated homepage = internal gallery, RUNNING by default, only the employee's own tasks  — RUNNING|akhmal RUNNING|akhmal RUNNING|akhmal
PASS gallery has search, MY/SG switch and Dashboard button
PASS no JavaScript errors during the run
56/56 passed
```

## Before / after measurements (`measure.mjs`)
Same harness, same 881-task mock list, ClickUp latency simulated at 600 ms per call, Chrome 1440×900.
"Browser API" counts every `/api/fh/*` request including hero thumbnails. Times exclude real internet latency.

### 2.1 baseline (every page re-downloads the whole list from ClickUp)
| Step | Ready in | Browser API requests | ClickUp calls |
|---|---|---|---|
| goto:/dashboard.html | 6919 ms | 11 | 11 |
| goto:/websites.html | 5788 ms | 11 | 9 |
| goto:/dashboard.html | 5748 ms | 11 | 9 |
| goto:/task-details.html?id=86c255s | 5662 ms | 11 | 9 |

### 2.2 with the shared snapshot (normal operation after the first cron run)
| Step | Ready in | Browser API requests | ClickUp calls |
|---|---|---|---|
| goto:/dashboard.html | 260 ms | 2 | 0 |
| goto:/websites.html | 260 ms | 3 | 0 |
| goto:/dashboard.html | 185 ms | 5 | 0 |
| goto:/task-details.html?id=86c255s | 224 ms | 3 | 0 |
| click:a[data-nav="websites"] | 166 ms | 3 | 0 |
| click:a[data-nav="dashboard"] | 81 ms | 0 | 0 |
| click:a[data-nav="tasks"] | 88 ms | 0 | 0 |
| click:a[data-nav="websites"] | 99 ms | 0 | 0 |

### 2.2 very first load before any snapshot exists (one time only)
| Step | Ready in | Browser API requests | ClickUp calls |
|---|---|---|---|
| goto:/dashboard.html | 7098 ms | 3 | 11 |
| goto:/websites.html | 181 ms | 4 | 0 |

### Worker CPU (Node, includes mock overhead)
| Operation | CPU |
|---|---|
| Snapshot request (admin, 881 tasks) | ~2.5–3 ms |
| Version check | ~0.7 ms |
| Task detail | ~1 ms |
| Incremental sync, no queue work | ~14 ms |
| Full sync + queues | ~380 ms |
Background runs exceed the Workers Free 10 ms CPU limit, so the Workers Paid plan is required for the Cron Trigger.
