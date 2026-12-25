import { journeys } from "../contracts/events.mjs";
import { score, trialTarget } from "./analysis.mjs";

// Reuse the investigation's single bounded read. Match time on either side
// of a trusted deployment, ending before any rollback or replacement.
export function releaseComparisons(
  history,
  results,
  journey,
  from,
  to,
  now,
  build,
) {
  const end = Math.min(to, now - journeys[journey] - 900000);
  const attempts = results.filter(
    (r) => r.name === journey && r.origin === "reader",
  );
  const pairs = [];
  for (let i = history.length - 1; i > 0 && pairs.length < 3; i--) {
    const current = history[i],
      previous = history[i - 1];
    if (current.at <= from) break;
    if (
      current.at >= end ||
      previous.build === current.build ||
      (build && current.build !== build)
    )
      continue;
    const width = Math.min(
      current.at - Math.max(from, previous.at),
      Math.min(end, history[i + 1]?.at ?? end) - current.at,
    );
    const side = (build, start) => {
      const rows = attempts.filter(
        (r) =>
          r.release === build &&
          r.started >= start &&
          r.started < start + width,
      );
      const versions = [
        ...new Set(rows.map((r) => r.measurement_version ?? null)),
      ];
      const { n, good, bad, unknown, excluded, conservative } = score(
        rows,
        trialTarget(journey),
      );
      return {
        build,
        from: start,
        to: start + width,
        versions,
        n,
        good,
        bad,
        unknown,
        excluded,
        conservative,
      };
    };
    const before = side(previous.build, current.at - width);
    const after = side(current.build, current.at);
    const incompatible = [before, after].some((s) =>
      s.versions.some((v) => v !== 1),
    );
    const sparse = before.n < 5 || after.n < 5;
    pairs.push({
      before,
      after,
      rollback: current.rollback,
      incompatible,
      sparse,
      change:
        incompatible || sparse
          ? null
          : after.conservative - before.conservative,
    });
  }
  return pairs;
}
