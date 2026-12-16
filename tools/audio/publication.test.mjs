import { test } from "node:test";
import assert from "node:assert/strict";
import { merge, timing } from "./publication.mjs";
test("an automatic update keeps the preferred recording and retries merge after competing approvals", async () => {
  const objects = new Map([["v2/current", '{"version":2,"documents":{}}']]);
  let writes = 0,
    race = false;
  const bucket = {
    async get(k) {
      const data = objects.get(k);
      return {
        etag: "v" + writes,
        json: () => JSON.parse(data),
        arrayBuffer: () => data.buffer,
      };
    },
    async put(k, v, opts) {
      if (k === "v2/current") {
        assert.equal(opts.onlyIf.etagMatches, "v" + writes);
        if (race) return null;
        writes++;
      }
      objects.set(k, v);
      return {};
    },
  };
  const edition = "1".repeat(64);
  const add = (i, asset) => merge(bucket, edition, "SN:1", 2, [[i, { asset }]]);
  const initial = await add(0, "original");
  race = true;
  await assert.rejects(add(0, "alternative"), /Concurrent/);
  assert.equal(
    JSON.parse(objects.get("v2/current")).documents[edition],
    initial,
  );
  race = false;
  await add(1, "new");
  await add(0, "alternative");
  const next = await add(0, "alternative");
  assert.equal(writes, 3);
  const m = JSON.parse(new TextDecoder().decode(objects.get("v2/" + next)));
  assert.deepEqual(m.entries, [
    [{ asset: "original" }, { asset: "alternative" }],
    [{ asset: "new" }],
  ]);
});
test("invalid alignment cannot create a timing asset", () => {
  const rows = [[0, "place", "pi", 0, [[0, 0, 1]]]];
  for (const times of [[0, NaN], [0.2, 0.1], [0, 10], []])
    assert.throws(() => timing(rows, times, 1));
  assert.throws(() =>
    timing([[0, "place", "pi", 0, [[3, 0, 1]]]], [0, 0.1], 1),
  );
});

test("same-edition races retain all additions and pinned updates never rebase", async () => {
  const objects = new Map([["v2/current", '{"version":2,"documents":{}}']]);
  let writes = 0,
    attempts = 0;
  const bucket = {
    async get(key) {
      const data = objects.get(key);
      return {
        etag: String(writes),
        json: () => JSON.parse(data),
        arrayBuffer: () => data.buffer,
      };
    },
    async put(key, data, options) {
      if (key === "v2/current") {
        attempts++;
        if (options.onlyIf.etagMatches !== String(writes)) return null;
        writes++;
      }
      objects.set(key, data);
      return {};
    },
  };
  const id = "2".repeat(64);
  const add = (asset, etag) =>
    merge(bucket, id, "SN:1", 1, [[0, { asset }]], etag);
  await add("preferred");
  await Promise.all([1, 2, 3, 4, 5].map((n) => add("extra" + n)));
  const revision = JSON.parse(objects.get("v2/current")).documents[id];
  const row = JSON.parse(
    new TextDecoder().decode(objects.get("v2/" + revision)),
  ).entries[0];
  assert.equal(row[0].asset, "preferred");
  assert.deepEqual(
    row
      .slice(1)
      .map((x) => x.asset)
      .sort(),
    [1, 2, 3, 4, 5].map((n) => "extra" + n),
  );
  assert.equal(writes, 6);
  const before = attempts;
  const pinned = await Promise.allSettled([add("a", "6"), add("b", "6")]);
  assert.equal(attempts - before, 2);
  assert.equal(writes, 7);
  assert.equal(pinned.filter((r) => r.status === "rejected").length, 1);
  await assert.rejects(add("stale", "6"), /Invalid/);
});
