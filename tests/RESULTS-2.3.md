# FlipHub 2.3.0 — test results (28 Dec 2026)

**All results below are local, against mocks** (mock ClickUp list, in-memory R2, mock product sites and image CDN,
real RS256 Cloudflare Access tokens, real Chrome for the browser checks). They are **not production results**: the
live ClickUp list, the live R2 bucket and Cloudflare's CPU accounting were not touched. Nothing was deployed.

## Suites

| Suite | Result |
|---|---|
| `node --test worker.test.mjs` (Workers Paid profile) | **21/21** |
| `node --test free-plan.test.mjs` (Workers Free profile) | **9/9** |
| `node --test v23.test.mjs` (2.3 features) | **11/11** |
| `E2E_PLAN=free node e2e.mjs` (browser) | **76/76** |
| `E2E_PLAN=paid node e2e.mjs` (browser) | **75/75** |
| i18n | 553 keys in English and 553 in Bahasa Melayu (no missing keys) |

Assertions changed from 2.2.1, and why:
- Stored-image key checks now expect the 2.3 layout `products/<domain>/<subdomain>/<MARKET>/hero.<ext>` (2.2 keys
  are still read; nothing is moved).
- The KILL-site HTTPS check is limited to approved domains: a KILL task on an unapproved domain correctly reports
  `domain_pending`.
- The browser check for image placeholders also accepts the new explicit **Retry scheduled** state.

## What `v23.test.mjs` covers
1. Without `include_timl` the mock returns 98 home-list tasks; with it, all 881. The Worker imports 881 and sends
   `include_timl=true`, `include_closed=true`, `subtasks=false` on every list request.
2. Links on other domains (`*.shopnow.com.my`, bare `*.vercel.app` hosts) are kept (49), flagged `domain_pending`,
   and **never requested**. Non-URL values are flagged `invalid` (11).
3. Domain registry: Public Suffix handling (`shopnow.com.my`; each `vercel.app` project separate); admin-only;
   `com.my`, `127.0.0.1`, `localhost`, `a.shopnow.com.my`, `intranet`, `x.local`, URLs are refused. Approving is effective
   at once (HTTPS links usable; an HTTP-only link on a newly approved domain is verified automatically). Blocking
   works. Approval puts nothing in the public catalogue.
4. HTTPS failure causes: 525 → `ORIGIN_TLS_HANDSHAKE` (http_status 525), 526 → `ORIGIN_CERT_INVALID`, DNS →
   `DNS_FAILED`; each shows `checked_at` and `next_attempt_at` and no secure URL. X-Frame-Options DENY and CSP
   `frame-ancestors 'self'` → embed `restricted`. After the origin is fixed, the failed record is rechecked on schedule
   and becomes verified.
5. Hero storage layout, width/height/hash stored, a deleted R2 object answers 404 `ASSET_MISSING`, is queued and is
   re-imported on the next run; no other object is deleted.
6. Employee directory: 4 known marketers and 5 known Website Team members always listed (Nadeel with 0 tasks);
   Hasnul matched by ClickUp ID 77000003; a historical assignee (Shahrul) is `unconfirmed`, never "former"; unassigned
   counts; admin-only; aliases saved; no email addresses in the response.
7. Customer View: requires authentication; only RUNNING tasks with verified HTTPS URLs; no SKU, cost, marketer or
   assignee fields.
8. Notifications: none for the first import; status change and new task produce entries; no duplicates on an
   unchanged run; mark-all-read; admin-only.
9. Admin overview applies the change journal; domain counts; no remaining-time estimate invented from too few samples.
10. No ClickUp token, website password, website username or private description in any response.
11. Backward compatibility: a hero index entry written exactly as 2.2.1 writes it (key implied, object at
    `heroes/<id>/MY/original.webp`) is read and served by a fresh 2.3 isolate and is **not** re-imported; 2.3 entries
    store their `products/…` key explicitly, so a 2.2.x Worker can still read them after a rollback.

## Totals from the mock dataset (not production)

| Item | Mock value |
|---|---|
| ClickUp tasks imported | 881 (98 of them have list 901815189131 as home list) |
| Tasks with at least one link | 833 |
| Unique website links | 1,384 (MY 826, SG 558) |
| Registered domains | 23 (3 built-in approved, 20 new pending) |
| Non-URL link values | 11 |
| Known marketers / known Website Team | 4 / 5 (all listed, including members with no tasks) |
| Other discovered assignees | 4 (Haziq, Aina, Farid, Shahrul — shown as unconfirmed) |
| Tasks without assignee / without Website Assignee | 10 / 81 |
| HTTPS after 6 Paid-profile runs | 699 verified, 352 HTTPS originals, 72 pending, 212 not checked (KILL/request), 49 waiting for domain approval |
| Hero images after 6 Paid-profile runs | 536 available, 243 pending, 64 retry scheduled, 919 not applicable |

Production numbers will differ. After deploying, read the real values from **Integration** (tasks, home-list tasks,
domains) and **Domains** (pending domains), and record them in `PROJECT_STATE.md`.

## Worker CPU per scheduled run (Workers Free profile, 881 tasks, `measure-cpu.mjs`, V8 sampling profile)

Measured in the same session on the same machine (CPU timings drift by up to ~1 ms between sessions, so the 2.2.1
column is your committed 2.2.1 code re-measured now, with the same 2.3 mock data):

| | 2.2.1 (your commit, re-measured) | 2.3.0 |
|---|---|---|
| Median Worker CPU | 3.25 ms | 3.15 ms |
| p95 | 5.79 ms | 6.32 ms |
| Max (one-time steps) | 10.69 ms | 13.09 ms |
| Runs above 10 ms (Worker + GC) | 2 | 2 |

The runs above 10 ms are one-time steps: the first full snapshot write (with garbage collection) and the first role-view
build. Regressions found while measuring and fixed before these numbers: the whole Public Suffix List was parsed in
every fresh isolate (~2.9 ms; now parsed per top-level label), domain state was recomputed for every link on every run
(now memoized), the URL memo built a key string on every call, and two separate R2 objects were read for viewed and
repair lists (now one). The registry step never runs in the same invocation as a role-view rebuild on a CPU-limited plan.
These are local measurements; Cloudflare's own CPU accounting (cold isolates, script compile) was not measured.
