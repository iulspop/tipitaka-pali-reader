import { timing } from "./publication.mjs";
import fs from "node:fs";
import assert from "node:assert/strict";
const root = "build/narration/release/",
  get = (id) => JSON.parse(fs.readFileSync(root + id));
let total = 0;
for (const [id, key] of Object.entries(get("index.json").documents)) {
  const lines = JSON.parse(
    fs.readFileSync("build/narration/maps/" + id + ".json"),
  ).lines;
  for (const [i, row] of get(key).entries.entries())
    for (const t of row) {
      const data = fs.readFileSync(root + t.asset),
        times = JSON.parse(data.subarray(4, 4 + data.readUInt32BE()));
      assert.deepEqual(
        timing(
          lines.filter((l) => l[0] === i),
          times,
          t.seconds,
        ),
        get(t.timing),
      );
      total++;
    }
}
assert(total > 0);
console.log({ matched: total });
