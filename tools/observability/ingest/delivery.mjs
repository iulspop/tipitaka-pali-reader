import { receiptSums } from "./receipt-sums.mjs";
// Aggregate Worker-side delivery journal. The provider's internal retries and
// queue are independent and still need their own drain evidence.
import { receiptSlice, tableRange } from "./rotation.mjs";
import { afterConflict, writeAttempts } from "./contention.mjs";

const producers = ["reader", "audio", "feedback", "deployment", "probe"];
const date = (at) => new Date(at).toISOString().slice(0, 10);
const key = (table, producer) => "daily/v1/delivery/" + table + "/" + producer;
const count = (n) => Number.isSafeInteger(n) && n >= 0;
function validate(value, table, producer) {
  const { start, end } = tableRange(table);
  if (
    value?.table !== table ||
    value.producer !== producer ||
    value.version !== 2 ||
    typeof value.closed !== "boolean" ||
    !value.days ||
    typeof value.days !== "object" ||
    Array.isArray(value.days)
  )
    throw Error("Invalid delivery journal");
  for (const [day, entry] of Object.entries(value.days)) {
    const at = Date.parse(day);
    if (
      !(at >= start && at < end) ||
      date(at) !== day ||
      !count(entry?.started) ||
      !count(entry.accepted) ||
      ![entry.sumA, entry.sumB].every(
        (n) => count(n) && n <= entry.started * 0xffffffff,
      ) ||
      entry.accepted > entry.started ||
      !count(entry.batches) ||
      entry.batches < 1 ||
      entry.batches > 3000 ||
      entry.started < entry.batches ||
      entry.started > 20 * entry.batches
    )
      throw Error("Invalid delivery counts");
  }
}
async function update(state, table, producer, change) {
  const path = key(table, producer);
  for (let i = 0; i < writeAttempts; i++) {
    if (i) await afterConflict(i - 1);
    const old = await state.get(path);
    if (old && !old.etag) throw Error("Unversioned delivery journal");
    const value = old
      ? await old.json()
      : { version: 2, table, producer, closed: false, days: {} };
    validate(value, table, producer);
    if (change(value) === false) return;
    validate(value, table, producer);
    const saved = await state.put(path, JSON.stringify(value), {
      onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: "*" },
    });
    if (saved?.etag) return;
    if (saved !== null) throw Error("Unconfirmed delivery journal");
  }
  throw Error("Delivery contention");
}
export async function deliver(env, sink, producer, at, rows) {
  if (env.DELIVERY_JOURNAL !== "1") return sink.send(rows);
  const table = receiptSlice(env, at).name,
    day = date(at),
    size = rows.length;
  if (!producers.includes(producer) || !size || size > 20)
    throw Error("Invalid delivery");
  const sums = await receiptSums(rows);
  await update(env.STATE, table, producer, (value) => {
    if (value.closed) throw Error("Delivery closed");
    const entry = (value.days[day] ??= {
      started: 0,
      accepted: 0,
      batches: 0,
      sumA: 0,
      sumB: 0,
    });
    entry.started += size;
    entry.sumA += sums.sumA;
    entry.sumB += sums.sumB;
    entry.batches++;
  });
  await sink.send(rows);
  // Never resend an accepted batch because its checkpoint reply was lost.
  // An unresolved reservation prevents retirement even after a Worker restart.
  await update(env.STATE, table, producer, (value) => {
    value.days[day].accepted += size;
  }).catch(() => {});
}

// Invoked only by maintenance after the routing boundary. A concurrent send
// either wins its reservation first or fails against the closed journal.
export async function closeDelivery(env, table, now = Date.now()) {
  const { start } = tableRange(table);
  const slice = receiptSlice(env, start);
  if (slice.name !== table || !Number.isSafeInteger(now) || now < slice.end)
    throw Error("Delivery interval still open");
  for (const producer of producers)
    await update(env.STATE, table, producer, (value) => {
      if (value.closed) return false;
      value.closed = true;
    });
  return readDelivery(env.STATE, table);
}

export async function readDelivery(state, table) {
  const counts = new Map(),
    sums = new Map(),
    versions = [];
  for (const producer of producers) {
    const record = await state.get(key(table, producer));
    if (!record?.etag) throw Error("Missing delivery journal");
    const value = await record.json();
    validate(value, table, producer);
    if (!value.closed) throw Error("Delivery still open");
    versions.push(record.etag);
    for (const [day, entry] of Object.entries(value.days)) {
      if (entry.started !== entry.accepted) throw Error("Unresolved delivery");
      counts.set(day + "/" + producer, entry.accepted);
      sums.set(day + "/" + producer, { sumA: entry.sumA, sumB: entry.sumB });
    }
  }
  return { counts, sums, versions };
}

// Daily SQL excludes synthetic probes. Compare the other four physical
// streams before event deduplication. Weekly closure is checked separately.
export async function dailyDelivery(env, from, rows) {
  const day = date(from);
  if (from !== Date.parse(day)) throw Error("Expected UTC midnight");
  const table = receiptSlice(env, from).name;
  const visible = new Map();
  for (const row of rows) {
    if (
      row.origin === "synthetic" ||
      row.received_at_ms < from ||
      row.received_at_ms >= from + 86400000
    )
      continue;
    if (!producers.includes(row.producer) || row.producer === "probe")
      throw Error("Unexpected delivery producer");
    if (!visible.has(row.producer)) visible.set(row.producer, []);
    visible.get(row.producer).push(row);
  }
  return Promise.all(
    producers
      .filter((p) => p !== "probe")
      .map(async (producer) => {
        const record = await env.STATE.get(key(table, producer));
        const group = visible.get(producer) ?? [];
        const count = group.length;
        let entry;
        if (record) {
          if (!record.etag) throw Error("Unversioned delivery journal");
          const value = await record.json();
          validate(value, table, producer);
          entry = value.days[day];
        }
        const sums =
          entry && entry.accepted === count ? await receiptSums(group) : null;
        const status = !entry
          ? count
            ? "untracked"
            : "quiet"
          : entry.started !== entry.accepted
            ? "unconfirmed"
            : entry.accepted !== count ||
                sums.sumA !== entry.sumA ||
                sums.sumB !== entry.sumB
              ? "mismatch"
              : "matched";
        return {
          producer,
          started: entry?.started ?? null,
          acknowledged: entry?.accepted ?? null,
          visible: count,
          status,
        };
      }),
  );
}
