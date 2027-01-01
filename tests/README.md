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

## 2.5.0 corrected release — suites added

- `npm run test:v251` and `npm run test:v251:hero` — Node behavioural suites (included in `npm run test:all`).
  `--test-force-exit` is used because the Node test runner otherwise keeps the process alive after the last assertion.
- `npm run test:browser:251` — **real Chromium** end-to-end suite (`e2e-251.mjs`). It starts the real private Worker,
  the real public Worker and the real frontend against mock ClickUp / mock Cloudflare Access identities, drives the UI with
  clicks (filters, Task Details, edit/cancel/save, unsaved-edit guard, task creation with a double click, the full hero-image
  modal, preview, compare, portfolios, themes, language, Settings bulk recovery, the public catalogue and broken-image
  recovery) and writes screenshots to `E2E_SHOTS` (default `/tmp/shots`). It never touches production.
  Requirements: `npm i playwright` (a dev dependency of this folder) and `npx playwright install chromium`. On a host that
  lacks Chromium's system libraries and has no root, unpack the missing `.deb` libraries into a folder and set
  `LD_LIBRARY_PATH` to it.
- `e2e.mjs`, `e2e-232.mjs` and `e2e-233.mjs` are legacy browser suites written for earlier UI revisions (for example they
  look for a `data-view="visual"` toggle that no longer exists). They are kept, unchanged, and are not part of `test:all`.

## 2.6.0 — suites added

- `npm run test:v260` (part of `npm run test:all`): hero queue with production-sized data on the Free profile, hero selection on structures observed on live pages, messaging access and concurrency across Worker instances, duplicate-task protection, edit scope, coverage numbers, asset versions and Worker exports.
- `npm run test:browser:260`: real Chromium with separate sign-ins for an administrator, two marketers and the website team. It measures the viewport inside the preview frame and exchanges messages between sessions. Screenshots go to `E2E_SHOTS` (default `/tmp/shots260`).
- Run `npm install` first. Without `sharp` all mock images are identical, and one hero test fails for that reason.

## 2.6.1
- `npm run test:v261` (part of `test:all`): create lifecycle including a crash after ClickUp succeeded, editing comparisons, account links, destinations, hero selection.
- `npm run test:real`: live product websites through the real pipeline (read-only, needs internet); report and contact sheets in `<tmp>/fliphub-real`.

## 2.6.2
- `npm run test:v262` and `npm run test:browser:262` reproduce the problems reported from production.
- `npm run heroes -- --help` is the administrator's browser recovery utility (`hero-recover.mjs`, `hero-render.mjs`). It is a tool, not a test, and writes only with `--apply`.

## 2.6.3
- `npm run test:browser:263` is the behavioural acceptance suite for the interactive task workspace (14 scenarios). `npm run test:browsers` runs all four browser suites.

## 2.6.4
- `npm run test:v264` and `npm run test:browser:264` verify visual hero recovery security/network/composite/fallback stages, public portal auto-recovery, retry payloads, unsaved guard, URL edit separation, modal Back/Forward/Refresh history, comments endpoint, and Settings → Images actions.
