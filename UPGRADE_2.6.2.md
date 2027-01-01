# PLNT FlipHub 2.6.2 — production functionality fix

Built in place on 2.6.1 (`6e66a15`). Same folders, file names, routes, Worker names, both Wrangler files, Cloudflare Access, bindings,
secrets, R2 bucket, cron and theme system. **Not deployed, not pushed. No live ClickUp task and no production R2 object was changed.**
Production was only read: the public catalogue, its images and the public product websites.

## 1. Problems, root causes and corrections
| Problem | Root cause | Correction |
|---|---|---|
| Assignee filter shows only "Unassigned" | `people.js` was missing from the scripts that load after entering through `/`. The dropdown needed it; the cards have their own fallback, so they still showed names. | `people.js` is loaded there too, and the options now come from the same function that prints the names on the cards (`eligibility.js`). Marketers and native ClickUp assignees no longer appear in this filter. Same fix on Tasks. |
| Too many phone buttons | Three phone presets | Phone 390 × 844, Tablet 768 × 1024, Desktop 1280 × 800, with labels, in Preview, Compare and Settings. Thinner device border. An old saved phone size opens as Phone. |
| Only All Teams in Messages | An administrator without an employee link belonged to one group only | An administrator belongs to all three official groups on the server. Direct messages stay limited to their participants. IDs and storage keys are unchanged, so existing messages stay. |
| Tasks cannot be edited | `CLICKUP_WRITE_ENABLED` is not set, as far as the repository shows (`TODO.md` of 2.6.1). The live setting is behind Cloudflare Access and could not be read. | The reason and the two settings are shown on Tasks, Task Details and Settings. Settings → ClickUp & Sync lists the real state line by line. An invalid token and a refused write are different messages. "Write permission confirmed" appears only after ClickUp accepted a real write. |
| Missing images | **Speed, not recognition.** On Workers Free a hero run handles about one product, and heroes got one run in three while links waited for their check: at most about 4 per hour. Production went from 77 to 78 images between 02:28 and 03:06 UTC on 1 January 2027. | Two of five runs, plus the browser recovery utility below for the backlog. |
| READY products never get an image | A READY website whose link was not verified yet fell outside the reserved places of the queue | Every second free hero turn serves READY / PAUSE, newest first, alternating with the longest waiting. Six simulated hours on Workers Free: READY 3 → 11, RUNNING 43 → 39. |
| Wrong images | (a) A class such as `pvb-pop` (entrance animation) was read as a popup, so the real hero was discarded. (b) The page ID was assumed to equal the host name; for 8 live links it does not. (c) CSS artwork was placed where the stylesheet is, not where its element is, and inline Elementor styles were not read. (d) The desktop poster was taken instead of the phone one. (e) "Someone just bought" notices counted as the first image. (f) Size and ratio bonuses and penalties. | All corrected. The first principal picture decides; ratio, size and file name do not. `HERO_LOGIC` is 6, so older automatic images are reassessed once and stay visible meanwhile. |

## 2. Hero images: what was measured on 1 January 2027
Every published product website was opened in a real browser (390 × 844) and the first principal artwork was compared with the image
production serves now.

| 296 published products | |
|---|---|
| Image present and correct | 69 |
| Image present but wrong | 9 |
| No image, genuine hero found on the website | 214 |
| No image, needs attention | 4 |

- **Wrong now:** Al Medina Herbal Patch, As-Syifa Moringa Plus Peria Katak (new finding), Asam Katok, BLOOM Plant Booster, Madu Habbatus
  Sauda, Nasi Arab Mendhi, Night Cream 2.0, RISSA Night Silk Cream 2.0, Sabun Bidara Limau. RISSA Night Silk Cream (first version) is correct now.
- **Needs attention:** "i" and "Tanah Subur" have expired domains. The SG pages of EyeMask Anti Kedut and Spray Sakit Gigi load their hero
  from a host that no longer answers; repair the picture on the website.
- **Correction to 2.6.1:** Apple Cider Gummy and Rempah Ayam Madu were reported as pages without artwork. They do have a hero.
- **Automatic reading against the browser:** 541 of 544 market pages agree. The rest: EyeMask SG (broken file) and Spray Car and Room
  Perfume (two bottles are two separate pictures; one of them is taken).
- These are results of reading and of local runs. **Production changes only after deployment and after the recovery has run.**

**Real Worker code against all live websites** (`tests/real-landing-pages.mjs --all --browser`, with local copies of R2, ClickUp and Access):
294 of 294 publishable products ended with an image that was stored, served by the customer and employee routes and displayed in Chromium,
0 broken. The two others are the expired domains. This shows what the code can do, not what production shows today.

## 3. Browser recovery utility
For the administrator's own computer (Node.js 20 or newer):
```
cd tests
npm install
npx playwright install chromium
npm run heroes -- --login                         sign in once through the normal Cloudflare Access page
npm run heroes                                    dry run, products without an image
npm run heroes -- --status READY                  dry run, READY only
npm run heroes -- --only all --apply              recover missing and replace wrong images (type RECOVER to confirm)
```
Other filters: `--only suspicious|incorrect`, `--ids`, `--assignee "Arisha,Hasnul"`, `--limit`, `--both-markets`, `--concurrency 1-8`. `--help` lists all.
- It stores the original image file through the existing upload route with your signed-in administrator session. No token is in the code.
- An import counts only after the same bytes were read back from the production image route.
- Images chosen by hand are never replaced. The previous file stays in R2 and can be restored.
- Ctrl+C is safe; the same command continues. Failures are retried after 30 minutes, 6 hours and 24 hours.
- `tests/.cache/hero-recovery/review.html` shows uncertain cases side by side. Import one with `--ids ID --accept-review ID:MY --apply`.
- Artwork without a downloadable original (canvas) is kept only as a labelled screenshot, after review.
- It runs when you start it. Running it unattended would need a computer that is always on.

## 4. Turning on task editing
1. Cloudflare dashboard → Workers → `plnt-fliphub-api` → Settings → Variables: `CLICKUP_WRITE_ENABLED` = `1`, `CLICKUP_WRITE_ROLES` = `admin`. Deploy.
2. Reload FlipHub. Tasks shows **Create task** and **Edit details**.
3. Change one harmless field on one agreed task. Settings → ClickUp & Sync must then say that ClickUp accepted a write.
4. If it says the write was refused, the user who owns `CLICKUP_API_TOKEN` needs edit permission on the list. If it says invalid, replace the secret.

To switch editing off again, set `CLICKUP_WRITE_ENABLED` to `0`. Duplicate-task protection is unchanged.

## 5. Deploy, check, roll back
1. `git push origin main` (private Worker through Workers Builds), then `npx wrangler deploy --config wrangler.public.jsonc`.
2. `/api/fh/health` shows `2.6.2`. Reload open FlipHub tabs once.
3. Websites: the filter lists the five team members. Preview: three devices. Messages: three groups with the old messages.
4. Run the utility: dry run first, then `--only all --apply`. Check the READY products Minyak Kelapa Dara, Lydimoon Keratin Hair Film, Garlic
   Bread Premix, Instant Stain Remover Pen, Baja Padi 99 Pecah Anak and Papa Feel Toner Daki. Their addresses are only in ClickUp, so they could not be checked here.
5. Settings → Images → "Where images are stuck" shows each stage separately.

Roll back: Cloudflare → Deployments → previous version, or `git revert`. Do not delete R2 objects. New objects (`state/hero-evidence/`,
`state/write-capability.json`) are ignored by older versions.

## 6. Tests
| Check | Result |
|---|---|
| Node suites (`npm run test:all`, 15 files, 12 new tests) | 170 / 170 |
| Browser suites 2.5.1 / 2.6.0 / 2.6.2 (new) | 17 / 17, 21 / 21, 11 / 11 |
| Bundled Workers in `workerd` | 14 / 14 |
| `wrangler deploy --dry-run`, both | pass, same bindings |
| JavaScript syntax | pass |

Earlier tests changed because the requirement changed: administrator groups (`v260`, `e2e-260`), three devices (`e2e-260`), phone poster instead of
desktop poster and first picture instead of a later product picture (`v261`), and the "ambiguous" sample page (`mocks.mjs`).

## 7. Files
Added: `tests/hero-render.mjs`, `tests/hero-recover.mjs`, `tests/v262.test.mjs`, `tests/e2e-262.mjs`, `UPGRADE_2.6.2.md`. Removed: none.
Changed: `integration/` (`worker.js`, `messaging.js`, `shared.js`); `frontend/assets/js/` (`eligibility`, `dashboard`, `preview`, `config`, `api`,
`workspace-extra`, `i18n`); `frontend/assets/css/` (`components`, `layout`); version strings in all HTML; tests and documentation.

## 8. Not verified / limits
- Everything behind Cloudflare Access: live write setting, token permission, real employee sign-ins, READY websites, private image route.
- CPU use on Cloudflare. Heroes now need up to two more small requests each. Without the utility the backlog still takes days on Workers Free.
- The utility was tested end to end against the local Worker, and read-only against all live websites. Its first real import is yours.
