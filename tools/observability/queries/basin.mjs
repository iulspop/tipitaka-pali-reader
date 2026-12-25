import { identifyDocuments, documentTime } from "./document-time.mjs";
import { storageSchedule } from "./storage.mjs";
import { receiptHashSQL, receiptSumSQL } from "../ingest/receipt-sums.mjs";
import { researchUnexpired } from "../contracts/research.mjs";
import { readIdentity } from "./read-identity.mjs";
import { incompleteDays, receiptStatus } from "../ingest/receipts.mjs";
import { projected, budgetState, billingSummary } from "../contracts/budget.mjs";
import { fieldCatalog } from "../contracts/catalog.mjs";
import { readGrowth, browserTimeline } from "./growth.mjs";
import { activeGeography as geography } from "./geography.mjs";
import { trend } from "./trend.mjs";
import { releaseComparisons } from "./releases.mjs";
import { deployments } from "../contracts/deployments.mjs";
import {
  categories,
  definitions,
  sampleQuery,
  validPopulation,
  cohort,
} from "./population.mjs";
import { sharedTraceTime } from "./support.mjs";
import { reserve, body } from "../ingest/worker.mjs";
import {
  journeys,
  validId,
  reader,
  service,
  enums,
} from "../contracts/events.mjs";
import {
  trialTarget,
  reconcile,
  generationSummary,
  summarize,
  compare,
  uniqueEvents,
  balances,
} from "./analysis.mjs";

const day = 86400000;
// Context resolves retries and pairs across the cutoff. Only the original
// reporting window contributes attempts. Trace reads use their own grant.
export const pairingMargin = 3600000;
export function pairingStart(env, from, now) {
  const first = Number(env.COLLECT_FROM ?? 0);
  if (!Number.isSafeInteger(first) || first < 0) throw Error("collection start");
  return Math.min(from, Math.max(from - pairingMargin, first, now - 30 * day));
}
const periods = { "1h": 3600000, "24h": day, "7d": 7 * day, "28d": 28 * day };
import { continuousFrom, week, weeklyBucket, receiptSlice } from "../ingest/rotation.mjs";
export { week };
export const bands = [0, 250, 500, 1000, 2000, 5000, 15000, 30000, 60000];
const observedKey = "sql/observed-table-bound";
function configuredBound(env) {
  const n = Number(env.MAX_TABLE_BYTES);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
// A multi-table scan doesn't identify the oversized table. Use the entire
// measured pass as a conservative floor until the operator revises the bound.
async function observedBound(state, measured = 0) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const entry = await state.get(observedKey);
    const prior = entry ? Number(await entry.text()) : 0;
    if (!Number.isSafeInteger(prior) || prior < 0) throw Error("invalid scan bound");
    if (measured <= prior) return prior;
    if (await state.put(observedKey, String(measured), {
      onlyIf: entry ? { etagMatches: entry.etag } : { etagDoesNotMatch: "*" },
    })) return measured;
  }
  throw Error("scan bound contention");
}
function tables(env, from, to) {
  const available = new Set(env.TABLES?.split(","));
  const names = new Set();
  for (let t = from; t < to;) {
    const {name, end} = receiptSlice(env,t);
    if (t >= continuousFrom(env)) {
      names.add("tpr.events_continuous");
      break;
    }
    t = end;
    if (!available.has(name)) throw Error("incomplete weekly coverage");
    names.add("tpr." + name);
  }
  return [...names];
}
// Only maintenance code can request this aggregate. No public mode string
// can select it. Keep every scan under the ordinary query reservations.
const retirement = Symbol("retirement");
export function retirementCounts(env, from, to) {
  if (env.CATALOG_LAYOUT !== "weekly" || receiptSlice(env,from).end !== to)
    throw Error("Expected one complete storage interval");
  return query(env, from, to, retirement);
}
export async function query(
  env,
  from,
  to,
  mode = "all",
  trace = "",
  jobRefs = [],
  deadline = Infinity,
) {
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    to <= from ||
    to - from > 30 * day ||
    (from < continuousFrom(env) && !env.SQL_TOKEN) ||
    (to > continuousFrom(env) && (!env.CONTINUOUS_SQL_TOKEN || env.CATALOG_LAYOUT !== "weekly" || mode === retirement)) ||
    env.QUERY !== "1"
  )
    throw Error("disabled");
  const synthetic = mode === "probe" || mode === "health";
  const isolated = env.CATALOG_LAYOUT === "weekly";
  if (env.CATALOG_LAYOUT !== undefined && !isolated)
    throw Error("unknown catalog layout");
  let calls = 0,
    count = 0;
  // Share one time budget across every catalog and recursive split. A
  // response already received still needs its full scan charge recorded.
  const stop = mode === "agent" ? Math.min(Date.now() + 30000, deadline) : Infinity;
  function pageTimeout() {
    const left = stop - Date.now();
    if (!(left > 0)) throw Error("Research deadline reached");
    return Math.min(12000, left);
  }
  async function page(from, to) {
    pageTimeout();
    if (++calls > 19) throw Error("narrow");
    const names = tables(env, from, to);
    if (isolated && names.length !== 1) throw Error("week boundary");
    const live = from >= continuousFrom(env);
    const bucket = live ? "tpr-telemetry-" + env.STAGE + "-continuous" : isolated ? weeklyBucket(env.STAGE, receiptSlice(env, from).name) : env.BUCKET;
    const configured = configuredBound(env);
    if (!configured) throw Error("missing scan bound");
    const estimate = Math.max(configured, await observedBound(env.STATE)) * names.length;
    const charge = Math.max(10000000, estimate);
    const month = new Date().toISOString().slice(0, 7);
    const pool = "sql/" + month + "/" + (synthetic ? "health" : "explore");
    const agentPool = "sql/" + month + "/agents";
    if (projected(env) >= 450 || (!synthetic && projected(env) >= 400))
      throw Error("paused");
    // Every page, including recursive splits, consumes both reservations.
    // Charge the smaller agent pool first to protect interactive capacity.
    if (
      mode === "agent" &&
      !(await reserve(
        env.STATE,
        agentPool,
        charge,
        10e9,
      ))
    )
      throw Error("agent budget");
    const allowance = synthetic ? 100e9 : 500e9;
    if (
      !(await reserve(
        env.STATE,
        pool,
        charge,
        allowance,
      ))
    )
      throw Error("budget");
    let filter = "origin <> 'synthetic'";
    if (mode === retirement) filter = "TRUE";
    if (synthetic)
      filter = "name='telemetry.probe' AND origin='synthetic'";
    if (mode === "trace") {
      if (
        !validId(trace) ||
        jobRefs.length > 10 ||
        !jobRefs.every((x) => validId(x))
      )
        throw Error("trace");
      filter =
        "name NOT LIKE 'clip.%' AND (trace_id='" +
        trace +
        "' OR linked_trace_id='" +
        trace +
        "'" +
        (jobRefs.length
          ? " OR (origin='service' AND linked_trace_id IS NULL AND job_ref IN (" +
            jobRefs.map((x) => "'" + x + "'").join(",") +
            "))"
          : "") +
        ")";
    }
    const sql =
      names
        .map(
          (table) =>
            (mode === retirement
              ? "SELECT received_day, producer, origin, COUNT(*) AS n, MIN(received_at_ms) AS oldest, MAX(received_at_ms) AS newest, " +
                receiptSumSQL(0) + " AS sum_a, " + receiptSumSQL(8) +
                " AS sum_b FROM (SELECT received_day, producer, origin, received_at_ms, " +
                receiptHashSQL + " AS receipt_hash FROM "
              : mode === "health" ? "SELECT event_id, received_at_ms FROM " : "SELECT * FROM ") +
            table +
            " WHERE received_at_ms >= " +
            from +
            " AND received_at_ms < " +
            to +
            " AND " +
            filter + (mode === retirement ? ") AS receipts GROUP BY received_day, producer, origin" : ""),
        )
        .join(" UNION ALL ") + " LIMIT 5001";
    const response = await fetch(
      "https://api.sql.cloudflarestorage.com/api/v1/accounts/" +
        env.ACCOUNT +
        "/basin-sql/query/" +
        bucket,
      {
        method: "POST",
        redirect: "manual",
        headers: {
          Authorization: "Bearer " + (live ? env.CONTINUOUS_SQL_TOKEN : env.SQL_TOKEN),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query: sql }),
        signal: AbortSignal.timeout(pageTimeout()),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      // A new Iceberg table may not exist until the first file rolls over.
      // A missing table is never evidence of an empty population.
      throw Error(response.status === 404 ? "missing table" : "basin");
    }
    const data = await response.json();
    const scanned = data.result?.metrics?.bytes_scanned;
    if (scanned != null && (!Number.isSafeInteger(scanned) || scanned < 0))
      throw Error("invalid scan metrics");
    if (scanned > estimate) await observedBound(env.STATE, scanned);
    if (scanned > charge) {
      // The work has already been billed. Record the full overrun, even when
      // it exhausts a pool. Subsequent pages must pass the normal limit.
      const pools = mode === "agent" ? [pool, agentPool] : [pool];
      const booked = await Promise.all(pools.map((key) =>
        reserve(env.STATE, key, scanned - charge, Number.MAX_SAFE_INTEGER)));
      if (!booked.every(Boolean)) throw Error("scan accounting");
    }
    if (!data.success || !Array.isArray(data.result?.rows))
      throw Error("format");
    const rows = data.result.rows;
    if (mode === retirement && rows.length > 35) throw Error("Unexpected retirement groups");
    if (rows.length > 5000) {
      if (to - from < 2) throw Error("narrow");
      const median = rows
        .map((r) => r.received_at_ms)
        .sort((a, b) => a - b)[2500];
      const mid =
        Number.isSafeInteger(median) && median > from && median < to
          ? median
          : Math.floor((to + from) / 2);
      const a = await page(from, mid),
        b = await page(mid, to);
      const scans = [a.bytes, b.bytes, data.result.metrics?.bytes_scanned];
      return {
        rows: a.rows.concat(b.rows),
        bytes: scans.every(Number.isFinite)
          ? scans.reduce((a, b) => a + b)
          : null,
      };
    }
    count += rows.length;
    if (count > 30000) throw Error("narrow");
    return {
      rows: rows.map((r) =>
        Object.fromEntries(Object.entries(r).filter(([, v]) => v != null)),
      ),
      bytes: data.result.metrics?.bytes_scanned,
    };
  }
  if (!isolated) return page(from, to);
  // Validate coverage before spending any scan budget. Keep one page and
  // row budget across catalogs, including retries for truncated responses.
  tables(env, from, to);
  const rows = [];
  let bytes = 0;
  for (let start = from; start < to;) {
    const slice = receiptSlice(env, start);
    const end = Math.min(slice.end, to);
    const part = await page(start, end);
    if (mode === "health") {
      // Record the catalog actually queried. Never infer delivery from the
      // schedule or accept a table label supplied by an event.
      for (const row of part.rows) {
        if (!Number.isSafeInteger(row.received_at_ms) ||
            row.received_at_ms < start || row.received_at_ms >= end)
          throw Error("Probe outside queried catalog interval");
        row.table = slice.name;
      }
    }
    rows.push(...part.rows);
    bytes =
      bytes !== null && Number.isFinite(part.bytes) ? bytes + part.bytes : null;
    start = end;
  }
  return { rows, bytes };
}
// Optional scheduled work ends with the collection window. Expiry jobs
// have their own clock and must continue after the telemetry cutoff.
export function collectionEnd(env) {
  if (Number.isFinite(continuousFrom(env))) {
    if (env.COLLECT_UNTIL === undefined) return Infinity;
    return /^\d{13}$/.test(env.COLLECT_UNTIL) ? Number(env.COLLECT_UNTIL) : 0;
  }
  if (env.STAGE === "production" && !env.STREAM_UNTIL) return 0;
  let end = Infinity;
  for (const value of [env.STREAM_UNTIL, env.COLLECT_UNTIL, env.SINK_EXPIRES]) {
    if (value === undefined) continue;
    const at = Number(value);
    if (!Number.isSafeInteger(at) || at <= 0) return 0;
    end = Math.min(at, end);
  }
  return end;
}
export async function checkHealth(env, clock = Date.now) {
  const readTime = typeof clock === "function" ? clock : () => clock;
  const from = readTime();
  if (from >= collectionEnd(env)) return;
  const { rows, bytes } = await query(env, from - 3600000, from, "health");
  // First visible means the result has arrived. Query launch alone is no proof.
  const now = readTime();
  if (!Number.isSafeInteger(now) || now < from) throw Error("Invalid probe clock");
  const prior = await (await env.STATE.get("health"))?.json();
  const attempts =
    (await (await env.STATE.get("probe-attempts"))?.json()) || [];
  // Each UTC ten-minute interval should contain a send. A scheduler outage
  // leaves no attempt row. Retain the first observed run across ledger expiry.
  const tick = 600000;
  const slots = new Map();
  let started = prior?.started || prior?.lastAttempt || 0;
  const previous = new Map(prior?.samples?.map((s) => [s.id, s]));
  const found = new Map();
  for (const row of rows) {
    const other = found.get(row.event_id);
    if (other && other.received_at_ms !== row.received_at_ms)
      throw Error("Conflicting probe receipts");
    found.set(row.event_id, row);
  }
  const samples = [];
  let oldestOutstanding = 0,
    lastAttempt = 0;
  let visible = 0,
    due = 0,
    missing = 0,
    visibleByTen = 0;
  for (const { id, at } of attempts) {
    const age = now - at;
    if (age < 0 || age > 7 * day) continue;
    const slot = Math.floor(at / tick);
    started = Math.min(started || at, at);
    lastAttempt = Math.max(lastAttempt, at);
    const saved = previous.get(id);
    const observed = found.get(id);
    if ((saved && saved.at !== at) || (observed && observed.received_at_ms !== at))
      throw Error("Probe does not match scheduled receipt");
    const delay = saved?.delay ?? (observed ? age : null);
    // Only the first scheduled attempt can earn credit for its interval.
    // Retries still appear in the attempt totals and boundary evidence.
    if (!slots.has(slot) || slots.get(slot).at > at) slots.set(slot, {at, delay});
    if (delay != null) {
      // Preserve the evidence from the first observation. Re-reading a
      // legacy sample today cannot prove its original delivery time.
      const table = saved ? saved.table : observed.table;
      samples.push({ id, at, delay, ...(table ? { table } : {}) });
      visible = Math.max(visible, at);
    }
    if (age < 600000) continue;
    due++;
    if (delay == null) {
      missing++;
      oldestOutstanding = Math.min(oldestOutstanding || at, at);
    } else if (delay <= 600000) visibleByTen++;
  }
  // Ignore partially retained intervals and allow the whole interval plus
  // the visibility deadline before treating a missing attempt as a gap.
  let skipped = 0, intervals = 0, timelyIntervals = 0;
  if (started) {
    const first = Math.max(Math.floor(started / tick), Math.ceil((now - 7 * day) / tick));
    const end = Math.floor(now / tick) - 1;
    for (let slot = first; slot < end; slot++) {
      intervals++;
      const firstAttempt = slots.get(slot);
      if (!firstAttempt) skipped++;
      else if (firstAttempt.delay != null && firstAttempt.delay <= tick) timelyIntervals++;
    }
  }
  await env.STATE.put(
    "health",
    JSON.stringify({
      checked: now,
      probeQueryMs: now - from,
      // A rolling upgrade must not certify pre-upgrade launch timestamps
      // as seven days of confirmed response times.
      arrivalSince: prior?.arrivalSince ?? now,
      intervals,
      timelyIntervals,
      started,
      skipped,
      visible,
      bytes,
      samples,
      visibleByTen,
      oldestOutstanding,
      lastAttempt,
      due,
      missing,
    }),
  );
}
// A last good sample can survive a rollback. Recheck the current bindings
// before allowing that sample to support a healthy production report.
function productionReady(env, now) {
  if (env.STAGE !== "production") return true;
  const current = (v) => Number.isSafeInteger(Number(v)) && Number(v) > now;
  const start = Number(env.COLLECT_FROM);
  return env.QUERY === "1" && /^[a-f0-9]{32}$/.test(env.ACCOUNT) &&
    Number.isSafeInteger(start) && start > 0 && start <= now &&
    Number(env.GROWTH_START) === Math.ceil(start / day) * day &&
    (Number.isFinite(continuousFrom(env)) || current(env.COLLECT_UNTIL)) &&
    env.PROBES === "1" && env.RECEIPTS === "1" &&
    env.DAILY === "1" && env.CATALOG_LAYOUT === "weekly" &&
    !!configuredBound(env) && now < collectionEnd(env) &&
    (now >= continuousFrom(env) ? !!env.CONTINUOUS_SQL_TOKEN :
    typeof env.SQL_TOKEN === "string" && !!env.SQL_TOKEN.trim() &&
    current(env.STREAM_UNTIL) &&
    current(env.SINK_EXPIRES) && typeof env.TABLES === "string" &&
    env.TABLES.split(",").includes(receiptSlice(env, now).name));
}
async function health(env, now, budget) {
  const h = await (await env.STATE.get("health"))?.json();
  const arrivalTiming = Number.isSafeInteger(h?.arrivalSince) && h.arrivalSince > 0 &&
    h.arrivalSince <= h.checked && Number.isSafeInteger(h.probeQueryMs) && h.probeQueryMs >= 0;
  const measured = Number.isSafeInteger(h?.intervals) && h.intervals > 0 &&
    Number.isSafeInteger(h.timelyIntervals) && h.timelyIntervals >= 0 &&
    Number.isSafeInteger(h.skipped) && h.skipped >= 0 &&
    h.timelyIntervals + h.skipped <= h.intervals &&
    h.timelyIntervals <= h.visibleByTen && h.intervals - h.skipped <= h.due;
  const current =
      env.QUERY === "1" && productionReady(env, now) &&
      (env.STAGE !== "production" || (arrivalTiming && measured)) &&
      !budget.partialToday &&
      !budget.refusedToday.limited &&
      !budget.refusedToday.unavailable &&
      !(projected(env) >= 400) &&
      !!h &&
      Number.isSafeInteger(h.due) &&
      h.due > 0 &&
      Number.isSafeInteger(h.visibleByTen) &&
      h.visibleByTen <= h.due &&
      h.visibleByTen / h.due >= 0.95 &&
      (h.intervals === undefined || (measured && h.timelyIntervals / h.intervals >= 0.95)) &&
      h.skipped === 0 &&
      h.visible > 0 &&
      h.visible <= h.checked &&
      h.checked <= now &&
      now - h.visible < 1200000;
  const ready = current && h.missing === 0;
  // One older unconfirmed test followed by healthy checks is diagnostic
  // history. Keep strict freshness for reviews and alerting.
  const recovered = current && h.missing === 1 && h.oldestOutstanding > 0 &&
    h.oldestOutstanding < h.visible && now - h.oldestOutstanding > 3600000;
  const warming = !!budget.receipts?.firstReport && !budget.receipts.liveGap &&
    !budget.receipts.correctionGap;
  return {
    monitoringOnly: (recovered || (ready && warming)) && (warming || !budget.receipts?.incomplete),
    scheduledCoverage: measured ? { timely: h.timelyIntervals, intervals: h.intervals } : null,
    probeQueryMs: h?.probeQueryMs ?? null,
    probeScanBytes: Number.isSafeInteger(h?.bytes) && h.bytes >= 0 ? h.bytes : null,
    visibleByTen: h?.due ? h.visibleByTen : 0,
    probeCount: h?.due || 0,
    missingProbes: h?.missing || 0,
    skippedProbes: h?.skipped ?? null,
    probeWindowComplete: measured && arrivalTiming && h.started > 0 &&
      h.checked - Math.max(h.started, h.arrivalSince) >= 7 * day,
    oldestOutstanding: h?.oldestOutstanding || 0,
    lastAttempt: h?.lastAttempt || 0,
    checked: h?.checked || 0,
    visible: h?.visible || 0,
    fresh: ready && !budget.receipts?.incomplete,
    awaitingFirstCheck: ready && !!budget.receipts?.firstReport &&
      !budget.receipts.liveGap && !budget.receipts.correctionGap,
  };
}
async function cleanupHealth(state, now) {
  try {
    const record = await (await state.get("retention/activity-v1"))?.json();
    const timestamp = (ms) =>
      Number.isSafeInteger(ms) && ms > 0 && ms <= now ? ms : 0;
    const checked = timestamp(record?.checked);
    const completed = timestamp(record?.completed);
    return {
      checked,
      completed,
      current:
        completed > 0 &&
        checked >= completed &&
        now - checked <= 2 * 3600000 &&
        now - completed <= day,
    };
  } catch {
    return { checked: 0, completed: 0, current: false };
  }
}
// Allow scheduler jitter at midnight. Up to six checks at each routing
// boundary can span two catalogs, including a separate Sunday destination.
function remainingChecks(env, now, bound) {
  const tick = 600000;
  const start = (Math.floor(now / tick) + 1) * tick;
  const month = new Date(now);
  const end = Math.min(collectionEnd(env),
    Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1));
  let calls = Math.max(0, Math.ceil((end - start) / tick));
  if (env.CATALOG_LAYOUT === "weekly") {
    for (let at = receiptSlice(env, start - 3600000).end; at < end; at = receiptSlice(env, at).end) {
      const overlap = Math.min(at + 3600000, end) - Math.max(at, start);
      calls += Math.max(0, Math.ceil(overlap / tick));
    }
  }
  return calls * Math.max(10000000, bound);
}
async function costs(env, now, includeToday = false) {
  const date = new Date(now).toISOString().slice(0, 10);
  const month = "sql/" + date.slice(0, 7) + "/";
  const read = async (key) =>
    Number((await (await env.STATE.get(key))?.text()) || 0);
  const [
    reservedBytes,
    healthReservedBytes,
    agentReservedBytes,
    partialToday,
    invalid,
    limited,
    unavailable,
  ] = await Promise.all(
    [
      month + "explore",
      month + "health",
      month + "agents",
      ...[202, 400, 429, 503].map((code) => "refused/" + date + "/" + code),
    ].map(read),
  );
  const configuredTableBytes = configuredBound(env);
  const observedTableBytes = await observedBound(env.STATE);
  const receipts = env.RECEIPTS === "1"
    ? await receiptStatus(env.STATE, now, Number(env.GROWTH_START), includeToday)
    : undefined;
  for (const row of receipts?.today ?? []) {
    const estimate = Number(env["BATCH_FORECAST_" + row.producer.toUpperCase()]);
    if (Number.isSafeInteger(estimate) && estimate >= 0 && estimate <= 3000)
      row.forecast = estimate;
  }
  return {
    ...(env.COLLECT_UNTIL ? { collectUntil: collectionEnd(env) } : {}),
    ...(env.BASIN_FROM ? { continuousFrom: continuousFrom(env) } : env.STREAM_UNTIL ? { streamUntil: Number(env.STREAM_UNTIL) } : {}),
    ...(!env.BASIN_FROM && env.SINK_EXPIRES ? { sinkExpires: Number(env.SINK_EXPIRES) } : {}),
    reservedBytes,
    configuredTableBytes,
    observedTableBytes,
    remainingProbeBytes: env.QUERY === "1" && configuredTableBytes && now < collectionEnd(env) && env.PROBES === "1"
      ? remainingChecks(env, now, Math.max(configuredTableBytes, observedTableBytes))
      : null,
    healthReservedBytes,
    agentReservedBytes,
    partialToday,
    refusedToday: { invalid, limited, unavailable },
    receipts,
    cleanup: await cleanupHealth(env.STATE, now),
    projectedCents: Number.isFinite(projected(env)) ? projected(env) : null,
    budgetState: budgetState(env),
    agentsEnabled: env.QUERY === "1" && env.AGENTS === "1" && !(projected(env) >= 350) &&
      (!env.AGENT_CLIENT_ID || researchUnexpired(env, now)),
    probesEnabled: env.QUERY === "1" && env.PROBES === "1" && now < collectionEnd(env) && !(projected(env) >= 450),
  };
}
// Reapply the service response contract on every read, including a concurrent
// writer's snapshot. Never expose new owner-only fields via a shared object.
function agentSnapshot(snapshot, environment, from, to) {
  const count = (v) => Number.isSafeInteger(v) && v >= 0;
  const allowed = ["reader.start", "document.open", "search.execute",
    "narration.start", "narration.cached"];
  if (snapshot?.version !== 1 || snapshot.environment !== environment ||
      snapshot.from !== from || snapshot.to !== to ||
      typeof snapshot.queryId !== "string" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(snapshot.queryId) ||
      typeof snapshot.fresh !== "boolean" ||
      !Array.isArray(snapshot.indicators) || snapshot.indicators.length > allowed.length ||
      !count(snapshot.suppressed) ||
      snapshot.suppressed + snapshot.indicators.length !== allowed.length + 1 ||
      !(snapshot.pending === null || snapshot.pending === 0 ||
        (count(snapshot.pending) && snapshot.pending >= 5)))
    throw Error("Invalid aggregate snapshot");
  const seen = new Set();
  const indicators = snapshot.indicators.map(({name, release, n, good, bad, unknown}) => {
    if (!allowed.includes(name) || seen.has(name) ||
        typeof release !== "string" || !/^(?:unknown|mixed|[a-f0-9]{16})$/.test(release) ||
        ![n, good, bad, unknown].every(count) || n < 5 || n !== good + bad + unknown)
      throw Error("Invalid aggregate group");
    seen.add(name);
    return { name, release, n, good, bad, unknown, conservative: good / n, coverage: (good + bad) / n };
  });
  const cached = indicators.find(i => i.name === "narration.cached");
  const all = indicators.find(i => i.name === "narration.start");
  if (cached && (!all || all.n - cached.n < 5)) throw Error("Small complementary group");
  return {version:1, environment, from, to, queryId:snapshot.queryId,
    fresh:snapshot.fresh, indicators, pending:snapshot.pending, suppressed:snapshot.suppressed,
    bytes:count(snapshot.bytes) ? snapshot.bytes : null};
}

const reject = (status) => new Response(null, { status });
export async function analytics(
  request,
  env,
  role,
  now = Date.now(),
  read = query,
  clock = Date.now,
) {
  const started = clock();
  // A scan, cache read or map lookup can finish after the probe expires.
  // Recheck at response time without extending the original evidence window.
  function respond(report, visible = report.visible) {
    const finished = now + (clock() - started);
    if (role === "agent" && env.AGENT_CLIENT_ID &&
        !(finished >= now && researchUnexpired(env, finished))) return reject(403);
    const current = finished >= now &&
      Number.isSafeInteger(visible) && finished - visible < 1200000 &&
      productionReady(env, finished);
    report.fresh = report.fresh === true && current;
    if (!current || !report.monitoringOnly) delete report.monitoringOnly;
    if (!report.fresh && role !== "agent") {
      for (const indicator of report.indicators ?? []) {
        indicator.notice = false;
        indicator.reviews = [];
      }
    }
    return Response.json(report);
  }
  const readerSupport = role === "readerSupport" && new URL(request.url).pathname === "/api/analytics/schema";
  if (readerSupport) role = "analyst";
  if (!["analyst", "owner", "support", "agent"].includes(role))
    return reject(403);
  const path = new URL(request.url).pathname;
  const pausedOwner = env.QUERY === "0" && role === "owner" &&
    ["/api/analytics/schema", "/api/analytics/health", "/api/analytics/storage"].includes(path);
  if (!env.STATE || (env.QUERY !== "1" && !pausedOwner)) return reject(404);
  if (role === "agent" && (env.AGENTS !== "1" || projected(env) >= 350 ||
      (env.AGENT_CLIENT_ID && !researchUnexpired(env, now))))
    return reject(403);
  if (
    role === "support" &&
    !["/api/analytics/schema", "/api/analytics/trace"].includes(path)
  )
    return reject(403);
  if (
    role === "agent" &&
    !["/api/analytics/schema", "/api/analytics/query"].includes(path)
  )
    return reject(403);
  if (path === "/api/analytics/read-identity" || path === "/api/analytics/storage") {
    if (role !== "owner" || request.method !== "POST") return reject(403);
    const args = await body(request, 32).catch(() => null);
    if (new URL(request.url).search || !args || typeof args !== "object" ||
        Array.isArray(args) || Object.keys(args).length) return reject(400);
    const result = path.endsWith("/storage") ? await storageSchedule(env, now) : await readIdentity(env);
    return Response.json(result, {headers:{"Cache-Control":"private, no-store"}});
  }
  // A new or quiet deployment may have country counters before Basin has
  // created its first table. Keep this read independent of event scans.
  if (path === "/api/analytics/growth" || path === "/api/analytics/browser") {
    if (env.GROWTH !== "1") return reject(404);
    if (new URL(request.url).search) return reject(400);
    if (path.endsWith("/growth")) {
      if (request.method !== "GET" || !["owner","analyst"].includes(role)) return reject(403);
      return Response.json((await readGrowth(env)) ?? null);
    }
    if (request.method !== "POST" || role !== "owner") return reject(403);
    const args = await body(request,128).catch(()=>null);
    if (!args || Array.isArray(args) || typeof args !== "object" ||
        Object.keys(args).some(k=>k!=="alias") ||
        (args.alias !== undefined && args.alias !== "" && !validId(args.alias,12))) return reject(400);
    return Response.json(await browserTimeline(env,role,args.alias ?? "",now));
  }
  if (request.method === "GET" && path === "/api/analytics/geography") {
    if (!["analyst", "owner"].includes(role)) return reject(403);
    const search = new URL(request.url).search;
    if (search && !/^\?window=(1h|24h|7d|28d)$/.test(search)) return reject(400);
    const to = Math.floor(now / 300000) * 300000;
    const counts = await geography(env, to - periods[search.slice(8) || "28d"], to);
    return counts ? Response.json(counts) : reject(404);
  }
  if (request.method === "GET" && path === "/api/analytics/daily") {
    if (!["owner", "analyst"].includes(role)) return reject(403);
    return Response.json(await trend(env.STATE, now, env.RECEIPTS === "1"));
  }
  if (request.method === "GET" && path === "/api/analytics/schema")
    return Response.json({
      version: 1,
      growth: env.GROWTH === "1" && ["owner","analyst"].includes(role),
      browser: env.GROWTH === "1" && role === "owner",
      summaryOnly: env.STAGE === "production" &&
        (!(env.BASIN_FROM ? env.CONTINUOUS_SQL_TOKEN : env.SQL_TOKEN) || !env.TABLES || !env.MAX_TABLE_BYTES),
      targets: Object.entries(journeys).map(([name, ms]) => ({
        name, ms, target: trialTarget(name),
      })),
      passkeys: env.PASSKEYS === "1",
      people: role === "owner" && !!env.PEOPLE,
      audit: role === "owner" && !!env.AUDIT,
      manageFeedback:
        role === "owner" && !!env.REPORTS && env.MANAGE_FEEDBACK === "1",
      explore: ["owner", "analyst"].includes(role),
      agents: env.AGENT_DASHBOARD === "on" && ["owner","analyst"].includes(role) && env.QUERY==="1",
      defaultWindow: role === "agent" ? "24h" : projected(env) >= 350 ? "1h" : "28d",
      support: !!env.REPORTS && (readerSupport || ["support", "owner"].includes(role)),
      narration: ["operator", "owner"].includes(role),
      journeys,
      dimensions: role === "agent" ? [] : categories,
      definitions,
      fields: ["owner", "analyst"].includes(role) ? fieldCatalog() : undefined,
      measures: {
        good: "eligible timely successes",
        bad: "confirmed misses",
        unknown: "missing or inconclusive results",
        n: "good + bad + unknown",
        coverage: "(good + bad) / n",
        conservative: "good / n",
      },
      units: {
        duration_ms: "milliseconds",
        coverage: "fraction",
        bytes: "bytes",
      },
      sample: role === "agent" ? { window: "24h" } : sampleQuery,
      windows: role === "agent" ? ["24h"] : Object.keys(periods),
    });
  if (request.method === "GET" && path === "/api/analytics/health") {
    const budget = await costs(env, now, true);
    return respond({ ...(await health(env, now, budget)), ...budget,
      ...(role === "owner" ? { billing: billingSummary(env.BILLING_REVIEW, now) } : {}),
      canReviewStorage: role === "owner", canVerifyReadIdentity: role === "owner" && !pausedOwner });
  }
  if (
    request.method !== "POST" ||
    !["query", "compare", "trace"].some((k) => path === "/api/analytics/" + k)
  )
    return reject(404);
  let spec;
  try {
    spec = await body(request, 4096);
  } catch {
    return reject(400);
  }
  if (
    !spec ||
    Object.keys(spec).some(
      (k) =>
        ![
          "window",
          "group_by",
          "filters",
          "version",
          "definition",
          "measure",
          "journey",
          "trace",
          "mapping",
          "release",
          "band",
          "slot",
          "until",
        ].includes(k),
    ) ||
    typeof spec.window !== "string" ||
    !Object.hasOwn(periods, spec.window)
  )
    return reject(400);
  if (
    projected(env) >= 350 &&
    (spec.band != null ||
      path.endsWith("/compare") ||
      periods[spec.window] > day)
  )
    return reject(429);
  if (projected(env) >= 400) return reject(429);
  const trace = path.endsWith("/trace");
  if (spec.mapping !== undefined && (!trace || !validId(spec.mapping)))
    return reject(400);
  if (trace && role !== "support" && role !== "owner") return reject(403);
  let reportTime;
  if (trace && (role === "support" || spec.mapping !== undefined)) {
    reportTime = await sharedTraceTime(env, spec.mapping, spec.trace, now);
    if (!reportTime) return reject(403);
  }
  if (
    !validPopulation(spec) ||
    (trace &&
      Object.keys(spec).some(
        (k) => !["window", "mapping", "trace", "until"].includes(k),
      ))
  )
    return reject(400);
  if (trace ? !validId(spec.trace) : spec.trace !== undefined)
    return reject(400);
  if (
    spec.journey !== undefined &&
    (typeof spec.journey !== "string" || !Object.hasOwn(journeys, spec.journey))
  )
    return reject(400);
  if (
    spec.release !== undefined &&
    (typeof spec.release !== "string" ||
      !/^[a-zA-Z0-9._-]{1,64}$/.test(spec.release))
  )
    return reject(400);
  if (role === "agent") {
    if (
      !path.endsWith("/query") ||
      spec.window !== "24h" ||
      Object.keys(spec).length !== 1
    )
      return reject(403);
    if (
      !(await reserve(
        env.STATE,
        "agent/" + new Date(now).toISOString().slice(0, 10),
        1,
        4,
      ))
    )
      return reject(429);
  }
  const selection = spec.band !== undefined || spec.slot !== undefined;
  if (
    selection &&
    (!bands.includes(spec.band) ||
      !Number.isInteger(spec.slot) ||
      spec.slot < 0 ||
      spec.slot >= 12 ||
      trace)
  )
    return reject(400);
  if (
    spec.until !== undefined &&
    ((trace && (role !== "owner" || spec.mapping !== undefined)) ||
      !Number.isSafeInteger(spec.until) ||
      spec.until % 300000 !== 0 ||
      spec.until > now ||
      spec.until - periods[spec.window] < now - 30 * day)
  )
    return reject(400);
  // A repeated agent request cannot slide the boundary across one listener.
  // Allow one hour for the final attempts to settle before publishing a day.
  const to =
    role === "agent"
      ? Math.floor((now - 3600000) / day) * day
      : trace
        ? reportTime
          ? Math.min(now, reportTime + 3600000)
          : (spec.until ?? now)
        : (spec.until ?? Math.floor(now / 300000) * 300000);
  // Center support investigations on the authorized report, even when opened
  // weeks later. Limit follow-up work to an hour and respect raw retention.
  const from = reportTime
    ? Math.max(now - 30 * day, reportTime - day)
    : Math.max(to - periods[spec.window], Number(env.COLLECT_FROM ?? 0));
  const status = await costs(env, now);
  const info = await health(env, now, status);
  if (!trace && status.receipts) {
    // refreshDaily publishes only full UTC days after both rollout boundaries.
    // Keep earlier events in the selected report, without expecting receipts.
    const start = Math.max(Number(env.COLLECT_FROM || 0), Number(env.GROWTH_START || 0));
    const firstFullDay = Number.isSafeInteger(start) ? Math.ceil(start / day) * day : 0;
    const gaps = await incompleteDays(env.STATE, Math.max(from, firstFullDay), to, now, status.receipts);
    if (gaps.length) info.fresh = info.monitoringOnly = false;
    if (role !== "agent") info.incompleteDates = gaps;
  }
  const budget = role === "agent" ? {} : status;
  const meta = {
    ...info,
    ...budget,
    queryId: crypto.randomUUID(),
    version: 1,
    from,
    to,
    environment: env.STAGE,
  };
  if (trace) {
    // A saved example can finish after the chart cutoff. Match the
    // population query's evidence window without moving the start.
    const through = spec.until === undefined ? to : Math.min(now, to + 3600000);
    const initial = await read(env, from, through, "trace", spec.trace);
    // Derive job links only from this listener's own audio spans. A shared
    // worker response must never expand the query to a second listener.
    const refs = [...new Set(initial.rows
      .filter(r => r.origin === "service" && r.producer === "audio" &&
        (r.linked_trace_id === spec.trace || r.trace_id === spec.trace) &&
        validId(r.job_ref))
      .map(r => r.job_ref))].slice(0, 10);
    const linked = refs.length
      ? await read(env, from, through, "trace", spec.trace, refs)
      : initial;
    const matched = uniqueEvents(linked.rows)
      .filter(
        (r) =>
          r.trace_id === spec.trace ||
          r.linked_trace_id === spec.trace ||
          (!r.linked_trace_id &&
            r.origin === "service" &&
            r.producer === "audio" &&
            refs.includes(r.job_ref)),
      );
    // Keep identifiers server-side. Feedback grants never expose session context.
    let readerSession;
    if (role === "owner" && !reportTime) {
      const readerRows = matched.filter(r => r.origin === "reader" &&
        r.trace_id === spec.trace && ["start", "finish"].includes(r.phase));
      const sessions = new Set(readerRows.map(r => r.session_id).filter(s => validId(s)));
      readerSession = sessions.size > 1 ? "mixed"
        : readerRows.length < 2 || readerRows.some(r => !validId(r.session_id))
          ? "unknown" : "single";
    }
    const titles = role === "owner" && !reportTime
      ? (await identifyDocuments(env.STATE, matched)).byEvent : new Map();
    const rows = matched
      .map(({ session_id, job_ref, ...r }) => {
        // Number jobs within this response only. Never expose the stable key.
        if (titles.has(r.event_id)) r.document = titles.get(r.event_id);
        const ordinal = refs.indexOf(job_ref);
        return ordinal < 0 ? r : { ...r, trace_job: ordinal + 1 };
      })
      .sort((a, b) => a.occurred_at_ms - b.occurred_at_ms);
    // Never forward the support grant or a reader identifier into Explore.
    // Use the most recent closed five-minute boundary covering the intent.
    let relatedQuery;
    if (role === "owner" && reportTime) {
      const intent = rows.find(
        (r) =>
          r.origin === "reader" &&
          r.trace_id === spec.trace &&
          r.phase === "start" &&
          Object.hasOwn(journeys, r.name) &&
          /^[a-f0-9]{16}$/.test(r.release),
      );
      const until = Math.floor(to / 300000) * 300000;
      if (
        intent &&
        intent.received_at_ms < until &&
        until - day >= now - 30 * day &&
        intent.received_at_ms >= until - day
      ) {
        relatedQuery = {
          version: 1,
          journey: intent.name,
          definition: definitions[intent.name],
          release: intent.release,
          window: "24h",
          until,
          group: "entry_point",
        };
      }
    }
    return respond({
      ...meta,
      through,
      readerSession,
      relatedQuery,
      rows,
      bytes:
        linked === initial
          ? initial.bytes
          : [linked.bytes, initial.bytes].every(Number.isFinite)
            ? linked.bytes + initial.bytes
            : null,
    });
  }
  const normalized = JSON.stringify([
    spec.group_by || [],
    spec.filters || [],
    env.READER_DEPLOYMENTS,
  ]);
  const fingerprint = Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(normalized),
      ),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  const cacheKey = [
    "cache",
    "summary",
    budgetState(env),
    fingerprint,
    "v1",
    role,
    Math.floor(now / 300000),
    env.STAGE,
    to,
    spec.window,
    spec.journey || "all",
    spec.release || "*",
    spec.band ?? "all",
    spec.slot ?? "all",
  ].join("/");
  const agentKey = "agents/daily/v1/aggregate-" + env.STAGE + "/" + to;
  const cachedAgent = async (file) => {
    try {
      const snapshot = agentSnapshot(await file.json(), env.STAGE, from, to);
      // A fixed daily population must not preserve a healthy badge through
      // a probe outage, overdue correction or disabled binding.
      return respond({ ...snapshot, fresh: snapshot.fresh && info.fresh }, info.visible);
    } catch {
      return reject(503);
    }
  };
  if (role === "agent") {
    const snapshot = await env.STATE.get(agentKey);
    if (snapshot) return cachedAgent(snapshot);
  }
  const map = async () => {
    if (
      !["owner", "analyst"].includes(role) ||
      spec.release ||
      spec.filters?.length ||
      spec.group_by?.length ||
      selection ||
      spec.until ||
      env.GEOGRAPHY !== "1"
    )
      return;
    try {
      return await geography(env, from, to);
    } catch {
      return;
    }
  };
  const today = Math.floor(now / day) * day;
  const withhold = !!(info.incompleteDates?.length ||
    (to > today && (status.partialToday || status.refusedToday.limited ||
      status.refusedToday.unavailable || status.receipts?.liveGap)));
  const cached = await env.STATE.get(cacheKey);
  if (cached && !["owner", "support", "agent"].includes(role)) {
    const summary = await cached.json();
    // A report captured under partial coverage has suppressed reviews.
    // Recompute once on recovery before showing a healthy state.
    if (withhold) {
      summary.comparison = null;
      summary.releaseComparisons = [];
    }
    if ((withhold || summary.comparison !== null) && (!info.fresh || summary.fresh))
      return respond({ ...summary, ...meta, geography: await map() });
  }
  const data = await read(
    env,
    pairingStart(env, from, now),
    Math.min(now, to + pairingMargin),
    role === "agent" ? "agent" : "all",
  );
  const rows = data.rows;
  const {
    results,
    cached: cachedAttempts,
    points,
    ...stats
  } = summarize(rows, now, from, to, info.fresh, spec.release);
  if (role === "agent") {
    // Publishing both the full population and its cached subset can
    // disclose the complementary group on days with very few misses.
    const allStarts = stats.indicators.find(
      (s) => s.name === "narration.start",
    );
    // Expose a build only for a homogeneous, publishable metric. Do not
    // allow release filters or differences between per-release counts.
    const releaseFor = (name, n) => {
      const eligible = (name === "narration.cached" ? cachedAttempts : results)
        .filter(r => r.grade !== "excluded" && (name === "narration.cached" || r.name === name));
      if (eligible.length !== n) return "unknown";
      const releases = new Set(eligible.map(r => r.release));
      if (releases.size !== 1) return "mixed";
      const [release] = releases;
      return typeof release === "string" && /^[a-f0-9]{16}$/.test(release)
        ? release : "unknown";
    };
    const safe = stats.indicators
      .filter(
        (s) =>
          s.name !== "feedback.send" &&
          s.n >= 5 &&
          (s.name !== "narration.cached" || allStarts.n - s.n >= 5),
      )
      .map(({ name, n, good, bad, unknown, conservative, coverage }) => ({
        name,
        release: releaseFor(name, n),
        n,
        good,
        bad,
        unknown,
        conservative,
        coverage,
      }));
    const snapshot = agentSnapshot({
      ...meta,
      indicators: safe,
      pending:
        stats.health.pending > 0 && stats.health.pending < 5
          ? null
          : stats.health.pending,
      suppressed: stats.indicators.length - safe.length,
      bytes: data.bytes,
    }, env.STAGE, from, to);
    const created = await env.STATE.put(agentKey, JSON.stringify(snapshot), {
      onlyIf: { etagDoesNotMatch: "*" },
    });
    if (!created) {
      const prior = await env.STATE.get(agentKey);
      return prior ? cachedAgent(prior) : reject(503);
    }
    return respond(snapshot, info.visible);
  }
  const journey = spec.journey || "narration.start",
    population = cohort(
      results.filter((r) => r.name === journey),
      spec,
    ),
    set = population.selected.filter((r) => r.grade !== "excluded");
  const distribution = bands.map((ms) => ({
    ms,
    counts: Array.from({ length: 12 }, () => 0),
  }));
  for (const r of set)
    if (r.duration_ms != null) {
      const bucket = distribution.filter((b) => b.ms <= r.duration_ms).at(-1);
      if (bucket)
        bucket.counts[Math.floor(((r.started - from) * 12) / (to - from))]++;
    }
  const chosen = (r) =>
    selection
      ? r.duration_ms != null &&
        bands.filter((b) => b <= r.duration_ms).at(-1) === spec.band &&
        Math.floor(((r.started - from) * 12) / (to - from)) === spec.slot
      : r.grade === "bad";
  const examplesSet = selection ? set.filter(chosen) : set;
  const releases = new Map();
  const uniqueStarts = new Set();
  for (const r of uniqueEvents(rows)) {
    if (
      r.received_at_ms < from ||
      r.origin === "synthetic" ||
      r.phase !== "start" ||
      r.name !== journey ||
      r.received_at_ms >= to ||
      uniqueStarts.has(r.interaction_id)
    )
      continue;
    uniqueStarts.add(r.interaction_id);
    const release = releases.get(r.release) || {
      name: r.release,
      first: r.received_at_ms,
      starts: 0,
    };
    release.first = Math.min(release.first, r.received_at_ms);
    release.starts++;
    releases.set(r.release, release);
  }
  // Include completed selection attempts alongside point actions. Each attempt
  // is reconciled once. Never reflect an arbitrary event attribute into a label.
  const operations = [
    ...points,
    ...results.filter((r) => r.name === "selection.action" || r.name === "narration.start"),
  ];
  const breakdown = [];
  for (const [name, field] of [
    ["generation.settled", "charge_state"],
    ["audio.resolve", "freshness"],
    ["narration.start", "freshness"],
    ["narration.start", "entry_point"],
    ["audio.deliver", "cache_layer"],
    ["audio.publish", "artifact_state"],
    ["audio.encode", "artifact_state"],
    ["document.completion", "state"],
    ["release.published", "release_action"],
    ["dictionary.lookup", "lookup_strategy"],
    ["selection.action", "action"],
    ["library.navigate", "library_action"],
    ["workspace.action", "action"],
    ["narration.window", "window_end"],
  ]) {
    const counts = new Map();
    for (const row of operations) {
      if (row.name !== name || !enums[field].includes(row[field])) continue;
      const key = row[field];
      const entry = counts.get(key) || {
        name,
        value: key,
        total: 0,
        failed: 0,
        cancelled: 0,
        unknown: 0,
      };
      entry.total++;
      if (row.outcome === "failure" || row.outcome === "timeout")
        entry.failed++;
      if (row.outcome === "cancel") entry.cancelled++;
      if (row.outcome === "unknown") entry.unknown++;
      counts.set(key, entry);
    }
    breakdown.push(...counts.values());
  }
  const history = deployments(env);
  const canCompare =
    !withhold &&
    projected(env) < 350 &&
    history.length > 1 &&
    history.some((d) => d.at > from && d.at < to);
  const index = await identifyDocuments(env.STATE, [...points, ...results]);
  const report = {
    documents: !selection && !spec.filters?.length && !spec.group_by?.length
      ? documentTime(points,index) : undefined,
    releaseComparisons: canCompare
      ? releaseComparisons(
          history,
          spec.release ? reconcile(rows, now, from, to).results : results,
          journey,
          from,
          to,
          now,
          spec.release,
        )
      : [],
    canInspect: role === "owner",
    deployments: history.filter((d) => d.at >= from && d.at < to),
    releases: [...releases.values()]
      .sort((a, b) => a.first - b.first)
      .slice(-20),
    ...spec,
    ...meta,
    ...stats,
    bytes: data.bytes,
    journey,
    distribution,
    definition: definitions[journey],
    groups: population.groups,
    suppressed: population.suppressed,
    eligible: set.length,
    outcomes: Object.fromEntries(
      ["timeout", "fallback", "unknown"].map((k) => [
        k,
        set.filter((r) => r.outcome === k).length,
      ]),
    ),
    comparison: withhold ? null : compare(
      selection
        ? set.filter((r) => r.duration_ms != null)
        : set.filter((r) => ["good", "bad"].includes(r.grade)),
      chosen,
      (spec.filters || []).map((f) => f.field),
    ),
    burndown: balances(stats.indicators, results, cachedAttempts, from, to, points),
    usage: {
      sessions: new Set(
        [...results, ...points]
          .filter((r) => r.origin === "reader" && r.session_id)
          .map((r) => r.session_id),
      ).size,
      opens: results.filter(
        (r) => r.name === "document.open" && r.outcome === "success",
      ).length,
      searches: results.filter((r) => r.name === "search.execute").length,
      requested: results.filter(
        (r) =>
          r.name === "narration.start" &&
          r.requested_voice === "george" &&
          r.entry_point !== "resume",
      ).length,
    },
    breakdown,
    generation: generationSummary(points),
    activity: Object.fromEntries(
      [...reader, ...service]
        .map((name) => [name, operations.filter((r) => r.name === name).length])
        .filter((pair) => pair[1]),
    ),
  };
  await env.STATE.put(cacheKey, JSON.stringify(report));
  const examples =
    role === "owner"
      ? examplesSet
          .slice(-60)
          .reverse()
          .map(({ trace_id, grade, started, duration_ms, release, event_id }) => ({
            document: index.byEvent.get(event_id),
            trace_id,
            grade,
            started,
            duration_ms,
            release,
          }))
      : [];
  return respond({ ...report, examples, geography: await map() });
}
