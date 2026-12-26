import { budgetState, projected } from "../contracts/budget.mjs";
import { valid } from "../contracts/agent-delivery.mjs";
export const slot = 300000,
  day = 86400000;
export const periods = {
  "1h": 3600000,
  "24h": day,
  "7d": 7 * day,
  "28d": 28 * day,
};
export const bucket = (now) => Math.floor(now / slot) * slot;
export const ready = (env) =>
  env.AGENT_RETENTION === "approved" &&
  env.AGENT_TELEMETRY === "on" &&
  /^[a-f0-9]{16}$/.test(env.AGENT_RELEASE) &&
  env.AGENT_DB &&
  projected(env) !== null &&
  ["normal", "review"].includes(budgetState(env)) &&
  !env.DISABLED?.split(",").includes("agent-delivery");
const exhausted = new WeakMap();
export async function admit(request, env, now, body, grant) {
  const deny = (status) => new Response(null, { status });
  if (
    !ready(env) ||
    request.method !== "POST" ||
    !env.AGENT_SECRET ||
    env.AGENT_SECRET.length < 32 ||
    request.headers.get("Authorization") !== "Bearer " + env.AGENT_SECRET
  )
    return deny(403);
  let event;
  try {
    event = await body(request, 512);
  } catch {
    return deny(400);
  }
  if (!valid(event, env.AGENT_RELEASE)) return deny(400);
  const { id, release, operation, method, format, outcome, elapsed, bytes } =
    event;
  // Keep the final fifth of the same daily grant available for AI arrivals.
  const referral = event.trust === "referral";
  if (!referral && exhausted.get(env.AGENT_DB) === bucket(now)) return deny(429);
  if (!(await grant(env, "agent-delivery", now, 512, referral))) {
    await env.AGENT_DB.prepare("INSERT OR IGNORE INTO agent_gaps VALUES (?,?)")
      .bind(bucket(now), release).run();
    if (!referral) exhausted.set(env.AGENT_DB, bucket(now));
    return deny(429);
  }
  await env.AGENT_DB.prepare(
    "INSERT OR IGNORE INTO agent_receipts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      id,
      bucket(now),
      release,
      operation,
      method,
      format,
      outcome,
      elapsed,
      bytes,
      event.operator, event.purpose, event.trust, event.status,
    )
    .run();
  return deny(202);
}
export async function maintain(env, now, collecting) {
  const db = env.AGENT_DB;
  if (!db) return;
  const jobs = [
    "agent_receipts",
    "agent_totals",
    "agent_intervals",
    "agent_reports",
    "agent_signals",
    "agent_gaps",
  ].map((table, i) =>
    db
      .prepare(
        "DELETE FROM " +
          table +
          " WHERE " +
          (i === 3 ? "through" : "bucket") +
          " <= ?",
      )
      .bind(bucket(now) - (i ? 35 : 7) * day + slot),
  );
  // Receipt-side heartbeat only. No claims about attempts blocked upstream.
  if (collecting && ready(env))
    jobs.push(
      db
        .prepare("INSERT OR IGNORE INTO agent_intervals VALUES (?,?)")
        .bind(bucket(now), env.AGENT_RELEASE),
    );
  await db.batch(jobs);
}
export async function delivery(env, period, now) {
  const db = env.AGENT_DB,
    release = env.AGENT_RELEASE,
    through = bucket(now);
  if (
    !db ||
    !Object.hasOwn(periods, period) ||
    !release ||
    projected(env) === null ||
    projected(env) >= 350
  )
    return { state: "unavailable" };
  const from = through - periods[period],
    step = period === "28d" ? day : period === "7d" ? 3600000 : slot;
  const [coverage, rows] = await db.batch([
    db
      .prepare(
        "SELECT COUNT(*) AS n, MAX(bucket) AS latest, MIN(bucket) AS earliest, (SELECT COUNT(*) FROM agent_gaps WHERE release=?1 AND bucket>=?2 AND bucket<?3) AS gaps FROM agent_intervals WHERE release=?1 AND bucket>=?2 AND bucket<?3",
      )
      .bind(release, from, through),
    db
      .prepare(
        "SELECT CAST(bucket / ? AS INTEGER) * ? AS at,operation,method,format,outcome,SUM(n) AS n FROM agent_totals WHERE release=? AND bucket>=? AND bucket<? GROUP BY 1,2,3,4,5 ORDER BY 1",
      )
      .bind(step, step, release, from, through),
  ]);
  const { n, latest, gaps, earliest } = coverage.results[0];
  const state = !n
    ? rows.results.length ? "partial" : "missing"
    : latest < through - slot
      ? "delayed"
      : gaps || n * slot !== through - from
        ? "partial"
        : rows.results.length
          ? "complete"
          : "empty";
  return {
    state,
    intervals: n,
    gaps, earliest,
    through: latest == null ? (rows.results.length ? through : null) : latest + slot,
    step,
    rows: state === "delayed" || state === "missing" ? [] : rows.results,
  };
}
// Summarize only events that reached the canonical Worker. Never infer
// visits to the redirect domain or firewall decisions from these statuses.
export async function signals(env, period, now, coverage) {
  const { state, intervals, through, step } = coverage;
  if (!["complete","partial","empty"].includes(state)) {
    const source = { state, through, rows: [] };
    return {edge:source, referrals:source};
  }
  const end = bucket(now);
  const {results} = await env.AGENT_DB.prepare(
    "SELECT CAST(bucket / ? AS INTEGER) * ? AS at,operator,trust,purpose,status,SUM(n) AS n FROM agent_signals WHERE release=? AND bucket>=? AND bucket<? GROUP BY 1,2,3,4,5 ORDER BY 1"
  ).bind(step,step,env.AGENT_RELEASE,end-periods[period],end).all();
  const edge = [], totals = new Map();
  for (const row of results) {
    if (row.trust === "referral") {
      totals.set(row.operator, (totals.get(row.operator) || 0) + row.n);
    } else edge.push({...row, host:"tipitakapalireader.org"});
  }
  const source = rows => ({
    state: state === "partial" ? "partial" : rows.length ? "complete" : "empty",
    through, intervals, rows, scope:"reader",
  });
  return { edge:source(edge), referrals:source([...totals].map(([operator,n])=>({operator,n}))) };
}
export function summarize(rows) {
  const get = rows.filter((r) => r.method === "GET" && r.operation === "text");
  const sum = (list) => list.reduce((n, r) => n + r.n, 0);
  return {
    requests: sum(rows),
    text: sum(get),
    bodies: sum(get.filter((r) => r.outcome === "body")),
  };
}
