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
