# PLNT FlipHub — TODO

## Before / right after deploying 2.2.1
- [ ] Choose the profile: Workers Free (default) or Workers Paid with `FLIPHUB_PLAN=paid`.
- [ ] Free: watch the first hour on `/integration.html` and the Worker logs for CPU-limit errors; switch to Paid if the first snapshot does not complete.
- [ ] Check the four real pages on Websites (verified, live preview, hero poster) and Asset Library → Image diagnostics.
- [ ] Check `FLIPHUB_EMPLOYEE_ROLES`: `marketerKey` for each marketer, `teamMemberKey` (ClickUp user ID) for each website-team member.
- [ ] Deploy through the existing repository and run `DEPLOYMENT_CHECKLIST.md` §C on the live Worker.
- [ ] Review Team → Unmapped assignees after the first sync.
- [ ] Review Asset Library → Needs review once the first image backlog has been processed.
- [ ] Delete the temporary `FLIPHUB_TEST_KEY` secret if it still exists.

## Optional
- [ ] Add a Cloudflare Images binding `IMAGES` for real resized thumbnails.
- [ ] Raise `VERIFY_BATCH` / `HERO_BATCH` / `TICK_FETCH_BUDGET` temporarily to clear the first backlog faster.
- [ ] Configure `PUBLIC_APPROVAL_FIELD_ID` only after public publication is approved.
