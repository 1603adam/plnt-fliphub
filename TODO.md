# TODO — PLNT FlipHub 2.6.7 (administrator)
- [ ] Deploy both Workers and do the checks at the end of `UPGRADE_2.6.7.md`.
- [ ] Optional: set up unattended hero recovery (`AUTOMATED_HERO_RECOVERY.md`).

---

# TODO — PLNT FlipHub 2.6.2 (administrator)
- [ ] Deploy both Workers and check the points in `UPGRADE_2.6.2.md` section 5.
- [ ] Run the hero recovery utility: dry run, then `npm run heroes -- --only all --apply`.
- [ ] Set `CLICKUP_WRITE_ENABLED=1` and `CLICKUP_WRITE_ROLES=admin`, then save one field on one agreed task.
- [ ] Renew the expired domains of "i" and "Tanah Subur"; repair the dead hero addresses on the SG pages of EyeMask Anti Kedut and Spray Sakit Gigi.
- [ ] Add employee accounts to Cloudflare Access and `FLIPHUB_EMPLOYEE_ROLES`, then link them in Messages → Accounts.

---

# TODO — PLNT FlipHub 2.6.1 (administrator)
- [ ] Push and deploy both Workers (`UPGRADE_2.6.1.md`), then check `/api/fh/health` and Settings → Images over one or two days.
- [ ] Repair the expired domains of "i" and "Tanah Subur"; add or upload hero artwork for "Apple Cider Gummy" and "Rempah Ayam Madu".
- [ ] Repair the dead image addresses on the SG pages of EyeMask Anti Kedut and Spray Sakit Gigi.
- [ ] Add employee accounts to Cloudflare Access and `FLIPHUB_EMPLOYEE_ROLES`, then link them in Messages → Accounts.
- [ ] When ready, enable `CLICKUP_WRITE_ENABLED=1` and test create, edit and Website Assignee on one agreed task.

---

# TODO — PLNT FlipHub 2.6.0

## For the administrator (cannot be done from the repository)
- [ ] Deploy both Workers and follow the 2.6.0 checklist in `DEPLOYMENT_CHECKLIST.md`.
- [ ] Renew or replace the expired domains of the products "i" and "Tanah Subur", or stop them in ClickUp.
- [ ] Choose the hero for "Berry Fiber V-Asia 2.0", "Jus Beetroot", "Mr Bentong Hafiz Oon" and "Ubat Gigi Pemutih Dr. Ritta"; upload one for "Apple Cider Gummy" and "Rempah Ayam Madu".
- [ ] Add employee accounts to Cloudflare Access and `FLIPHUB_EMPLOYEE_ROLES` so that Messages has participants.
- [ ] Decide when to set `CLICKUP_WRITE_ENABLED=1`, and test it on one agreed task.
- [ ] After a day, compare the hero numbers on Overview with the estimate in `UPGRADE_2.6.0.md`, and check Cloudflare for CPU-limit errors.

---

# TODO — PLNT FlipHub 2.5.0

## Completed locally (verified)
- [x] Hero extraction, strict magic-byte validation, multi-candidate failover, `Retry-After` 429 backoff, LKG preservation, same-extension previous-key snapshotting, manual hero R2 repair, Website Team manual hero access, direct URL & remove-override controls, controlled Bulk Recovery, and 10 real Settings → Images diagnostics.
- [x] Customer Portal bounded background thumbnail preloader, in-memory image state preservation, and one-shot broken-image neutral fallback.
- [x] Controlled ClickUp field editing across all supported native/tag/custom field types, intentional in-page Edit Details mode, empty-field editing, read-only computed field display, per-field conflict resolution, partial-save retry, role/ownership backend enforcement, persistent R2 create idempotency, post-write sync + URL-change hero revalidation, and persistent audit history.
- [x] `tests/package.json` `test:all` updated to run all 9 suites (94/94 PASS); syntax checks, EN/BM translations (480/480), and both Wrangler dry runs pass.

## Pending administrator execution (NOT done during local stabilisation)
- [ ] Deploy private Worker: `npx wrangler deploy --config wrangler.jsonc --keep-vars` (or push to Workers Builds after review).
- [ ] Deploy public Worker: `npx wrangler deploy --config wrangler.public.jsonc`.
- [ ] Verify `/api/fh/health` reports `"version":"2.5.0"` and monitor automatic hero backlog recovery in Settings → Images.
- [ ] Run live browser checks (desktop/tablet/mobile across light & dark themes) and Playwright E2E suite in an environment with Playwright installed.
- [ ] When ready to enable ClickUp edits: confirm ClickUp API token write scope, set `CLICKUP_WRITE_ENABLED=1` on `plnt-fliphub-api` (keeping `CLICKUP_WRITE_ROLES=admin` initially), and test against an explicitly approved test task before enabling additional roles.
