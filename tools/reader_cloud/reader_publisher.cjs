const fs = require("node:fs");
const { gzipSync } = require("node:zlib");
const parse = require("./reading_address.cjs");
const { renderPage } = require("./reading_page.cjs");

function publisher(
  shells,
  {
    documents,
    archive = {},
    publishedSnapshots = {},
    data = "build",
    root = "build/reader-preview",
  } = {},
) {
  const registry = JSON.parse(
    fs.readFileSync(data + "/reader-registry.json", "utf8"),
  ).filter((r) => r.published);
  documents ??= JSON.parse(
    fs.readFileSync(data + "/reader-layers.json", "utf8"),
  );
  const resolveLegacy = require("./legacy_links.cjs").legacy(
    registry,
    documents,
    root + "/content/",
  );
  const discover = require("./discovery.cjs").discovery(registry, documents);
  return (url, req, res) => {
    const destination = resolveLegacy(url);
    if (destination !== undefined) {
      res.writeHead(destination ? 302 : 404, {
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
        ...(destination
          ? { Location: destination }
          : { "Content-Type": "text/plain; charset=utf-8" }),
      });
      res.end(
        destination
          ? ""
          : "No unique match in the pilot. Browse /library to find the passage.",
      );
      return;
    }
    if (url.pathname.startsWith("/web/read/")) {
      url = new URL(url);
      url.pathname = url.pathname.slice(4);
    }
    const result = discover(url);
    if (result) {
      res.writeHead(result.status, {
        "Content-Type": result.type + "; charset=utf-8",
        "X-Robots-Tag": "noindex",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(result.body);
      return;
    }
    if (!url.pathname.startsWith("/read/")) return;
    const route = parse(url, registry);
    if (route) {
      const key = route.work.key;
      if (!documents[key] || !shells.has("/read/" + key)) {
        res.writeHead(503, { "Retry-After": "60" });
        res.end();
        return;
      }
      const html = renderPage(
        shells.get("/read/" + key),
        documents[key],
        route,
        { ...require("./share_archive.cjs").fromSnapshots(documents[key],publishedSnapshots[key]||[]),
          ...archive[key] },
      );
      if (html) return gzipSync(html);
    }
    res.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Robots-Tag": "noindex",
    });
    res.end("This text or reading view is unavailable.");
  };
}
module.exports = { publisher };
