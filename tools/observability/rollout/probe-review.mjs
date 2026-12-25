// Read the two existing private ledgers. No SQL, writes or probe identifiers in output.
import { pathToFileURL } from "node:url";
import { readState } from "./boundary.mjs";
const tick = 600000,
  span = 7 * 86400000;
const count = (n) => Number.isSafeInteger(n) && n >= 0;
export function reviewProbes(read, now = Date.now()) {
  const h = read("health"),
    log = read("probe-attempts");
  if (
    !count(h?.checked) ||
    h.checked > now ||
    now - h.checked >= 2 * tick ||
    !count(h.started) ||
    !h.started ||
    h.started > h.checked ||
    !Array.isArray(h.samples) ||
    !Array.isArray(log)
  )
    throw Error("Stale or missing probe evidence");
  const attempts = new Map(),
    delays = new Map();
  for (const { at, id } of log) {
    if (!count(at) || typeof id !== "string" || !id || attempts.has(id))
      throw Error("Invalid attempt ledger");
    if (at <= h.checked && at >= h.checked - span) attempts.set(id, at);
  }
  let latest = 0;
  for (const { at, id, delay } of h.samples) {
    if (
      attempts.get(id) !== at ||
      !count(at) ||
      !count(delay) ||
      delay > h.checked - at ||
      delays.has(id)
    )
      throw Error("Unmatched probe sample or ledger rollover");
    latest = Math.max(latest, at);
    delays.set(id, delay);
  }
  const slots = new Map();
  let due = 0,
    missing = 0,
    timely = 0,
    latestMissing = null,
    latestLate = null,
    worstDelay = null;
  for (const [id, at] of attempts) {
    const start = at - (at % tick);
    if (!slots.has(start) || at < attempts.get(slots.get(start)))
      slots.set(start, id);
    if (h.checked - at < tick) continue;
    due++;
    const delay = delays.get(id);
    if (delay === undefined) {
      missing++;
      latestMissing = Math.max(latestMissing ?? 0, at);
    } else if (delay <= tick) timely++;
    else {
      latestLate = Math.max(latestLate ?? 0, at);
      worstDelay = Math.max(worstDelay ?? 0, delay);
    }
  }
  let intervals = 0,
    onTime = 0,
    skipped = 0;
  const first = Math.max(
    h.started - (h.started % tick),
    Math.ceil((h.checked - span) / tick) * tick,
  );
  for (let start = first; start + 2 * tick <= h.checked; start += tick) {
    intervals++;
    if (!slots.has(start)) skipped++;
    else if (delays.get(slots.get(start)) <= tick) onTime++;
  }
  const versioned =
    count(h.arrivalSince) &&
    h.arrivalSince > 0 &&
    h.arrivalSince <= h.checked &&
    count(h.probeQueryMs);
  if (
    latest !== h.visible ||
    due !== h.due ||
    missing !== h.missing ||
    timely !== h.visibleByTen ||
    skipped !== h.skipped ||
    (versioned &&
      (onTime !== h.timelyIntervals || intervals !== h.intervals)) ||
    read("health")?.checked !== h.checked
  )
    throw Error("Probe evidence changed or disagrees");
  const full =
    versioned && h.checked - Math.max(h.arrivalSince, h.started) >= span;
  const rate = intervals ? onTime / intervals : null;
  const status = !versioned
    ? "legacy-timing"
    : !full
      ? "partial"
      : !due ||
          !intervals ||
          now - latest >= 2 * tick ||
          missing ||
          skipped ||
          timely / due < 0.95 ||
          rate < 0.95
        ? "investigate"
        : "met";
  return {
    checked: new Date(h.checked).toISOString(),
    status,
    due,
    timely,
    late: due - timely - missing,
    latestLateAttempt: latestLate === null ? null : new Date(latestLate).toISOString(),
    maxLateDelayMs: worstDelay,
    missing,
    latestMissingAttempt: latestMissing === null ? null : new Date(latestMissing).toISOString(),
    intervals,
    onTime,
    skipped,
    rate,
    probeQueryMs: versioned ? h.probeQueryMs : null,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = reviewProbes(readState);
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== "met") process.exitCode = 1;
}
