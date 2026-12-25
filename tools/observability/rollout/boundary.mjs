// Read-only. Use independently recorded scheduled attempts and cached daily
// reconciliation. Never request a new scan or serialize raw probe identifiers.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { inspectWeek, readCloudflare } from "./inventory.mjs";
import { receiptSlice, tableRange, weeklyBucket } from "../ingest/rotation.mjs";
import { correctionStatus, incompleteDelivery } from "../ingest/receipts.mjs";

const day = 86400000,
  tick = 600000;
const date = (ms) => new Date(ms).toISOString().slice(0, 10);
const count = (n) => Number.isSafeInteger(n) && n >= 0;
export function reconcile(report, at, now) {
  if (
    report?.version !== 1 ||
    report.date !== date(at) ||
    report.delivery?.version !== 1 ||
    !count(report.updated) ||
    report.updated < at + day ||
    report.updated > now ||
    report.intakeLoss !== false ||
    incompleteDelivery(report.receipts, true) ||
    !Array.isArray(report.delivery.releases)
  )
    throw Error("Incomplete daily evidence for " + date(at));
  const correction = correctionStatus(report, now);
  if (correction === "incomplete")
    throw Error("Overdue correction for " + date(at));
  const totals = {};
  for (const {
    producer,
    status,
    submitted,
    sent,
    accepted,
    visible,
    unique,
  } of report.receipts) {
    const groups = report.delivery.releases.filter(
      (g) => g.producer === producer,
    );
    if (
      !count(visible) ||
      !count(unique) ||
      unique > visible ||
      (status === "quiet"
        ? visible !== 0 || [submitted, sent, accepted].some((v) => v !== null)
        : [submitted, sent, accepted].some((v) => v !== visible)) ||
      groups.some(
        (g) =>
          !count(g.visible) ||
          !count(g.duplicates) ||
          g.duplicates > g.visible ||
          (["submitted", "sent", "accepted"].some((k) => Object.hasOwn(g, k)) &&
            [g.submitted, g.sent, g.accepted].some((n) => n !== g.visible)),
      ) ||
      groups.reduce((n, g) => n + g.visible, 0) !== visible ||
      groups.reduce((n, g) => n + g.visible - g.duplicates, 0) !== unique
    )
      throw Error("Unreconciled producer for " + date(at));
    totals[producer] = { visible, unique };
  }
  if (report.delivery.releases.some((g) => !Object.hasOwn(totals, g.producer)))
    throw Error("Unexpected producer");
  return { date: date(at), correction, totals };
}

export function boundary(input, resources, at, read, now = Date.now()) {
  const until = Date.parse(input.through);
  const split = { SUNDAY_FROM: input.sundayFrom };
  const previous = receiptSlice(split, at - 1).name;
  const { name: next, end: nextEnd } = receiptSlice(split, at);
  if (
    !count(at) ||
    !count(now) ||
    at % day !== 0 ||
    previous === next ||
    !count(input.start) ||
    at <= input.start ||
    !count(until) ||
    nextEnd > until ||
    !/^[a-f0-9]{32}$/.test(input.account) ||
    input.account !== resources.account
  )
    throw Error(
      "Expected an approved storage handoff in the configured account",
    );
  const oldBucket = weeklyBucket("production", previous);
  if (
    resources.catalogs.filter((c) => c.bucket === oldBucket).length !== 1 ||
    !resources.catalogs.some(
      (c) => c.bucket === oldBucket && c.id && c.status === "active",
    ) ||
    resources.buckets.filter((b) => b.name === oldBucket).length !== 1
  )
    throw Error("Missing previous catalog");
  const oldActive = resources.sinks.some((s) => s.config?.bucket === oldBucket);
  if (oldActive || now < at) inspectWeek(resources, previous);
  if (!inspectWeek(resources, next)) throw Error("Missing next week");
  for (const table of [previous, next]) {
    const expires = Date.parse(input.sinkExpires?.[table] ?? input.expiresOn);
    if (!Number.isFinite(expires) || expires < (table === next ? nextEnd : at))
      throw Error("Sink lifetime too short");
  }
  if (!(Date.parse(input.expiresOn) >= nextEnd))
    throw Error("Read lifetime too short");
  const result = {
    previous,
    next,
    boundary: date(at),
    oldSinkPresent: oldActive,
    deadline: date(tableRange(previous).deadline),
    status: "scheduled",
  };
  if (now < at + 2 * tick) return result;
  const health = read("health"),
    attempts = read("probe-attempts");
  if (
    !count(health?.checked) ||
    health.checked > now ||
    now - health.checked >= 2 * tick ||
    !Array.isArray(health.samples) ||
    !Array.isArray(attempts)
  )
    throw Error("Stale or unavailable probe ledger");
  const seen = new Set();
  result.probes = [at - tick, at].map((slot) => {
    const candidates = attempts.filter(
      (a) => a.at >= slot && a.at < slot + tick,
    );
    if (candidates.length !== 1)
      throw Error("Missing or ambiguous boundary attempt");
    const [{ id, at: sent }] = candidates;
    const samples = health.samples.filter((s) => s.id === id);
    if (
      !count(sent) ||
      !id ||
      seen.has(id) ||
      samples.length !== 1 ||
      samples[0].at !== sent ||
      !count(samples[0].delay) ||
      samples[0].delay > tick ||
      sent + samples[0].delay > health.checked
    )
      throw Error("Boundary probe late or unconfirmed");
    if (samples[0].table !== receiptSlice(split, sent).name)
      throw Error("Missing or mismatched probe catalog evidence");
    seen.add(id);
    return {
      table: samples[0].table,
      sent,
      delayMs: samples[0].delay,
    };
  });
  result.days = [];
  for (const start of [at - day, at]) {
    if (now >= start + day + 90 * 60000)
      result.days.push(reconcile(read("daily/v1/" + date(start)), start, now));
  }
  result.status =
    result.days.length < 2
      ? "awaiting-reports"
      : result.days.every((d) => d.correction === "corrected")
        ? "reconciled"
        : "awaiting-corrections";
  return result;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [file, monday] = process.argv.slice(2);
  const at = Date.parse(monday);
  if (!Number.isFinite(at) || date(at) !== monday)
    throw Error("Supply YYYY-MM-DD");
  const input = JSON.parse(readFileSync(file, "utf8"));
  const report = boundary(input, readCloudflare(), at, readState);
  console.log(JSON.stringify(report, null, 2));
}

export function readState(key) {
  try {
    return JSON.parse(
      execFileSync(
        "cf",
        [
          "r2",
          "objects",
          "get",
          key,
          "--bucket-name",
          "tpr-telemetry-state-production",
        ],
        {
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 30000,
          maxBuffer: 4000000,
        },
      ),
    );
  } catch {
    throw Error("Could not read " + key);
  }
}
