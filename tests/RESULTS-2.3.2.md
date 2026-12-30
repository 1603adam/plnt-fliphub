# PLNT FlipHub 2.3.2 — test results (local; mocks + real Chromium — NOT production)

Everything below ran in a Linux sandbox against the **real** `integration/worker.js`, `integration/public-worker.js`,
`frontend/` and `public-portal/` with the mock bindings in `tests/` (mock ClickUp with 881 tasks and the real status
names, in-memory R2, mock Luxana page data / image CDN, RS256 Cloudflare Access tokens). None of it contacted ClickUp,
Cloudflare or a real PLNT website. Production verification items are listed at the end.

## Node suites — 63 / 63 pass (29 Dec 2026)
| Suite | Tests | Result | What it proves |
|---|---|---|---|
| `worker.test.mjs` | 21 | pass | snapshot, roles, Access, HTTPS verification, hero import, legacy R2 objects, no credential exposure |
| `free-plan.test.mjs` | 9 | pass | Workers Free budgets per run, recovery, live-page hero slot selection, journal |
| `v23.test.mjs` | 11 | pass | TIML import, any-domain links, domains, 525/526/DNS causes, embedding, people, notifications |
| `v231.test.mjs` | 15 | pass | shared visibility policy, marketer filter All/MY/SG, compare eligibility, alternate-market hero |
| `v232.test.mjs` | 7 | pass | publication opt-in, automatic RUNNING publication + PAUSE/KILL removal, fresh-snapshot decisions, public Worker boundaries and images, repair fairness, backoff/review, QA save/read |

## Browser suites (real Chromium 133 via Playwright 1.50)
| Suite | Checks | Result |
|---|---|---|
| `e2e.mjs` (Free profile) | 76 | **76 / 76 pass** |
| `e2e-232.mjs` | 42 | **42 / 42 pass** |

`e2e-232.mjs` covers: public portal without login (291 published cards in the mock), no internal data, no employee API
calls, public images, EN/BM + theme on the portal, category/market filters, automatic removal of a killed product
without reload, public preview overlay, private pages/APIs 401 without Access, marketer filter helmi/qisaidi/zulalif/
akhmal in All/MY/SG, KILL hidden/revealed, More menu vs global market filter, Compare eligibility and panels, Quick QA
save → navigate → reopen, Asset Library coverage/categories/actions, employee EN/BM + dark theme, dashboard sections,
390 px overflow on five employee pages and the portal.

## Defects found and fixed by these runs
1. Integration and Asset Library pages did not mount (`render` missing) — fixed.
2. Directory click handler treated `<body data-page="…">` as a pager button (`page=NaN`, More menu swallowed) — fixed.
3. A requested retry on a record that already had a stored image could drop the image on a temporary CDN failure — fixed
   (stored genuine image always preserved).

## Changes to existing tests (disclosed)
- `e2e.mjs`, "direct link applies filters (status=PAUSE, market=SG)": selector changed from `.dir-table tbody tr
  .status-pill` to `#d-results .status-pill` because the Websites page now defaults to the product Grid (Table and
  Visual remain selectable). The assertion itself (every result is PAUSE) is unchanged.

## Not verified here (requires the live deployment)
- Real hero coverage on the production R2 bucket; real Luxana pages; real website embedding behaviour.
- Workers Free CPU on Cloudflare (local estimates only).
- The public Worker on a real `workers.dev` host and the Access boundary on the real account.
