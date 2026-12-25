import { minimumRawDays } from "../ingest/rotation.mjs";
// Validate future collection only. Sealed catalogs still require actual
// inventory and drain evidence before a maintenance grant can be used.
import { planningBounds } from "./timing-bounds.mjs";
import { cleanupSlot, receiptSlice, tableRange } from "../ingest/rotation.mjs";
import { cleanupDuration, fitsSweepWindow } from "./window.mjs";

function estimate(name, estimates) {
  const plan = estimates?.[name];
  if (
    !Number.isSafeInteger(plan?.maxObjects) ||
    plan.maxObjects < 1 ||
    !plan.timings
  )
    throw Error(
      "Missing cleanup bounds for " +
        name +
        ". Supply retentionBounds or stop collection before this table.",
    );
  const pages = Math.ceil(plan.maxObjects / 499);
  const timings = planningBounds(plan.timings);
  const requiredMs = cleanupDuration(pages, timings);
  if (!fitsSweepWindow(requiredMs, timings))
    throw Error(
      "Insufficient cleanup time within the 24-hour sweep window for " + name,
    );
  const { deadline } = tableRange(name);
  // Stopping intake earlier cannot move the weekly queue forward.
  const scheduledSlackMs = deadline - cleanupSlot(name) - requiredMs;
  if (scheduledSlackMs <= 0)
    throw Error("Insufficient cleanup time after the weekly slot for " + name);
  // Exclusive stop. Even a receipt at stop - 1 must have positive slack.
  const latestStop = deadline - minimumRawDays * 86400000 - requiredMs;
  return { pages, timings, requiredMs, scheduledSlackMs, latestStop };
}

// Show every unsafe destination during inspection, even if the first one
// prevents assembly. The one-page comparison is never used as authorization.
export function reviewAdmission(intake, estimates, now = Date.now()) {
  const stop = Number(intake.COLLECT_UNTIL);
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(stop) ||
    stop <= 0 ||
    stop - now > 42 * 86400000
  )
    throw Error("Invalid retention planning horizon");
  const destinations = [];
  let limit = stop;
  for (let at = now; at < stop;) {
    const { name, end } = receiptSlice(intake, at);
    const until = Math.min(stop, end);
    let cutoff = at;
    try {
      const { pages, timings, requiredMs, scheduledSlackMs, latestStop } = estimate(
        name,
        estimates,
      );
      cutoff = Math.max(at, latestStop);
      if (until > cutoff)
        throw Error(
          "Insufficient cleanup time for " +
            name +
            ". Set stopCollectionAt no later than " +
            new Date(cutoff).toISOString(),
        );
      destinations.push({
        table: name,
        status: "within-bounds",
        pages,
        timings,
        requiredMs,
        stop: until,
        receiptSlackMs: latestStop - until + 1,
        slackMs: Math.min(scheduledSlackMs, latestStop - until + 1),
      });
    } catch (error) {
      limit = Math.min(limit, cutoff);
      destinations.push({
        table: name,
        status: "blocked",
        reason: error.message,
        stopCollectionAt: new Date(cutoff).toISOString(),
      });
    }
    at = until;
  }
  return {
    status:
      stop <= now ? "stopped" : limit < stop ? "blocked" : "within-bounds",
    stopCollectionAt: new Date(limit).toISOString(),
    destinations,
  };
}

export function checkAdmission(intake, estimates, now = Date.now()) {
  const { destinations } = reviewAdmission(intake, estimates, now);
  const blocked = destinations.find((row) => row.status === "blocked");
  if (blocked) throw Error(blocked.reason);
  return destinations;
}
