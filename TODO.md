# TODO — PLNT FlipHub 2.4.2

## Deploy (see SIMPLIFICATION_2.4.2.md §6)
- [ ] Private Worker: `git push origin main` (Workers Builds) or `npx wrangler deploy`.
- [ ] Public Worker: `npx wrangler deploy --config wrangler.public.jsonc`.
- [ ] Do not delete R2 objects or reset synchronisation.

## Verify in production
- [ ] `/api/fh/health` returns version `2.4.2`.
- [ ] Team displays Current Marketers (4), Current Website Team (`Hasnul`, `Adam Iskandar`, `Nadeel`, `Farah`, `Arisha`), and collapsed Former Employees.
- [ ] Websites Grid + Table View + `+ Compare` floating bar + Product Image Details modal work cleanly.
- [ ] Public Customer Portal image count rises above 81 / 286 as the 5-minute cron drains the queue.
- [ ] Legacy URLs (`assets.html`, `links.html`, `domains.html`, `integration.html`, `customer-view.html`, `qa.html`) route cleanly while keeping Access protection.

## External limitations (not code defects)
- [ ] `applegummy.ordersini.co` and `rempahayammaduop.ordersini.co` have empty client-rendered shells with no Luxana presets; upload/select images via Websites → `...` → Image details.
- [ ] `solatsempurna.grabsini.com` has 8 equally likely candidates; choose the preferred hero via Image details.
- [ ] Origin 525/526/530 errors require repair at the website host.
- [ ] Run Chromium suites (`cd tests && npm install && npx playwright install chromium && npm run test:browser && npm run test:browser:232 && npm run test:browser:233`) in an environment with Playwright installed.
