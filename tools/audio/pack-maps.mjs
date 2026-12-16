// Offline only. Verify timing maps against the existing private synthesis
// catalog and make each block independently readable by a Worker.
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import fs from "node:fs";
import assert from "node:assert/strict";
const base = "build/narration",
  out = base + "/packed-maps/",
  shards = 8;
const digest = (data) => createHash("sha256").update(data).digest("hex");
const addresses = new Map(),
  records = new Map(),
  indexes = {},
  stats = { plans: 0, aliases: 0, groups: 0, bytes: 0 };
fs.mkdirSync(out, { recursive: true });
function write(data) {
  const id = digest(data);
  fs.writeFileSync(out + id, data);
  assert.equal(digest(fs.readFileSync(out + id)), id);
  stats.bytes += data.length;
  return id;
}
for (let i = 0; i < shards; i++) {
  const folder = "build/audio-catalog/" + i + "/";
  const source = fs.readFileSync(folder + "index", "utf8");
  assert.equal(
    fs.readFileSync(base + "/catalog-index/" + i + "/index", "utf8") === source,
    true,
    "Catalog mismatch in shard " + i,
  );
  for (const row of source.trim().split("\n")) {
    const id = row.split(" ").at(-1);
    if (!addresses.has(id)) addresses.set(id, []);
    addresses.get(id).push(row.split(" ")[0]);
    if (records.has(id)) {
      stats.aliases++;
      continue;
    }
    records.set(id, folder + id);
  }
}
assert.equal(records.size, 25757);
const buckets = Map.groupBy([...records.keys()].sort(), (id) => id.slice(0, 2));
for (const [prefix, ids] of buckets) {
  const chunks = [],
    plans = {};
  let size = 0;
  for (const id of ids) {
    const raw = fs.readFileSync(records.get(id));
    assert.equal(digest(raw), id);
    const groups = JSON.parse(raw);
    const locations = addresses.get(id).sort();
    const variants = {};
    for (const address of locations) {
      const path =
        locations.length === 1
          ? "catalog-maps/" + id
          : "alias-maps/" +
            Buffer.from(address)
              .toString("base64")
              .replaceAll("+", "-")
              .replaceAll("/", "_");
      const { plan, lines, sections } = JSON.parse(
        fs.readFileSync(base + "/" + path + ".json"),
      );
      assert.equal(plan, id);
      const blocks = [],
        rows = groups.map(() => []);
      for (const line of lines) {
        const [index, place, lang, offset, words] = line;
        assert(
          place && ["pi", "en"].includes(lang) && words.length && groups[index],
        );
        assert(offset >= 0 && offset < groups[index].length);
        for (const [at, left, right] of words) {
          assert(
            left >= 0 &&
              right > left &&
              at >= 0 &&
              offset + at + right - left <= groups[index].length,
            id,
          );
        }
        rows[index].push(line);
      }
      assert(rows.every((x) => x.length && x[0][3] === 0));
      for (let i = 0; i < groups.length; i += 64) {
        const text = JSON.stringify(rows.slice(i, i + 64));
        const data = gzipSync(text, { level: 2 });
        assert.equal(gunzipSync(data).toString() === text, true);
        blocks.push([size, data.length, digest(data)]);
        chunks.push(data);
        size += data.length;
      }
      variants[address] = { document: lines[0][1], sections, blocks };
    }
    const primary = variants[locations[0]];
    delete variants[locations[0]];
    plans[id] = { ...primary, address: locations[0], variants };
    stats.groups += groups.length;
    stats.plans++;
  }
  indexes[prefix] = write(
    JSON.stringify({ archive: write(Buffer.concat(chunks)), plans }),
  );
}
const release = write(JSON.stringify(indexes));
fs.writeFileSync(out + "release.json", JSON.stringify({ release, stats }));
console.log(release, stats);
