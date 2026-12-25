// Fixed template. Take counts from the authenticated snapshot, never free text.
export function finding(
  snapshot,
  { name, question, contraryEvidence, followUp },
) {
  const { from, to, version, queryId, environment, pending, suppressed } =
    snapshot;
  const indicator = snapshot.indicators?.find((item) => item.name === name);
  if (
    !indicator ||
    version !== 1 ||
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from % 86400000 ||
    to - from !== 86400000 ||
    ![queryId, environment, question, contraryEvidence, followUp].every(
      (v) => typeof v === "string" && v.trim() && v.length <= 1000,
    )
  )
    throw Error("Incomplete finding");
  const { good, bad, unknown, n } = indicator;
  if (
    ![good, bad, unknown, n, suppressed].every(
      (v) => Number.isSafeInteger(v) && v >= 0,
    ) ||
    n < 5 ||
    n !== good + bad + unknown ||
    (pending !== null && (!Number.isSafeInteger(pending) || pending < 0))
  )
    throw Error("Invalid finding counts");
  return {
    environment,
    question,
    name,
    release: indicator.release ?? "unknown",
    definition: version,
    queryId,
    window: [from, to],
    query: { window: "24h" },
    numerator: good,
    denominator: n,
    unknown,
    pending,
    suppressed,
    coverage: (good + bad) / n,
    freshAtCapture: snapshot.fresh === true,
    contraryEvidence,
    followUp,
  };
}
