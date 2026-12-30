# FlipHub 2.3.3 local tests

These tests run the **real** `integration/worker.js` and `frontend/` in Node with mock bindings:
an in-memory R2 bucket, a mock ClickUp list (881 tasks, GET-only, rate limited; only 98 are returned without
`include_timl=true`, as on the real list; some links on other domains, bare hosts and non-URL values), mock product sites and image CDN,
and real RS256-signed Cloudflare Access tokens. Nothing here contacts ClickUp or Cloudflare.

```bash
cd PLNT-FlipHub/tests
npm install            # installs Playwright (+ sharp so the mock CDN returns real decodable images)
npx playwright install chromium   # or set CHROME_PATH to an installed Chrome
npm run test:worker              # 21 Worker tests (node:test, Workers Paid profile)
node --test free-plan.test.mjs   # 9 tests: Workers Free profile, overlap, recovery, incomplete sync, live page structure, journal
node --test v23.test.mjs         # 10 tests: TIML import, any-domain links, domains, HTTPS 525/526/DNS, embedding, hero repair, people, customer view, notifications
node --test v231.test.mjs        # 15 tests: shared visibility policy, marketer filter, compare eligibility, hero fallback (2.3.1)
node --test v232.test.mjs        # 7 tests: public Worker, automatic RUNNING publication, PAUSE/KILL removal, repair fairness, backoff, QA (2.3.2)
E2E_PLAN=free node e2e.mjs       # browser checks, Free profile (76); E2E_PLAN=paid for the Paid profile
node --test v233.test.mjs        # 7 tests: production-sized projection, Free queue fairness, hero reassessment, MY=SG sharing, identity, coverage, translations
node e2e-233.mjs                 # 17 browser checks for the 2.3.3 production defects
node e2e-232.mjs                 # 42 browser checks: public portal without login, private routes, QA save/reopen, Compare, Asset Library, mobile
node measure-cpu.mjs --count 881 --runs 200   # Worker CPU per scheduled run (V8 sampling profile)
```

The mock websites reproduce the real PLNT page structure observed on 20 Dec 2026: an empty Luxana application shell,
landing HTML from `form.luxana.app/api/order-forms/slug/<host>`, builder image slots with URL-encoded
`data-lmnraw` names, popup images before the `hero.*` slot; plus WordPress-style static pages.
`fixtures/live-pages.mjs` holds the observed structure of four live pages with their real hero file names.

`measure.mjs` reproduces the before/after timing and request counts (ClickUp latency is simulated, default 600 ms per call).
These are local/mocked tests: they do not prove the live Cloudflare deployment. See ../TESTING_CHECKLIST.md and RESULTS-2.3.md.
