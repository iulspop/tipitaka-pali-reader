import { bounds, columns, enums, id } from "../contracts/events.mjs";
import { projected } from "../contracts/budget.mjs";
import { probe } from "../ingest/worker.mjs";
import { query, week } from "../queries/basin.mjs";

// One isolated series. A caller supplies staging bindings and invokes poll on
// separate scheduled runs. No public route, account discovery or production fallback.
export function verify(env) {
  if (
    env.STAGE !== "staging" ||
    (env.CATALOG_LAYOUT !== "weekly" &&
      !/^tpr-[a-z0-9-]+-staging$/.test(env.BUCKET)) ||
    env.PROBES !== "1" ||
    env.COLLECT !== "1" ||
    env.QUERY !== "1"
  )
    throw Error("staging only");
  if (projected(env) >= 450)
    throw Error("Staging paused. Check PROJECTED_CENTS before provisioning.");
}
export async function seed(env, now = Date.now()) {
  verify(env);
  const ids = [];
  const record = (sink) => ({
    async send(rows) {
      if (!sink) throw Error("missing stream");
      await sink.send(rows);
      ids.push(...rows.map((r) => r.event_id));
    },
  });
  const bindings = {
    ...env,
    STREAM: record(env.STREAM),
    NEXT_STREAM: record(env.NEXT_STREAM),
  };
  for (let i = 0; i < 10; i++) await probe(bindings, now);
  if (ids.length !== 10) throw Error("quota");
  return { ids, start: now, delays: {}, times: [], scans: [] };
}
// Replay the first-write test with five probes per receipt week. The receipt
// clock is synthetic, so keep wall time separate for visibility measurements.
// These are storage sentinels on synthetic probes only. Exercise each
// optional column in both catalogs without inventing reader interactions.
function populate(row, index) {
  for (const [field, choices] of Object.entries(enums)) {
    if (!(field in row)) row[field] = choices[index % choices.length];
  }
  for (const [field, max] of Object.entries(bounds)) {
    row[field] = index === 0 ? 0 : max;
  }
  Object.assign(row, {
    parent_span_id: id(16),
    linked_span_id: id(16),
    linked_trace_id: id(),
    job_ref: id(),
    session_id: id(),
  });
  for (const name of Object.keys(columns)) {
    if (row[name] == null) throw Error("missing sentinel for " + name);
  }
}

function checkRow(row, expected) {
  if (!expected) throw Error("missing probe reference");
  for (const [key, type] of Object.entries(columns)) {
    if (expected[key] == null && row[key] == null) continue;
    if (
      row[key] !== expected[key] ||
      (type === "int64"
        ? !Number.isSafeInteger(row[key])
        : typeof row[key] !== "string")
    )
      throw Error("unexpected probe column " + key);
  }
}

export async function seedPair(env, clock = Date.now) {
  verify(env);
  const start = clock();
  // Historical rehearsal keeps wall time for latency and confines the
  // SQL interval to these two dedicated weeks, even over a UTC rollover.
  const end =
    env.PAIR_ENDING === undefined
      ? start
      : Date.parse(env.PAIR_ENDING + "T12:00:00Z");
  if (
    env.PAIR_ENDING !== undefined &&
    (env.CATALOG_LAYOUT !== "weekly" ||
      !Number.isFinite(end) ||
      week(end) !== "events_" + String(env.PAIR_ENDING).replaceAll("-", "") ||
      start - end < 36 * 86400000)
  )
    throw Error("invalid historical pair");
  const from = end - 7 * 86400000;
  if (
    env.TABLE !== week(from) ||
    env.NEXT_TABLE !== week(end) ||
    !env.STREAM ||
    !env.NEXT_STREAM ||
    env.STREAM === env.NEXT_STREAM ||
    ![env.TABLE, env.NEXT_TABLE].every((name) =>
      env.TABLES?.split(",").includes(name),
    )
  )
    throw Error("need previous and current streams");
  const ids = [],
    submitted = {},
    expectedRows = {};
  for (const [at, sink] of [
    [from, env.STREAM],
    [end, env.NEXT_STREAM],
  ]) {
    const batch = [];
    const collect = { send: async (rows) => batch.push(...rows) };
    const bindings = { ...env, STREAM: collect, NEXT_STREAM: collect };
    for (let i = 0; i < 5; i++) await probe(bindings, at);
    if (batch.length !== 5) throw Error("quota");
    // Exercise both populated and absent values in each weekly schema.
    populate(batch[0], 0);
    populate(batch[2], 1);
    for (const row of batch) expectedRows[row.event_id] = { ...row };
    const sent = clock();
    await sink.send(batch);
    for (const row of batch) {
      ids.push(row.event_id);
      submitted[row.event_id] = sent;
    }
  }
  return {
    ids,
    start,
    from,
    through: end + 1,
    submitted,
    expectedRows,
    delays: {},
    times: [],
    scans: [],
  };
}
export async function poll(env, series, now = Date.now()) {
  verify(env);
  if (
    (series.attempts ?? series.times.length) >= 12 ||
    series.start > now ||
    now - series.start > 3600000
  )
    throw Error("series closed");
  const start = performance.now();
  series.attempts = (series.attempts ?? series.times.length) + 1;
  let result;
  try {
    result = await query(
      env,
      series.from ?? series.start,
      series.through ?? now + 1,
      "probe",
    );
  } catch (error) {
    if (error.message !== "missing table") throw error;
    series.missingTables = (series.missingTables || 0) + 1;
    return {
      status: "waiting for table",
      attempts: series.attempts,
      expected: 10,
      visible: Object.keys(series.delays).length,
    };
  }
  const { rows, bytes } = result;
  series.times.push(performance.now() - start);
  series.scans.push(bytes);
  const matching = rows.filter((r) => series.ids.includes(r.event_id));
  for (const row of matching) {
    if (series.expectedRows) checkRow(row, series.expectedRows[row.event_id]);
    else if (
      !Number.isSafeInteger(row.received_at_ms) ||
      row.browser_family != null
    )
      throw Error("unexpected typing");
  }
  // A corrupt result must not contribute partial visibility evidence.
  for (const row of matching) {
    const sent = series.submitted?.[row.event_id] ?? row.received_at_ms;
    series.delays[row.event_id] ??= now - sent + Math.ceil(series.times.at(-1));
  }
  const delays = Object.values(series.delays);
  const stats = (a) => {
    const sorted = [...a].sort((x, y) => x - y);
    return {
      p50: sorted[Math.ceil(a.length * 0.5) - 1] ?? null,
      p95: sorted[Math.ceil(a.length * 0.95) - 1] ?? null,
    };
  };
  return {
    expected: 10,
    visible: delays.length,
    present: new Set(matching.map((r) => r.event_id)).size,
    verifiedColumns:
      series.expectedRows &&
      matching.length === 10 &&
      new Set(matching.map((r) => r.event_id)).size === 10
        ? Object.keys(columns).length
        : null,
    duplicateRows:
      matching.length - new Set(matching.map((r) => r.event_id)).size,
    visibilityMs: stats(delays),
    sqlMs: stats(series.times),
    worstScanBytes: series.scans.every(Number.isFinite)
      ? Math.max(...series.scans)
      : null,
  };
}
