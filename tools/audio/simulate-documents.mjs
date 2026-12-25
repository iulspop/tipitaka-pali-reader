// Local catalog dry run, using the real grouping, boundaries and scheduler
// cursor. Never invoke the Worker fetch handler or synthesize recordings.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { batchFor } from "./worker.mjs";
import { nextMissing } from "./completion.mjs";
import { missingRun } from "./batches.mjs";
import { catalog } from "./catalog.mjs";
globalThis.fetch = () => {
  throw Error("network disabled");
};
const dir = new URL("../../build/", import.meta.url);
const read = (path) => readFileSync(new URL(path, dir), "utf8");
const cases = new Set([
  "S-i:6:1",
  "Dhp:4:1",
  "annya_chant_dhammayut:1:1",
  "D-i:4:1",
]);
for (let shard = 0; shard < 8; shard++) {
  const base = "audio-catalog/" + shard + "/";
  for (const line of read(base + "index")
    .trim()
    .split("\n")) {
    const [address, id] = line.split(" ");
    if (!cases.delete(address)) continue;
    const raw = read(base + id);
    const doc = await catalog(
      { AUDIO: { get: async () => new Response(raw) } },
      id,
    );
    const { sections, plan } = JSON.parse(
      read("narration/catalog-maps/" + id + ".json"),
    );
    assert.equal(id, plan);
    const total = doc.groups.length,
      rows = Array.from({ length: total }, () => []);
    const start = Math.floor(total / 2);
    const requests = [start, total - 1, Math.floor(total / 4)];
    let batches = 0;
    while (true) {
      const i = requests.length
        ? requests.shift()
        : nextMissing(rows, total, start);
      if (i < 0) break;
      if (rows[i].length) continue;
      const batch = batchFor(doc, i);
      const short =
        doc.chapters.length === 1 && doc.chapters[0].text.length <= 4500;
      const [left, right] = missingRun(batch, i, rows, sections, short);
      assert(left <= i && i < right);
      for (let n = left; n < right; n++) {
        assert.equal(rows[n].length, 0);
        rows[n].push("mock");
      }
      batches++;
    }
    assert.equal(rows.filter((r) => r.length).length, total);
    console.log({ address, total, batches, start });
  }
}
assert.equal(cases.size, 0);
