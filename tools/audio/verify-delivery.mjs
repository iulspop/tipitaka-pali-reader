// Read only. Compare immutable GETs to the local V1 migration snapshot.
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
  const bytes = await get("/v2/assets/" + id);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), id);
  if (full) {
    assert.equal(bytes.length, index.objects[id]);
    assert(
      bytes.equals(fs.readFileSync("build/narration/release/" + id)),
      "Snapshot mismatch " + id,
    );
    totalBytes += bytes.length;
  }
  return bytes;
}
const full = process.argv[2] === "--all";
const objects = new Set();
let renditions = 0,
  groups = 0,
  plans = 0,
  totalBytes = 0;
for (const id of Object.keys(index.documents)) {
  if (!full && process.argv[2] && !id.startsWith(process.argv[2])) continue;
  const { manifest } = JSON.parse(await get("/v2/documents/" + id));
  assert.equal(manifest, index.documents[id]);
  const { entries, edition } = JSON.parse(await asset(manifest));
  assert.equal(edition, id);
  plans++;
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
  const legacy = fs.readFileSync("build/narration/release/" + entry.asset);
  assert(data.equals(legacy), "V1 response mismatch " + id);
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
