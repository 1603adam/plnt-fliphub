/* PLNT FlipHub 2.4.2 — non-sensitive public configuration. No credentials belong here. */
(function (window) {
  "use strict";
  var existing = window.FLIPHUB_CONFIG || {};
  window.FLIPHUB_CONFIG = Object.assign({
    appName: "PLNT FlipHub",
    version: "2.6.8",
    apiBase: "/api/fh",
    publicPortalUrl: "https://plnt-fliphub-public.1603adam.workers.dev/",
    authTimeoutMs: 6000,
    requestTimeoutMs: 15000,
    versionPollMs: 45000,
    liveTaskMs: 15000,          /* how often an open task is read again from ClickUp while it is visible */
    pageSize: 50,
    visualPageSize: 6,
    galleryBatch: 24,
    maxConcurrentPreviews: 2,
    previewTimeoutMs: 13000,
    publicOnly: false,
    approvedDomains: ["kedaisini.com", "grabsini.com", "ordersini.co"],
    approvedImageHosts: ["cdn.luxana.app", "db.luxana.my"],
    existingWorkerUrl: "https://plnt-fliphub-api.1603adam.workers.dev",
    workspaceId: "90181243587",
    listId: "901815189131",
    defaultTheme: "botanical",
    defaultMode: "system",
    /* Same modules and versions as the employee pages. editor.js and insights.js were missing, so an employee who entered
       through "/" never saw Edit Details or Create Task. 2.6.2: people.js was still missing here, which emptied the Website
       Assignee filter and showed unformatted employee names for everyone who entered through "/". */
    /* 2.6.6: status.js and fields.js must load before dashboard.js; tasksviews.js and overview.js register their pages after it. */
    privateScripts: ["assets/js/people.js?v=2.6.8", "assets/js/status.js?v=2.6.8", "assets/js/fields.js?v=2.6.8", "assets/js/dashboard.js?v=2.6.8", "assets/js/tasksviews.js?v=2.6.8", "assets/js/overview.js?v=2.6.8", "assets/js/workspace-extra.js?v=2.6.8", "assets/js/insights.js?v=2.6.8", "assets/js/editor.js?v=2.6.8", "assets/js/messages.js?v=2.6.8", "assets/js/shell.js?v=2.6.8"]
  }, existing);
})(window);
