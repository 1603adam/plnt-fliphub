# PLNT FlipHub 2.3.3 — test results (local; mocks at production size + real Chromium — NOT production)

All runs use the real `integration/worker.js`, `integration/public-worker.js`, `frontend/` and `public-portal/` with the
mock harness in `tests/` (mock ClickUp with the real status names, in-memory R2, mock Luxana/CDN/websites, RS256 Access
tokens). Nothing contacted ClickUp, Cloudflare or a real PLNT website.

| Suite | Result |
|---|---|
| Node `worker` 21 · `free-plan` 9 · `v23` 11 · `v231` 15 · `v232` 7 · `v233` 7 | **70 / 70** |
| Chromium `e2e.mjs` | **76 / 76** |
| Chromium `e2e-232.mjs` | **42 / 42** |
| Chromium `e2e-233.mjs` | **17 / 17** |

## v233 (production-sized)
1. 1,060 tasks, >1,600 links: every eligible RUNNING product published (no fixed cap); RUNNING = published + excluded;
   reasons sum to excluded; unapproved domains and genuine failures identified; categories sum to the link total.
2. Workers Free: verification progressed in ≥ 60 % of runs with a backlog, stop reason recorded every run, RUNNING links
   first (≥ 70 % of the first 20 checks), KILL/REQUEST/IN PLANNING/PENDING FORM never verified, two identical links → one
   request, queue drained, profile stayed `free`.
3. A wrong stored hero (non-hero image, weak rule, legacy key) replaced by the builder hero slot (confidence 0.95); the
   legacy object still exists; an administrator-confirmed hero was not replaced.
4. MY = SG website on 6 products: one download and one shared file per product.
5. Identity: "Adam Iskandar" → suggested Iskandar, "ARISHA ZULFAH BINTI ABDUL RAZAK" → suggested Arisya, not merged until
   confirmed; after confirmation the Iskandar portfolio includes the task; no website team member in Marketers.
6. Asset Library: categories sum to eligible assets; product and market coverage computed as documented.
7. Translation completeness: every literal key in the employee JS/HTML exists in EN and BM.

## Defects found by these runs and fixed
- `preview.restricted` wording was overridden by an older dictionary block (2.3.3 block now applied last).
- Missing translation keys `hero.heroShort`, `marketer.other` (raw keys in the UI).

## Not verified here
Live deployment, real ClickUp data, real websites and their 525/530 origins, real R2 contents, real Workers Free CPU,
production hero coverage. Read those numbers in Integration and Asset Library after deploying.
