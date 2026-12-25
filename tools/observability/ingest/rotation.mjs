const day = 86400000;
// One year maximum per weekly catalog. Keep the newest receipt for at
// least 356 days and reserve two days for the verified cleanup.
export const rawRetentionDays = 365;
export const minimumRawDays = rawRetentionDays - 7 - 2;
export const week = (ts) =>
  "events_" +
  new Date(Math.floor((ts + 3 * day) / (7 * day)) * 7 * day - 3 * day)
    .toISOString()
    .slice(0, 10)
    .replaceAll("-", "");
// The same explicit cutover date must be present on the writer and reader.
// Never infer a routing change from the presence of a new stream.
export function sundayStart(value) {
  if (value === undefined) return Infinity;
  const ms = Date.parse(value + "T00:00:00Z");
  if (
    typeof value !== "string" ||
    !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0, 10) !== value ||
    new Date(ms).getUTCDay() !== 0
  )
    throw Error("Expected first split Sunday YYYY-MM-DD");
  return ms;
}

export function receiptSlice(env, at) {
  const monday = Math.floor((at + 3 * day) / (7 * day)) * 7 * day - 3 * day;
  const sunday = monday + 6 * day;
  const split = sunday >= sundayStart(env.SUNDAY_FROM);
  if (split && at >= sunday)
    return {
      name:
        "events_" +
        new Date(sunday).toISOString().slice(0, 10).replaceAll("-", "") +
        "_sun",
      end: sunday + day,
    };
  return { name: week(at), end: split ? sunday : sunday + day };
}

export function tableRange(name) {
  const match = /^events_(\d{4})(\d{2})(\d{2})(_sun)?$/.exec(name);
  if (!match) throw Error("table");
  const date = match.slice(1, 4).join("-");
  const start = Date.parse(date + "T00:00:00Z");
  const sunday = !!match[4];
  if (
    !Number.isFinite(start) ||
    (sunday ? sundayStart(date) !== start : week(start) !== name)
  )
    throw Error("week");
  // Retain the full possible range for legacy tables even if routing changed.
  return {
    start,
    end: start + (sunday ? 1 : 7) * day,
    deadline: start + rawRetentionDays * day,
  };
}

// A catalog and its bucket belong to exactly one receipt week. Never reuse
// a bucket after retirement, even if replaying a historical fixture.
export function weeklyBucket(stage, name) {
  if (!["staging", "production", "development"].includes(stage))
    throw Error("storage stage");
  tableRange(name);
  return "tpr-telemetry-" + stage + "-" + name.slice(7).replace("_sun", "-sun");
}
export function destination(env, now) {
  if (now >= continuousFrom(env)) return env.CONTINUOUS_STREAM;
  const { name } = receiptSlice(env, now);
  if (env.TABLE === name) return env.STREAM;
  if (env.NEXT_TABLE === name) return env.NEXT_STREAM;
  // Extra weeks are explicit Worker bindings derived from the receipt date.
  // A missed handoff cannot fall back to an earlier week's bucket.
  return env["STREAM_" + name.slice(7)];
}
// Sunday at 01:30 UTC. Split Sunday shares its parent week's review.
export function cleanupSlot(name) {
  const {start} = tableRange(name);
  const {deadline} = tableRange(week(start));
  return deadline - 2 * day + 90 * 60000;
}
// Reserve the entire last millisecond of the intake window for planning.
// The operator still checks actual receipt and object ages before removal.
export function cleanupStart(name, until = tableRange(name).end) {
  const { start, end } = tableRange(name);
  if (!Number.isSafeInteger(until) || until > end) throw Error("Invalid intake close");
  const slot = cleanupSlot(name);
  return until <= start ? slot : Math.max(slot, until + minimumRawDays * day);
}
// The maintenance identity is separate. Never issue object deletes under Iceberg.
export function rotation(tables, now) {
  return tables.map((t) => {
    const { start, end, deadline } = tableRange(t.name);
    let action = "prepare";
    if (now >= start) action = "write";
    if (now >= end) {
      action = t.sealed === true && t.drained === true ? "retain" : "seal";
      if (
        action === "retain" &&
        (!Number.isSafeInteger(t.newest) ||
          t.newest >= end ||
          t.newest < start ||
          (t.writers !== undefined && t.writers !== 0))
      )
        action = "investigate";
      if (
        action === "retain" &&
        Number.isSafeInteger(t.newest) &&
        now - t.newest >= minimumRawDays * day
      )
        action = "purge-and-verify";
      if (now >= deadline && action !== "purge-and-verify")
        action = "investigate";
    }
    return { name: t.name, action, deadline };
  });
}

// Only the isolated maintenance job receives this capability. A catalog
// implementation must fence mutations with the exact inspected revision.
// A missing table or a lost purge response alone never proves erasure.
export async function maintain(catalog, name, now = Date.now()) {
  if (!Number.isSafeInteger(now)) throw Error("clock");
  const { end, deadline } = tableRange(name);
  if (now < end) throw Error("active or future table");
  const state = await catalog.inspect(name);
  if (state.name !== name || state.namespace !== "tpr" || !state.revision)
    throw Error("catalog identity");
  const result = (action) => ({
    name,
    action,
    deadline,
    overdue: now >= deadline && action !== "verified",
  });
  const verify = async () => {
    const proof = await catalog.verifyRemoval(name, state.revision);
    return result(
      proof?.name === name &&
        proof?.revision === state.revision &&
        proof.catalogAbsent === true &&
        proof.historyAbsent === true &&
        proof.objectsRemaining === 0 &&
        proof.completeListing === true &&
        proof.writers === 0
        ? "verified"
        : "investigate",
    );
  };
  if (state.purgeRecorded === true) {
    // A recreated table or a resumed writer invalidates prior removal evidence.
    if (
      state.present !== false ||
      state.sealed !== true ||
      state.drained !== true ||
      state.writers !== 0
    )
      return result("investigate");
    return verify();
  }
  if (state.present !== true) return result("investigate");
  if (state.sealed !== true) {
    await catalog.seal(name, state.revision);
    return result("recheck");
  }
  if (state.writers !== 0 || state.drained !== true)
    return result("investigate");
  const [{ action }] = rotation([state], now);
  if (action !== "purge-and-verify") return result(action);
  // Adapter records intent durably before catalog deletion, so a retry
  // after an ambiguous response verifies the original inventory first.
  await catalog.purge(name, state.revision);
  return verify();
}

// Keep the delivery journal's logical weeks, even after moving to one catalog.
export function continuousFrom(env) {
  if (env.BASIN_FROM === undefined) return Infinity;
  const at = Number(env.BASIN_FROM);
  if (!Number.isSafeInteger(at) || at <= 0 || tableRange(week(at)).start !== at)
    throw Error("Expected a Monday UTC Basin cutover");
  return at;
}
