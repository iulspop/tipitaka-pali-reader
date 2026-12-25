// Read saved aggregates only. No raw query, private aliases or event exports.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { readState, reconcile } from "./boundary.mjs";

const day = 86400000;
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const requests = {
  202: "partial",
  400: "invalid",
  429: "throttled",
  503: "unavailable",
};

// Ask for one more than the allowed population. Never treat a failed GET
// as evidence of zero activity, or use a partial listing to establish absence.
function listState(prefix, limit) {
  return JSON.parse(
    execFileSync(
      "cf",
      [
        "r2",
        "objects",
        "list",
        "--bucket-name",
        "tpr-telemetry-state-production",
        "--prefix",
        prefix,
        "--per-page",
        String(limit),
      ],
      { stdio: ["ignore", "pipe", "ignore"], timeout: 30000, maxBuffer: 64000 },
    ),
  );
}

function inventory(date, list) {
  const keys = new Map();
  for (const [prefix, allowed] of [
    ["ingest/receipts/" + date + "/", ["reader", "audio", "feedback"]],
    ["refused/" + date + "/", Object.keys(requests)],
  ]) {
    const rows = list(prefix, allowed.length + 1);
    if (!Array.isArray(rows) || rows.length > allowed.length)
      throw Error("Incomplete intake inventory");
    for (const row of rows) {
      if (
        !allowed.some((name) => row?.key === prefix + name) ||
        keys.has(row.key) ||
        typeof row.etag !== "string" ||
        !row.etag
      )
        throw Error("Unexpected intake inventory");
      keys.set(row.key, row.etag);
    }
  }
  return keys;
}

function confirmInventory(before, after) {
  if (
    after.size !== before.size ||
    [...before].some(([k, v]) => after.get(k) !== v)
  )
    throw Error("Intake changed during review");
}

// The launch date has no full-day rollup. Keep only independent counts and
// gaps. This output is never a delivery journal or a retirement checkpoint.
export function reviewPartialDay(
  from,
  to,
  read,
  now = Date.now(),
  list = listState,
) {
  const at = Math.floor(from / day) * day;
  if (
    ![from, to, now].every(count) ||
    from >= to ||
    to > at + day ||
    to - from === day ||
    now < at + day ||
    now >= at + 7 * day ||
    at > 8640000000000000
  )
    throw Error("Expected a closed partial UTC day within the receipt window");
  const date = new Date(at).toISOString().slice(0, 10);
  const before = inventory(date, list);
  const producers = {};
  const gaps = [];
  for (const producer of ["reader", "audio", "feedback"]) {
    const key = "ingest/receipts/" + date + "/" + producer;
    if (!before.has(key)) {
      producers[producer] = null;
      continue;
    }
    const { submitted, sent, accepted, batches, last } = read(key);
    if (
      ![submitted, sent, accepted, batches, last].every(count) ||
      batches < 1 ||
      submitted < batches ||
      submitted > batches * 20 ||
      accepted > sent ||
      sent > submitted ||
      last % 60000 ||
      last < Math.floor(from / 60000) * 60000 ||
      last >= to
    )
      throw Error("Invalid partial receipt counter for " + producer);
    producers[producer] = {
      submitted,
      sent,
      accepted,
      batches,
      notForwarded: submitted - sent,
      unconfirmed: sent - accepted,
    };
    if (batches >= 3000 || submitted !== accepted) gaps.push(producer);
  }
  const refusals = {};
  for (const [code, name] of Object.entries(requests)) {
    const path = "refused/" + date + "/" + code;
    const value = before.has(path) ? read(path) : 0;
    if (!count(value) || (before.has(path) && !value))
      throw Error("Invalid request counter for " + code);
    refusals[name] = value;
    if (value) gaps.push(name);
  }
  confirmInventory(before, inventory(date, list));
  return {
    date,
    from,
    to,
    checked: now,
    preliminary: now < at + 2 * day,
    producers,
    refusals,
    gaps,
    preIngress: "unknown",
    reconciled: false,
  };
}

export function reviewDay(date, read, now = Date.now(), list = listState) {
  const at = Date.parse(date);
  if (
    !Number.isSafeInteger(at) ||
    new Date(at).toISOString().slice(0, 10) !== date ||
    !count(now) ||
    now < at + day + 90 * 60000 ||
    now >= at + 7 * day
  )
    throw Error(
      "Expected a closed UTC day within the seven-day receipt window",
    );
  const key = "daily/v1/" + date;
  const report = read(key);
  const result = reconcile(report, at, now);
  const before = inventory(date, list);
  const refusals = {};
  for (const [code, name] of Object.entries(requests)) {
    const path = "refused/" + date + "/" + code;
    const value = before.has(path) ? read(path) : 0;
    if (
      !count(value) ||
      (before.has(path) && !value) ||
      value >= 1000 ||
      report.delivery.requests?.[name] !== value ||
      (code !== "400" && value)
    )
      throw Error("Independent request mismatch or capped counter for " + code);
    refusals[name] = value;
  }
  const coverage = report.delivery.association;
  if (
    !coverage?.complete ||
    ![
      coverage.sessions,
      coverage.associated,
      coverage.browsers,
      coverage.active,
    ].every(count) ||
    coverage.associated > coverage.sessions ||
    coverage.browsers > coverage.associated ||
    coverage.active > coverage.browsers
  )
    throw Error("Association evidence incomplete");
  const growth = read("daily/v1/growth/" + date);
  if (
    growth?.version !== 1 ||
    growth.through !== date ||
    growth.dau !== coverage.active ||
    !count(growth.updated) ||
    growth.updated < report.updated ||
    growth.updated > now
  )
    throw Error("Published growth does not match the daily report");
  const unverified = [];
  for (const row of report.receipts) {
    const path = "ingest/receipts/" + date + "/" + row.producer;
    if (before.has(path) !== (row.status !== "quiet"))
      throw Error("Independent receipt inventory mismatch");
    // A quiet producer has no ledger object. Never infer a working upstream.
    if (row.status === "quiet") {
      unverified.push(row.producer);
      continue;
    }
    const counter = read(path);
    if (
      !count(counter?.batches) ||
      counter.batches === 0 ||
      counter.batches >= 3000 ||
      ["submitted", "sent", "accepted"].some((k) => counter[k] !== row[k])
    )
      throw Error("Independent receipt mismatch");
    if (!counter.builds) {
      unverified.push(row.producer);
      continue;
    }
    const groups = report.delivery.releases.filter(
      (g) => g.producer === row.producer,
    );
    const ids = new Set(groups.map((r) => r.release));
    if (
      ids.size !== groups.length ||
      ids.size !== Object.keys(counter.builds).length ||
      groups.some(
        (g) =>
          !Object.hasOwn(counter.builds, g.release) ||
          ["submitted", "sent", "accepted"].some(
            (k) => g.visible !== counter.builds[g.release]?.[k],
          ),
      )
    )
      throw Error("Independent build mismatch");
  }
  const runDate = new Date(report.updated).toISOString().slice(0, 10);
  const checkpoint = read("ingest/rollup/" + runDate);
  if (checkpoint?.complete !== true || checkpoint[date] !== true)
    throw Error("Scheduled rollup not confirmed");
  confirmInventory(before, inventory(date, list));
  if (
    read(key)?.updated !== report.updated ||
    read("daily/v1/growth/" + date)?.updated !== growth.updated
  )
    throw Error("Report changed during review");
  return {
    ...result,
    updated: report.updated,
    scanBytes: count(report.scanBytes) ? report.scanBytes : null,
    growthUpdated: growth.updated,
    snapshotAgeMs: now - growth.updated,
    refusals,
    unverified,
    sessions: coverage.sessions,
    unlinked: coverage.sessions - coverage.associated,
    activeBrowsers: growth.dau,
    preIngress: "unknown",
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const report =
    process.argv[2] === "--partial"
      ? reviewPartialDay(
          Date.parse(process.argv[3]),
          Date.parse(process.argv[4]),
          readState,
        )
      : reviewDay(process.argv[2], readState);
  console.log(JSON.stringify(report, null, 2));
}
