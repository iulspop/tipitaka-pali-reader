// Read only. Compare live V2 to V1 with no ability to trigger a paid miss.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
const root = "https://tpr-audio.polyanova.workers.dev";
const index = JSON.parse(fs.readFileSync("build/narration/release/index.json"));
async function get(path, method = "GET") {
  const r = await fetch(root + path, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  assert.equal(r.status, 200, path);
  return Buffer.from(await r.arrayBuffer());
}
async function asset(id) {
  const bytes = await get("/v2/assets/" + id);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), id);
  return bytes;
}
for (const id of Object.keys(index.documents)) {
  if (process.argv[2] && !id.startsWith(process.argv[2])) continue;
  const { manifest } = JSON.parse(await get("/v2/documents/" + id));
  assert.equal(manifest, index.documents[id]);
  const { entries, edition } = JSON.parse(await asset(manifest));
  assert.equal(edition, id);
  const i = entries.findIndex((r) => r.length);
  const [entry] = entries[i];
  const data = await asset(entry.asset);
  const times = JSON.parse(await asset(entry.timing));
  assert(times.passages.length > 0);
  const legacy = await get("/v1/" + id + "/" + i + "?check=1", "POST");
  assert(data.equals(legacy), "V1 response mismatch " + id);
  console.log(id, i, data.length, times.seconds);
}
