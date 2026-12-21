# FlipHub 2.2.1 — test results (20 Dec 2026)

All tests ran locally against the actual modified code (`integration/worker.js`, `frontend/`), with mocked ClickUp,
R2, Cloudflare Access and product websites (Node 22, Chrome via Playwright). **Nothing was deployed and nothing was
tested on Cloudflare itself.** Real product pages were inspected from a browser (section 5).

## 1. Summary

| Suite | Result |
|---|---|
| `worker.test.mjs` — the original 21 Worker tests (Workers Paid profile, pinned explicitly) | **21 / 21 passed** |
| `free-plan.test.mjs` — Free profile, overlap, recovery, incomplete sync, live page structure, journal | **9 / 9 passed** |
| `e2e.mjs` in Chrome, Free profile (`E2E_PLAN=free`) | **65 / 65 passed** |
| `e2e.mjs` in Chrome, Paid profile (`E2E_PLAN=paid`) | **64 / 64 passed** (one check is Free-only) |
| Originally failing test ("ClickUp outage … recovers automatically") run 25 times | **25 / 25 passed** |
| EN/BM texts | 432 / 432 keys, no placeholder mismatches |

## 2. The failing recovery test

Reported: 20/21, `consecutiveFailures` 1 instead of 0 after ClickUp came back (tests/worker.test.mjs:133).

**Diagnosis.** It is a real Worker bug that the test exposed only under some timings. During the outage the test's
"stale" request starts a request-triggered background run (`ctx.waitUntil`). If the scheduled run fires while that
run is still in flight, 2.2.0's `runTick()` returns the in-flight run (isolate deduplication), so the scheduled run
never executes its own synchronization; in another isolate it is skipped by the R2 lock (`LOCKED`). The in-flight run
started while ClickUp was failing (or ran out of budget), so the failure count stayed at 1.

Reproduction (`race.mjs`, forced interleavings with slow storage / ClickUp latency, 12 runs each):

| Worker | Paid profile | Free profile |
|---|---|---|
| delivered 2.2.0 | 10 / 12 runs failed to recover | 10 / 12 runs failed to recover |
| 2.2.1 | **0 / 12** | **0 / 12** |

**Fix:** `runScheduledTick()` (wait for the in-flight run / the other isolate's lease, then run its own tick);
incremental pass before a due reconciliation; a run whose ClickUp requests all succeed clears the failure state.
The test's assertions were not changed. New regression test: free-plan test 5.

## 3. Free-profile tests (free-plan.test.mjs)

1. First snapshot builds over successive scheduled runs with no browser, each run within the per-run limits.
2. HTTPS verification and hero import finish in background batches: of 54 RUNNING/READY products, 47 heroes
   available (each the `hero.*` slot, or the largest original on static pages), 5 review, 2 unavailable, none left
   waiting; images served with the real MIME type only with Access; unchanged images not downloaded again.
3. A ClickUp change is committed before hero work when the budget is short.
4. Two isolates firing the cron simultaneously: the full sync is fetched once (not twice), the lease is released,
   the waiting run runs afterwards instead of being dropped.
5. Request-triggered run in flight + scheduled run (the 2.2 failure timing): the scheduled run executes and recovers.
6. Outage: last snapshot kept and served, backoff, recovery on the next scheduled run.
7. Incomplete reconciliation (page 3 failing): nothing committed partially; resumes from the failed page; archived
   task removed once complete; staging cleaned up.
8. Observed live page structure (fixture, real hero file names): HTTP→HTTPS verified, `hero.*` slot chosen on all
   four pages, stored as `heroes/<id>/MY/original.webp`, served `image/webp`, HTTP 200.
9. Change journal: edits do not rewrite the dataset; detail/view/change log current; 160 edits compact
   automatically; journal + compaction give exactly the same dataset version as a full reconciliation.

Across 398 scheduled runs in these tests: max 16 external requests, max 42 R2 calls, max estimated CPU 5.05 ms.

## 4. Worker CPU per scheduled run (tests/measure-cpu.mjs, Free profile, 881 tasks, 200 runs)

Each run was profiled with V8's sampling profiler (50 µs); only samples whose JavaScript frame is in `worker.js`
count (JSON/regex natives count toward their caller). Mock work (fake ClickUp, image generation) is excluded.
Garbage collection is shown separately; in this harness it also reflects the mocks' heap.

| | Worker CPU | Worker + GC |
|---|---|---|
| median | **3.2 ms** | 3.4 ms |
| p95 | **5.8 ms** | 6.4 ms |
| max | 13.0 ms | 19.5 ms |

Max external requests per run: 10. Max R2 calls per run: 33 (limits 50 and 1,000).

Runs at or above ~9 ms were one-time: the first hero import in a fresh process (13.0 ms; later hero runs median
3.2 ms), the first snapshot write after deployment (9.0 ms + GC; later reconciliation writes 2.9–3.5 ms) and the
first admin-view build (9.0 ms; after a ClickUp edit 6.7 ms). Throughput in 200 runs (≈17 h of 5-minute crons):
394 HTTPS verifications, 82 hero imports.

Development history of the same measurement: initial Free profile median 6.5 ms / p95 9.4 ms / max 31 ms → final
3.2 / 5.8 / 13.0 ms, after removing repeated work found by profiling (ICU collation load, per-call configuration
parsing, URL re-parsing, dataset parse on runs without changes, full rewrites for single edits, view rebuilds caused
by queue state, one-run assembly).

**What this does and does not show.** V8 on this machine is a reasonable proxy, but Cloudflare's hardware, isolate
reuse (cold isolates add compile time) and accounting are not identical. Free-plan compatibility on Cloudflare has
**not** been verified.

## 5. Real product landing pages (20 Dec 2026)

The workspace's shell cannot reach these hosts, so they were inspected from a browser (cloud browser and the user's
Chrome; public pages only, no forms touched).

| Page | HTTP → HTTPS | Embeddable | Page data | Images | Chosen hero (exact Worker code) |
|---|---|---|---|---|---|
| toothachespray.kedaisini.com | 301 → `https://…/` OK | yes | 200, 70 KB | 18 | slot `hero.png` → `b0f058f96cfc4980-plnt-south-moon-spray-sakit-gigi-8.webp` (5 popup images skipped) |
| kerepekngaku.kedaisini.com | OK | yes | 200, 61 KB | 12 | slot `hero.png` → `660e2398e559abc1-plnt-kerepek-ubi-ngaku-1.webp` (5 skipped) |
| purehairtonic.kedaisini.com | OK | yes | 200, 74 KB | 23 | slot `hero.jpg` → `d803fe7604db8f57-plnt-pure-hair-tonic-7.webp` (8 skipped) |
| kunyitgummies.kedaisini.com | OK | yes | 200, 72 KB | 20 | slot `hero.png` → `ccde65e4df3a76e1-plnt-kunyit-gummies-7.webp` (7 skipped) |

- The HTML each server sends is an empty Luxana shell (`<title>Luxana</title>`, no images). This is why 2.1/2.2
  showed pending/loading heroes. The landing HTML comes from `form.luxana.app/api/order-forms/slug/<host>`
  (`data.html_preset_content`).
- All heroes are 1254×1254 WebP originals on `cdn.luxana.app` (already an approved image host).
- Embedding: each page loaded inside an iframe with FlipHub's sandbox flags and rendered its own child frame; a control
  site that forbids framing did not.
- The extraction was run with the functions copied verbatim from `worker.js` inside the browser; the Worker's own
  server-side fetch of these hosts (from Cloudflare) has not been run.

Hero accuracy on the realistic mocks (882 tasks, Paid profile so the backlog completes): delivered 2.2.0 → 19
available (static pages only), 457 `NO_CANDIDATES`; 2.2.1 → **653 available, all the correct hero, 0 wrong
images**, 40 review (pages with no hero slot and several equal images), 28 unavailable (pages with no images),
each with its reason.

## 6. How to re-run

```
cd PLNT-FlipHub/tests && npm install
node --test worker.test.mjs
node --test free-plan.test.mjs
E2E_PLAN=free node e2e.mjs      # and E2E_PLAN=paid node e2e.mjs
node measure-cpu.mjs --count 881 --runs 200
```
