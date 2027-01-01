# PLNT FlipHub 2.6.0 — hero recovery, task editing, exact previews and internal messages

Starting revision: `6c503d204ed15adf463d0f0150819ad16d828aa6` (branch `main`, "2.5.0"). In-place update of the existing
repository: same folders, routes, Worker names, R2 bucket, Cloudflare Access, bindings, secrets and five-minute cron.
**Nothing was deployed or pushed. No production R2 object was written and no live ClickUp task was changed.**
Production was only read through its public address (catalogue, images) and the public product websites.

## 1. What was wrong, and the evidence

| Problem | Root cause | Evidence |
|---|---|---|
| Hero images never recovered | On Workers Free the fixed cost of a run (parsing the work list and two indexes) exceeds the 5 ms estimate, so the computed hero batch was **0 on every run**. The "at least one" rule also required a batch of 1. | Live on 31 Dec 2026, 14:47 UTC: 296 published products, 77 with an image (81 of 286 the day before). Local run with production-sized data: **40 of 40 runs imported nothing**. The old fixtures (about 140 tasks) were too small to show it. |
| Wrong hero images | (a) The first builder slot whose name starts with `hero` was taken, even `hero-background`, `hero-latar`, `hero-lebah`. (b) On Elementor pages the poster is a section background in the external page stylesheet, which was never read. (c) An expired-domain page (HTTP 200 with a stock drawing) was accepted. | All 550 live market pages were fetched once and compared by eye. **9 of the 77 images live now are wrong**: Al Medina Herbal Patch, Asam Katok, BLOOM Plant Booster, Madu Habbatus Sauda, Nasi Arab Mendhi, Night Cream 2.0, RISSA Night Silk Cream, RISSA 2.0, Sabun Bidara Limau. |
| Most tasks could not be edited | Only the task's *home* list was compared with the configured list. Most products are Tasks in Multiple Lists: added to this list from another one. ClickUp edits ended in `OUT_OF_LIST`. | Reproduced in Chromium. The repository's own fixture, modelled on the real list, has 98 of 881 tasks with this home list. |
| Edit / Create buttons missing | Opening the site through `/` loaded three of the six employee scripts, without `editor.js`. The Tasks row had no edit action, and nothing handled `edit=1`. | Code path and browser test. |
| Phone preview 2 px too small | A 1 px border inside a `border-box` shell: "390 × 844" was a 388 × 842 viewport. Fit ignored the height, and Compare used other sizes. | `innerWidth` / `innerHeight` measured inside the frame. |
| Possible duplicate ClickUp tasks | A 5xx answer released the reservation, a missing request ID skipped it, every click made a new ID, and the first reservation document was written unconditionally. | Tests with two Worker instances. |
| Saving damaged sync data | Each save turned `meta.recent` from a map into an array. | Test. |
| Worker could not run locally | `worker.js` exported the number `HERO_LOGIC`, which the local Workers runtime refuses. Node tests and `--dry-run` do not notice. Published reports say real deployments tolerate it, so this is not claimed to have affected production. | Versions 2.4.1, 2.4.2 and 2.5.0 fail to start in `workerd`; 2.6.0 starts. |
| Old scripts with new pages | No page referenced a script version. | Every page now loads `?v=2.6.0`; a test enforces it. |

## 2. What changed

**Hero images.** Each free run serves one queue: heroes in two of three runs while products lack an image, one of
three while websites wait for their HTTPS check, otherwise every second run. A hero turn always processes at least one product. Order: missing files and requested
repairs, known wrong images, RUNNING products without any image, then READY / PAUSE (reserved turns), second markets last.
Doubtful live images get one place in every turn. The previous image stays published until a better one is stored; manual
choices are never touched. Selection uses slot meaning, the Elementor stylesheet, product words of the page and
problem-photo wording; unclear pages go to review instead of being guessed. Overview and Settings → Images show coverage,
suspicious images, broken references, website failures, remaining jobs, last success and next run, with a reason per product.

*Checked against the 296 live products:* 281 get a confident genuine image, 7 a low-confidence one (flagged as suspicious),
8 need a person or a website repair. Two of those lead customers to an expired domain: **"i"** and **"Tanah Subur"**.
*Speed:* in the production-sized simulation, published products with an image went from 75 to 124 (of 291) within six hours
while HTTPS checks were also waiting. Expect the live backlog to need about one to two days; this is an estimate until it is
measured on Cloudflare. *CPU:* on the same machine the new Worker used a median of 6.5 ms per run against 8.0 ms for 2.5.0
(95th percentile 14.9 against 15.1 ms) and imported 74 heroes against 33 in 91 runs. That machine is slower than the one used
for earlier measurements, so compare the two Workers with each other, not with the 10 ms limit.

**Customer Portal.** One full-width *View Website* button per card. `/preview.html` still works for old links.

**Tasks.** Renamed *Tasks* / *Tugasan*. Every row has View details, Edit details (when authorized), Preview (when eligible) and
Open in ClickUp. Edit links open the right task in edit mode. A saved or new task is readable at once from ClickUp's own answer.
A read-only administrator sees the server's reason. Statuses are validated against the task's home list.

**Portfolios.** Every project is reachable (Load more), an unusual record cannot break the page, and people who appeared in
ClickUp within the last 45 days are listed as *not confirmed* instead of *former*.

**Preview and Compare.** Shared presets 360×800, 390×844, 430×932, 768×1024 and 1280×800. Fit respects width and height;
100% shows real CSS pixels.

**Messages (new).** Marketers, Website Team and All Teams groups, direct messages, replies, deletion by the sender, unread
badge, task cards, account linking. Uses polling (about 4–15 s in an open chat, 45 s elsewhere), not a realtime connection.

## 3. Messaging: how access works

- The existing Access login and `FLIPHUB_EMPLOYEE_ROLES` decide who may enter. There is no second login.
- An account becomes active when it stands for a **current** employee: `marketerKey` (`helmi`, `qisaidi`, `zulalif`,
  `akhmal`), a `teamMemberKey` such as `arisha`, a ClickUp ID confirmed under Settings → Team Mapping, or a link made by the
  administrator in **Messages → Accounts**. A display name alone never grants access.
- Group membership is calculated on every request. Removing or unlinking an account takes effect immediately.
- Administrators belong to All Teams only, unless they are linked to an employee. They cannot read other people's direct messages.
- A shared task stores only its ID. Each reader sees the card only if they may open that task.
- Messages are stored in the private bucket under `messages/`, one object per message, until their sender deletes them.

**To activate an employee:** add the email to the Cloudflare Access policy, add it to `FLIPHUB_EMPLOYEE_ROLES`, then link it in
Messages → Accounts if it is not linked automatically. With today's single administrator account, messages can be written to
All Teams, but there is nobody else to read them yet.

## 4. Files

Added: `integration/messaging.js`, `integration/shared.js`, `frontend/messages.html`, `frontend/assets/js/messages.js`, `tests/v260.test.mjs`,
`tests/e2e-260.mjs`, `UPGRADE_2.6.0.md`. No file was removed, moved or renamed. `integration/public-worker.js`, both Wrangler
configurations and the Next.js scaffold are unchanged.

## 5. Tests

See `PROJECT_STATE.md` for the recorded results. `tests/mock-r2.mjs` now understands `If-None-Match`, as R2 does. No existing
test was removed or relaxed; two suites import their constants from `integration/shared.js` instead of `worker.js`.

```bash
cd tests && npm install && npx playwright install chromium
npm run test:all            # Node suites
npm run test:browser:251    # existing browser suite
npm run test:browser:260    # new browser suite
```

`sharp` must be installed: without it all mock images are identical and one 2.5.0 test fails for that reason alone.

## 6. Deploy

Pushing to `main` deploys the private Worker (Workers Builds). The portal needs its own command.

```bat
cd /d C:\Users\1603a\plnt-fliphub
git add -A
git commit -m "PLNT FlipHub 2.6.0"
git push origin main
npx wrangler deploy --config wrangler.public.jsonc
```

Afterwards: `/api/fh/health` shows `2.6.0`; Overview → Genuine hero images starts moving within about 15 minutes; the nine wrong
images above are replaced first or within the next hours; portal cards show only *View Website*.

No new variable is required. Optional: `HERO_LANE_CPU_MS` (default 7.5, range 4–9.5) is the estimated CPU a hero turn may use on
Workers Free. Lower it if Cloudflare reports CPU-limit errors. **ClickUp editing stays off** until you set
`CLICKUP_WRITE_ENABLED=1`; try it on one agreed test task first.

**Rollback:** Cloudflare → Worker → Deployments → previous version, or `git revert`. New R2 objects are ignored by 2.5.0. Do not
delete the bucket.

## 7. Limits and open points

- Not verified on Cloudflare: real CPU use, live import speed, the live ClickUp token's write permission, and real Access logins
  for more than one employee.
- The live portal script matches no commit in this repository, so the portal was last deployed from an uncommitted copy.
  Deploying 2.6.0 replaces it; keep that copy if it contains wanted changes.
- "Apple Cider Gummy" and "Rempah Ayam Madu" are built only in the browser and need a manual image. "Berry Fiber V-Asia 2.0",
  "Jus Beetroot", "Mr Bentong Hafiz Oon" and "Ubat Gigi Pemutih Dr. Ritta" need a person to choose.
- Expired-domain products are reported but not unpublished automatically. That is a business decision.
- Messages have no attachments, no text search inside conversations and no push notifications.
