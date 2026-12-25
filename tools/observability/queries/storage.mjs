import { minimumRawDays } from "../ingest/rotation.mjs";
import { queuedAt } from "../retention/weekly.mjs";
import { cleanupSlot, cleanupStart, receiptSlice, tableRange } from "../ingest/rotation.mjs";
import { cleanupDuration } from "../retention/duration.mjs";
import {
  planningBounds,
  measuredIntervals,
} from "../retention/timing-bounds.mjs";
const day = 86400000;
const minimumCleanupMs = cleanupDuration(1, planningBounds(measuredIntervals));
async function reviewStatus(env, table) {
  try {
    if (!env.RETIREMENT_REVIEW) return "unavailable";
    const response = await env.RETIREMENT_REVIEW.fetch(
      new Request("https://retirement.internal/review/" + table, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      }),
    );
    if (!response.ok) return "unknown";
    const value = await response.json();
    if (
      value.stage !== env.STAGE ||
      value.table !== table ||
      ![
        "unconfirmed",
        "reviewed",
        "late",
        "unknown",
        "claimed",
        "detached",
        "sweeping",
        "interrupted",
        "awaiting-review",
      ].includes(value.review)
    )
      return "unknown";
    return value.review;
  } catch {
    return "unknown";
  }
}
// Derive the schedule from the authorized interval. The dashboard's readable
// tables shrink after 30 days, before the corresponding physical deadlines.
export async function storageSchedule(env, now) {
  const first = Number(env.COLLECT_FROM),
    end = Number(env.STREAM_UNTIL);
  const stop = Number(env.COLLECT_UNTIL ?? end);
  if (
    env.CATALOG_LAYOUT !== "weekly" ||
    !["production", "staging"].includes(env.STAGE) ||
    ![first, end, stop, now].every(Number.isSafeInteger) ||
    first <= 0 ||
    first >= end ||
    end - first > 42 * day ||
    stop > end ||
    stop <= 0
  )
    return null;
  const rows = [];
  for (let at = first; at < end;) {
    const { name, end: close } = receiptSlice(env, at);
    if (close > end) return null;
    const { deadline } = tableRange(name);
    const until = Math.min(stop, close);
    const review = now >= close ? await reviewStatus(env, name) : "unconfirmed";
    const plannedCleanup = cleanupSlot(name);
    const earliestCleanup = cleanupStart(name, until);
    rows.push({
      from: at,
      close,
      plannedCleanup,
      earliestCleanup,
      remainingMs: Math.max(0, deadline - Math.max(now, earliestCleanup)),
      queued:
        now < plannedCleanup
          ? null
          : await queuedAt(env.STATE, name, now).catch(() => null),
      deadline,
      phase:
        now >= close
          ? "closed"
          : until <= at || now >= until
            ? "held"
            : now < at
              ? "upcoming"
              : "current",
      review,
      overdue: now >= deadline && !["reviewed", "late"].includes(review),
      // A planned stop is exclusive. Never present this lower bound as a
      // measured duration or grant permission to change a catalog.
      minimumWindowMs: until > at ? deadline - (until - 1 + minimumRawDays * day) : null,
    });
    at = close;
  }
  return { checked: now, minimumCleanupMs, rows };
}
