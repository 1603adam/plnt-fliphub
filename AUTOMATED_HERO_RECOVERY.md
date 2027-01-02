# Automatic hero recovery (2.6.7)

The existing extraction in the Worker, all R2 keys, manual choices and `npm run heroes` are unchanged. This adds a queue in front
and an optional browser runner behind them.

1. The ClickUp sync queues every new or changed MY/SG website (`state/auto-hero/queue.json`), published products first.
2. The Worker's normal static extraction runs first.
3. A page it cannot read becomes **Browser Recovery Required** and waits for the runner, or for `npm run heroes`.
4. The runner leases websites, opens them in Chromium (phone, desktop, then the product's other market) and submits the original file.
5. The Worker stores it through the same import as the local utility, then compares the SHA-256 of what the private route and the customer
   route deliver. Until both match the state is **Awaiting Publication** and is checked again on later runs.

States: Queued, Extracting, Browser Recovery Required, Recovering, Awaiting Publication, Image Recovered, Manual Review Required,
External Website Failure. The task details show the state and a **Recover Hero** button per market.

Never stored automatically: screenshots, uncertain images, anything replacing a hand-chosen image. Administrators are notified once, and only
for Manual Review Required or External Website Failure.

## Limits (variables on the private Worker)
| Variable | Default |
|---|---|
| `FLIPHUB_RECOVERY_MAX_ATTEMPTS` | 3, waiting 5 min, 30 min, 3 h |
| `FLIPHUB_RECOVERY_CONCURRENCY` / `_BATCH` | 3 / 3 |
| `FLIPHUB_RECOVERY_RATE_PER_HOUR` | 60 |
| `FLIPHUB_RECOVERY_LEASE_MS` | 15 min; an abandoned lease is then given out again |
| `FLIPHUB_RECOVERY_ENABLED` | `0` closes the service API |
| `FLIPHUB_RECOVERY_WAKE_URL` | optional https address of an always-on runner |

## Setup for unattended recovery (required once, not done by this release)
Cloudflare Workers cannot run this Chromium code, so a machine outside the Worker is needed.
1. Private Worker: `npx wrangler secret put FLIPHUB_RECOVERY_TOKEN` with a random value of at least 24 characters.
2. Cloudflare Access: create a **service token** and a *Service Auth* policy for the path `/api/fh/service/hero/*` only.
3. Either GitHub Actions (`.github/workflows/hero-recovery.yml`): add the five secrets named in the file and set the repository variable
   `FLIPHUB_RECOVERY` to `on`. Or any machine with Node 20+: `cd tests && npm ci && npx playwright install --with-deps chromium`, then
   `node integration/recovery-runner.mjs`.

Cost: the workflow runs hourly and ends before installing a browser when nothing waits. Private repositories are billed at least one minute
per run, so expect roughly 720 minutes a month plus a few minutes for each run with work. Check your plan's allowance. GitHub can delay
scheduled runs and pauses them in inactive public repositories.

## Security
The token opens only `/api/fh/service/hero/{status,lease,submit}`. A submission needs a live lease for that same website; the source address and
the file are validated again on the server. The runner holds no ClickUp token, employee sign-in or R2 key, and never prints its token.

## Tests
`npm run test:autohero` (Worker) and `npm run test:browser:267:runner` (clean checkout with `npm ci`, real Chromium, private and customer delivery).
