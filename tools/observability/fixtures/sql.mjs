// Run the actual read queries against two in-memory weekly tables. SQLite is
// an independent reference for SQL results, not an Iceberg or pricing model.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fixtures } from "./synthetic.mjs";
import { loadWeeks } from "./weekly-sqlite.mjs";
import { query, week } from "../queries/basin.mjs";
import { summarize } from "../queries/analysis.mjs";
import { rotation } from "../ingest/rotation.mjs";
const db = new DatabaseSync(":memory:");
const original = globalThis.fetch;
const day = 86400000,
  monday = Date.UTC(2026, 11, 21);
const names = [week(monday - 1), week(monday)];
const state = new Map();
const env = {
  ACCOUNT: "offline",
  BUCKET: "tpr-offline-staging",
  SQL_TOKEN: "fixture",
  QUERY: "1",
  TABLES: names.join(","),
  MAX_TABLE_BYTES: 1e7,
  STATE: {
    async get(k) {
      return state.has(k) ? new Response(state.get(k)) : null;
    },
    async put(k, v) {
      state.set(k, v);
      return { etag: "local" };
    },
  },
};
try {
  const rows = [...fixtures(100, monday + 7200000 - 3500)];
  // Spread attempts over six hours and retain pairs that straddle midnight.
  rows.forEach((r, i) => {
    const shift = (Math.floor(i / 2) - 2500) * 4320;
    r.received_at_ms += shift;
    r.occurred_at_ms += shift;
    r.received_day = new Date(r.received_at_ms).toISOString().slice(0, 10);
  });
  rows.push({ ...rows[0] });
  loadWeeks(db, names, rows);
  let passes = 0;
  globalThis.fetch = async (url, options) => {
    assert.ok(url.endsWith("/tpr-offline-staging"));
    passes++;
    const sql = JSON.parse(options.body).query;
    assert.match(sql, /^SELECT /);
    const result = db.prepare(sql).all();
    return Response.json({ success: true, result: { rows: result } });
  };
  const from = monday - day / 2,
    to = monday + day / 2;
  const actual = await query(env, from, to);
  assert.equal(actual.rows.length, rows.length);
  assert.ok(passes > 1);
  assert.equal(actual.bytes, null);
  const report = (data) => summarize(data, to, from, to);
  const observed = report(actual.rows);
  assert.deepEqual(observed.indicators, report(rows).indicators);
  const starts = observed.indicators.find((i) => i.name === "narration.start");
  assert.equal(starts.good, 4000);
  assert.equal(starts.bad, 1000);
  assert.equal(observed.health.duplicates, 1);
  const trace = await query(env, from, to, "trace", rows[5000].trace_id);
  assert.equal(trace.rows.length, 2);
  assert.notEqual(
    week(trace.rows[0].received_at_ms),
    week(trace.rows[1].received_at_ms),
  );
  // Same raw events and cross-midnight trace, split into isolated catalogs.
  const isolated = {
    ...env,
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    CATALOG_LAYOUT: "weekly",
  };
  const buckets = new Set();
  globalThis.fetch = async (url, options) => {
    const sql = JSON.parse(options.body).query;
    assert(!sql.includes("UNION"));
    const suffix = sql.match(/FROM tpr.events_(\d{8}) /)[1];
    assert(url.endsWith("/tpr-telemetry-staging-" + suffix));
    buckets.add(suffix);
    const result = db.prepare(sql).all();
    return Response.json({
      success: true,
      result: { rows: result, metrics: { bytes_scanned: 17 } },
    });
  };
  const replay = await query(isolated, from, to);
  assert.equal(buckets.size, 2);
  assert.equal(replay.rows.length, rows.length);
  assert.equal(replay.bytes, 68); // One full page required two smaller reads.
  assert.deepEqual(report(replay.rows).indicators, observed.indicators);
  const cross = await query(isolated, from, to, "trace", rows[5000].trace_id);
  assert.deepEqual(cross.rows, trace.rows);
  buckets.clear();
  await query(isolated, monday - 1000, monday);
  assert.deepEqual([...buckets], ["20261214"]);
  buckets.clear();
  await assert.rejects(
    query({ ...isolated, TABLES: names[0] }, from, to),
    /coverage/,
  );
  assert.equal(buckets.size, 0);
  const ok = globalThis.fetch;
  globalThis.fetch = (url, opts) =>
    url.endsWith("20261221")
      ? new Response(null, { status: 404 })
      : ok(url, opts);
  await assert.rejects(query(isolated, from, to), /missing table/);
  const sealed = names.map((name) => ({
    name,
    sealed: true,
    drained: true,
    newest: db
      .prepare("SELECT max(received_at_ms) AS newest FROM tpr." + name)
      .get().newest,
  }));
  for (const { name, action } of rotation(sealed, monday + 31 * day)) {
    assert.equal(action, "purge-and-verify");
    db.exec("DROP TABLE tpr." + name);
  }
  assert.equal(
    db
      .prepare("SELECT count(*) AS n FROM tpr.sqlite_master WHERE type='table'")
      .get().n,
    0,
  );
  console.log({
    engine: "SQLite",
    rows: actual.rows.length,
    good: starts.good,
    miss: starts.bad,
    duplicates: observed.health.duplicates,
    passes,
    remainingTables: 0,
  });
} finally {
  globalThis.fetch = original;
  db.close();
}
