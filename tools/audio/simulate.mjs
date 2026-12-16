import { accountCeiling } from "./account.mjs";
// Deterministic discrete-event capacity model. No sockets or credentials.
// One 20 minute session per reader. Real synthesis is never invoked.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
// First four completed non-experiment requests. Only aggregate workload
// measurements are retained here. No listener or recording identifiers.
// Each tuple is [submitted characters, reported credits, audio seconds, wall ms].
export const pilot = [
  [2762, 1215, 218.48, 58814],
  [3810, 1676, 300.32, 78146],
  [702, 309, 54.88, 15292],
  [1396, 614, 113.84, 28876],
];
const segmentSeconds = 25,
  groups = 48;
const pct = (list, p) =>
  list.length
    ? list.sort((a, b) => a - b)[Math.ceil(list.length * p) - 1]
    : null;
export function simulate({
  listeners,
  burst = 0,
  popular = false,
  reuse = 0,
  slots = 1,
  slow = false,
  mono = false,
  progressive = false,
  measured = false,
}) {
  let seed = 41;
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const sizes = [];
  let remaining = groups * segmentSeconds;
  const rate = (measured ? 8670 / 687.52 : 761 / 60) * (mono ? 2 : 1);
  let credits = 0;
  while (remaining > 0) {
    const size = Math.min(
      remaining,
      progressive
        ? Math.round(([350, 800, 2000][sizes.length] ?? 4500) / rate)
        : segmentSeconds,
    );
    sizes.push(size);
    remaining -= size;
  }
  const cached = new Set(),
    pending = new Map(),
    waiting = [],
    events = new Map(),
    playing = [],
    waits = [],
    starts = [];
  let played = 0,
    reused = 0,
    chars = 0,
    calls = 0,
    busy = 0,
    peak = 0,
    served = 0,
    stalls = 0,
    fallback = 0,
    joined = 0,
    active = 0,
    peakActive = 0;
  const after = (time, event) => {
    if (!events.has(time)) events.set(time, []);
    events.get(time).push(event);
  };
  const abandon = (s) => {
    s.closed = true;
    fallback++;
    active--;
  };
  function ready(s, i, time, hit = false) {
    if (s.closed) return;
    const transfer = slow ? 3 + Math.floor(rand() * 28) : 1;
    const begin = Math.max(time + transfer, s.end);
    if (i === 0) starts.push(begin - s.start);
    else if (begin > s.end) stalls++;
    served++;
    played += sizes[i];
    if (hit) reused += sizes[i];
    s.end = begin + sizes[i];
    if (i === sizes.length - 1)
      after(s.end, () => {
        active--;
        playing.push(s.end - s.start);
      });
    else after(begin, () => request(s, i + 1, begin));
  }
  function request(s, i, now) {
    const key = s.book + "/" + i;
    if (cached.has(key)) {
      ready(s, i, now, true);
      return;
    }
    let j = pending.get(key);
    if (!j) {
      j = { key, i, at: now, priority: i === 0 ? 1 : 2, requests: [] };
      pending.set(key, j);
      waiting.push(j);
    } else joined++;
    const req = { s, i, now, done: false };
    j.requests.push(req);
    if (i > 0)
      after(s.end, () => {
        if (!req.done) j.priority = 0;
      });
    after(now + 600, () => {
      if (!req.done && !s.closed) abandon(s);
    });
  }
  for (let i = 0; i < listeners; i++) {
    const start = i < burst ? 43200 : Math.floor(rand() * 86400);
    const s = { book: popular ? i % 10 : i, start, end: start, closed: false };
    if ((!popular || i < 10) && rand() < reuse)
      for (let n = 0; n < sizes.length; n++) cached.add(s.book + "/" + n);
    after(start, () => {
      active++;
      peakActive = Math.max(active, peakActive);
      request(s, 0, start);
    });
  }
  const initial = cached.size;
  for (let now = 0; events.size || waiting.length; now++) {
    assert(now < 200000);
    for (const event of events.get(now) ?? []) event();
    events.delete(now);
    while (waiting.length && busy < slots) {
      let best = 0;
      for (
        let k = 1;
        k < waiting.length && waiting[k].at <= waiting[best].at + 10;
        k++
      ) {
        if (
          waiting[k].at + 5 * waiting[k].priority <
          waiting[best].at + 5 * waiting[best].priority
        )
          best = k;
      }
      const [j] = waiting.splice(best, 1);
      if (j.requests.every((r) => r.s.closed)) {
        pending.delete(j.key);
        continue;
      }
      busy++;
      calls++;
      peak = Math.max(peak, busy);
      // A monolingual listener advances approximately twice as fast in the bilingual master.
      const seconds = sizes[j.i] * (mono ? 2 : 1);
      chars += sizes[j.i] * rate;
      let service;
      if (measured) {
        const [input, cost, audio, ms] =
          pilot[Math.floor(rand() * pilot.length)];
        service = (seconds * ms) / (1000 * audio);
        credits += Math.round((sizes[j.i] * rate * cost) / input);
      } else service = ((5 + rand() * 4.6) * seconds) / 25;
      const end = now + Math.ceil(service);
      after(end, () => {
        busy--;
        pending.delete(j.key);
        cached.add(j.key);
        for (const r of j.requests) {
          if (r.s.closed) continue;
          r.done = true;
          waits.push(Math.max(0, now - r.now));
          ready(r.s, r.i, end);
        }
      });
    }
  }
  assert.equal(active, 0);
  assert.equal(fallback + playing.length, listeners);
  assert(peak <= slots);
  assert.equal(calls, cached.size - initial);
  const percent = (a, b) => Math.round((a * 1000) / Math.max(1, b)) / 10;
  return {
    ...(measured ? { estimatedCredits: credits } : {}),
    listeners,
    burst,
    slots,
    popular,
    reuse,
    slow,
    mono,
    progressive,
    peakActive,
    peak,
    calls,
    joined,
    completed: playing.length,
    fallback,
    servedMinutes: Math.round(played / 60),
    hitPct: percent(reused, played),
    startP50: pct(starts, 0.5),
    startP95: pct(starts, 0.95),
    queueP95: pct(waits, 0.95),
    stallPct: percent(stalls, served - starts.length),
    chars: Math.round(chars),
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const rows = [];
  const measured = process.argv.includes("--pilot");
  for (const listeners of [1000, 10000]) {
    for (const params of [
      {},
      { progressive: true, reuse: 0.2, slots: accountCeiling },
      { reuse: 0.2 },
      { reuse: 0.2, slots: accountCeiling },
      { popular: true, burst: listeners / 10 },
      { reuse: 1, slow: true },
      { mono: true, reuse: 0.2, slots: accountCeiling },
    ]) {
      rows.push(simulate({ listeners, measured, ...params }));
    }
  }
  console.log(JSON.stringify(rows, null, 2));
}
