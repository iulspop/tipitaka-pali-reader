// Read-only Cloudflare inventory. Never persist API replies or token values.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  week,
  weeklyBucket,
  rotation,
  receiptSlice,
  tableRange,
} from "../ingest/rotation.mjs";
import { schema } from "../ingest/worker.mjs";

const day = 86400000;
export function readCommand(...args) {
  try {
    return JSON.parse(
      execFileSync("cf", args, {
        timeout: 45000,
        maxBuffer: 4e6,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, CI: "true", CF_TELEMETRY_DISABLED: "1" },
      }),
    );
  } catch {
    throw Error("Inventory unavailable for " + args.join(" "));
  }
}
export function readCloudflare(read = readCommand) {
  const who = read("auth", "whoami", "--json");
  if (!who.authenticated || who.accounts?.length !== 1 || !who.accounts[0].id)
    throw Error("Select a single authenticated Cloudflare account");
  const complete = (reply, field) => {
    const rows = reply?.[field];
    const info = reply?.result_info;
    if (
      !Array.isArray(rows) ||
      reply.cursor ||
      reply.truncated ||
      reply.next_page_token ||
      reply["next-page-token"] ||
      info?.cursor ||
      info?.total_pages > 1 ||
      (info?.total_count != null && info.total_count !== rows.length)
    )
      throw Error("Partial inventory for " + field);
    return rows;
  };
  const resources = {
    buckets: complete(read("r2", "buckets", "list"), "buckets"),
    catalogs: complete(read("basin-catalog", "list"), "warehouses"),
    streams: read("pipelines", "streams", "list", "--per-page", "100"),
    sinks: read("pipelines", "sinks", "list", "--per-page", "100"),
    pipelines: read("pipelines", "list", "--per-page", "100"),
  };
  for (const [kind, rows] of Object.entries(resources))
    if (!Array.isArray(rows) || rows.length >= 100)
      throw Error("Incomplete inventory for " + kind);
  return { ...resources, account: who.accounts[0].id };
}

export function inspectWeek(resources, table) {
  return inspectStream(resources, table, true);
}

// Maintenance can inspect a closed inlet while its pipeline still runs.
// Normal rollout inventory must never admit this as a writable destination.
export function inspectFencedWeek(resources, table) {
  return inspectStream(resources, table, false);
}
function inspectStream(resources, table, enabled) {
  const bucket = weeklyBucket("production", table);
  const streamname = "tpr_prod_" + table,
    sinkname = streamname + "_out";
  const lookup = (kind, match) => {
    const rows = resources[kind].filter(match);
    if (rows.length > 1) throw Error("Ambiguous " + kind + " for " + table);
    return rows[0];
  };
  const b = lookup("buckets", (x) => x.name === bucket);
  const c = lookup("catalogs", (x) => x.bucket === bucket);
  const s = lookup("streams", (x) => x.name === streamname);
  const sink = lookup(
    "sinks",
    (x) => x.name === sinkname || x.config?.bucket === bucket,
  );
  const pipe = lookup(
    "pipelines",
    (x) =>
      x.name === streamname + "_pipeline" ||
      (typeof x.sql === "string" &&
        new RegExp("\\b(" + streamname + "|" + sinkname + ")\\b", "i").test(
          x.sql,
        )),
  );
  if (![b, c, s, sink, pipe].some(Boolean)) return null;
  if (
    !b ||
    !c?.id ||
    c.status !== "active" ||
    !s?.id ||
    s.format?.type !== "json" ||
    s.http?.enabled !== false ||
    s.worker_binding?.enabled !== enabled ||
    !isDeepStrictEqual(s.schema?.fields, schema) ||
    !sink?.id ||
    sink.name !== sinkname ||
    sink.type !== "r2_data_catalog" ||
    sink.format?.type !== "parquet" ||
    sink.format.compression !== "zstd" ||
    sink.config?.bucket !== bucket ||
    sink.config.namespace !== "tpr" ||
    sink.config.table_name !== table ||
    sink.config.rolling_policy?.interval_seconds !== 300 ||
    !pipe?.id ||
    pipe.status !== "running" ||
    pipe.name !== streamname + "_pipeline" ||
    pipe.sql !== "INSERT INTO " + sinkname + " SELECT * FROM " + streamname
  )
    throw Error("Incomplete or misconfigured weekly destination " + table);
  return {
    table,
    bucket,
    stream: s.id,
    catalog: c.id,
    sink: sink.id,
    pipeline: pipe.id,
  };
}

export function handoff(
  resources,
  start,
  now = Date.now(),
  weeks = 2,
  sundayFrom,
) {
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 6)
    throw Error("Invalid week count");
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(start) ||
    start <= 0 ||
    start > now
  )
    throw Error("Invalid collection start");
  const current = week(now);
  const split = { SUNDAY_FROM: sundayFrom };
  const active = receiptSlice(split, now).name;
  const sundays = [];
  const tables = [],
    missing = [],
    retained = [];
  const scheduled = Array.from({ length: weeks }, (_, i) =>
    week(now + i * 7 * day),
  );
  let continuous = weeks;
  for (const [i, monday] of scheduled.entries()) {
    const first = i === 0 ? active : monday;
    const last = receiptSlice(split, tableRange(monday).end - 1).name;
    for (const name of new Set([first, last])) {
      const t = inspectWeek(resources, name);
      if (t) (name === first ? tables : sundays).push(t);
      else {
        missing.push(name);
        continuous = Math.min(i, continuous);
      }
    }
  }
  const byName = (name) => rotation([{ name }], now)[0].deadline;
  const from = Math.max(now - 30 * day, start);
  for (let time = from; time < tableRange(active).start;) {
    const { name, end } = receiptSlice(split, time);
    time = end;
    const bucket = weeklyBucket("production", name);
    // Old weeks may have been sealed. They need a readable catalog, no stream.
    const matches = resources.catalogs.filter((c) => c.bucket === bucket);
    if (
      matches.length !== 1 ||
      !matches[0].id ||
      matches[0].status !== "active" ||
      resources.buckets.filter((b) => b.name === bucket).length !== 1
    )
      throw Error("Missing retained catalog " + name);
    retained.push(name);
  }
  const until = tableRange(current).start + continuous * 7 * day;
  // Detaching a catalog can leave every data file in R2. Keep reporting
  // the bucket until teardown, including a writer stranded without a catalog.
  const inventory = new Set([
    ...resources.catalogs.map((c) => c.bucket),
    ...resources.buckets.map((b) => b.name),
    ...resources.sinks.map((s) => s.config?.bucket),
  ]);
  const retirement = [...inventory].sort().flatMap((bucket) => {
    const match = /^tpr-telemetry-production-(\d{8})(-sun)?$/.exec(bucket);
    if (!match) return [];
    const name = "events_" + match[1] + (match[2] ? "_sun" : "");
    if (name >= active) return [];
    const deadline = byName(name);
    const attached = resources.catalogs.some((c) => c.bucket === bucket);
    const present = resources.buckets.some((b) => b.name === bucket);
    const writers = resources.sinks.filter(
      (s) => s.config?.bucket === bucket,
    ).length;
    const action =
      !present || (!attached && writers)
        ? "investigate"
        : writers
          ? "seal"
          : attached
            ? "verify-drain-and-age"
            : "verify-cleanup";
    return [
      {
        name,
        deadline: new Date(deadline).toISOString(),
        overdue: now >= deadline,
        action,
        writers,
      },
    ];
  });
  return {
    tables,
    sundays,
    retained,
    missing,
    streamUntil: !continuous ? null : new Date(until).toISOString(),
    retirement,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const start = Date.parse(process.argv[2]);
  if (!Number.isFinite(start))
    throw Error("Supply original collection start in UTC");
  const plan = handoff(
    readCloudflare(),
    start,
    Date.now(),
    Number(process.argv[3] ?? 2),
    process.argv[4],
  );
  console.log(
    JSON.stringify(
      {
        ...plan,
        tables: plan.tables.map((t) => t.table),
        sundays: plan.sundays.map((t) => t.table),
      },
      null,
      2,
    ),
  );
  if (
    plan.missing.length ||
    plan.retirement.some((r) => r.overdue || r.action === "investigate")
  )
    process.exitCode = 1;
}
