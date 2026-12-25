import { queueWeeklyCleanup } from "../retention/weekly.mjs";
import { dailyDelivery } from "../ingest/delivery.mjs";
import { projected } from "../contracts/budget.mjs";
import {
  archiveBoundaries,
  closeElapsedDeliveries,
} from "../retention/interval.mjs";
import { deliveryBreakdown } from "./delivery.mjs";
import { associations } from "../ingest/association.mjs";
import { updateGrowthDay, publishGrowth } from "./growth.mjs";
import { incompleteDelivery, reconcileReceipts } from "../ingest/receipts.mjs";
import { query, bands, collectionEnd, pairingMargin, pairingStart } from "./basin.mjs";
import { summarize } from "./analysis.mjs";
const day = 86400000;
// Overwrite complete UTC days, allowing a 48-hour correction window.
// Scheduled retries share a per-UTC-day checkpoint. An explicit operator
// refresh still recomputes both dates when correcting late evidence.
export async function scheduledDaily(env, now = Date.now()) {
  // An incomplete edge day must not suppress the next full day's rollup.
  const work = await Promise.allSettled([
    archiveBoundaries(env, now),
    closeElapsedDeliveries(env, now),
    queueWeeklyCleanup(env, now),
    // Closing already-written tables and preserving boundary counters must
    // continue when SQL or discretionary work is paused.
    ...((projected(env) ?? 0) < 400 && env.QUERY === "1"
      ? [rollup(env, now)]
      : []),
  ]);
  for (const result of work)
    if (result.status === "rejected") throw result.reason;
}
async function rollup(env, now) {
  if (Math.floor(now / day) * day - day > collectionEnd(env)) return;
  const key = "ingest/rollup/" + new Date(now).toISOString().slice(0, 10);
  const checkpoint = (await (await env.STATE.get(key))?.json()) ?? {};
  if (checkpoint.complete) return;
  const save = () => env.STATE.put(key, JSON.stringify(checkpoint));
  if (!(await refreshDaily(env, now, { checkpoint, save }))) return;
  checkpoint.complete = true;
  await save();
}

export async function refreshDaily(env, now = Date.now(), job) {
  const until = collectionEnd(env);
  // The collection window applies even when growth reporting is disabled.
  const start = Number(env.COLLECT_FROM ?? 0);
  if (!Number.isSafeInteger(start) || start < 0) throw Error("collection start");
  const firstDay = Math.max(start, Number(env.GROWTH_START || 0));
  let retry = false;
  const growth = env.GROWTH === "1";
  const midnight = Math.floor(now / day) * day;
  for (const to of [midnight - day, midnight]) {
    // An early hold can split a day. Never label a partial date complete.
    if (to > until) continue;
    const from = to - day;
    if (from < firstDay) continue;
    const date = new Date(from).toISOString().slice(0, 10);
    if (job?.checkpoint[date]) continue;
    // Match the previous day's look-ahead even when growth is off. A retry
    // after midnight belongs to the first receipt, and a finish can belong
    // to yesterday's start. Never reach into a pre-collection catalog.
    const { rows, bytes } = await query(
      env,
      pairingStart(env, from, now),
      Math.min(now, to + pairingMargin, until),
    );
    const groups = [];
    const playback = [];
    for (const release of new Set(rows.map((r) => r.release))) {
      const { results, cached, indicators, health, listening } = summarize(
        rows,
        now,
        from,
        to,
        false,
        release,
      );
      if (health.pending) throw Error("unsettled");
      if (listening.windows || listening.hidden)
        playback.push({ release, ...listening });
      for (const { name, good, bad, excluded, unknown, n } of indicators) {
        if (!n && !excluded) continue;
        const histogram = bands.map(() => 0);
        const isCached = name === "narration.cached";
        for (const r of isCached ? cached : results)
          if (
            (isCached || r.name === name) &&
            r.duration_ms != null &&
            r.grade !== "excluded"
          )
            histogram[bands.findLastIndex((ms) => ms <= r.duration_ms)]++;
        groups.push({
          release,
          name,
          n,
          good,
          bad,
          excluded,
          unknown,
          histogram,
        });
      }
    }
    // An unavailable destination can reject a batch before a receipt exists.
    // Preserve that signal after the short-lived refusal counters expire.
    const [partial, invalid, throttled, unavailable] = await Promise.all(
      [202, 400, 429, 503].map(async (code) => {
        const counter = await env.STATE.get("refused/" + date + "/" + code);
        if (!counter) return 0;
        const count = Number(await counter.text());
        if (!Number.isSafeInteger(count) || count < 1 || count > 1000)
          throw Error("invalid refusal counter");
        return count;
      }),
    );
    const journal =
      env.DELIVERY_JOURNAL === "1"
        ? await dailyDelivery(env, from, rows)
        : undefined;
    const journalGap =
      journal?.some((r) => !["quiet", "matched"].includes(r.status)) ?? false;
    const refused = partial + throttled + unavailable > 0;
    const intakeLoss = refused || journalGap;
    const counters =
      env.RECEIPTS === "1"
        ? await reconcileReceipts(env.STATE, date, rows)
        : undefined;
    const receipts = counters?.map(({ builds, ...summary }) => summary);
    let association;
    if (growth) {
      const mapped = await associations(env.STATE, from, rows);
      association = await updateGrowthDay(
        env,
        date,
        rows,
        mapped,
        now,
        !intakeLoss && !incompleteDelivery(receipts, true),
      );
    }
    const delivery = receipts
      ? {
          version: 1,
          requests: { partial, invalid, throttled, unavailable },
          journal,
          releases: deliveryBreakdown(rows, from, to, counters),
          association,
        }
      : undefined;
    await env.STATE.put(
      "daily/v1/" + date,
      JSON.stringify({
        date,
        version: 1,
        updated: now,
        corrected: to < midnight,
        // The latest successful pass includes pairing context and any split
        // scans. Missing provider metrics cannot establish a zero-byte scan.
        scanBytes: Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null,
        bands,
        groups,
        playback,
        intakeLoss,
        receipts,
        delivery,
      }),
    );
    // Late rows and bindings can still arrive before the second cron.
    // Permanent intake loss cannot be repaired by another SQL scan.
    if (
      job &&
      !refused &&
      (journalGap ||
        (receipts && incompleteDelivery(receipts, true)) ||
        association?.complete === false)
    ) {
      retry = true;
    } else if (job) {
      job.checkpoint[date] = true;
      await job.save();
    }
  }
  if (growth && midnight - day <= until && midnight - day >= firstDay) {
    const corrected = midnight - 2 * day >= firstDay;
    await publishGrowth(env, now, corrected);
  }
  return !retry;
}
