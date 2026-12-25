// Manual operator estimate, separate from narration credits. Missing estimates
// are permitted in local fixtures. A malformed value must never lift a pause.
export function projected(env) {
  const value = env.PROJECTED_CENTS;
  if (value === undefined && !["production", "staging"].includes(env.STAGE))
    return null;
  return /^(0|[1-9]\d*)$/.test(String(value)) &&
    Number.isSafeInteger(Number(value))
    ? Number(value)
    : Infinity;
}

export function budgetState(env) {
  const cents = projected(env);
  if (cents === Infinity) return "invalid";
  if (cents >= 450) return "paused";
  if (cents >= 400) return "partial";
  if (cents >= 350) return "limited";
  if (cents >= 250) return "review";
  return "normal";
}

// Only the approved totals may leave offline billing review. Never spread
// configuration values into responses, even for the owner.
export function billingSummary(value, now) {
  if (!value) return null;
  try {
    const { from, to, through, finalized, actualMicros, maintenanceMicros,
      agentMicros, forecastMicros } = JSON.parse(value);
    const day = 86400000;
    if (![from, to, through, actualMicros, maintenanceMicros, agentMicros,
      forecastMicros].every(n => Number.isSafeInteger(n) && n >= 0) ||
      from >= through || through > now || through > to ||
      to - from < 28 * day || to - from > 31 * day ||
      typeof finalized !== "boolean" || (finalized && through !== to) ||
      maintenanceMicros > actualMicros - agentMicros) return null;
    return { from, to, through, finalized, actualMicros, maintenanceMicros,
      agentMicros, forecastMicros };
  } catch {
    return null;
  }
}
