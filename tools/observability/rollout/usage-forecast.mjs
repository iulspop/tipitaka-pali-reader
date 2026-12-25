// Account-level adaptive analytics are estimates. Never treat an empty
// response, a clipped page, or an unsupported operation as free activity.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { journalCost } from "./journal-cost.mjs";

const day = 86400000;
const reads = new Set([
  "GetObject",
  "HeadObject",
  "HeadBucket",
  "GetBucketLocation",
  "GetBucketLifecycleConfiguration",
]);
const writes = new Set([
  "ListObjects",
  "ListBuckets",
  "PutObject",
  "PutBucket",
  "PutBucketLifecycleConfiguration",
  "UploadPart",
  "CreateMultipartUpload",
  "CompleteMultipartUpload",
]);

export function usageForecast(input, sample, now = Date.now()) {
  const start = Date.parse(sample.from),
    end = Date.parse(sample.to);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start % day !== 0 ||
    end - start < 31 * day ||
    end - start >= 32 * day ||
    end > now ||
    now - end > day ||
    !Array.isArray(sample.operations) ||
    !sample.operations.length ||
    sample.operations.length >= 5000
  )
    throw Error("Supply 31 complete UTC days and recent usage");
  const days = new Map(),
    seen = new Set();
  for (const row of sample.operations) {
    if (!Array.isArray(row) || row.length !== 3) throw Error("Invalid usage");
    const [date, operation, count] = row;
    const at = Date.parse(date),
      key = date + "/" + operation;
    if (
      !(at >= start && at < end) ||
      new Date(at).toISOString().slice(0, 10) !== date ||
      typeof operation !== "string" ||
      !operation ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      seen.has(key)
    )
      throw Error("Invalid or duplicate operation count");
    seen.add(key);
    const pair = days.get(at) ?? [0, 0];
    // Count deletes and unfamiliar operations against both allowances.
    if (!reads.has(operation)) pair[0] += count;
    if (!writes.has(operation)) pair[1] += count;
    days.set(at, pair);
  }
  const peak = [0, 1].map((i) =>
    Math.max(
      ...Array.from(days, ([at, pair]) =>
        Math.ceil((pair[i] * day) / Math.min(day, end - at)),
      ),
    ),
  );
  if (!peak.every((n) => Number.isSafeInteger(n) && n > 0))
    throw Error("Incomplete account usage");
  // Reserve two times peak demand every day across the whole account.
  const journalForecast = {
    dailyBatches: { reader: 200, audio: 200, feedback: 200 },
    monthlyRetries: 10000,
    classAHeadroom: Math.max(0, 1000000 - 62 * peak[0]),
    classBHeadroom: Math.max(0, 10000000 - 62 * peak[1]),
  };
  const project = (plan) => journalCost({ ...input, journalForecast: plan });
  const capacity = project({
    ...journalForecast,
    dailyBatches: { reader: 3000, audio: 3000, feedback: 3000 },
  });
  return {
    from: sample.from,
    to: sample.to,
    reportingDays: days.size,
    peak,
    journalForecast,
    ...project(journalForecast),
    capacity: capacity.forecast,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [config, usage, out] = process.argv.slice(2);
  const load = (path) => JSON.parse(readFileSync(path, "utf8"));
  const input = load(config);
  const result = usageForecast(input, load(usage));
  console.log(JSON.stringify(result, null, 2));
  if (result.forecast.projectedCents >= 350) process.exitCode = 1;
  else if (out)
    writeFileSync(
      out,
      JSON.stringify(
        { ...input, journalForecast: result.journalForecast },
        null,
        2,
      ),
      { flag: "wx", mode: 0o600 },
    );
}
