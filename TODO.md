# TODO — PLNT FlipHub

## Deploy 2.3.3 (both Workers — see DEPLOYMENT_CHECKLIST.md)
- [ ] Private Worker: push to GitHub (Workers Builds) or `npx wrangler deploy`.
- [ ] Public Worker: `npx wrangler deploy --config wrangler.public.jsonc` (portal CSS/JS changed).
- [ ] Keep `PUBLIC_AUTO_PUBLISH=1` as it is (kept by `keep_vars`).

## Check in production after 1–2 hours
- [ ] Integration → Verification queue: "processed last run" > 0 on most runs; stop reason shown; ETA appears.
- [ ] Integration → category check line says all links are accounted for.
- [ ] Integration → Public customer catalogue: published = eligible; every excluded RUNNING product has a reason.
- [ ] Team: confirm the suggested identities (e.g. "Adam Iskandar" → Iskandar, "ARISHA ZULFAH …" → Arisya) only if
      they are the same people.
- [ ] Asset Library → Low confidence: confirm or replace the flagged heroes; record coverage in PROJECT_STATE.md.

## Known limits (not code defects)
- Websites returning 525/526/530 must be fixed at their origin; FlipHub only reports and retries.
- No rendered-page (browser) hero detection: Cloudflare Browser Rendering is not configured on this account.
- Workers Free throughput is bounded by the 10 ms CPU limit; the Integration page shows the real rate.
