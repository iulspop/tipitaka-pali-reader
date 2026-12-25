// Compose with an existing private deployment. No credential values or account
// identifiers belong in this file. Preflight each weekly destination first.
import {
  week,
  weeklyBucket,
  receiptSlice,
  tableRange,
  sundayStart,
} from "../ingest/rotation.mjs";
import { reviewCost } from "./cost-review.mjs";
import { journalCost } from "./journal-cost.mjs";
import { deployments } from "../contracts/deployments.mjs";
export const probeMinutes = [1, 11, 21, 31, 41, 51];
export function production({
  tables,
  sundays = [],
  sundayFrom,
  retained = [],
  expiresOn,
  through,
  stopCollectionAt,
  start,
  history,
  projectedCents,
  journalForecast,
  billingReview,
  now = Date.now(),
}) {
  if (
    !Array.isArray(tables) ||
    tables.length < (through === undefined ? 2 : 1) ||
    tables.length > 6 ||
    new Set(tables.map((t) => t.stream)).size !== tables.length ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(projectedCents) ||
    projectedCents < 0
  )
    throw Error("Invalid rollout window or budget");
  const split = { SUNDAY_FROM: sundayFrom };
  const active = receiptSlice(split, now).name;
  for (const [i, t] of tables.entries()) {
    if (
      t.table !== (i === 0 ? active : week(now + i * 604800000)) ||
      t.bucket !== weeklyBucket("production", t.table) ||
      !t.stream ||
      !t.pipeline ||
      !t.sink ||
      !t.catalog
    )
      throw Error("Incomplete weekly pipeline");
  }
  const extra = tables
    .filter((t) => !t.table.endsWith("_sun"))
    .map((t) => tableRange(t.table).end - 1)
    .filter((at) => at >= sundayStart(sundayFrom))
    .map((at) => receiptSlice(split, at).name);
  if (
    !Array.isArray(sundays) ||
    sundays.length !== extra.length ||
    sundays.some(
      (t, i) =>
        t.table !== extra[i] ||
        t.bucket !== weeklyBucket("production", t.table) ||
        !t.stream ||
        !t.pipeline ||
        !t.sink ||
        !t.catalog,
    )
  )
    throw Error("Missing Sunday destination");
  const destinations = [...tables, ...sundays];
  if (new Set(destinations.map((t) => t.stream)).size !== destinations.length)
    throw Error("Duplicate destination stream");
  // Keep old weeks queryable after rotating write bindings. Only
  // accept weeks overlapping the maximum 30-day investigation window.
  const readable = new Set();
  for (let at = now - 30 * 86400000; at < tableRange(active).start;) {
    const slice = receiptSlice(split, at);
    readable.add(slice.name);
    at = slice.end;
  }
  if (
    !Array.isArray(retained) ||
    retained.some((name) => !readable.has(name)) ||
    new Set(retained).size !== retained.length
  )
    throw Error("Invalid retained weeks");
  const builds = deployments({ READER_DEPLOYMENTS: history });
  if (!builds.length || builds.at(-1).at > now)
    throw Error("Missing confirmed release");
  const day = 86400000;
  const coverageEnd =
    (Math.floor((now + 3 * day) / (7 * day)) * 7 - 3 + tables.length * 7) * day;
  if (
    through !== undefined &&
    (typeof through !== "string" || Date.parse(through) !== coverageEnd)
  )
    throw Error("Invalid rollout cutoff");
  const expiry = Date.parse(expiresOn);
  if (expiresOn !== undefined && (!Number.isFinite(expiry) || expiry <= now))
    throw Error("Invalid credential expiry");
  // Subsequent bindings or still-valid credentials cannot extend approval.
  // A retention hold can shorten intake without pretending the private
  // streams or dashboard credentials have expired. Never extend either.
  const authorizedEnd = Math.min(coverageEnd, expiry || coverageEnd);
  const stop =
    stopCollectionAt === undefined
      ? authorizedEnd
      : Date.parse(stopCollectionAt);
  if (
    !Number.isSafeInteger(stop) ||
    stop <= 0 ||
    stop > authorizedEnd ||
    (stopCollectionAt !== undefined &&
      (typeof stopCollectionAt !== "string" || !stopCollectionAt.endsWith("Z")))
  )
    throw Error("Invalid collection stop");
  if (journalForecast !== undefined && stop > now)
    projectedCents = journalCost({
      projectedCents,
      journalForecast,
      sundayFrom,
    }).forecast.projectedCents;
  // The operator estimate already includes attributable usage. Never add the
  // same spend twice or carry a previous cycle's charges into this cycle.
  let billing;
  if (billingReview !== undefined) {
    try {
      billing = reviewCost(billingReview, now);
    } catch (error) {
      if (stop > now) throw error;
    }
    if (billing && now < billing.to) {
      const floor = Math.ceil(Math.max(billing.actualMicros, billing.forecastMicros) / 10000);
      if (projectedCents < floor && stop > now)
        throw Error("Budget estimate below reviewed spend or forecast");
      // Even on an emergency stop, keep SQL and agent limits in force.
      projectedCents = Math.max(projectedCents, floor);
    }
  }
  // Emergency stops must still be buildable at every budget level.
  if (projectedCents >= 350 && stop > now)
    throw Error("Invalid rollout window or budget");
  const cutoff = String(stop);
  const common = {
    STAGE: "production",
    ...(sundayFrom === undefined ? {} : split),
    PROJECTED_CENTS: String(projectedCents),
    GEOGRAPHY: "1",
    PROBES: "1",
    RECEIPTS: "1",
    DELIVERY_JOURNAL: "1",
    GROWTH: "1",
    READER_DEPLOYMENTS: JSON.stringify(builds),
  };
  return {
    intake: {
      ...common,
      COLLECT_UNTIL: cutoff,
      COLLECT: "1",
      RELEASE_EVENTS: "1",
      RELEASE: builds.at(-1).build,
      TABLE: tables[0].table,
      ...(tables[1] ? { NEXT_TABLE: tables[1].table } : {}),
    },
    pipelines: destinations.map((t, i) => ({
      binding:
        i > 1 || (i > 0 && t.table.endsWith("_sun"))
          ? "STREAM_" + t.table.slice(7)
          : i
            ? "NEXT_STREAM"
            : "STREAM",
      stream: t.stream,
    })),
    reader: {
      COLLECT_UNTIL: cutoff,
      PROJECTED_CENTS: common.PROJECTED_CENTS,
      GEOGRAPHY: "1",
      COLLECT: "1",
      GROWTH: "1",
    },
    admin: {
      ...common,
      ...(billing ? { BILLING_REVIEW: JSON.stringify(billing) } : {}),
      ...(journalForecast && stop > now
        ? Object.fromEntries(["reader","audio","feedback"].map(source =>
            ["BATCH_FORECAST_" + source.toUpperCase(), String(journalForecast.dailyBatches[source])]))
        : {}),
      QUERY: "1",
      DAILY: "1",
      AGENTS: "0",
      MANAGE_FEEDBACK: "1",
      CATALOG_LAYOUT: "weekly",
      TABLES: [...retained, ...destinations.map((t) => t.table)].join(","),
      MAX_TABLE_BYTES: "10000000",
      STREAM_UNTIL: String(coverageEnd),
      COLLECT_UNTIL: cutoff,
      ...(expiresOn === undefined ? {} : { SINK_EXPIRES: String(expiry) }),
      COLLECT_FROM: String(start),
      GROWTH_START: String(Math.ceil(start / 86400000) * 86400000),
    },
    // Leave a minute for scheduler jitter before the ten-minute visibility deadline.
    intakeSchedules: [probeMinutes.join(",") + " * * * *"],
    adminSchedules: ["*/10 * * * *", "30 1 * * *", "15 2 * * *"],
  };
}

// Run this on the prepared artifact immediately before publishing a reader.
// Follow up with production() using the confirmed deployment history.
export async function prepareReaderRelease(options, directory) {
  const { verifyReader } = await import("../fixtures/reader-release.mjs");
  const digest = await verifyReader(directory, {
    production: true,
    checkReportingControls: true,
  });
  const now = options.now ?? Date.now();
  const config = production({ ...options, now });
  config.intake.READER_CANDIDATE = digest;
  config.intake.READER_CANDIDATE_UNTIL = String(now + 900000);
  return config;
}
