// Historical and capped counters cannot be apportioned to builds.
import { releaseLabel } from "../ingest/receipts.mjs";
import { uniqueEvents, attemptKey } from "./analysis.mjs";

export function deliveryBreakdown(rows, from, to, receipts = []) {
  const live = rows.filter(
    (r) =>
      r.origin !== "synthetic" &&
      ["reader", "audio", "feedback"].includes(r.producer),
  );
  const inside = (r) => r.received_at_ms >= from && r.received_at_ms < to;
  const groups = new Map();
  const group = (r) => {
    const release = releaseLabel(r.release);
    const key = r.producer + "/" + release;
    if (!groups.has(key))
      groups.set(key, {
        producer: r.producer,
        release,
        visible: 0,
        duplicates: 0,
        paired: 0,
        missingFinish: 0,
        missingStart: 0,
        conflicts: 0,
      });
    return groups.get(key);
  };
  const current = live.filter(inside);
  for (const r of current) group(r).visible++;
  for (const g of groups.values()) g.duplicates = g.visible;
  for (const r of uniqueEvents(current)) group(r).duplicates--;
  // Use the surrounding rows to resolve pairs that straddle midnight.
  // A pair is counted once on its start day and original release.
  const attempts = new Map();
  for (const r of uniqueEvents(live)) {
    if (r.phase !== "start" && r.phase !== "finish") continue;
    const key = attemptKey(r);
    const pair = attempts.get(key) ?? {};
    if (pair[r.phase]) {
      if (inside(r)) group(r).conflicts++;
    } else pair[r.phase] = r;
    attempts.set(key, pair);
  }
  for (const { start, finish } of attempts.values()) {
    if (start && inside(start)) {
      if (finish) group(start).paired++;
      else group(start).missingFinish++;
    } else if (!start && finish && inside(finish)) group(finish).missingStart++;
  }
  for (const { producer, builds } of receipts) {
    if (!builds) continue;
    for (const release of Object.keys(builds)) group({ producer, release });
    for (const row of groups.values()) {
      if (row.producer !== producer) continue;
      const { submitted, sent, accepted } = builds[row.release] ?? {
        submitted: 0,
        sent: 0,
        accepted: 0,
      };
      Object.assign(row, { submitted, sent, accepted });
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      a.producer.localeCompare(b.producer) ||
      a.release.localeCompare(b.release),
  );
}
