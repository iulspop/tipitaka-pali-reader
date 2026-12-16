// Offline only. Add an optional descriptor to the preferred row of each
// immutable manifest. Never edit a master, selector or source catalog.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { encodePreview } from "./opus-preview.mjs";
import { sentenceCuts } from "./sentence-cuts.mjs";
const root = "build/narration/",
  out = root + "compact/";
mkdirSync(out, { recursive: true });
const hash = (data) => createHash("sha256").update(data).digest("hex");
function read(dir, id) {
  assert.match(id, /^[a-f0-9]{64}$/);
  const data = readFileSync(dir + id);
  assert.equal(hash(data), id);
  return data;
}
const readMaster = (id) => read(root + "release/", id);
const index = JSON.parse(readFileSync(root + "release/index.json"));
const alternate = {},
  sizes = {};
function save(data) {
  const id = hash(data);
  if (!sizes[id]) writeFileSync(out + id, data);
  sizes[id] = data.length;
  return id;
}
for (const name of ["sn22_59", "sn1_1", "daily"]) {
  const { id } = JSON.parse(readFileSync(root + name + ".json"));
  const pinned = index.documents[id],
    manifest = JSON.parse(readMaster(pinned));
  assert.equal(manifest.edition, id);
  const texts = JSON.parse(read("tools/audio/catalog/", id));
  const map = JSON.parse(readFileSync(root + "catalog-maps/" + id + ".json"));
  assert.equal(map.plan, id);
  let original = 0,
    compressed = 0,
    count = 0;
  for (const [i, row] of manifest.entries.entries()) {
    if (!row.length) continue;
    const data = readMaster(row[0].asset);
    const header = data.readUInt32BE() + 4,
      pcm = data.subarray(header);
    const times = JSON.parse(data.subarray(4, header));
    assert.equal(times.length, texts[i].length);
    const lines = map.lines.filter((r) => r[0] === i);
    const cuts = sentenceCuts(
      pcm,
      times,
      lines.map((r) => r[3]),
    );
    const packets = [];
    for (const [j, [, , , base, words]] of lines.entries()) {
      const start = cuts[j],
        end = cuts[j + 1];
      const { edges, ogg } = encodePreview(pcm.subarray(start * 2, end * 2));
      const offsets = Buffer.alloc(words.length * 4);
      for (const [w, [k]] of words.entries()) {
        const sample = Math.round(times[base + k] * 24000) - start;
        assert(Number.isSafeInteger(sample));
        offsets.writeInt32LE(sample, w * 4);
      }
      const packet = Buffer.concat([
        Buffer.from(edges, "base64"),
        offsets,
        Buffer.from(ogg, "base64"),
      ]);
      packets.push([save(packet), end - start]);
      compressed += packet.length;
      count++;
    }
    original += data.length;
    row[0].opus = packets;
  }
  const body = Buffer.from(JSON.stringify(manifest));
  alternate[pinned] = save(body);
  console.log({
    name,
    count,
    original,
    compressed,
    manifest: body.length,
    savings: 1 - compressed / original,
  });
}
const release = save(Buffer.from(JSON.stringify(alternate)));
writeFileSync(
  out + "index.json",
  JSON.stringify({ release, alternate, objects: sizes }),
);
