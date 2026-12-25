import { id, validId } from "../contracts/events.mjs";
import { collectionOpen } from "./collection.mjs";
import { projected } from "../contracts/budget.mjs";

function enabled(env, now) {
  return (
    env.COLLECT === "1" &&
    env.TELEMETRY &&
    collectionOpen(env, now) &&
    projected(env) < 450
  );
}

// Explicitly linked server spans. No automatic network hooks or request data.
export function operation(env, ctx, source, name, parent, job) {
  if (!ctx?.waitUntil || !enabled(env, Date.now())) return () => {};
  const match = /^00-([a-f0-9]{32})-([a-f0-9]{16})-0[01]$/.exec(parent || "");
  const link =
    match && validId(match[1]) && validId(match[2], 16)
      ? { linked_trace_id: match[1], linked_span_id: match[2] }
      : {};
  const start = Date.now();
  let closed = false;
  return (outcome, attrs = {}) => {
    if (closed) return;
    closed = true;
    try {
      const now = Date.now();
      if (!enabled(env, now)) return;
      const row = {
        schema_version: 1,
        phase: "point",
        name,
        trace_id: id(),
        span_id: id(16),
        interaction_id: id(),
        event_id: id(),
        occurred_at_ms: now,
        duration_ms: now - start,
        outcome,
        ...link,
        ...attrs,
      };
      ctx.waitUntil(
        (async () => {
          if (job && env.OBS_JOB_KEY) {
            const enc = new TextEncoder();
            const key = await crypto.subtle.importKey(
              "raw",
              enc.encode(env.OBS_JOB_KEY),
              { name: "HMAC", hash: "SHA-256" },
              false,
              ["sign"],
            );
            row.job_ref = Array.from(
              new Uint8Array(
                await crypto.subtle.sign("HMAC", key, enc.encode(job)),
              ).slice(0, 16),
              (v) => v.toString(16).padStart(2, "0"),
            ).join("");
          }
          if (!enabled(env, Date.now())) return;
          return env.TELEMETRY.fetch("https://ingest/" + source, {
            method: "POST",
            body: JSON.stringify([row]),
            signal: AbortSignal.timeout(2500),
          }).then((r) => r.body?.cancel());
        })().catch(() => {}),
      );
    } catch {}
  };
}
