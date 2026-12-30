# TODO — PLNT FlipHub 2.4.1

## Deploy (see COMPLETION_2.4.1.md §4)
- [ ] Private Worker: `git push origin main` (Workers Builds) or `npx wrangler deploy`.
- [ ] Public Worker: `npx wrangler deploy --config wrangler.public.jsonc`.
- [ ] Do not delete R2 objects or reset synchronisation.

## Confirm in production (not possible from the sandbox)
- [ ] `/api/fh/health` shows 2.4.1.
- [ ] Integration hero backlog falls; old failed jobs are retried once.
- [ ] Public catalogue image count rises above the 30 Dec 2026 baseline (43 of 124).
- [ ] A ClickUp rename and niche change appear in the public catalogue without a duplicate.
- [ ] `/qa.html` redirects to the Website Directory.
- [ ] Buttercream Latte 1KG MY/SG switch changes the website in an incognito window.

## Still open, and not a code defect in this release
- [ ] Caramel Macchiato 1KG, Kopi Hazelnut 1KG and the other named products that are not in the published catalogue: find them in ClickUp, then `node tests/real-landing-pages.mjs --names "…"`.
- [ ] Workers Free throughput: measure in Integration before considering `FLIPHUB_PLAN=paid`.
- [ ] Chromium suites need Playwright installed before they can be a gate: `cd tests && npm install && npx playwright install chromium`.
- [ ] JavaScript-only pages with no Luxana page data cannot be extracted without a browser renderer. Manual selection in Asset Library remains the fallback.
- [ ] Origin 525/526/530 must be repaired on the website, not in FlipHub.
