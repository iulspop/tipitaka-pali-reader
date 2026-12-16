// First-play sensitivity for one bilingual chapter per daily listener.
// Times in ms from three live previews. No provider traffic or listener data.
// [claim to completion, tap to first schedule, cached startup, credits]
import { accountCeiling } from "./account.mjs";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const samples = [
  [53814, 8601, 461, 1342],
  [60628, 9266, 378, 1478],
  [80916, 8571, 332, 1959],
];
export function starts({
  listeners,
  slots,
  reuse = 0,
  burst = 0,
  popular = false,
}) {
  assert(Number.isInteger(slots) && slots >= 1 && slots <= accountCeiling);
  assert(
    Number.isInteger(listeners) &&
      listeners > 0 &&
      burst >= 0 &&
      burst <= listeners &&
      reuse >= 0 &&
      reuse <= 1,
  );
  let seed = 77;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const arrivals = Array.from({ length: listeners }, (_, i) => ({
    key: popular ? i % 10 : i,
    time: i < burst ? 0 : Math.floor(random() * 86400000),
  })).sort((a, b) => a.time - b.time);
  const jobs = new Map();
  const lanes = Array(slots).fill(0);
  const starts = [],
    waits = [];
  let calls = 0,
    hits = 0,
    joined = 0,
    fallback = 0,
    credits = 0;
  // Uniform start priority. The first arrival reserves the next free lane.
  // Later arrivals can join the same job before or during its generation.
  for (const { key, time } of arrivals) {
    const [service, first, warm, cost] = samples[key % samples.length];
    let job = jobs.get(key);
    if (
      key < Math.floor((popular ? 10 : listeners) * reuse) ||
      job?.end <= time
    ) {
      hits++;
      starts.push(warm);
      continue;
    }
    if (!job) {
      const free = Math.min(...lanes);
      const start = Math.max(time, free);
      // Abandon unclaimed requests after ten minutes. A claim keeps the
      // provider occupied through completion, even once the listener starts.
      if (start - time >= 600000) {
        fallback++;
        continue;
      }
      job = { start, ready: start + first, end: start + service };
      jobs.set(key, job);
      lanes[lanes.indexOf(free)] = job.end;
      calls++;
      credits += cost;
    } else joined++;
    waits.push(Math.max(0, job.start - time));
    starts.push(Math.max(warm, job.ready - time));
  }
  assert.equal(calls + joined + hits + fallback, listeners);
  const p95 = (xs) =>
    xs.sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1] ?? null;
  const fast = starts.filter((ms) => ms <= 10000).length;
  return {
    listeners,
    slots,
    reuse,
    burst,
    popular,
    calls,
    joined,
    hits,
    fallback,
    credits,
    fast,
    startP95ms: p95(starts),
    queueP95ms: p95(waits),
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  for (const listeners of [1000, 10000])
    for (const slots of [1, accountCeiling])
      for (const params of [
        {},
        { reuse: 0.2 },
        { burst: listeners / 10, popular: true },
      ])
        console.log(JSON.stringify(starts({ listeners, slots, ...params })));
}
