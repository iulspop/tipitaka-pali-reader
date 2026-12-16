// Build a deterministic, additive release from a read-only master snapshot.
// Never publishes to production. Restore by selecting the previous release.
import fs from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { recipe, segment } from "./provider.mjs";
import { keyFor } from "./worker.mjs";
const root = "build/narration",
  source = root + "/masters/",
  dest = root + "/release/";
const hash = (data) => createHash("sha256").update(data).digest("hex");
const json = (path) => JSON.parse(fs.readFileSync(path));
const available = new Set(json(source + "index.json"));
const seen = new Set();
const objects = new Map();
const documents = {};
const performance = hash(JSON.stringify(recipe));
fs.mkdirSync(dest, { recursive: true });
function put(bytes) {
  const id = hash(bytes);
  if (!objects.has(id)) {
    fs.writeFileSync(dest + id, bytes);
    objects.set(id, bytes.length);
  }
  return id;
}
const putJson = (x) => put(Buffer.from(JSON.stringify(x)));
function load(key, text) {
  const take = json(source + key.slice(6) + ".json");
  assert(
    take.prefix.startsWith(key + "/") &&
      /^takes\/[a-f0-9]{64}\/[a-f0-9-]+$/.test(take.prefix),
  );
  const parts = [];
  for (let i = 0; i < take.size; i += 1572864) {
    const part = fs.readFileSync(source + take.prefix + "/" + parts.length);
    assert.equal(part.length, Math.min(1572864, take.size - i));
    parts.push(part);
  }
  const pcm = Buffer.concat(parts);
  assert(pcm.length > 0 && pcm.length % 2 === 0 && pcm.some((b) => b));
  assert.equal(take.starts.length, text.length);
  assert(
    take.starts.every(
      (t, i, a) =>
        Number.isFinite(t) &&
        t >= 0 &&
        t <= pcm.length / 48000 + 0.1 &&
        (!i || t >= a[i - 1]),
    ),
  );
  const audio = hash(pcm);
  const bucket = {
    async get(name, { range: { offset, length } }) {
      const p = parts[Number(name.split("/").at(-1))].subarray(
        offset,
        offset + length,
      );
      return new Response(p);
    },
  };
  seen.add(key);
  return { take, audio, bucket };
}
for (const filename of fs.readdirSync(root + "/maps").sort()) {
  const { plan, lines } = json(root + "/maps/" + filename);
  const raw = fs.readFileSync("tools/audio/catalog/" + plan);
  assert.equal(hash(raw), plan);
  const groups = JSON.parse(raw);
  const entries = groups.map(() => []);
  const chapters = [];
  for (const [i, g] of groups.entries()) {
    let c = chapters.at(-1);
    if (!c || c.text.length + 2 + g.length > 9500)
      chapters.push((c = { start: i, text: "" }));
    c.text += (c.text ? "\n\n" : "") + g;
    c.end = i + 1;
  }
  // Keep both the preferred performance and any independent previews.
  for (const { start, end, text } of [
    ...chapters,
    ...groups.map((text, i) => ({ start: i, end: i + 1, text })),
  ]) {
    const key = await keyFor(text);
    if (!available.has(key)) continue;
    const { take, audio, bucket } = load(key, text);
    let pos = 0,
      bytes = 0;
    const reconstructed = createHash("sha256");
    for (let i = start; i < end; i++) {
      const response = await segment(bucket, take, pos, groups[i].length);
      const data = Buffer.from(await response.arrayBuffer());
      const header = 4 + data.readUInt32BE();
      const times = JSON.parse(data.subarray(4, header));
      const pcm = data.subarray(header);
      reconstructed.update(pcm);
      bytes += pcm.length;
      const seconds = pcm.length / 48000;
      assert(times.length === groups[i].length);
      // Legacy cuts may end in the silence between a word and its separator.
      const within = (t) => Math.max(0, Math.min(t, seconds));
      const rows = lines.filter((line) => line[0] === i);
      assert(rows.length && rows[0][3] === 0);
      const passages = rows.map(([, place, lang, base, words], j) => {
        const stop = rows[j + 1]?.[3];
        const finish = stop === undefined ? seconds : within(times[stop]);
        const spans = words.map(([offset, left, right], k) => {
          const at = base + offset;
          assert(Number.isFinite(times[at]) && right > left);
          const next = base + (words[k + 1]?.[0] ?? groups[i].length);
          const begin = within(times[at]);
          const until = Math.min(
            finish,
            times[Math.min(next, at + right - left)] ?? finish,
          );
          assert(0 <= begin && begin <= until && until <= seconds);
          return [left, right, begin, until];
        });
        return {
          place,
          lang,
          start: within(times[base]),
          end: finish,
          words: spans,
        };
      });
      const asset = put(data);
      const timing = putJson({ version: 2, seconds, passages });
      if (!entries[i].some((x) => x.asset === asset))
        entries[i].push({ input: key.slice(6), audio, asset, timing, seconds });
      pos += groups[i].length + 2;
    }
    assert.equal(bytes, take.size);
    assert.equal(reconstructed.digest("hex"), audio);
  }
  if (entries.some((row) => row.length)) {
    documents[plan] = putJson({
      version: 2,
      document: lines[0][1],
      edition: plan,
      performance,
      entries,
    });
  }
}
assert.deepEqual(
  [...available].filter((k) => !seen.has(k)),
  [],
  "Unmapped masters. Export missing timing maps before publication.",
);
const release = putJson({ version: 2, documents });
for (const id of objects.keys())
  assert.equal(hash(fs.readFileSync(dest + id)), id);
fs.writeFileSync(
  dest + "index.tmp",
  JSON.stringify({ release, documents, objects: Object.fromEntries(objects) }),
);
fs.renameSync(dest + "index.tmp", dest + "index.json");
console.log({
  release,
  masters: seen.size,
  documents: Object.keys(documents).length,
  objects: objects.size,
});
