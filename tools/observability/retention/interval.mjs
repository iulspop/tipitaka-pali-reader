import { closeDelivery } from "../ingest/delivery.mjs";
import { continuousFrom, receiptSlice } from "../ingest/rotation.mjs";
// A launch or early stop can split a UTC day. Preserve the independent
// delivery counters before their seven-day expiry. No raw rows or identities.
import { boundaryCounts } from "../ingest/receipts.mjs";
const day = 86400000;
const midnight = (at) => Math.floor(at / day) * day;
const path = (at) =>
  "daily/v1/retirement/" + new Date(at).toISOString().slice(0, 10);
const valid = (at) =>
  Number.isSafeInteger(at) && at > 0 && at <= 8640000000000000;
export function collectionInterval(env) {
  const from = Number(env.COLLECT_FROM),
    to = Number(env.COLLECT_UNTIL ?? (Number.isFinite(continuousFrom(env)) ? 8640000000000000 : NaN));
  if (!valid(from) || !valid(to) || from >= to)
    throw Error("Invalid collection bounds");
  return { from, to };
}
export async function archiveBoundaries(env, now) {
  if (env.RECEIPTS !== "1" || env.COLLECT_FROM === undefined) return;
  const { from, to } = collectionInterval(env);
  for (const at of new Set([midnight(from), midnight(to - 1)])) {
    const start = Math.max(at, from),
      end = Math.min(at + day, to);
    if (end - start === day || now < at + 2 * day || now >= at + 7 * day)
      continue;
    const key = path(at);
    const old = await env.STATE.get(key);
    if (old) {
      const prior = await old.json();
      if (prior.start === start && prior.end === end) continue;
      throw Error("Changed partial day bounds");
    }
    const { counts, notForwarded } = await boundaryCounts(
      env.STATE,
      key.split("/").pop(),
    );
    const object = Object.keys(notForwarded).length
      ? { version: 2, start, end, checked: now, counts, notForwarded }
      : { version: 1, start, end, checked: now, counts };
    if (
      !(await env.STATE.put(key, JSON.stringify(object), {
        onlyIf: { etagDoesNotMatch: "*" },
      }))
    )
      throw Error("Concurrent partial day archive");
  }
}
export async function readBoundary(state, start, end, now) {
  const entry = await (await state.get(path(start)))?.json();
  const at = midnight(start);
  if (
    ![1, 2].includes(entry?.version) ||
    (entry.version === 1 && entry.notForwarded !== undefined) ||
    (entry.version === 2 &&
      (!Object.keys(entry.notForwarded ?? {}).length ||
        Object.entries(entry.notForwarded).some(
          ([producer, n]) =>
            !["reader", "audio", "feedback"].includes(producer) ||
            !Number.isSafeInteger(n) ||
            n <= 0 ||
            n + entry.counts?.[producer] > 60000,
        ))) ||
    entry.start !== start ||
    entry.end !== end ||
    !valid(entry.checked) ||
    entry.checked < at + 2 * day ||
    entry.checked >= at + 7 * day ||
    entry.checked > now ||
    Object.keys(entry.counts ?? {})
      .sort()
      .join(",") !== "audio,feedback,reader" ||
    !Object.values(entry.counts).every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    throw Error("Missing or inconsistent partial day archive");
  return entry.counts;
}

// Close only elapsed UTC intervals. Retrying the same week cannot reopen it.
// Run both sides of a Sunday split independently even if one has missing ACKs.
export async function closeElapsedDeliveries(env, now) {
  if (env.DELIVERY_JOURNAL !== "1") return;
  const { from, to } = collectionInterval(env);
  if (!valid(now)) throw Error("Invalid closure time");
  const jobs = [];
  for (let at = Math.max(from, now - 14 * day); at < Math.min(to, now);) {
    const { name, end } = receiptSlice(env, at);
    if (end <= now && end > now - 7 * day)
      jobs.push(closeDelivery(env, name, now));
    at = end;
  }
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === "rejected") throw r.reason;
}
