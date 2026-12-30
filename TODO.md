# TODO — PLNT FlipHub

## Deploy 2.3.2 (operator steps — see DEPLOYMENT_CHECKLIST.md)
- [ ] Deploy the private Worker (push to GitHub / `npx wrangler deploy`).
- [ ] Deploy the public Worker: `npx wrangler deploy --config wrangler.public.jsonc` (first time: confirm the R2 binding
      and `EMPLOYEE_PORTAL_URL`; note the public URL for customers).
- [ ] Decide publication: set `PUBLIC_AUTO_PUBLISH=1` on the private Worker when the company approves automatic
      publication of RUNNING products. Until then the public portal shows an empty, customer-friendly state.
- [ ] After ~1 hour on Workers Free: Integration shows the full task count; Asset Library coverage starts rising;
      `public/catalogue.json` exists (if publication is enabled).

## Verify in production (cannot be done from the sandbox)
- [ ] Real hero coverage after the first days (Asset Library) — record the number in PROJECT_STATE.md.
- [ ] Spot-check 10 published products on the public portal: correct website, correct genuine hero, no internal data.
- [ ] Spot-check restricted websites (X-Frame-Options/CSP): preview shows hero + Open website, not a blank frame.
- [ ] Marketer filter with the real ClickUp assignees (All/MY/SG for Helmi, Qi Saidi, Zul Alif, Akhmal).

## Later (not in 2.3.2)
- [ ] Optional Cloudflare Images binding for real resized thumbnails (originals keep working without it).
- [ ] Optional read-only ClickUp comments in task details.
- [ ] Custom domain for the public portal (DNS + route in the Cloudflare dashboard).
