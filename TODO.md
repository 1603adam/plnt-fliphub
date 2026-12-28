# PLNT FlipHub — TODO

## Before / right after deploying 2.3.0
- [ ] Deploy through the existing repository (see `DEPLOYMENT_CHECKLIST.md`), then run §C on the live Worker.
- [ ] Integration: confirm the task count matches ClickUp (about 881 at the time of writing, but read the real number) and
      that "home-list tasks" is smaller (proves `include_timl` works).
- [ ] Domains: review every **Pending review** domain; approve the company's own domains, block anything unknown.
- [ ] Websites / Website Links: check records that showed "HTTP 525" — the reason now names the origin TLS handshake;
      fix the site's SSL mode or origin certificate in Cloudflare, then the record rechecks within 24 h by itself.
- [ ] Team: check the employee directory; set display names or groups for unconfirmed assignees if needed.
- [ ] Record the production numbers in `PROJECT_STATE.md`.

## Still open (not in 2.3.0)
- [ ] QA checklist simplification to about 10 checks with export (spec §18).
- [ ] Optional read-only ClickUp comments in task details (spec §17).
- [ ] Hero candidate confidence scores shown to the administrator (spec §9).
- [ ] Websites directory third layout (Grid) and dashboard charts with click-through (spec §13, §16).

## Optional
- [ ] Add a Cloudflare Images binding `IMAGES` for real resized thumbnails.
- [ ] Configure `PUBLIC_APPROVAL_FIELD_ID` only after public publication is approved.
