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
const ready = (env) =>
  env.AGENT_RETENTION === "approved" &&
  env.AGENT_TELEMETRY === "on" &&
  /^[a-f0-9]{16}$/.test(env.AGENT_RELEASE) &&
  env.AGENT_DB &&
  projected(env) !== null &&
  ["normal", "review"].includes(budgetState(env)) &&
  !env.DISABLED?.split(",").includes("agent-delivery");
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
  if (!(await grant(env, "agent-delivery", now, 512))) return deny(429);
  await env.AGENT_DB.prepare(
    "INSERT OR IGNORE INTO agent_receipts VALUES (?,?,?,?,?,?,?,?,?)",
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
        "SELECT COUNT(*) AS n, MAX(bucket) AS latest FROM agent_intervals WHERE release=? AND bucket>=? AND bucket<?",
      )
      .bind(release, from, through),
    db
      .prepare(
        "SELECT (bucket / ?) * ? AS at,operation,method,format,outcome,SUM(n) AS n FROM agent_totals WHERE release=? AND bucket>=? AND bucket<? GROUP BY 1,2,3,4,5 ORDER BY 1",
      )
      .bind(step, step, release, from, through),
  ]);
  const { n, latest } = coverage.results[0];
  const state = !n
    ? "missing"
    : latest < through - slot
      ? "delayed"
      : n * slot !== through - from
        ? "partial"
        : rows.results.length
          ? "complete"
          : "empty";
  return {
    state,
    through: latest == null ? null : latest + slot,
    step,
    rows: state === "delayed" || state === "missing" ? [] : rows.results,
  };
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
