export const observationIntervalMs=300000; // Sink rolling policy, never a delivery timeout.

// Two-bucket rehearsal. The independent confirmation wait was added later.
// Retain the original observations separately from the scheduling allowance.
const stamp = (time) => Date.parse("2026-12-22T" + time + "Z");
const start = stamp("22:53:15.513"); // ledger newest + 49-day fixture shift
const sealed = stamp("22:55:41.471");
const firstDetached = stamp("22:55:53.978");
const replyLost = stamp("22:55:57.218");
const firstVerified = stamp("22:56:00.218");
const secondDetached = stamp("22:56:03.745");
const secondVerified = stamp("22:56:08.425");
const finalAbsence = stamp("22:56:52.714");
export const measuredIntervals = Object.freeze({
  drainMs: sealed - start,
  detachMs: Math.max(firstDetached - sealed, secondDetached - firstVerified),
  sweepMs: Math.max(replyLost - firstDetached, secondVerified - secondDetached),
  retryMs: firstVerified - replyLost,
  verifyMs: finalAbsence - secondVerified,
});

export function planningBounds(estimates) {
  const result = {};
  for (const [phase, measured] of Object.entries(measuredIntervals)) {
    const supplied = estimates?.[phase];
    if (!Number.isSafeInteger(supplied) || supplied <= 0)
      throw Error("Missing timing evidence for " + phase);
    const minimum =
      measured + (phase === "drainMs" ? observationIntervalMs : 0);
    result[phase] = Math.max(supplied, minimum);
  }
  return result;
}
