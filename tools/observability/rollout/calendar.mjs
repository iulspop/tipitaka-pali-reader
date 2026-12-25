// Read-only lifecycle review. Derive obligations from the approved interval,
// including after intake ends and when resources have disappeared completely.
import { reviewTokenExposure } from "../retention/account-tokens.mjs";
import { timingRisk } from "../retention/rehearsal.mjs";
import { pathToFileURL } from "node:url";
import { inspectWeek, readCloudflare } from "./inventory.mjs";
import {
  cleanupSlot,
  cleanupStart,
  week,
  weeklyBucket,
  tableRange,
  receiptSlice,
} from "../ingest/rotation.mjs";
const day = 86400000;
const iso = (ms) => new Date(ms).toISOString();
export function calendar(
  resources,
  start,
  until,
  now = Date.now(),
  sundayFrom,
) {
  if (
    ![start, until, now].every((n) => Number.isSafeInteger(n) && n > 0) ||
    until <= start ||
    until % day !== 0 ||
    week(until) === week(until - 1) ||
    until - start > 42 * day
  )
    throw Error("Expected up to six approved weeks ending Monday UTC");
  const weeks = [];
  for (let at = start; at < until;) {
    const { name: table, end } = receiptSlice({ SUNDAY_FROM: sundayFrom }, at);
    at = end;
    const bucket = weeklyBucket("production", table);
    const { start: opened, deadline } = tableRange(table);
    const stream = "tpr_prod_" + table;
    const sinks = resources.sinks.filter(
      (s) => s.name === stream + "_out" || s.config?.bucket === bucket,
    );
    const pipelines = resources.pipelines.filter(
      (p) =>
        p.name === stream + "_pipeline" ||
        p.sql?.toLowerCase().includes(stream),
    );
    const streams = resources.streams.filter((s) => s.name === stream);
    const catalogs = resources.catalogs.filter((c) => c.bucket === bucket);
    const buckets = resources.buckets.filter((b) => b.name === bucket);
    const closed = now >= end;
    let action = "investigate";
    if (!closed) {
      try {
        if (inspectWeek(resources, table))
          action = now < Math.max(start, opened) ? "scheduled" : "configured";
      } catch {
        /* Flag the affected week while preserving other deadlines. */
      }
    } else if (
      buckets.length === 1 &&
      catalogs.length <= 1 &&
      !resources.sinks.some((s) => !s.config?.bucket) &&
      !resources.catalogs.some((c) => !c.bucket)
    ) {
      const attached = catalogs.length === 1;
      if (sinks.length || pipelines.length || streams.length) {
        if (attached) action = "seal";
      } else action = attached ? "verify-drain-and-age" : "verify-cleanup";
    }
    weeks.push({
      table,
      close: iso(end),
      plannedCleanup: iso(cleanupSlot(table)),
      earliestCleanup: iso(cleanupStart(table, end)),
      deadline: iso(deadline),
      deadlineReached: now >= deadline,
      timingRisk: timingRisk(end, deadline),
      action,
      writers: {
        sinks: sinks.length,
        pipelines: pipelines.length,
        streams: streams.length,
      },
    });
  }
  return { checked: iso(now), through: iso(until), weeks };
}
// These times are planning floors. Even positive slack needs actual
// receipt age, file counts, bounded timings and a fresh authority check.
export function reviewMaintenanceWindows(report, account, profile, read) {
  const visibility = reviewTokenExposure(
    account,
    report.weeks.map((w) => w.table),
    read,
    profile,
  );
  return report.weeks.map(({ table, plannedCleanup, earliestCleanup, deadline, timingRisk }, i) => {
    const { visibleWriters, lastWriterExpiry } = visibility[i];
    const latestStartExclusive = Date.parse(deadline) - timingRisk.requiredMs;
    const slot = Date.parse(plannedCleanup);
    const checked = Date.parse(report.checked);
    const ageReady = Date.parse(earliestCleanup);
    if (![slot, ageReady, checked].every(Number.isFinite)) throw Error("Missing calendar times");
    const conflict =
      visibleWriters > 0 &&
      (lastWriterExpiry === null ||
        Date.parse(lastWriterExpiry) >= latestStartExclusive);
    const writerUntil = visibleWriters ? Date.parse(lastWriterExpiry) : 0;
    const earliestStart = Math.max(slot, ageReady, checked, writerUntil);
    return {
      table,
      visibleWriters,
      slotConflict: visibleWriters > 0 && (!Number.isFinite(writerUntil) || writerUntil > slot),
      remainingSlackMs: Number.isFinite(earliestStart) ? latestStartExclusive - earliestStart : null,
      lastWriterExpiry,
      latestStartExclusive: iso(latestStartExclusive),
      credentialConflict: conflict,
      lateReceiptRisk: timingRisk.lastMillisecondSlackMs <= 0,
    };
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [start, until] = process.argv.slice(2).map((v) => Date.parse(v));
  const resources = readCloudflare();
  const report = calendar(resources, start, until, Date.now(), process.argv[4]);
  if (process.env.TPR_POLICY_PROFILE) {
    report.maintenance = reviewMaintenanceWindows(
      report,
      resources.account,
      process.env.TPR_POLICY_PROFILE,
    );
    if (
      report.maintenance.some((w) => w.slotConflict || w.credentialConflict || w.lateReceiptRisk || w.remainingSlackMs <= 0)
    )
      process.exitCode = 1;
  }
  console.log(JSON.stringify(report, null, 2));
  if (
    report.weeks.some(
      (w) =>
        w.action === "investigate" || w.action === "seal" || w.deadlineReached,
    )
  )
    process.exitCode = 1;
}
