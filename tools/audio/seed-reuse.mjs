// --selector FILE audits the saved live selection via GET without writing SQL.
// Run from tools/audio against the original migration to generate SQL. Output contains
// only digests and offsets. This script never connects to the live database.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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
async function get(path) {
  const response = await fetch(
    "https://tpr-audio.polyanova.workers.dev/v2/" + path,
    { redirect: "error", signal: AbortSignal.timeout(20000) },
  );
  assert.equal(response.status, 200, path);
  return response;
}
const selector = process.argv.indexOf("--selector");
const live = selector !== -1;
const index = JSON.parse(
  readFileSync(live ? process.argv[selector + 1] : root + "release/index.json"),
);
assert(Object.keys(index.documents).length);
async function manifest(id, key) {
  if (!live) return JSON.parse(checked(root + "release/", key));
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal((await (await get("documents/" + id)).json()).manifest, key);
  const data = Buffer.from(await (await get("assets/" + key)).arrayBuffer());
  assert.equal(digest(data), key);
  return JSON.parse(data);
}
const assetIds = new Map();
const rows = new Map(),
  alternatives = new Map(),
  primary = new Map(),
  texts = new Set(),
  occupied = new Set();
for (const [id, key] of Object.entries(index.documents)) {
  const m = await manifest(id, key);
  assert.equal(m.performance, digest(JSON.stringify(recipe)));
  assert.equal(m.edition, id);
  const dir = live
    ? Array.from(
        { length: 8 },
        (_, i) => "../../build/audio-catalog/" + i + "/",
      ).find((d) => existsSync(d + id))
    : "catalog/";
  assert(dir);
  const groups = JSON.parse(checked(dir, id));
  assert.equal(groups.length, m.entries.length);
  const map = JSON.parse(
    readFileSync(root + (live ? "catalog-maps/" : "maps/") + id + ".json"),
  );
  assert.equal(map.plan, id);
  for (const [i, list] of m.entries.entries()) {
    if (!list.length) continue;
    const { asset } = list[0];
    if (!live) checked(root + "release/", asset);
    const lines = map.lines.filter((l) => l[0] === i);
    assert(lines.length);
    const fp = await fingerprint(groups[i], lines);
    if (!rows.has(fp)) {
      primary.set(fp, id);
      rows.set(fp, "('" + fp + "','" + id + "'," + i + ",'" + asset + "')");
    } else if (
      !alternatives.has(fp) ||
      (alternatives.get(fp).edition === primary.get(fp) &&
        id !== primary.get(fp))
    )
      alternatives.set(fp, { edition: id, position: i, asset });
    if (!assetIds.has(fp)) assetIds.set(fp, new Set());
    assetIds.get(fp).add(asset);
    texts.add(groups[i]);
    occupied.add(id + "/" + i);
  }
}
if (!live) {
  const schema = readFileSync("migrations/0004_reusable.sql", "utf8");
  const values = [...rows.values()];
  let sql = schema;
  for (let i = 0; i < values.length; i += 50)
    sql +=
      "INSERT OR IGNORE INTO reusable_groups(fingerprint,edition,position,asset) VALUES " +
      values.slice(i, i + 50).join(",") +
      ";\n";
  writeFileSync(root + "reuse.sql", sql);
  const alternateSql = [...alternatives]
    .map(
      ([fp, { edition, position, asset }]) =>
        `INSERT OR IGNORE INTO reusable_groups(fingerprint,edition,position,asset) SELECT 'alt:${fp}','${edition}',${position},'${asset}' FROM reusable_groups WHERE fingerprint='${fp}' AND (edition!='${edition}' OR position!=${position});`,
    )
    .join("\n");
  writeFileSync(root + "reuse-alternates.sql", alternateSql);
}
console.log({
  published: occupied.size,
  unique: rows.size,
  alternatives: alternatives.size,
  crossEdition: [...alternatives].filter(
    ([fp, row]) => primary.get(fp) !== row.edition,
  ).length,
});
const verify = live || process.argv.includes("--verify-downloads");
if (verify || process.argv.includes("--audit")) {
  const pages = new Map(),
    assets = new Set();
  const { release } = JSON.parse(readFileSync(packed + "release.json"));
  const shards = JSON.parse(checked(packed, release));
  const seen = new Set(),
    matches = new Set();
  let total = 0,
    hits = 0,
    rejected = 0,
    opening = 0,
    characters = 0;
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
        const fp = await fingerprint(g, lines);
        if (rows.has(fp)) {
          if (verify) {
            const pageId = id + "/" + Math.floor(i / 64);
            if (!pages.has(pageId))
              pages.set(pageId, await (await get("reuse/" + pageId)).json());
            const page = pages.get(pageId);
            assert.equal(page.edition, id);
            assert.equal(page.start, i - (i % 64));
            assert.equal(page.total, groups.length);
            const asset = page.assets[i % 64];
            assert(
              assetIds.get(fp).has(asset),
              "No matching public source for " + id + "/" + i,
            );
            assert.match(asset, /^[a-f0-9]{64}$/);
            if (!assets.has(asset)) {
              assert.equal(
                digest(
                  Buffer.from(
                    await (await get("assets/" + asset)).arrayBuffer(),
                  ),
                ),
                asset,
              );
              assets.add(asset);
            }
          }
          if (i === 0) opening++;
          characters += g.length;
          hits++;
          matches.add(id);
        } else rejected++;
      }
    }
  }
  console.log({
    pages: pages.size,
    assets: assets.size,
    plans: seen.size,
    total,
    hits,
    opening,
    characters,
    matchedPlans: matches.size,
    rejected,
  });
}
