/* PLNT FlipHub 2.1 — non-sensitive public configuration. No credentials belong here. */
(function (window) {
  "use strict";
  var existing = window.FLIPHUB_CONFIG || {};
  window.FLIPHUB_CONFIG = Object.assign({
    appName: "PLNT FlipHub",
    version: "2.1.0",
    apiBase: "/api/fh",
    healthTimeoutMs: 3500,
    authTimeoutMs: 5000,
    requestTimeoutMs: 12000,
    maxRetries: 2,
    previewGroupSize: 4,
    maxConcurrentPreviews: 2,
    pageSize: 50,
    autoRefreshMs: 300000,
    publicOnly: false,
    approvedDomains: ["kedaisini.com", "grabsini.com", "ordersini.co"],
    approvedImageHosts: ["cdn.luxana.app", "db.luxana.my"],
    existingWorkerUrl: "https://plnt-fliphub-api.1603adam.workers.dev",
    workspaceId: "90181243587",
    listId: "901815189131",
    defaultTheme: "botanical",
    defaultMode: "system"
  }, existing);
})(window);
