// Run on the release from the repo root: node tools/reader_cloud/volume_window_lab.cjs
// Isolated experiment. No changes to the Worker bundle or generated assets.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { catalog, requestStore } = require("./route_store.cjs");
const parse = require("./reading_address.cjs");
const { renderPage } = require("./reading_page.cjs");
const root = "build/observability-release";
const json = (path) => JSON.parse(fs.readFileSync(root + path));
const c = catalog(
  json("/routing/catalog.json"),
  json("/content/manifest.json"),
);
const shell = fs.readFileSync(root + "/routing/shell.txt", "utf8");
const work = c.keys.get("vol/dhp-a-4468702d61~1");
const langs = ["pi", "en"];
const read = async (path) => fs.readFileSync(root + path);
const path = "/read/" + work.key;
const pages = json(
  "/routing/pages-" + Buffer.from(work.book).toString("hex") + ".json",
);
async function main() {
  // Simulate a publication-time index. Only the complete revision hashes and
  // block boundaries may be retained for the per-request measurement.
  const full = await requestStore(c, read).document(work, langs);
  const revisions = full.revisions;
  const points = [full.ids[0], "p3848-1", full.ids.at(-1)];
  const blocks = work.indices;
  const times = [];
  for (const id of points) {
    const url = new URL(path + "?from=" + id, "https://tipitakapalireader.org");
    const address = parse(url, [work]);
    const [p, l] = id.slice(1).split("-").map(Number);
    const center = blocks.findLastIndex((i) => {
      const [a, b] = c.blocks[i].block;
      return a < p || (a === p && b <= l);
    });
    assert.ok(center >= 0);
    // Keep >1200 rows for the renderer's existing window and grouping logic.
    const left = Math.max(0, Math.min(center - 2, blocks.length - 5));
    const subset = blocks.slice(left, left + 5);
    const run = async (short) => {
      let bytes = 0,
        reads = 0;
      const store = requestStore(c, async (name) => {
        const b = await read(name);
        reads++;
        bytes += b.length;
        return b;
      });
      const start = performance.now();
      const doc = await store.document(
        work,
        langs,
        "latn",
        short ? subset : blocks,
      );
      if (short) {
        const i = doc.ids.indexOf(id);
        assert.ok(
          doc.ids.length > 1200 &&
            i >= 0 &&
            (!left || i >= 121) &&
            (left + subset.length === blocks.length ||
              i + 121 < doc.ids.length),
        );
        doc.revisions = revisions;
      }
      doc.originalPages = pages;
      const html = renderPage(shell, doc, address);
      const ms = performance.now() - start;
      assert.ok(html && html.includes('id="' + id + '"'));
      times.push({
        id,
        variant: short ? "window" : "full",
        reads,
        bytes,
        ms,
        rows: doc.ids.length,
      });
      return html;
    };
    for (let i = 0; i < 5; i++) {
      const a = await run(i % 2 === 1),
        b = await run(i % 2 === 0);
      assert.equal(a.length, b.length);
      assert.ok(a === b, "rendered HTML differs");
    }
    for (const variant of ["full", "window"]) {
      const rows = times
        .filter((x) => x.id === id && x.variant === variant)
        .sort((a, b) => a.ms - b.ms);
      console.log(rows[2]);
    }
  }
  fs.mkdirSync("build/load-lab", { recursive: true });
  fs.writeFileSync(
    "build/load-lab/volume-windows.json",
    JSON.stringify(times, null, 2),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
