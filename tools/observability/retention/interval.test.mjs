import test from "node:test";
import assert from "node:assert/strict";
import { scheduledDaily } from "../queries/daily.mjs";
import { receipt } from "../ingest/receipts.mjs";
import { verifyReceipts } from "./sealed.mjs";
import { archiveBoundaries } from "./interval.mjs";

const day = 86400000,
  monday = Date.UTC(2026, 11, 21),
  first = monday + 2 * day,
  from = first + 3600000,
  to = first + 23 * 3600000;
const target = {
  stage: "production",
  bucket: "tpr-telemetry-production-20261221",
  table: "events_20261221",
  account: "a".repeat(32),
};
function fixture() {
  const ledger = new Map();
  const STATE = {
    async get(key) {
      return ledger.has(key) ? new Response(ledger.get(key)) : null;
    },
    async put(key, v) {
      ledger.set(key, v);
      return { etag: "fixture" };
    },
  };
  const env = {
    STATE,
    STAGE: "production",
    RECEIPTS: "1",
    COLLECT_FROM: String(from),
    COLLECT_UNTIL: String(to),
    GROWTH_START: String(first + day),
    STREAM_UNTIL: String(monday + 7 * day),
    CATALOG_LAYOUT: "weekly",
    TABLES: target.table,
    ACCOUNT: target.account,
    PROJECTED_CENTS: "100",
    MAX_TABLE_BYTES: "10000000",
    SQL_TOKEN: "fixture",
    QUERY: "1",
  };
  return { env, ledger };
}
const key = "daily/v1/retirement/2026-12-23";
test("midweek launch and hold preserve only counts, reconcile releases and reject out-of-window rows", async (t) => {
  const { env, ledger } = fixture();
  const groups = [
    ["reader", "reader", from],
    ["deployment", "service", to - 1],
    ["probe", "synthetic", to - 1000],
  ].map(([producer, origin, at]) => ({
    producer,
    origin,
    n: 1,
    received_day: "2026-12-23",
    oldest: at,
    newest: at,
  }));
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(url.endsWith(target.bucket));
    assert.match(
      JSON.parse(init.body).query,
      /GROUP BY received_day, producer, origin/,
    );
    return Response.json({
      success: true,
      result: { rows: groups, metrics: { bytes_scanned: 42 } },
    });
  });
  await receipt(env.STATE, "reader", from, 1, 1, 1);
  await scheduledDaily(env, first + day + 3600000);
  assert.equal(ledger.has(key), false);
  await scheduledDaily(env, first + 2 * day + 3600000);
  await scheduledDaily(env, first + 2 * day + 3 * 3600000);
  assert.equal(fetch.mock.calls.length, 0);
  assert.deepEqual(JSON.parse(ledger.get(key)), {
    version: 1,
    start: from,
    end: to,
    checked: first + 2 * day + 3600000,
    counts: { reader: 1, audio: 0, feedback: 0 },
  });
  assert.equal(ledger.has("daily/v1/2026-12-23"), false);
  ledger.delete("ingest/receipts/2026-12-23/reader");
  const inspect = () => verifyReceipts(env, target, 3, monday + 35 * day);
  assert.equal((await inspect()).newest, to - 1);
  for (const [index, at] of [
    [0, from - 1],
    [1, to],
    [2, first - 1],
  ]) {
    const before = groups[index];
    groups[index] = { ...before, oldest: at, newest: at };
    await assert.rejects(inspect(), /group mismatch/);
    groups[index] = before;
  }
  groups[0].n = 2;
  await assert.rejects(inspect(), /group mismatch/);
  ledger.delete(key);
  await assert.rejects(inspect(), /partial day/);
});
test("archiving rejects lost intake and expired evidence without hiding a full-day correction", async (t) => {
  const { env, ledger } = fixture();
  env.COLLECT_UNTIL = env.STREAM_UNTIL;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      success: true,
      result: { rows: [], metrics: { bytes_scanned: 1 } },
    }),
  );
  await receipt(env.STATE, "audio", from, 2, 2, 1);
  await assert.rejects(
    scheduledDaily(env, first + 3 * day + 3600000),
    /boundary counters/,
  );
  assert.equal(JSON.parse(ledger.get("daily/v1/2026-12-24")).corrected, true);
  assert.equal(ledger.has(key), false);
  ledger.clear();
  await archiveBoundaries(env, first + 7 * day);
  assert.equal(ledger.has(key), false);
});

test("storage closure and boundary counters survive a budget or SQL pause", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw Error("No SQL during a pause");
  });
  for (const controls of [
    { PROJECTED_CENTS: "400" },
    { PROJECTED_CENTS: "450" },
    { PROJECTED_CENTS: "invalid" },
    { QUERY: "0" },
  ]) {
    const { env, ledger } = fixture();
    Object.assign(env, controls, { DELIVERY_JOURNAL: "1" });
    const get = env.STATE.get;
    env.STATE.get = async (k) => {
      const item = await get(k);
      return item && Object.assign(item, { etag: "test" });
    };
    await receipt(env.STATE, "audio", from, 1, 1, 1);
    await scheduledDaily(env, monday + 7 * day + 3600000);
    assert.equal(JSON.parse(ledger.get(key)).counts.audio, 1);
    assert.equal(
      JSON.parse(ledger.get("daily/v1/delivery/events_20261221/audio")).closed,
      true,
    );
    assert.equal(
      [...ledger.keys()].some((k) => k.startsWith("ingest/rollup/")),
      false,
    );
  }
  assert.equal(fetch.mock.calls.length, 0);
});

test("launch-day pre-send exclusions stay visible without adding phantom storage rows", async (t) => {
  const { env, ledger } = fixture();
  const checked = first + 2 * day;
  const save = (producer, batches, submitted, sent) =>
    ledger.set(
      "ingest/receipts/2026-12-23/" + producer,
      JSON.stringify({
        batches,
        submitted,
        sent,
        accepted: sent,
      }),
    );
  save("reader", 310, 488, 488);
  save("audio", 1594, 1594, 1593);
  await archiveBoundaries(env, checked);
  const archived = JSON.parse(ledger.get(key));
  assert.deepEqual(archived, {
    version: 2,
    start: from,
    end: to,
    checked,
    counts: { reader: 488, audio: 1593, feedback: 0 },
    notForwarded: { audio: 1 },
  });
  ledger.delete("ingest/receipts/2026-12-23/audio");
  ledger.delete("ingest/receipts/2026-12-23/reader");
  const rows = [
    {
      received_day: "2026-12-23",
      origin: "reader",
      producer: "reader",
      n: 488,
      oldest: from,
      newest: from + 1,
    },
    {
      received_day: "2026-12-23",
      origin: "service",
      producer: "audio",
      n: 1593,
      oldest: from,
      newest: to - 1,
    },
  ];
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      success: true,
      result: { rows, metrics: { bytes_scanned: 42 } },
    }),
  );
  const inspect = () => verifyReceipts(env, target, 2081, monday + 35 * day);
  assert.equal((await inspect()).rows, 2081);
  rows[1].n++;
  await assert.rejects(inspect(), /group mismatch/);
  rows[1].n--;
  for (const notForwarded of [
    {},
    { audio: -1 },
    { audio: 60000 },
    { other: 1 },
  ]) {
    ledger.set(key, JSON.stringify({ ...archived, notForwarded }));
    await assert.rejects(inspect(), /partial day/);
  }
});

test("without growth, skip a partial launch but include the first full UTC day", async (t) => {
  const { env, ledger } = fixture();
  delete env.GROWTH_START;
  env.COLLECT_UNTIL = env.STREAM_UNTIL;
  const sql = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      success: true,
      result: { rows: [], metrics: { bytes_scanned: 42 } },
    }),
  );
  await scheduledDaily(env, first + day + 5400000);
  assert.equal(sql.mock.callCount(), 0);
  await scheduledDaily(env, first + 2 * day + 5400000);
  assert.equal(sql.mock.callCount(), 1);
  assert.ok(ledger.has(key));
  assert.equal(ledger.has("daily/v1/2026-12-23"), false);
  assert.ok(ledger.has("daily/v1/2026-12-24"));
});
