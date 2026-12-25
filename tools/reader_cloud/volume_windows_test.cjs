// Run against packaged assets. Compare the HTML against the same full renderer.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { serve } = require("./routes.cjs");
const { pilot, readWindow } = require("./volume_windows.cjs");
const { catalog, requestStore } = require("./route_store.cjs");
const parse = require("./reading_address.cjs");
const root = process.argv[2] || "build/observability-release";
const read = (path) => fs.readFileSync(root + path);
const assets = {
  fetch: async (req) => new Response(read(new URL(req.url).pathname)),
};
async function main() {
  const c = catalog(
    JSON.parse(read("/routing/catalog.json")),
    JSON.parse(read("/content/manifest.json")),
  );
  const w = c.keys.get(pilot);
  const [, meta] = c.windows[pilot];
  const full = await requestStore(c, async (p) => read(p)).document(w, [
    "pi",
    "en",
  ]);
  const link = (suffix) =>
    new URL("https://tipitakapalireader.org/read/" + pilot + suffix);
  const cases = new Set([
    full.ids[0],
    full.ids[121],
    "p3848-1",
    full.ids.at(-122),
    full.ids.at(-1),
  ]);
  for (const [, first, last] of meta.edges) {
    cases.add(first);
    cases.add(last);
  }
  for (const id of cases) {
    const url = link("?from=" + id);
    const [a, b] = await Promise.all(
      ["off", "pilot"].map((mode) =>
        serve(new Request(url), assets, null, mode),
      ),
    );
    assert.equal(a.status, 200, id);
    assert.equal(b.status, 200, id);
    assert.match(
      b.headers.get("server-timing"),
      /desc="window".*packcount;desc="10"/,
    );
    for (const h of [
      "cache-control",
      "content-type",
      "x-robots-tag",
      "referrer-policy",
    ])
      assert.equal(a.headers.get(h), b.headers.get(h));
    assert.ok(
      (await a.text()) === (await b.text()),
      "different HTML for " + id,
    );
  }
  const get = (suffix) =>
    readWindow(
      c,
      requestStore(c, async (p) => read(p)),
      parse(link(suffix), [w]),
    );
  for (const suffix of [
    "",
    "#p3848-1",
    "?from=p3848-1&to=p3849-1",
    "?from=p3848-1&primary=de",
    "/en?from=p3848-1&mark=0-4&src=" + full.revisions.en,
    "?from=p3848-99999",
  ]) {
    assert.equal(await get(suffix), null, suffix);
  }
  meta.total++;
  assert.equal(await get("?from=p3848-1"), null);
  delete c.windows;
  assert.equal(await get("?from=p3848-1"), null);
  console.log(cases.size, "byte-identical passage responses + fallbacks");
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
