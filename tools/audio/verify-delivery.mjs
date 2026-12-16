// Read only. Default to the V1 migration snapshot. With --selector,
// check one preferred recording per edition in a saved V2 selector.
// Append --all to --selector FILE to verify every published take against
// the corresponding local catalog shards and passage maps.
import { auditTake } from "./audit-take.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
const root = "https://tpr-audio.polyanova.workers.dev";
const index = JSON.parse(fs.readFileSync("build/narration/release/index.json"));
async function get(path) {
  const r = await fetch(root + path, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  assert.equal(r.status, 200, path);
  return Buffer.from(await r.arrayBuffer());
}
async function asset(id) {
  assert.match(id, /^[a-f0-9]{64}$/);
  const bytes = await get("/v2/assets/" + id);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), id);
  if (full || (audit && Object.hasOwn(index.objects, id))) {
    assert.equal(bytes.length, index.objects[id]);
    assert(
      bytes.equals(fs.readFileSync("build/narration/release/" + id)),
      "Snapshot mismatch " + id,
    );
  }
  totalBytes += bytes.length;
  return bytes;
}
const full = process.argv[2] === "--all";
const selector = process.argv[2] === "--selector";
const audit = selector && process.argv[4] === "--all";
let words = 0,
  preferredSeconds = 0,
  slots = 0;
const jobs = [];
const coverage = [];
let legacyTakes = 0;
const documents = selector
  ? JSON.parse(fs.readFileSync(process.argv[3])).documents
  : index.documents;
if (audit) {
  for (const id of Object.keys(index.documents))
    assert(Object.hasOwn(documents, id), "Missing migrated edition " + id);
}
const objects = new Set();
let renditions = 0,
  groups = 0,
  plans = 0,
  totalBytes = 0;
for (const id of Object.keys(documents)) {
  assert.match(id, /^[a-f0-9]{64}$/);
  if (!full && !selector && process.argv[2] && !id.startsWith(process.argv[2]))
    continue;
  const { manifest } = JSON.parse(await get("/v2/documents/" + id));
  assert.equal(manifest, documents[id]);
  const { entries, edition, version } = JSON.parse(await asset(manifest));
  assert.equal(edition, id);
  assert.equal(version, 2);
  plans++;
  if (audit) {
    objects.add(manifest);
    const path = Array.from(
      { length: 8 },
      (_, i) => "build/audio-catalog/" + i + "/" + id,
    ).find((p) => fs.existsSync(p));
    assert(path, "Missing catalog shard for " + id);
    const raw = fs.readFileSync(path);
    assert.equal(createHash("sha256").update(raw).digest("hex"), id);
    const texts = JSON.parse(raw);
    const map = JSON.parse(
      fs.readFileSync("build/narration/catalog-maps/" + id + ".json"),
    );
    assert.equal(map.plan, id);
    assert.equal(entries.length, texts.length);
    const previous = index.documents[id];
    if (previous) {
      const snapshot = fs.readFileSync("build/narration/release/" + previous);
      assert.equal(
        createHash("sha256").update(snapshot).digest("hex"),
        previous,
      );
      const original = JSON.parse(snapshot).entries;
      assert.equal(entries.length, original.length);
      for (const [i, row] of original.entries()) {
        for (const old of row) {
          assert(
            entries[i].some(
              (t) =>
                t.asset === old.asset &&
                t.timing === old.timing &&
                t.input === old.input,
            ),
            "Missing migrated take " + id + " group " + i,
          );
          legacyTakes++;
        }
      }
    }
    const gap = entries.findIndex((row) => !row.length);
    const prefix = gap < 0 ? entries.length : gap;
    const duration = (rows) =>
      Math.round(rows.reduce((n, r) => n + (r[0]?.seconds ?? 0), 0));
    coverage.push({
      edition: id.slice(0, 12),
      address: map.lines[0][1],
      slots: entries.length,
      available: entries.filter((r) => r.length).length,
      prefix,
      prefixSeconds: duration(entries.slice(0, prefix)),
      seconds: duration(entries),
    });
    slots += entries.length;
    const rows = entries.map(() => []);
    for (const line of map.lines) rows[line[0]].push(line);
    for (const [i, row] of entries.entries()) {
      if (!row.length) continue;
      groups++;
      preferredSeconds += row[0].seconds;
      for (const take of row) {
        jobs.push(async () => {
          try {
            const data = await asset(take.asset);
            const times = JSON.parse(await asset(take.timing));
            words += auditTake(data, times, take.seconds, texts[i], rows[i]);
            objects.add(take.asset);
            objects.add(take.timing);
            renditions++;
          } catch (cause) {
            throw new Error(id + " group " + i + " asset " + take.asset, {
              cause,
            });
          }
        });
      }
    }
    continue;
  }
  if (full) {
    objects.add(manifest);
    for (const row of entries) {
      if (row.length) groups++;
      for (const take of row) {
        renditions++;
        objects.add(take.asset);
        objects.add(take.timing);
        const timing = JSON.parse(
          fs.readFileSync("build/narration/release/" + take.timing),
        );
        assert(timing.passages.length > 0);
        assert.equal(timing.seconds, take.seconds);
      }
    }
    continue;
  }
  const i = entries.findIndex((r) => r.length);
  const [entry] = entries[i];
  const data = await asset(entry.asset);
  const times = JSON.parse(await asset(entry.timing));
  assert(times.passages.length > 0);
  const pcmStart = 4 + data.readUInt32BE();
  assert(pcmStart < data.length && (data.length - pcmStart) % 2 === 0);
  const starts = JSON.parse(data.subarray(4, pcmStart));
  assert(Array.isArray(starts) && starts.length > 0);
  assert(
    starts.every(
      (t, n) => Number.isFinite(t) && t >= 0 && (!n || t >= starts[n - 1]),
    ),
  );
  assert.equal(times.seconds, entry.seconds);
  assert.equal(times.seconds, (data.length - pcmStart) / 48000);
  if (manifest === index.documents[id]) {
    const legacy = fs.readFileSync("build/narration/release/" + entry.asset);
    assert(data.equals(legacy), "V1 response mismatch " + id);
  }
  console.log(id, i, data.length, times.seconds);
}

assert(plans > 0, "No matching migrated edition");
if (full) {
  const release = JSON.parse(await asset(index.release));
  assert.deepEqual(release, { version: 2, documents: index.documents });
  objects.add(index.release);
  assert.deepEqual(objects, new Set(Object.keys(index.objects)));
  const queue = [...objects].filter(
    (key) =>
      key !== index.release && !Object.values(index.documents).includes(key),
  );
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const key = queue.pop();
        await asset(key);
      }
    }),
  );
  console.log({ plans, groups, renditions, objects: objects.size, totalBytes });
}

if (audit) {
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (jobs.length) await jobs.pop()();
    }),
  );
  for (const [id, expected] of Object.entries(documents)) {
    const { manifest } = JSON.parse(await get("/v2/documents/" + id));
    assert.equal(manifest, expected, "Selection changed during audit " + id);
  }
  const missing = Object.keys(index.objects).filter(
    (id) =>
      id !== index.release &&
      !objects.has(id) &&
      !Object.values(index.documents).includes(id),
  );
  console.table(coverage);
  console.log({
    plans,
    legacyTakes,
    complete: coverage.filter((row) => row.prefix === row.slots).length,
    slots,
    groups,
    renditions,
    words,
    preferredSeconds,
    objects: objects.size,
    totalBytes,
    missingLegacyAssets: missing.length,
  });
  assert.deepEqual(
    missing,
    [],
    "Review missing migrated audio or timing assets",
  );
}
