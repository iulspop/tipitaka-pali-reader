import { minimumRawDays } from "../ingest/rotation.mjs";
// Service binding only. No public route, arbitrary object keys, write API
// or ability to authorize a cleanup. Only the review classification leaves.
import { tableRange, weeklyBucket } from "../ingest/rotation.mjs";
const day = 86400000;
// Progress is informational. Only an independent final review can certify
// removal. Never retry an ambiguous catalog request from the dashboard.
async function progress(state, bucket, start, now) {
  const saved = await state.get("handoff/v1/" + bucket);
  if (!saved) return "unconfirmed";
  const intent = await saved.json();
  if (
    !saved.etag ||
    intent?.bucket !== bucket ||
    !Number.isSafeInteger(intent.started) ||
    intent.started < start + minimumRawDays * day ||
    intent.started > now
  )
    return "unknown";
  if (intent.phase === "intent") return "claimed";
  if (
    intent.phase !== "detached" ||
    !Number.isSafeInteger(intent.detached) ||
    intent.detached < intent.started ||
    intent.detached > now
  )
    return "unknown";
  const record = await state.get("retired/" + bucket);
  if (!record) return "detached";
  const sweep = await record.json();
  if (
    sweep?.bucket !== bucket ||
    sweep.intentVersion !== saved.etag ||
    sweep.detached !== intent.detached ||
    sweep.reopened
  )
    return "unknown";
  if (sweep.pending)
    return Number.isSafeInteger(sweep.pending.until) &&
      now < sweep.pending.until
      ? "sweeping"
      : "interrupted";
  if (sweep.verified == null) return "sweeping";
  return Number.isSafeInteger(sweep.verified) &&
    sweep.verified >= intent.detached &&
    sweep.verified <= now
    ? "awaiting-review"
    : "unknown";
}
async function reviewStatus(state, bucket, { start, deadline }, now) {
  try {
    const record = await state.get("handoff-review/v1/" + bucket);
    if (!record) return await progress(state, bucket, start, now);
    const review = await record.json();
    if (
      review.bucket !== bucket ||
      review.deadline !== deadline ||
      review.phase !== "verified" ||
      review.accessRevoked !== true ||
      review.objectsRemaining !== 0 ||
      ![review.detached, review.verified, review.checked].every(
        Number.isSafeInteger,
      ) ||
      review.detached < start + minimumRawDays * day ||
      review.detached > review.verified ||
      review.verified > review.checked ||
      review.checked > now ||
      review.onTime !== review.verified <= deadline ||
      !review.intentVersion ||
      !review.sweepVersion
    )
      return "unknown";
    const [intent, sweep] = await Promise.all([
      state.head("handoff/v1/" + bucket),
      state.head("retired/" + bucket),
    ]);
    if (
      intent?.etag !== review.intentVersion ||
      sweep?.etag !== review.sweepVersion
    )
      return "unknown";
    return review.onTime ? "reviewed" : "late";
  } catch {
    return "unknown";
  }
}

export async function reviewRequest(request, env, now = Date.now()) {
  const url = new URL(request.url);
  const match = /^\/review\/(events_[0-9]{8}(?:_sun)?)$/.exec(url.pathname);
  if (
    !match ||
    request.method !== "GET" ||
    url.origin !== "https://retirement.internal" ||
    url.search ||
    !["production", "staging"].includes(env.STAGE)
  )
    return new Response(null, { status: 404 });
  const table = match[1];
  let range;
  try {
    range = tableRange(table);
  } catch {
    return new Response(null, { status: 404 });
  }
  if (now < range.end) return new Response(null, { status: 404 });
  const review = await reviewStatus(
    env.LEDGER,
    weeklyBucket(env.STAGE, table),
    range,
    now,
  );
  return Response.json(
    { stage: env.STAGE, table, review },
    { headers: { "Cache-Control": "no-store" } },
  );
}
export default {
  fetch(request, env) {
    return reviewRequest(request, env);
  },
};
