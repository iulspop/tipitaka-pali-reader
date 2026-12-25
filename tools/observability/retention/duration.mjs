const day = 86400000;
export const tick = 300000;
const count = (n) => Number.isSafeInteger(n) && n >= 0;

// A shorter schedule still has to outlive an interrupted delete claim.
// Only the five-minute cadence is used for actual handoff decisions.
export function cleanupDuration(pages, timings, cadence = tick) {
  if (!count(pages) || pages < 1 || ![60000, tick].includes(cadence))
    throw Error("Invalid sweep plan");
  const { drainMs, detachMs, sweepMs, retryMs, verifyMs } = timings;
  if (
    ![drainMs, detachMs, sweepMs, retryMs, verifyMs].every(
      (n) => count(n) && n > 0,
    )
  )
    throw Error("Missing timing evidence");
  // Allow a full scheduling interval before each pass and at least one retry.
  const requiredMs =
    drainMs +
    detachMs +
    (pages + 1) * (cadence + sweepMs) +
    (cadence < tick ? 240000 : 0) +
    retryMs +
    verifyMs;
  if (!Number.isSafeInteger(requiredMs)) throw Error("Invalid duration");
  return requiredMs;
}

// The scheduled Worker expires 24 hours after assembly. Spare retention
// time cannot extend that authority. Drain and detach precede assembly.
export function fitsSweepWindow(requiredMs, timings) {
  return requiredMs - timings.drainMs - timings.detachMs < day;
}
