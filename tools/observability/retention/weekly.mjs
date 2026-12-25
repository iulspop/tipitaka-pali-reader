// Queue only. The independent maintenance operator still has to prove age,
// isolation and drain before any removal. No catalog credentials here.
import { cleanupSlot, receiptSlice, tableRange } from "../ingest/rotation.mjs";
const day = 86400000;
const key = (name) => "daily/v1/cleanup/" + name;

export async function queuedAt(state, name, now) {
  const item = await state.get(key(name));
  if (!item) return null;
  const record = await item.json();
  if (
    record?.table !== name ||
    record.deadline !== tableRange(name).deadline ||
    record.planned !== cleanupSlot(name) ||
    !Number.isSafeInteger(record.queued) ||
    record.queued < record.planned ||
    record.queued > now
  )
    throw Error("Invalid cleanup request");
  return record.queued;
}

export async function queueWeeklyCleanup(env, now) {
  if (
    env.CATALOG_LAYOUT !== "weekly" ||
    !["staging", "production"].includes(env.STAGE)
  )
    return;
  const start = Number(env.COLLECT_FROM),
    end = Number(env.STREAM_UNTIL);
  if (
    ![now, start, end].every(Number.isSafeInteger) ||
    start <= 0 ||
    end <= start ||
    end - start > 42 * day
  )
    throw Error("Invalid cleanup schedule");
  // Include missed Sunday runs on subsequent daily ticks. Never resurrect
  // an expired queue after the aggregate ledger lifecycle removes it.
  const work = [];
  for (let at = start; at < end;) {
    const slice = receiptSlice(env, at);
    if (slice.end > end) throw Error("Incomplete cleanup interval");
    const table = slice.name;
    const planned = cleanupSlot(table),
      { deadline } = tableRange(table);
    if (now >= planned && now < deadline + 7 * day)
      work.push({ table, planned, deadline, queued: now });
    at = slice.end;
  }
  const results = await Promise.allSettled(
    work.map(async (item) => {
      if ((await queuedAt(env.STATE, item.table, now)) !== null) return;
      const created = await env.STATE.put(
        key(item.table),
        JSON.stringify(item),
        { onlyIf: { etagDoesNotMatch: "*" } },
      );
      if (
        !created?.etag &&
        (await queuedAt(env.STATE, item.table, now)) === null
      )
        throw Error("Cleanup request unconfirmed");
    }),
  );
  for (const result of results)
    if (result.status === "rejected") throw result.reason;
}
