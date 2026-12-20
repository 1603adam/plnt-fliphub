# PLNT FlipHub 2.0 — Project Documentation

## 1. Project identity
- **Product:** PLNT FlipHub — *Discover. Preview. Connect.*
- **Academic title:** Design and Development of a ClickUp-Integrated Product Website Preview and Quality Assurance System for PLNT.co
- **Type:** Individual Computer Science internship functional prototype
- **Positioning:** A specialised visual companion to **ClickUp** (official task/campaign source of truth) and **Luxana** (product landing pages and commerce). ClickUp remains authoritative; FlipHub is strictly read-only towards ClickUp and does not integrate with the Luxana API in this version.

## 2. Problem and motivation
PLNT.co manages hundreds of product landing page requests and campaign records in ClickUp and operates paired Malaysia/Singapore landing pages through Luxana. ClickUp is excellent for task management but not for visually inspecting live websites, comparing regional pages, identifying the original hero poster, or conducting manual QA. FlipHub fills that gap with a single visual workspace built on authorised existing data.

## 3. Architecture
```
Browser (22 physical HTML pages, CSS3, vanilla JS classic scripts)
  ├─ Public shell: index / explore / preview / compare / 404
  ├─ Employee shell: dashboard, websites, campaigns, tasks, task-details, marketers,
  │                  marketer-profile, website-team, requests, messages, notifications,
  │                  qa, reports, resources, settings, integration
  ├─ Local assets: 28 original hero posters + 28 thumbnails + branding/icons/placeholders
  ├─ Live websites: native <iframe> to approved HTTPS landing pages (no proxy, no injection)
  ├─ Browser storage: preferences + simulated demo data + local QA/reviews/requests/messages/notifications
  └─ Fetch (same origin, credentials included)
        │
        ▼
Cloudflare Worker: plnt-fliphub-api (integration/worker.js)
  ├─ Static assets via ASSETS binding (run_worker_first covers employee pages/scripts + API)
  ├─ Cloudflare Access JWT verification (RS256, issuer, audience, expiry, team JWKS)
  ├─ Server-side identity → role allowlist (EMPLOYEE_ROLES_JSON); default deny
  ├─ ClickUp API V2 read-only proxy for explicitly approved List and allowlisted fields
  ├─ Controlled pagination, retries, timeouts, rate-limit handling, sanitized errors
  ├─ On-demand HTTPS verification, hero candidate extraction, optional R2 hero cache (POST)
  └─ No CORS wildcard; no token exposure; PW field excluded at the server
        │
        ▼
ClickUp API V2: GET /list/{list_id}/task (paged), /list/{list_id}/field, /task/{id}
```

## 4. Operating modes
### Demo Mode (offline-capable)
Opened via `index.html`; works without network for the interface, local hero assets and simulated data. Live website iframes naturally need internet access. It uses the 14 reference products and 28 exact URLs, 10 demo usernames, 2 simulated status overrides, and browser-local records. All simulated items are labelled; SKU/cost/variants/state/order-form values are left unavailable because they are unverified. The status of Rempah ZeroCal (PAUSE) and Key Holder Islamic (KILL) are demonstration values and are hidden from the public catalogue by the approval filter.

### Connected Mode (authorised deployment)
Requires the Worker to be reached at `/api/fh` on the same HTTPS origin after the frontend passes a real `/api/fh/health` response. Employee identity and role come from `/api/fh/me` after Access JWT verification. Demo localStorage sessions never grant connected permissions. ClickUp data replaces the demo dataset entirely; there is no silent mixing of simulated tasks with live ClickUp tasks. Bundled hero posters may still be displayed for live tasks whose website URL exactly matches one of the 28 verified local assets (asset reuse, not record mixing).

## 5. Data model and field mapping
The Worker uses the verified custom field IDs:
| FlipHub field | ClickUp field | ID / source |
| --- | --- | --- |
| MY Link | MY Link | `62c70ebf-ad13-4033-9565-2b7b9d55ece8` |
| SG Link | SG Link | `c3503026-d79e-483a-8fcc-7d4b8f0213bb` |
| SKU | SKU | `7915277c-adc5-43c2-a449-538584dbd235` |
| Website Assignee | Website Assignee | `09af1db2-8f93-4e6a-9d1a-475327449ae2` |
| Product Cost | Product Cost | `e3cb61b5-8ae6-4b8d-abd5-e9fb4b7dd45e` |
| State Status | State Status | `b9ec92ca-c44b-46ed-a7e2-0e091e8837e3` |
| Niche | Niche | `b56febf1-bb14-46b9-9f34-b5ca588f6500` |
| Total Variants | Total Variants | `7bf68410-9c27-4421-b1bd-dd16f658f032` |
| TikTok Link | TikTok Link | `232bc7ed-fcdd-4e9e-b87f-45421536097f` |
| Total Variant / Remarks | Total Variant / Remarks | `2c139322-08d4-42b5-ac19-d7b9e604d94f` |
| Pixel Order Form | Pixel Order Form | `f8eb532c-af93-458d-bbad-9e176d15530b` |
| HTML Order Form | HTML Order Form | Discovered from `/list/{list_id}/field` by normalised name, validated before use (never hardcoded) |

- Product name and Campaign Status come from built-in Task Name and Status.
- Output allowlist for employee tasks: `id, name, status, marketer, matched_marketers, task_assignees, website_assignees, my_link, sg_link, sku, product_cost, niche, state_status, total_variants, html_order_form, pixel_order_form, date_created, date_updated`.
- **Excluded at the Worker:** the PW field and any field with credential/password/login/token/secret/cookie/auth names; task descriptions, comments, raw custom-field arrays, raw ClickUp responses, emails and other unnecessary personal data are never returned.
- Dropdown/label values are resolved to display labels using field definitions; unmatched numeric values are returned as null rather than raw numbers.
- `marketer` resolution: optional `MARKETER_USERS_JSON` maps known keys to ClickUp user IDs (preferred); otherwise exact username/name match against the four known marketers. Zero or multiple matches leave `marketer` as null (unverified); task assignees are not assumed to all be marketers. Website assignees come only from the verified Website Assignee custom field.
- Link validation accepts `kedaisini.com`, `grabsini.com`, `ordersini.co` and their subdomains only; deceptive hosts, credentials in URLs and non-HTTP(S) schemes are rejected. Original HTTP links are preserved in private responses; the browser never embeds HTTP in an iframe. HTTPS upgrade is verified on demand through the Worker (HEAD, GET fallback, ≤4 redirects each validated) and never written back to ClickUp.
- Public catalogue allowlist: `id, name, niche, markets.MY/SG.url` only; requires status RUNNING **and** an explicit true value in the verified `PUBLIC_APPROVAL_FIELD_ID`; only HTTPS approved URLs are included; insecure HTTP links are omitted. Without the field configuration, `publicationApproved` is false and no ClickUp request is made.

## 6. API surface
| Method | Route | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/fh/health` | Public-safe | Service reachability, configuration booleans (no secrets) |
| GET | `/api/fh/public/catalogue` | Public (separate catalogue policy applies) | Approved public products only |
| GET | `/api/fh/me` | Access JWT + employee role | Server-verified identity and role |
| GET | `/api/fh/private/tasks?page=N&summary=true` | Access JWT + employee role | Normalised task page (max 100 per ClickUp page) |
| GET | `/tasks?page=0&summary=true` | Access JWT + employee role | Compatibility alias for the authorised task directory |
| GET | `/schema` or `/api/fh/schema` | Access JWT + admin | Approved field mapping + validated HTML Order Form ID |
| GET | `/test` | Access JWT + employee role | Safe diagnostics |
| GET | `/api/fh/private/verify-https?id=&market=` | Access JWT + employee role | On-demand HTTPS verification for an approved task link |
| GET | `/api/fh/private/hero/candidates?taskId=&market=` | Access JWT + employee role | Hero candidate discovery from approved landing-page HTML |
| POST | `/api/fh/private/hero/cache` | Access JWT + admin + R2 binding | Validate and persist an approved hero image in R2 |
| GET | `/api/fh/assets/heroes/...` | Access JWT + employee role | Serve cached hero images |

Static employee pages and employee-only scripts (`dashboard.js`, `qa.js`, `notifications.js`, `collab-pages.js`, `workspace-extra.js`, `workspace-data.js`) are also checked in the Worker before the `ASSETS` binding serves them. The current Cloudflare Access application covers all Worker traffic; the separate public catalogue is a static deployment of public files only.

## 7. Interface and design system
- **Visual direction:** premium modern commerce studio / botanical technology. Default light **Botanical Studio** (`#F4F7F5`, `#FFFFFF`, `#E7EFE9`, `#123D2B`, `#236B4E`, `#BDEB85`, `#14251D`, `#52665A`, `#D7E3DA`, hover `#D9F0E0`) and dark **Botanical Midnight** (`#0D1712`, `#14231B`, `#1D3025`, accents `#86D9A3`/`#C4F18A`, text `#F2F8F4`, secondary `#ADC2B5`, muted `#94A99C`, border `#304638`, hover `#284535`), plus Ocean Blue, Royal Purple, Sunset Amber, Rose Quartz, Midnight Navy, Graphite and Mint Technology themes with coordinated light/dark palettes.
- **Status colours:** universal, coordinated independently of themes — Running `#16A34A`, Pause `#D97706`, Kill `#DC2626`, Ready `#2563EB`, Request `#9333EA`, Complete `#0D9488`; status badges use darker/light contrast-safe ink tokens to meet WCAG AA text contrast.
- **Typography:** Plus Jakarta Sans (display) and Inter (body), system fallbacks; page titles 30–36 px, section 20–24 px, card 17–20 px, body 14–16 px, supporting/table 13–14 px, buttons 14–15 px. Short labels follow the concise copy requirement.
- **Layout:** max-width ~1500 px public content; one wide showcase per row in the homepage (65/35, square hero poster with `object-fit: contain`; no cropping, no screenshots); employee sidebar navigation with topbar sync controls; responsive at 1920/1440/1024/768/430/390/360.
- **Motion:** restrained CSS entrance, hover elevation, perspective tilt on hero cards, device-size transitions and animated tab/market selection; `prefers-reduced-motion` respected; no pulse animations; no heavy shadows.
- **Product-specific accents:** the 14 reference products carry restrained accent colours derived from their original artwork/CSS; they tint borders, the hero surround and product preview accents only, with contrast-calculated foregrounds. New ClickUp products without a verified palette fall back to the default theme.

## 8. Hero asset workflow
- Phase 1 audit identified the real main promotional poster on each of the 28 landing pages (requested from the verified hero slot, not the first `<img>`), saved originals as `assets/products/kedaisini/{product}/{my|sg}/hero.webp` (1254×1254, quality preserved) and generated `thumbnail.webp` (640×640) for responsive `srcset`. Originals are also mirrored in `assets/heroes/` and thumbnails in `assets/thumbnails/`; `ASSET_MANIFEST.json` records local paths, source URLs, dimensions, SHA-256 and status. MY/SG share identical artwork on 13 products; ACV Gummies uses two distinct CDN source URLs whose SHA-256 hashes confirm identical image content.
- Runtime priority in FlipHub: (1) existing bundled asset matched by product ID or exact normalised website URL; (2) manual/local override chosen by an employee; (3) approved remote candidate selected from the Worker extraction endpoint; (4) clean “Hero image pending” state. New runtime assets are not written into the static deployment; an admin with an R2 binding can persist them via the cache endpoint.
- Candidate extraction inspects `<img>` attributes (`src`, lazy `data-*`, `srcset`), `<picture><source srcset>`, CSS `background-image` and `og:image`/`twitter:image` as a lower-scored fallback, skips obvious logos/icons/pixels/alerts, validates destination hosts and redirects, limits HTML to 1.5 MB and returns at most 8 scored candidates for manual approval. JavaScript-only landing pages can honestly return no candidates; no screenshot, AI image or guessed image is used.

## 9. Quality assurance methodology
QA is manual by design because cross-origin iframe policy prevents inspecting external website DOM. Sixteen checks cover Hero & Visual (2), Responsive Behaviour (4), Content & Pricing (4), Functionality (5) and MY/SG Consistency (1). Every check supports Pass, Fail or Not tested plus a short note. The score is `passed ÷ (passed + failed) × 100`; NOT TESTED items are excluded, and the score displays **Not reviewed** when no applicable check is completed. Reviews are stored in the browser (simulated/local workflow) and can be printed via a dedicated print sheet or exported as JSON. The QA workflow is explicitly labelled as simulated until an authorised shared backend is implemented.

## 10. Simulated collaboration
Amendment requests, contextual messages, notification centre, QA reviews and campaign status simulation are browser-local (`localStorage`) and clearly labelled. They are not server-side messaging, not cross-device sync and not ClickUp writes. Demo campaign transitions create local notifications for the website team accounts and admin; request creation/resolution and QA assignment create local notifications. Connected status indicators only compare successive authorised refreshes in the same open session and are marked “Observed on refresh”; no real-time webhook claim is made.

## 11. Security and limitations
- Genuine authentication and authorisation are enforced only in the connected Worker via Cloudflare Access JWT verification and a server-side role allowlist. Static demo login is not security.
- Access configuration values are non-secret (team domain, audience tag) but must be supplied privately in Cloudflare; the token stays as a Worker secret. No tokens are present in frontend code, LocalStorage, documentation or test output.
- `run_worker_first` plus Worker checks protect employee HTML pages and private scripts; Access still protects all Worker traffic at the edge.
- No write operations touch ClickUp (all ClickUp fetches are GET). Only the optional R2 hero cache endpoint accepts POST and only for an admin.
- Known limitations: live connected deployment was not executed here; hero extraction may fail on JS-rendered pages; R2 is not configured by default; local QA/requests/messages/notifications do not sync between computers; public catalogue publication is disabled until authorised; pagination caps protect the API (200 pages private, 30 pages public) and partial retrieval is flagged; viewport presets resize iframes only (not hardware emulation); iframe load events do not prove internal page content loaded.

## 12. Future enhancements
ClickUp webhooks for real-time status notifications; shared backend for QA/requests/messages; verified public-approval field with public catalogue path policy; R2/CDN hero pipeline with admin approval audit; verified ClickUp user-ID mapping repository; optional approved Luxana read-only metadata; automated screenshot-free visual diff evaluation research.
