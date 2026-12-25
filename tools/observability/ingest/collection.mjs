import { continuousFrom } from "./rotation.mjs";
// Decide at receipt time. A batch admitted before the boundary must still
// finish its delivery and accounting so the old week can be drained.
export function collectionOpen(env, now) {
  const until = env.COLLECT_UNTIL;
  if (until === undefined) return env.STAGE !== "production" ||
    (Number.isFinite(continuousFrom(env)) && !!(env.CONTINUOUS_STREAM || env.TELEMETRY));
  return (
    typeof until === "string" && /^\d{13}$/.test(until) && now < Number(until)
  );
}
