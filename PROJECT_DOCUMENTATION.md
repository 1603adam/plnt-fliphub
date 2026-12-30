# PLNT FlipHub 2.2.1 — Technical documentation

## 1. Architecture
```
ClickUp API (GET only) ──► Cloudflare Worker plnt-fliphub-api ──► private R2 (FLIPHUB_ASSETS)
        ▲  cron */5 · incremental + 30-min full        │  role-filtered views, task shards, indexes, images
        │                                               ▼
   approved product sites (HTTPS checks, hero discovery)   Browser app shell (vanilla JS, History API)
```
- `scheduled()` calls `runScheduledTick()`: it waits for any run already in flight in the isolate, waits (no CPU) for another isolate's R2 lease, and then always performs its own *tick* (a scheduled run is never swallowed). A tick: ClickUp sync → views of changed data → HTTPS verification / hero import (they take turns going first on Free) → remaining views. It holds an etag-guarded R2 lease (`sync/lock.json`, 2 minutes, renewed).
- **Operating profile** (`FLIPHUB_PLAN`, default `free`): on Free every tick works against an estimated-CPU budget (`FREE_TICK_CPU_MS`, default 5; costs calibrated against per-run V8 profiles), ≤ 40 external requests and ≤ 800 R2 calls; one "heavy" step (a ClickUp page, merge, diff, write, admin view) is allowed per tick while at most half the budget is used. Progress is saved after every step. On Paid the batches are large and a snapshot completes in one tick.
- If no tick ran for 2 intervals, the next employee request starts one in `ctx.waitUntil` (throttled to once per minute per isolate). If no snapshot exists at all, the first request waits (≤ 25 s) for it.

## 2. Synchronization rules
- **Incremental:** `GET /list/{id}/task?date_updated_gt=<watermark − 2 min>&order_by=updated` (1 page on Free, ≤ 5 on Paid). Tasks re-seen through the 2-minute overlap are recognised from `meta.recent` (no dataset parse); a full newest page of already-seen tasks counts as no change; a genuinely overflowing window hands over to a reconciliation (`incrementalOverflow`). Changed tasks are compared with their stored copies in the detail shards (newer `date_updated` wins).
- **Change journal:** an incremental commit writes only the affected `snapshot/details/XX.json` shards, `snapshot/delta.json` (changed tasks since the dataset file's base version), `snapshot/changes.json` and `state/links.json`. `loadData()` applies the journal when a full task list is needed. After 150 journal tasks a separate run compacts it into `snapshot/data.json`. `dataVersion` = hash of the 16 shard hashes + statuses, so journal and full rewrites produce identical versions for identical data.
- **Full reconciliation:** every `FULL_RECONCILE_MINUTES` (Free 360, Paid 30) or when no snapshot exists: field definitions + list statuses + all pages (`order_by=created&reverse=true`, `archived=false`). Each page is staged at `sync/staging/<runId>/<page>.json`; the job (`sync/job.json`) resumes after a failure or time limit. The snapshot is replaced only when pages `0..N` exist and page `N` has `last_page: true`. On Free the commit is split: **merge** run (validate the page sequence, drop guard, store record lines `assembled.ndjson`), **diff** run (changes and removed tasks against dataset + journal, tasks to keep → `diff.json`), **write** run (dataset, shards, links, head and change log built from the record lines without parsing tasks). Unfinished jobs expire after 4 h on Free (25 min on Paid).
- **Drop guard:** a full result below 50% of the previous count is held until a second full sync returns the same count (±5).
- **Failure:** `consecutiveFailures`, `lastError`, `nextRetryAt` (2.5, 5, 10 … ≤ 60 min) in `snapshot/meta.json`; the last complete snapshot remains served and is labelled stale after 15 minutes. A run in which every ClickUp request succeeds clears the failure state; `syncedAt` ("last successful sync") moves only when the data is current (complete incremental or completed reconciliation).
- **Change log:** created / status / marketer / Website Assignee / name / link / SKU / removed (last 150, role-filtered in views).

## 3. Approved fields (snapshot record)
`id, name, status, status_color, status_type, marketers[{key,name,id,confirmed}], unmapped_assignees[{id,name}], website_assignees[{id,username,name}], my_link, sg_link, sku, niche, state_status, total_variants, product_cost (text ≤ 2000), remarks (text ≤ 4000, line breaks kept), tiktok_link (tiktok.com only), html_order_form, pixel_order_form, date_created, date_updated, clickup_url, public_approved (only if configured)`.
Custom-field IDs are allowlisted in `FIELD_IDS`; the HTML Order Form is found by name; any field whose name looks like a credential (PW, password, username, login, token …) is skipped.

## 4. Marketers
Native assignees are matched by ClickUp user ID against the verified table (Helmi 294686500, Qi Saidi 101408963, Zul Alif 113557103, Akhmal 113526868) plus administrator IDs from `MARKETER_USERS_JSON` and `config/marketer-users.json`. An ID that belongs to a different verified marketer is ignored and reported as a conflict. Non-matching assignees are stored as `unmapped_assignees` with their display name (text after `|` removed). Marketer authorization uses only confirmed ID matches.

## 5. R2 layout
| Key | Content |
|---|---|
| `snapshot/meta.json` | versions, sync times, failures, last run statistics |
| `snapshot/data.json` | complete sanitized dataset at the journal's base version |
| `snapshot/delta.json`, `snapshot/changes.json`, `snapshot/head.json` | change journal; change log (150, with role scope); field definitions + statuses |
| `snapshot/details/00..15.json` | task records sharded for single-task reads (always current) |
| `snapshot/views/{admin,m-<key>,w-<key>}.json` | role-filtered list views (ClickUp data only; HTTPS/hero states are merged when served) |
| `snapshot/views/items.ndjson` | serialized list items with role filters (builds other role views and patches the admin view without parsing) |
| `verification/{taskId}/{MY,SG}.json` | HTTPS verification record |
| `state/verification-index.json`, `state/hero-index.json` | queue state (schema 3: short keys, epoch seconds, derivable values omitted; 2.2 indexes are read and upgraded) |
| `state/links.json` | compact work list for the queues `[id, status, updated, my, sg]` |
| `state/hero-review/{taskId}-{MARKET}.json` | candidates for administrator review |
| `sync/staging/<runId>/…` | staged pages, `assembled.ndjson`, `diff.json` (deleted when the job ends) |
| `heroes/{taskId}/{MY,SG}/original.{ext}`, `thumbnails/{taskId}/{MY,SG}/thumbnail.webp` | images (2.1 `original-image.*` objects are still read) |
| `config/marketer-users.json` | administrator marketer mapping (from 2.1) |
| `config/domains.json` | 2.3: administrator domain decisions `{version, domains: {<domain>: {state, at, by}}}` |
| `config/people.json` | 2.3: optional display names / groups by ClickUp user ID |
| `state/domains.json` | 2.3: domain registry (counts, first/last found, presence) rebuilt when data or decisions change |
| `state/priority.json` | 2.3: records being viewed (moved to the front of the queues for 30 min) and images to repair |
| `state/notifications.json`, `state/notification-reads/…` | 2.3: change notifications (last 300) and per-user read state |
| `state/throughput.json` | 2.3: queue samples (24 h) for measured remaining-time estimates |
| `products/<domain>/<subdomain or _root>/<MARKET>/hero.<ext>`, `…/thumbnail.webp` | 2.3 image layout for new imports; 2.2 `heroes/…` objects stay and are still served |

## 6. Website states
- **2.4.0:** hero extraction no longer waits for the HTTPS verification queue (the landing page is the verified URL or the HTTPS candidate of an approved-domain link). `http://` image URLs on approved hosts are fetched over HTTPS. Stored-hero and publication checks compare websites by host and path. Quick QA is removed (`/qa.html` redirects). See `STABILISATION_2.4.0.md`.
- **Verification:** `https_original` (link already HTTPS on an approved host), `verified`, `pending`, `failed` (after 4 attempts; retried weekly or by admin), `not_checked` (statuses in `VERIFY_SKIP_STATUSES`, default KILL), `missing`.
- **Hero:** `available`, `pending`, `importing`, `review` (ambiguous after 2 attempts), `unavailable` (no image / no secure page after retries), `not_applicable` (status not in `HERO_ELIGIBLE_STATUSES` = RUNNING, READY, PAUSE, COMPLETE, or no link).
- **Where hero images are searched.** PLNT pages are Luxana order forms whose server HTML is an empty shell; the landing HTML comes from `GET https://form.luxana.app/api/order-forms/slug/<host>` (`data.html_preset_content`; only this field is used; host allowlisted by `LUXANA_API_HOSTS`, default `form.luxana.app`). If there is no page data, the page's own HTML is searched (WordPress/static pages). Diagnostics record which source was used.
- **Candidates:** `<img>` (`data-orig-file`, `data-large-file`, `data-lazy-src`, `data-src`, `data-original`, largest `data-srcset`/`srcset`, `src`), `<picture><source srcset>`, CSS `background-image`, Open Graph. Excluded: logos, icons, favicons, sprites, tracking pixels (≤ 2 px), avatars, WhatsApp, flags, badges, payment/courier marks, QR codes, SVG/GIF, and anything whose builder slot, alt, class or id marks it as alert/notification/popup/toast/package/bundle/cart/testimonial/review, or that sits inside a popup/toast container (e.g. Luxana `tsm-al-*`).
- **Selection:** a builder slot named `hero.*` (`data-lmnraw` → `<lmnimg file="hero.png">`) wins (`builder-hero-slot`); otherwise single candidate, or top score ≥ 10 and ≥ 4 above the next, or the first large image when it scores highest; otherwise retry once, then review. Images must come from approved hosts (`cdn.luxana.app`, `db.luxana.my`, company domains), be ≤ 8 MB and be real WebP/JPEG/PNG/AVIF bytes; they are stored unchanged.

## 7. API
| Endpoint | Roles | Notes |
|---|---|---|
| `GET /api/fh/health` | public | configuration flags, snapshot ready |
| `GET /api/fh/private/session` (`/api/fh/me`) | employee | verified identity and role |
| `GET /api/fh/private/snapshot[?since=v]` | employee | role-filtered view; `{unchanged:true}` if `since` is current |
| `GET /api/fh/private/snapshot/version` | employee | sync status for the topbar; also detects revoked sessions |
| `GET /api/fh/private/task?id=` | employee | one record incl. cost, remarks, TikTok; admin also gets hero diagnostics |
| `GET /api/fh/private/tasks?page=` | employee | 2.1-compatible pages, now served from the snapshot |
| `GET /api/fh/private/meta` | employee | ClickUp statuses + team |
| `GET /api/fh/private/verify-https?id=&market=[&refresh=1]` | employee (refresh: admin) | stored verification result |
| `GET /api/fh/private/assets/{id}/{my,sg}/{hero,thumbnail}` | employee | R2 image, role-checked, `private` cache |
| `GET /api/fh/private/hero/candidates`, `POST /api/fh/private/hero/cache` | admin | review and store a chosen image |
| `GET /api/fh/private/admin/overview` | admin | sync, queue counts, failures, review list |
| `POST /api/fh/private/admin/sync` `{mode: incremental/full/queues}` | admin | one manual run per minute |
| `POST /api/fh/private/admin/retry` `{queue: verification/hero}` | admin | requeue failed items |
| `GET/PUT /api/fh/private/marketer-map`, `GET /api/fh/private/assets`, `GET /api/fh/schema` | admin | mapping, image library, field check |
| `GET /api/fh/public/catalogue`, `/api/fh/public/assets/…` | public | only approved RUNNING records when `PUBLIC_APPROVAL_FIELD_ID` is set |
| `GET/POST /api/fh/private/domains` `{domain, state: approved/pending/blocked}` | admin | 2.3 registry and decisions; only registered domains accepted |
| `GET/PUT /api/fh/private/people` `{id, alias, group}` | admin | 2.3 employee directory |
| `GET/POST /api/fh/private/notifications` `{id}` or `{all: true}` | admin | 2.3 notifications and read state |
| `GET /api/fh/private/customer-view` | employee | 2.3 customer-safe RUNNING products with verified HTTPS links |

## 8. Frontend
- Scripts: `config, storage, i18n, theme, app, api, auth, preview` (shared) + `dashboard, workspace-extra, qa, shell` (private, served only to employees).
- `api.js` keeps the snapshot in memory only (never localStorage), diffs records by fingerprint and emits `{changed, added, removed}`.
- `shell.js` routes between physical pages with `pushState`; Gallery, Dashboard, Websites, Tasks and Team are kept alive (DOM, scroll position, live iframes). Detail, preview, compare and QA pages are destroyed on leave (timers, listeners and iframes cleaned up).
- Live previews: lazy (IntersectionObserver), at most 2 loading at once, sandboxed without `allow-forms`, 13 s timeout then "Open website".
- Filter/view state: URL query + `sessionStorage` (this tab only; no task data).

## 8b. Domains, links and HTTPS states (2.3)
- Every MY/SG value from ClickUp is kept if it is an http(s) link without credentials (a bare host gets `http://`);
  anything else is shown as **Invalid link**. The registered domain is found with the Public Suffix List.
- A domain is **approved** (built-in or by the administrator), **pending** (default for anything new) or **blocked**.
  FlipHub sends requests only to approved domains (HTTPS checks, page data, images), never to IPs, internal names or
  other ports, and follows only redirects that stay on approved hosts.
- Website status per link: `verified`, `https_original`, `pending`, `retry` (next attempt shown), `failed` (rechecked
  every `VERIFY_FAILED_RECHECK_HOURS`), `not_checked` (KILL / request-only), `domain_pending`, `domain_blocked`,
  `invalid`, `missing`. Reasons include `ORIGIN_TLS_HANDSHAKE` (525), `ORIGIN_CERT_INVALID` (526), `ORIGIN_ERROR_52x`,
  `AUTOMATION_REFUSED_403/429`, `PAGE_NOT_FOUND_404`, `DNS_FAILED`, `TIMEOUT`, `TLS_FAILED`, `REDIRECT_NOT_ALLOWED`.
- Embedding: `allowed`, `restricted` (X-Frame-Options or CSP `frame-ancestors` refuses framing) or `unconfirmed`.
  A successful iframe `load` event is not treated as proof that the page rendered; restricted sites get a fallback card.

### Updating the Public Suffix List
`integration/psl.js` exports `PSL_VERSION` and `PSL_BY_TLD` (rules grouped by their last label). To update it, download
`https://publicsuffix.org/list/public_suffix_list.dat`, drop comments and non-ASCII rules (or convert them to punycode),
group the rules by their last label and replace the object; keep the MPL-2.0 notice. A stale list only affects how
rare suffixes are grouped on the Domains page.

## 9. Known limitations
- **2.3:** live task count, domain list and HTTPS/hero statistics are unknown until deployment; the mock results are not production results.
- **2.3:** notifications start with the first sync after deployment (no history before that); the employee directory knows only people who appear in ClickUp task assignees or Website Assignee.
- **Workers Free is designed for and measured locally, not verified on Cloudflare.** Local profile (881 tasks): median 3.2 ms, p95 5.8 ms Worker CPU per run; one-time steps 9–13 ms (first snapshot write, first admin view, first hero import in a fresh process). Cold isolates on Cloudflare add compile time. If Cloudflare reports CPU-limit errors, use Workers Paid with `FLIPHUB_PLAN=paid` (or lower `FREE_TICK_CPU_MS`).
- On Free: first snapshot ~1 hour; first HTTPS/hero backlog for ~900 products takes days (RUNNING/READY first); full reconciliation every 6 h, so a ClickUp edit that does not change `date_updated` can take up to 6 h to appear (30 min on Paid).
- Luxana's page-data endpoint is not a documented public API; if it changes, hero import falls back to the page HTML (which for Luxana pages has no images) and Asset Library shows the reason.
- The R2 lock is lease-based (etag conditional writes), not a transactional lock; a crashed run releases after 2 minutes.
- Iframe blocking (X-Frame-Options/CSP) cannot be detected reliably from the browser; FlipHub shows "Open website" after a 13 s timeout.
- Pages without a `hero.*` slot rely on heuristics and may need review; images added only by page JavaScript at runtime (outside the page data) are not seen.
- Website-team members see tasks without a Website Assignee (2.1 behaviour preserved).
