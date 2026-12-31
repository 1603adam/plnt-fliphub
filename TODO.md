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
