// No network. Route the Worker SQL to independent in-memory weekly catalogs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { schema } from "../ingest/worker.mjs";
import { week, weeklyBucket } from "../ingest/rotation.mjs";
import { seedPair, poll } from "./benchmark.mjs";
import { loadWeeks } from "./weekly-sqlite.mjs";
import { fixtureClock } from "./synthetic.mjs";

const manifest = JSON.parse(
  execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL("./pilot.mjs", import.meta.url)),
      "--pair-ending",
      "2026-10-19",
    ],
    { encoding: "utf8", env: {} },
  ),
);
assert.deepEqual(manifest.schema, schema);
const [previous, current] = manifest.plan.map((entry) => entry.table);
assert.equal(previous, "events_20261012");
assert.equal(current, "events_20261019");
assert.equal(manifest.config.vars.COLLECT, "0");
assert.equal(manifest.staging.admin.vars.QUERY, "0");
const state = new Map(),
  catalogs = new Map();
function stream(name) {
  const db = new DatabaseSync(":memory:");
  catalogs.set(weeklyBucket("staging", name), db);
  return {
    async send(batch) {
      assert.equal(batch.length, 5);
      assert.ok(
        batch.every(
          (row) =>
            row.origin === "synthetic" && week(row.received_at_ms) === name,
        ),
      );
      assert.deepEqual(
        Object.keys(batch[0]).sort(),
        schema.map((c) => c.name).sort(),
      );
      loadWeeks(db, [name], batch);
    },
  };
}
const env = {
  ...manifest.queryLayout,
  PAIR_ENDING: manifest.historicalPair,
  ACCOUNT: "offline",
  SQL_TOKEN: "local",
  COLLECT: "1",
  QUERY: "1",
  PROBES: "1",
  PROJECTED_CENTS: "0",
  TABLE: previous,
  NEXT_TABLE: current,
  TABLES: previous + "," + current,
  MAX_TABLE_BYTES: 10000000,
  STREAM: stream(previous),
  NEXT_STREAM: stream(current),
  STATE: {
    async get(key) {
      return state.has(key) ? new Response(state.get(key)) : null;
    },
    async put(key, value) {
      state.set(key, value);
      return { etag: "local" };
    },
  },
};
const realFetch = globalThis.fetch;
try {
  let fault;
  globalThis.fetch = async (url, options) => {
    const db = catalogs.get(new URL(url).pathname.split("/").at(-1));
    assert.ok(db);
    const sql = JSON.parse(options.body).query;
    const rows = db.prepare(sql).all();
    if (fault && sql.includes(current)) fault(rows);
    return Response.json({ success: true, result: { rows } });
  };
  const series = JSON.parse(
    JSON.stringify(await seedPair(env, () => fixtureClock)),
  );
  const read = () => poll(env, series, fixtureClock + 120000);
  fault = (rows) => {
    rows[0].library_steps = "0";
  };
  await assert.rejects(read(), /library_steps/);
  assert.deepEqual(series.delays, {});
  fault = (rows) => {
    rows[1].decode_ms = 0;
  };
  await assert.rejects(read(), /decode_ms/);
  fault = (rows) => {
    rows[2].linked_span_id = null;
  };
  await assert.rejects(read(), /linked_span_id/);
  fault = undefined;
  const result = await read();
  assert.equal(result.verifiedColumns, schema.length);
  assert.equal(result.present, 10);
  assert.equal(result.duplicateRows, 0);
  fault = (rows) => {
    rows[0] = rows[1];
  };
  const duplicate = await read();
  assert.equal(duplicate.verifiedColumns, null);
  assert.equal(duplicate.present, 9);
  assert.equal(duplicate.duplicateRows, 1);
  console.log({
    catalogs: catalogs.size,
    syntheticRows: result.present,
    verifiedColumns: result.verifiedColumns,
  });
} finally {
  globalThis.fetch = realFetch;
  for (const db of catalogs.values()) db.close();
}
