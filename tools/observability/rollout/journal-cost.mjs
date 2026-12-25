// Forecast only. R2 Standard rounds operations up to whole millions.
// https://developers.cloudflare.com/r2/pricing/
// Use the least remaining operations before the next billed unit across the
// affected cycles, after reserving every other account workload. Never assume
// the account's free allowance is available to TPR.
import { writeAttempts } from "../ingest/contention.mjs";
import { budgetState } from "../contracts/budget.mjs";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const million = 1000000;
const units = (n, remaining) =>
  Math.max(0, Math.ceil((n - remaining) / million));
function count(n, max) {
  if (!Number.isSafeInteger(n) || n < 0 || n > max)
    throw Error("Invalid delivery forecast");
  return n;
}
export function journalCost(input) {
  const { journalForecast: plan, sundayFrom } = input;
  const base = count(input.projectedCents, 1000000);
  if (!plan) throw Error("Missing journalForecast for active collection");
  const a = count(plan.classAHeadroom, million);
  const b = count(plan.classBHeadroom, 10 * million);
  // 31 days. Every scheduled tick can send both a probe and a deployment.
  const scheduled = 24 * 6 * 2;
  const ordinary = ["reader", "feedback", "audio"].reduce(
    (n, k) => n + count(plan.dailyBatches?.[k], 3000),
    0,
  );
  const batches = (ordinary + scheduled) * 31;
  // Five producers. Up to five Mondays plus a prior week's carry-over per
  // layout. Two daily closure runs for seven days, one pre-removal and two sealed inspections
  // reading each journal twice. Maintenance beyond this goes in the base.
  const journals = 5 * 6 * (sundayFrom === undefined ? 1 : 2);
  // Each destination writes two fence records, two observations three writer claims and one signed freeze. Read it back once and check
  // it twice at each sealed inspection. SQL and bucket listing stay in base.
  const destinations = journals / 5;
  const updates = batches * 2 + journals + 8 * destinations;
  // Two dates per run, including a possible retry, four non-probe producers.
  const dailyReview = 31 * 2 * 2 * 4;
  // Three fence inventories plus intent reads and two fence reads at each inspection.
  // Reserve 120 reads per destination for repeated proof and writer removal inspections, plus three freeze checks.
  const readOnly = journals * (2 * 7 * 2 - 1 + 3 * 2) + destinations * (4 + 3 * 5 + 3 + 3 * 2 + 120 + 3) + dailyReview;
  function scenario(retries) {
    const writes = updates + retries;
    const reads = writes + readOnly;
    const extraCents = units(writes, a) * 450 + units(reads, b) * 36;
    const projectedCents = base + extraCents;
    return {
      writes,
      reads,
      extraCents,
      projectedCents,
      action: budgetState({ PROJECTED_CENTS: String(projectedCents) }),
    };
  }
  const maxRetries = updates * (writeAttempts - 1);
  return {
    batches,
    forecast: scenario(count(plan.monthlyRetries, maxRetries)),
    allAttempts: scenario(maxRetries),
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = journalCost(JSON.parse(readFileSync(process.argv[2], "utf8")));
  console.log(JSON.stringify(result, null, 2));
  if (result.forecast.projectedCents >= 350) process.exitCode = 1;
}
