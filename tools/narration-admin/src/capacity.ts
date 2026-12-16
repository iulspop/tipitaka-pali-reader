type Sample = {
  state: string;
  job: string;
  started: number;
  ended: number | null;
  chars: number;
  actual: number | null;
};

export function recordingWork(attempts: Sample[]) {
  const jobs = attempts.filter(
    (a) =>
      a.state === "done" &&
      a.job.startsWith("takes/") &&
      a.ended != null &&
      a.ended > a.started &&
      a.chars > 0,
  );
  const count = jobs.length;
  if (count < 3) return null;
  const mean = (get: (a: Sample) => number) =>
    jobs.reduce((n, a) => n + get(a), 0) / count;
  return {
    count,
    ms: mean((a) => a.ended! - a.started),
    chars: mean((a) => a.chars),
    credits: jobs.every((a) => a.actual != null)
      ? mean((a) => a.actual!)
      : null,
  };
}

// A lower bound on capacity under uniform arrivals. Each cold listener
// requests distinct work. Do not substitute reused minutes for warm starts.
export function scenarios(
  work: NonNullable<ReturnType<typeof recordingWork>>,
  batches: number,
  slots: number,
  ceiling: number,
  budget: number | null,
) {
  if (!Number.isSafeInteger(batches) || batches < 1 || batches > 100) return [];
  return [1000, 10000].flatMap((listeners) =>
    [0, 20].map((warm) => {
      const calls = ((listeners * (100 - warm)) / 100) * batches;
      const required = (calls * work.ms) / 86400000;
      const chars = Math.ceil(calls * work.chars);
      const limits = [];
      if (required > ceiling) limits.push("Above account limit");
      else if (required > slots) limits.push("Above active slots");
      if (budget != null && chars > budget) limits.push("Above daily budget");
      return {
        listeners,
        warm,
        calls,
        required,
        chars,
        credits: work.credits == null ? null : Math.round(calls * work.credits),
        limits,
      };
    }),
  );
}
