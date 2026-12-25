import test from "node:test";
import assert from "node:assert/strict";
import { scheduledDaily } from "../queries/daily.mjs";
import { storageSchedule } from "../queries/storage.mjs";
import { cleanupSlot, tableRange } from "../ingest/rotation.mjs";
const day = 86400000;
const first = Date.UTC(2027, 11, 19, 1, 30);
const table = "events_20261221";
test("Sunday cleanup queue survives SQL pause, missed ticks and a lost response without authorizing deletion", async () => {
  const records = new Map();
  let writes = 0;
  const env = {
    STAGE: "production",
    CATALOG_LAYOUT: "weekly",
    PROJECTED_CENTS: "450",
    QUERY: "0",
    COLLECT_FROM: String(Date.UTC(2026, 11, 23)),
    STREAM_UNTIL: String(Date.UTC(2027, 1, 1)),
    STATE: {
      async get(k) {
        return records.has(k) ? Response.json(records.get(k)) : null;
      },
      async put(k, value, opts) {
        assert.deepEqual(opts, { onlyIf: { etagDoesNotMatch: "*" } });
        assert.match(k, /^daily\/v1\/cleanup\/events_\d{8}$/);
        records.set(k, JSON.parse(value));
        if (++writes === 1) throw Error("lost reply");
        return { etag: "saved" };
      },
    },
  };
  assert.equal(cleanupSlot(table), first);
  assert.equal(cleanupSlot("events_20261227_sun"), first);
  await scheduledDaily(env, first - 1);
  assert.equal(writes, 0);
  await assert.rejects(scheduledDaily(env, first), /lost reply/);
  await scheduledDaily(env, first + 45 * 60000);
  assert.equal(writes, 1);
  for (let i = 1; i < 6; i++)
    await scheduledDaily(env, first + (7 * i + 1) * day);
  assert.equal(writes, 6);
  const report = await storageSchedule(env, first + 43 * day);
  for (const [i, row] of report.rows.entries()) {
    assert.equal(row.plannedCleanup, first + i * 7 * day);
    assert.equal(row.queued, row.plannedCleanup + (i ? day : 0));
    assert.ok(row.plannedCleanup >= row.close + 356 * day);
    assert.ok(row.queued < row.deadline);
    assert.notEqual(row.review, "reviewed");
  }
  assert.equal(tableRange(table).deadline, Date.UTC(2027, 11, 21));
});
