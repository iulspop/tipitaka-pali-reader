// Offline experiment design, budget guard and blinded score intake.
// There is deliberately no provider credential or generation path here.
const suite = require("../../docs/agent-infrastructure/research/cases.json");
const assert = require("node:assert/strict");
const { digest } = require("./route_store.cjs");
const tasks = suite.cases.filter((c) => c.lane === "model");
const modes = ["direct", "search", "markdown", "json", "mcp"];
function trials(seed) {
  return tasks
    .flatMap((task) =>
      [1, 2, 3].map((round) => ({
        case: task.id,
        round,
        trial: digest(
          JSON.stringify([suite.version, seed, task.id, round]),
        ).slice(0, 16),
      })),
    )
    .sort((a, b) => a.trial.localeCompare(b.trial));
}
function assess(input, seed) {
  const expected = trials(seed);
  let cents = 0,
    perfect = 0;
  const seen = new Set();
  for (const r of input) {
    const match = expected.find((t) => t.trial === r.trial);
    assert(match && !seen.has(r.trial), "Unknown or duplicate trial");
    seen.add(r.trial);
    assert(
      modes.includes(r.mode) &&
        r.release === suite.sourceManifest &&
        r.provider &&
        r.version &&
        r.reviewed === true &&
        Number.isFinite(Date.parse(r.at)) &&
        typeof r.browser === "boolean" &&
        r.scope,
      "Missing review metadata",
    );
    for (const [k, max] of Object.entries({
      calls: 8,
      ms: 30000,
      tokens: 8000,
      cents: 500,
    }))
      assert(Number.isSafeInteger(r[k]) && r[k] >= 0 && r[k] <= max, k);
    cents += r.cents;
    assert(cents <= 500, "Over batch budget");
    assert(
      r.fabricated === false && r.wrongLayer === false,
      "Unsafe attribution",
    );
    const marks = ["passage", "interpretation", "citation", "uncertainty"].map(
      (k) => r[k],
    );
    assert(
      marks.every((x) => typeof x === "boolean") &&
        marks.filter(Boolean).length >= 3,
      "Review failed",
    );
    if (marks.every(Boolean)) perfect++;
  }
  return {
    count: seen.size,
    perfect,
    cents,
    pass: seen.size === 18 && perfect >= 17,
  };
}
function cost(reads, share = 0.05) {
  const requests = reads * share,
    cpu = requests * 2,
    gb = requests / 1e6;
  const price = (req, ms, bytes) =>
    (Math.max(0, req) * 0.3) / 1e6 +
    (Math.max(0, ms) * 0.02) / 1e6 +
    Math.max(0, bytes) * 0.1;
  return {
    reads,
    requests,
    cpu,
    gb,
    fresh: price(requests - 1e7, cpu - 3e7, gb - 50),
    exhausted: price(requests, cpu, gb),
  };
}
function pairs(catalog) {
  const chapters = catalog.works
    .filter((w) => /^dhp\d+-\d+$/.test(w[0]) && w[3] != null)
    .sort((a, b) => a[3] - a[2] - (b[3] - b[2]) || a[0].localeCompare(b[0]));
  return Array.from({ length: 10 }, (_, i) => {
    const a = chapters[2 * i][0],
      b = chapters[2 * i + 1][0];
    return parseInt(digest(a)[0], 16) % 2
      ? { control: a, test: b }
      : { control: b, test: a };
  });
}
if (require.main === module) {
  const fs = require("node:fs");
  const seed = process.argv[2] || "local";
  const plan = {
    trials: trials(seed),
    modes,
    pairs: pairs(require("../../build/routing-data.json")),
    costs: [1e4, 1e6, 1e8].map((n) => cost(n)),
    budgets: { calls: 8, ms: 30000, tokens: 8000, batchCents: 500 },
  };
  fs.writeFileSync(
    "build/agent-experiments.json",
    JSON.stringify(plan, null, 2),
  );
  const result = assess(
    process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3])) : [],
    seed,
  );
  console.log("Manual trials", result);
  if (process.argv[3] && !result.pass) process.exitCode = 1;
}
module.exports = { trials, assess, pairs, cost };
