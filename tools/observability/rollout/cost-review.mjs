// Offline review of operator-attributed invoice lines. Never infer cost
// from list prices or change the deployed budget from a local file.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { budgetState } from "../contracts/budget.mjs";

export const meters = [
  "basinIngest",
  "basinScans",
  "workerRequests",
  "workerCpu",
  "r2Storage",
  "r2ClassA",
  "r2ClassB",
];
const valid = (n) => Number.isSafeInteger(n) && n >= 0;
function sum(...amounts) {
  const n = amounts.reduce((a, b) => a + b, 0);
  if (!amounts.every(valid) || !valid(n)) throw Error("Invalid USD micros");
  return n;
}
export function reviewCost(input, now = Date.now()) {
  const { from, to, through, finalized, lines, forecastMicros } = input;
  if (
    ![from, to, through, now].every(valid) ||
    from >= through ||
    through > to ||
    through > now ||
    typeof finalized !== "boolean" ||
    (finalized && through !== to) ||
    to - from < 28 * 86400000 ||
    to - from > 31 * 86400000
  )
    throw Error("Expected a billing cycle and an elapsed observation period");
  if (
    !Array.isArray(lines) ||
    lines.length !== meters.length ||
    !meters.every((m) => lines.some((l) => l.meter === m))
  )
    throw Error("Supply each billing meter exactly once");
  let actual = 0,
    maintenance = 0,
    agents = 0;
  for (const line of lines) {
    const { billed, baseline, maintenanceMicros, agentMicros, evidence } = line;
    if (
      typeof evidence !== "string" ||
      !evidence.trim() ||
      !valid(billed) ||
      !valid(baseline) ||
      baseline > billed
    )
      throw Error("Missing evidence or inconsistent same-period baseline");
    const incremental = billed - baseline;
    // These are disjoint portions of the meter, never additional charges.
    if (sum(maintenanceMicros, agentMicros) > incremental)
      throw Error("Overlapping cost attribution");
    actual = sum(actual, incremental);
    maintenance = sum(maintenance, maintenanceMicros);
    agents = sum(agents, agentMicros);
  }
  if (!valid(forecastMicros)) throw Error("Missing forecast");
  const riskMicros = Math.max(actual, forecastMicros);
  return {
    from,
    to,
    through,
    finalized,
    actualMicros: actual,
    maintenanceMicros: maintenance,
    agentMicros: agents,
    forecastMicros,
    action: budgetState({ PROJECTED_CENTS: Math.floor(riskMicros / 10000) }),
    underMonthlyTarget: finalized ? actual < 5000000 : null,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const report = reviewCost(JSON.parse(readFileSync(process.argv[2], "utf8")));
  console.log(JSON.stringify(report, null, 2));
  if (report.action !== "normal") process.exitCode = 1;
}
