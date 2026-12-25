import { afterConflict, writeAttempts } from "./contention.mjs";
// Private counters only. The ingest/ lifecycle rule deletes these after seven days.
const producers = ["reader", "audio", "feedback"];
const day = 86400000;
const dateOf = (at) => new Date(at).toISOString().slice(0, 10);
const key = (date, producer) => "ingest/receipts/" + date + "/" + producer;
const limit = 3000;

export const releaseLabel = (value) =>
  typeof value === "string" && /^[a-f0-9]{16}$/.test(value) ? value : "unknown";

// Fold normalized releases into the same atomic write as the producer counts.
// A mixed-version day must never assign pre-upgrade events to a guessed build.
function addReleases(counts, batch, submitted, sent, accepted) {
  if (
    !batch ||
    (counts.batches && !counts.builds) ||
    batch.original.length !== submitted ||
    batch.forwarded.length !== sent ||
    (accepted !== 0 && accepted !== sent)
  ) {
    delete counts.builds;
    return;
  }
  const builds = (counts.builds ??= {});
  for (const row of batch.original) {
    const id = releaseLabel(row.release);
    const group = (builds[id] ??= { submitted: 0, sent: 0, accepted: 0 });
    group.submitted++;
  }
  if (Object.keys(builds).length > 257) {
    delete counts.builds;
    return;
  }
  for (const row of batch.forwarded) {
    const group = builds[releaseLabel(row.release)];
    group.sent++;
    if (accepted) group.accepted++;
  }
}

export async function receipt(
  state,
  producer,
  at,
  submitted,
  sent,
  accepted,
  batch,
) {
  if (!producers.includes(producer)) throw Error("unknown producer");
  const path = key(dateOf(at), producer);
  for (let i = 0; i < writeAttempts; i++) {
    if (i) await afterConflict(i - 1);
    const prior = await state.get(path);
    const counts = prior
      ? await prior.json()
      : {
          submitted: 0,
          sent: 0,
          accepted: 0,
          batches: 0,
          last: 0,
        };
    if (counts.batches >= limit) return;
    addReleases(counts, batch, submitted, sent, accepted);
    counts.batches++;
    counts.submitted += submitted;
    counts.sent += sent;
    counts.accepted += accepted;
    counts.last = Math.max(counts.last, Math.floor(at / 60000) * 60000);
    if (
      await state.put(path, JSON.stringify(counts), {
        onlyIf: prior ? { etagMatches: prior.etag } : { etagDoesNotMatch: "*" },
      })
    )
      return;
  }
  throw Error("receipt contention");
}

async function totals(state, date) {
  return Promise.all(
    producers.map(async (producer) => {
      const entry = await state.get(key(date, producer));
      return { producer, ...(entry ? await entry.json() : {}) };
    }),
  );
}

// Preserve only producer counts from a partial UTC day. They cannot be
// treated as a complete day for growth, SLOs or release comparisons.
export async function boundaryCounts(state, date) {
  const result = {};
  const notForwarded = {};
  for (const producer of producers) {
    const entry = await state.get(key(date, producer));
    if (!entry) {
      result[producer] = 0;
      continue;
    }
    const row = await entry.json();
    if (
      !Number.isSafeInteger(row.batches) ||
      row.batches < 1 ||
      row.batches >= limit ||
      !Number.isSafeInteger(row.accepted) ||
      row.accepted < 0 ||
      !Number.isSafeInteger(row.submitted) ||
      row.submitted < row.sent ||
      row.submitted < row.batches ||
      row.submitted > 20 * row.batches ||
      row.sent !== row.accepted
    )
      throw Error("Incomplete boundary counters");
    // Intake can decline an event before deliver() is called. Preserve the
    // loss, but never expect that event in physical storage. An unconfirmed
    // send above still blocks the entire archive.
    if (row.submitted > row.sent)
      notForwarded[producer] = row.submitted - row.sent;
    result[producer] = row.accepted;
  }
  return { counts: result, notForwarded };
}

export async function reconcileReceipts(state, date, rows) {
  const counts = await totals(state, date);
  return counts.map((entry) => {
    const events = rows.filter(
      (r) =>
        r.producer === entry.producer &&
        r.origin !== "synthetic" &&
        dateOf(r.received_at_ms) === date,
    );
    const unique = new Set(events.map((r) => r.event_id)).size;
    const visible = events.length;
    let builds = entry.batches < limit ? entry.builds : undefined;
    if (builds) {
      const keys = Object.keys(builds);
      const metrics = ["submitted", "sent", "accepted"];
      if (
        keys.length > 257 ||
        keys.some(
          (id) =>
            releaseLabel(id) !== id ||
            metrics.some(
              (m) =>
                !Number.isSafeInteger(builds[id]?.[m]) || builds[id][m] < 0,
            ) ||
            builds[id].accepted > builds[id].sent ||
            builds[id].sent > builds[id].submitted,
        )
      )
        throw Error("Invalid release counters");
      // During a rollback an older writer can advance the producer totals
      // without advancing this optional breakdown.
      if (
        metrics.some(
          (m) => keys.reduce((n, k) => n + builds[k][m], 0) !== entry[m],
        )
      )
        builds = undefined;
    }
    let drift = false;
    if (builds) {
      const visibleByBuild = new Map();
      for (const row of events) {
        const id = releaseLabel(row.release);
        visibleByBuild.set(id, (visibleByBuild.get(id) ?? 0) + 1);
      }
      for (const [id, counts] of Object.entries(builds)) {
        if (counts.accepted !== (visibleByBuild.get(id) ?? 0)) drift = true;
        visibleByBuild.delete(id);
      }
      if (visibleByBuild.size) drift = true;
    }
    const status =
      entry.batches >= limit
        ? "capped"
        : entry.batches === undefined
          ? visible
            ? "untracked"
            : "quiet"
          : drift ||
              entry.accepted !== visible ||
              entry.submitted !== entry.sent ||
              entry.sent !== entry.accepted
            ? "mismatch"
            : "matched";
    // Long-lived daily totals omit timestamps and identifiers.
    return {
      producer: entry.producer,
      submitted: entry.submitted ?? null,
      sent: entry.sent ?? null,
      accepted: entry.accepted ?? null,
      visible,
      unique,
      status,
      ...(builds ? { builds } : {}),
    };
  });
}

export function incompleteDelivery(rows, required = false) {
  if (rows === undefined) return required;
  return (
    !Array.isArray(rows) ||
    rows.length !== producers.length ||
    producers.some(
      (producer) =>
        !rows.some(
          (r) =>
            r?.producer === producer && ["matched", "quiet"].includes(r.status),
        ),
    )
  );
}

// A provisional day can participate until the scheduled second pass and
// its retry have had time to finish. An old uncorrected day is a gap.
export function correctionStatus(report, now) {
  const earliest = Date.parse(report.date + "T00:00:00Z") + 2 * day;
  if (
    report.corrected === true &&
    Number.isSafeInteger(report.updated) &&
    report.updated >= earliest &&
    report.updated <= now
  )
    return "corrected";
  return now >= earliest + 165 * 60000 ? "incomplete" : "provisional";
}

// Check only complete UTC days intersecting [from, to). Today's counters
// are checked separately. Reuse yesterday's read from receiptStatus.
export async function incompleteDays(state, from, to, now, status) {
  const end = Math.min(to, Math.floor(now / day) * day);
  const dates = [],
    missing = [];
  for (let at = Math.floor(from / day) * day; at < end; at += day)
    dates.push(dateOf(at));
  async function incomplete(date) {
    if (date === status.date)
      return status.previousLoss || incompleteDelivery(status.previous, true);
    const report = await (await state.get("daily/v1/" + date))?.json();
    return (
      report?.date !== date ||
      report.version !== 1 ||
      correctionStatus(report, now) === "incomplete" ||
      report.intakeLoss ||
      incompleteDelivery(report.receipts, true)
    );
  }
  for (let i = 0; i < dates.length; i += 5) {
    const batch = dates.slice(i, i + 5);
    const flags = await Promise.all(batch.map(incomplete));
    missing.push(...batch.filter((_, j) => flags[j]));
  }
  return missing;
}

export async function receiptStatus(
  state,
  now,
  firstDay = 0,
  includeToday = false,
) {
  const date = dateOf(now - day);
  const [live, prior] = await Promise.all([
    totals(state, dateOf(now)),
    state.get("daily/v1/" + date),
  ]);
  const report = await prior?.json();
  const previous =
    report?.date === date && report.version === 1 ? report.receipts : undefined;
  const last = Math.max(...live.map((row) => row.last ?? 0));
  // Daily processing skips the partial rollout day. The first complete
  // UTC day is eligible for publication at 01:30 the following morning.
  const midnight = Math.floor(now / day) * day;
  const firstReport =
    Number.isSafeInteger(firstDay) && firstDay > 0 && firstDay % day === 0
      ? firstDay + day + 90 * 60000
      : 0;
  const warming = firstReport > now && !previous;
  const retryPending =
    !previous &&
    !warming &&
    now >= midnight + 2 * 3600000 &&
    now < midnight + 165 * 60000;
  const overdue = !previous && !warming && now >= midnight + 165 * 60000;
  // The initial report and the second pass cover different UTC days.
  // A successful initial report cannot stand in for yesterday's correction.
  let correctionGap;
  const correctionDay = midnight - 2 * day;
  if (
    firstReport &&
    correctionDay >= firstDay &&
    now >= midnight + 165 * 60000
  ) {
    const expected = dateOf(correctionDay);
    const priorDay = await (await state.get("daily/v1/" + expected))?.json();
    if (
      priorDay?.date !== expected ||
      priorDay.version !== 1 ||
      correctionStatus(priorDay, now) !== "corrected" ||
      priorDay.intakeLoss !== false ||
      incompleteDelivery(priorDay.receipts, true)
    )
      correctionGap = expected;
  }
  const previousLoss = report?.intakeLoss === true;
  const liveGap = live.some(
    (r) => r.batches >= limit || r.submitted !== r.sent || r.sent !== r.accepted,
  );
  const incomplete =
    !!correctionGap ||
    (firstReport > 0 && !previous) ||
    warming ||
    retryPending ||
    overdue ||
    previousLoss ||
    liveGap ||
    incompleteDelivery(previous);
  const today = includeToday
    ? live.map(({ producer, submitted, sent, accepted, batches }) => ({
        producer,
        batches: batches ?? null,
        submitted: submitted ?? null,
        sent: sent ?? null,
        accepted: accepted ?? null,
        capped: batches >= limit,
      }))
    : undefined;
  return {
    last,
    date,
    previous,
    previousLoss,
    liveGap,
    correctionGap,
    ...(includeToday && previous && report.delivery?.version === 1
      ? {
          delivery: report.delivery,
          updated: report.updated,
          correction: correctionStatus(report, now),
          scanBytes: Number.isSafeInteger(report.scanBytes) && report.scanBytes >= 0
            ? report.scanBytes : null,
        }
      : {}),
    overdue,
    incomplete,
    firstReport: warming ? firstReport : undefined,
    retryPending,
    today,
  };
}
