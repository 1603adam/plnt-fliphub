# PLNT FlipHub 2.3.1 — test results (local, mock bindings)

These are local runs with the mock harness in `tests/` (mock ClickUp, mock R2, mock web). They are NOT production validation.

## Commands
- `node --test v231.test.mjs` — new unit tests that execute the real `frontend/assets/js/eligibility.js` and the real `matches()` extracted from `dashboard.js`, plus static guards.
- `node --test --test-concurrency=1 worker.test.mjs v23.test.mjs free-plan.test.mjs` — Worker regression suites.

## Results
- `v231.test.mjs`: 14 / 14 pass (marketer filter in All/MY/SG, KILL hidden and revealed, Under Development view, compare exclusions, duplicate URL normalisation, preview market fallback, hero eligibility, static selector and HTTPS-shortcut guards).
- Worker and free-plan suites: see the final run recorded at the end of this file.

## Corrections to existing tests (disclosed)
1. `worker.test.mjs` KILL test expected `https_original` for HTTPS KILL links; now `not_checked` (no shortcut).
2. `v23.test.mjs` "approved HTTPS links usable at once" asserted the shortcut; now asserts HTTPS links are verified.
3. `worker.test.mjs` "hero images import automatically" now runs three additional scheduled ticks, because HTTPS links are verified before import.
4. `v23.test.mjs` legacy 2.2.1 hero test: the 200-call budget was replaced by "the legacy hero is still available and still served from the 2.2 object".
5. `free-plan.test.mjs` hero discovery: the stored file and Content-Type follow the original format (originals are stored unchanged), instead of always `.webp`.

## Not verified by these tests
- Real browser interaction (click handling, iframe behaviour, theme and language switching).
- Production Cloudflare behaviour, real ClickUp data, real R2 contents, real website embedding.
- Public customer portal (not implemented in 2.3.1).

## Final local run (after all edits)
- `node --test --test-concurrency=1 v231.test.mjs worker.test.mjs v23.test.mjs free-plan.test.mjs` → **55 tests, 55 pass, 0 fail**.
- The 2.3.0 baseline in the same suites was 41 tests with 1 failing (hero discovery, stale extension assertion) before corrections.

## 2.3.1 second pass (continued in sandbox)
- Best-market fallback for preview links (`M.previewHref`) and studio market default (`eligibility.previewMarket`); studio selector hidden unless both markets are valid alternatives; same-URL pairs collapsed.
- Alternate-market hero fallback: `eligibility.bestHeroMarket`, labelled "Other market image ({market})", data-hero-market attribute; 15/15 unit tests pass.
- Compare disabled item now carries a reason tooltip (`title`, new `compare.notEligible` key).
- QA: picker and internal dropdown unified on `qaEligible`.
- Health filter options cleaned of the legacy `https_original` value.
- Final local run: **56 tests, 56 pass, 0 fail**.
