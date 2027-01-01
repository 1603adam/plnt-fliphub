/* PLNT FlipHub — constants used by the private Worker and its tests.
   They must NOT be exported from worker.js: every named export of the entry module is treated as an entrypoint, and the local
   Workers runtime (`wrangler dev`, Miniflare) refuses to start when one is not a function, class or handler ("Incorrect type
   for map entry 'HERO_LOGIC'"). Versions 2.4.1 to 2.5.0 exported the number HERO_LOGIC there, so the Worker could not be run
   locally in its real runtime. Neither the Node tests nor `wrangler deploy --dry-run` detect that. */
export const HERO_LOGIC = 6; // 2.6.2 (2.6.1: 5). Jobs stored by older logic are retried once; automatic images are reassessed once and stay visible meanwhile.

/* Objects of the private R2 bucket. */
export const KEYS = {
  meta: "snapshot/meta.json", data: "snapshot/data.json", lock: "sync/lock.json", job: "sync/job.json",
  verifyIndex: "state/verification-index.json", heroIndex: "state/hero-index.json", marketerMap: "config/marketer-users.json",
  links: "state/links.json", delta: "snapshot/delta.json", changes: "snapshot/changes.json", head: "snapshot/head.json",
  domainConfig: "config/domains.json", domains: "state/domains.json", priority: "state/priority.json", 
  notifications: "state/notifications.json", people: "config/people.json", throughput: "state/throughput.json",
  publicCatalogue: "public/catalogue.json", publicImages: "public/images.json", publicCommitted: "public/committed.json", publicNames: "state/public-names.json", recentWrites: "state/recent-writes.json", activity: "state/activity.json", idempotency: "state/write-idempotency.json", writeCapability: "state/write-capability.json"
};
