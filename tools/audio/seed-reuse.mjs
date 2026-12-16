// Run from tools/audio against the original migration only. Output contains
// only digests and offsets. This script never connects to the live database.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { recipe } from "./provider.mjs";
import { fingerprint } from "./reuse.mjs";
const root = "../../build/narration/",
  packed = root + "packed-maps/";
const digest = (data) => createHash("sha256").update(data).digest("hex");
function checked(dir, key) {
  assert.match(key, /^[a-f0-9]{64}$/);
  const bytes = readFileSync(dir + key);
  assert.equal(digest(bytes), key);
  return bytes;
}
const index = JSON.parse(readFileSync(root + "release/index.json"));
const rows = new Map(),
  texts = new Set(),
  occupied = new Set();
for (const [id, key] of Object.entries(index.documents)) {
  const m = JSON.parse(checked(root + "release/", key));
  assert.equal(m.performance, digest(JSON.stringify(recipe)));
  assert.equal(m.edition, id);
  const groups = JSON.parse(checked("catalog/", id));
  const map = JSON.parse(readFileSync(root + "maps/" + id + ".json"));
  assert.equal(map.plan, id);
  for (const [i, list] of m.entries.entries()) {
    if (!list.length) continue;
    const { asset } = list[0];
    checked(root + "release/", asset);
    const lines = map.lines.filter((l) => l[0] === i);
    assert(lines.length);
    const fp = await fingerprint(groups[i], lines);
    if (!rows.has(fp))
      rows.set(fp, "('" + fp + "','" + id + "'," + i + ",'" + asset + "')");
    texts.add(groups[i]);
    occupied.add(id + "/" + i);
  }
}
const schema = readFileSync("migrations/0004_reusable.sql", "utf8");
const values = [...rows.values()];
let sql = schema;
for (let i = 0; i < values.length; i += 50)
  sql +=
    "INSERT OR IGNORE INTO reusable_groups(fingerprint,edition,position,asset) VALUES " +
    values.slice(i, i + 50).join(",") +
    ";\n";
writeFileSync(root + "reuse.sql", sql);
console.log({ published: occupied.size, unique: rows.size });
if (process.argv.includes("--audit")) {
  const { release } = JSON.parse(readFileSync(packed + "release.json"));
  const shards = JSON.parse(checked(packed, release));
  const seen = new Set(),
    matches = new Set();
  let total = 0,
    hits = 0,
    rejected = 0;
  for (let n = 0; n < 8; n++) {
    const dir = "../../build/audio-catalog/" + n + "/";
    for (const line of readFileSync(dir + "index", "utf8")
      .trim()
      .split("\n")) {
      const [, id] = line.split(" ");
      if (seen.has(id)) continue;
      seen.add(id);
      const groups = JSON.parse(checked(dir, id));
      total += groups.length;
      for (const [i, g] of groups.entries()) {
        if (!texts.has(g) || occupied.has(id + "/" + i)) continue;
        const { archive, plans } = JSON.parse(
          checked(packed, shards[id.slice(0, 2)]),
        );
        const [offset, size, key] = plans[id].blocks[Math.floor(i / 64)];
        const block = checked(packed, archive).subarray(offset, offset + size);
        assert.equal(digest(block), key);
        const lines = JSON.parse(gunzipSync(block))[i % 64];
        if (rows.has(await fingerprint(g, lines))) {
          hits++;
          matches.add(id);
        } else rejected++;
      }
    }
  }
  console.log({
    plans: seen.size,
    total,
    hits,
    matchedPlans: matches.size,
    rejected,
  });
}
