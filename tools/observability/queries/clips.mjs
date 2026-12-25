import { uniqueEvents } from "./analysis.mjs";

// Only totals reach storage. No publication ID, sender attribution or browser timeline.
const follow = 20 * 60 * 1000;
function counts() {
  return {
    version: 1,
    days: 0,
    visits: 0,
    eligible: 0,
    play: 0,
    taps: 0,
    tapStarts: 0,
    automatic: 0,
    started: 0,
    engaged: 0,
    complete: 0,
    errors: 0,
    context: 0,
    continued: 0,
    reshare: 0,
    afterEngagement: 0,
    editors: 0,
    published: 0,
    publishAttempts: 0,
    intents: 0,
    resolved: 0,
    copied: 0,
    cancelled: 0,
    failed: 0,
    unknown: 0,
    pending: 0,
    unmapped: 0,
  };
}
// Landing and eligibility often have identical millisecond timestamps.
// Receipt order is not reliable across batches or retries.
function order(row) {
  if (row.name === "clip.landing") return 0;
  if (row.name === "clip.eligible") return 1;
  if (row.phase === "start" || row.name === "clip.play") return 2;
  if (row.name === "clip.started") return 3;
  if (row.name === "clip.engaged") return 4;
  return 5;
}
export function clipDay(rows, bindings, stage, from, to, cutoff) {
  const out = counts(),
    visits = new Map(),
    ops = new Map();
  out.days = 1;
  const events = uniqueEvents(
    rows.filter(
      (r) =>
        r.name?.startsWith("clip.") &&
        r.origin === "reader" &&
        r.producer === "reader" &&
        (!stage || r.environment === stage) &&
        r.received_at_ms < cutoff &&
        r.occurred_at_ms >= from &&
        r.occurred_at_ms < to + follow,
    ),
  ).sort((a, b) => a.occurred_at_ms - b.occurred_at_ms || order(a) - order(b));
  const missing = new Set();
  for (const r of events) {
    const at = r.occurred_at_ms,
      today = at < to;
    if (!bindings.get(r.session_id)) {
      if (today) missing.add(r.session_id);
      continue;
    }
    const key = [r.environment, r.session_id, r.trace_id].join("/");
    if (r.name === "clip.context" && today) out.context++;
    if (r.name === "clip.editor" && today) out.editors++;
    if (
      r.name === "clip.publish" ||
      (r.name === "clip.share" && r.entry_point === "selection")
    ) {
      const opKey = key + "/" + r.span_id;
      if (today && r.phase === "start" && !ops.has(opKey))
        ops.set(opKey, { name: r.name, at });
      const op = ops.get(opKey);
      if (
        op &&
        op.name === r.name &&
        !op.result &&
        r.phase === "finish" &&
        at - op.at <= follow
      )
        op.result =
          r.outcome === "success" && r.action === "copy" ? "copy" : r.outcome;
      continue;
    }
    if (r.visibility !== "visible") continue;
    if (today && r.name === "clip.landing" && !visits.has(key))
      visits.set(key, { at });
    const v = visits.get(key);
    if (!v || at - v.at > follow) continue;
    switch (r.name) {
      case "clip.eligible":
        v.eligible = true;
        break;
      case "clip.play":
        if (v.eligible && !v.started) {
          v.play = true;
          if (r.entry_point === "play") v.taps = true;
        }
        break;
      case "clip.started":
        if (!v.eligible || v.started) break;
        // With no entry point, keep the old progress rule but never
        // infer an explicit tap from a legacy browser's play event.
        if (r.entry_point === "direct") v.automatic = true;
        if (r.entry_point === "play" && v.taps) v.tapStarts = true;
        if (v.play || v.automatic || r.entry_point === "play") v.started = true;
        break;
      case "clip.engaged":
        if (v.started) v.engaged = true;
        break;
      case "clip.complete":
        if (v.engaged) v.complete = true;
        break;
      case "clip.error":
        if (v.eligible) v.errors = true;
        break;
      case "clip.continue":
        v.continued = true;
        break;
      case "clip.reshare":
        if (!v.reshare) v.afterEngagement = !!v.engaged;
        v.reshare = true;
        break;
    }
  }
  out.unmapped = missing.size;
  for (const v of visits.values()) {
    if (v.at + follow > cutoff) {
      out.pending++;
      continue;
    }
    out.visits++;
    for (const k of [
      "eligible",
      "play",
      "taps",
      "tapStarts",
      "automatic",
      "started",
      "engaged",
      "complete",
      "errors",
      "continued",
      "reshare",
      "afterEngagement",
    ])
      if (v[k]) out[k]++;
  }
  for (const op of ops.values()) {
    if (op.name === "clip.publish") {
      out.publishAttempts++;
      if (op.result === "success") out.published++;
    } else {
      out.intents++;
      const field = new Map([
        ["success", "resolved"],
        ["copy", "copied"],
        ["cancel", "cancelled"],
        ["failure", "failed"],
      ]).get(op.result);
      out[field || "unknown"]++;
    }
  }
  return out;
}
export function clipWeek(days) {
  const out = counts();
  for (const { clips } of days) {
    if (clips?.version !== 1) continue;
    for (const k in out) if (k !== "version") out[k] += clips[k] ?? 0;
  }
  return out.days ? out : null;
}
