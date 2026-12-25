// Schedule only the two data dependencies shared by every reader route.
// The Dart store still checks both digests, including on cached visits.
(() => {
  // WebKit downloads these again when Dart fetches them. Only speculate
  // on the engine where the reader actually reuses the preload.
  if (!/(Chrome|Chromium)\//.test(navigator.userAgent)) return;
  if (navigator.connection?.saveData || matchMedia("(prefers-reduced-data: reduce)").matches) return;
  const startup = "__STARTUP_ID__";
  const catalog = "__CATALOG_ID__";
  const preload = async () => {
    try {
      const cache = await caches.open("tpr-packs-v1");
      await Promise.all([startup, catalog].map(async id => {
        if (await cache.match("/__reader_cache/" + id)) return;
        const link = document.createElement("link");
        link.rel = "preload";
        link.as = "fetch";
        link.crossOrigin = "anonymous";
        link.href = "/content/" + id + (id === startup ? ".json" : "");
        document.head.append(link);
      }));
    } catch (_) {
      // Private windows can refuse access to Cache Storage.
    }
  };
  // A long response may still be streaming. Let the article and fonts start
  // first. Home has no HTML article, so let the engine request go first.
  if (window.tprEarlyHome || document.head.hasAttribute("data-preview")) {
    addEventListener("tpr-start-reader", preload, {once:true});
  } else {
    addEventListener("DOMContentLoaded", preload, {once:true});
  }
})();
