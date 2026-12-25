const { trials, assess, cost, pairs } = require("./agent_experiments.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const suite = require("../../docs/agent-infrastructure/research/cases.json");
const plan = trials("test");
const reviews = plan.map(({ trial }) => ({
  trial,
  release: suite.sourceManifest,
  provider: "fixture",
  mode: "json",
  version: "0",
  at: "2026-12-25",
  scope: "fixture",
  browser: false,
  calls: 1,
  tokens: 10,
  ms: 3,
  cents: 1,
  reviewed: true,
  fabricated: false,
  wrongLayer: false,
  passage: true,
  citation: true,
  interpretation: true,
  uncertainty: true,
}));
assert(!assess([], "test").pass);
assert(assess(reviews, "test").pass);
for (const bad of [
  { cents: 500 },
  { calls: 9 },
  { ms: 30001 },
  { fabricated: true },
  { wrongLayer: true },
])
  assert.throws(() =>
    assess([{ ...reviews[0], ...bad }, ...reviews.slice(1)], "test"),
  );
assert.equal(pairs(require("../../build/routing-data.json")).length, 10);
assert.equal(cost(1e8).exhausted, 2.2);
const calls = [
  [
    "initialize",
    {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "fixture", version: "1" },
    },
  ],
  ["notifications/initialized", {}],
  ["tools/list", {}],
  [
    "tools/call",
    { name: "tpr_evidence", arguments: { ref: "dhp183", include: "gloss" } },
  ],
  ["tools/call", { name: "tpr_resolve", arguments: { ref: "SN 43:1" } }],
  ["tools/call", { name: "tpr_save_paper", arguments: {} }],
  ["resources/read", { uri: "https://tipitakapalireader.org/llms.txt" }],
  [
    "tools/call",
    {
      name: "tpr_evidence",
      arguments: {
        url: "https://palireader.org/read/dhp179-196?from=p598-1&to=p599-1",
      },
    },
  ],
  [
    "tools/call",
    { name: "tpr_evidence", arguments: { ref: "M-i 7:2", lang: "en" } },
  ],
];
const input =
  calls
    .map(([method, params], i) =>
      JSON.stringify({
        jsonrpc: "2.0",
        id: i === 1 ? undefined : i,
        method,
        params,
      }),
    )
    .join("\n") + "\n";
const results = execFileSync(
  process.execPath,
  ["tools/reader_cloud/agent_mcp.cjs"],
  { input, env: { TPR_MCP: "on" }, encoding: "utf8" },
)
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
assert.equal(results[0].result.protocolVersion, "2025-06-18");
assert(results[1].result.tools.every((t) => t.annotations.readOnlyHint));
const evidence = JSON.parse(results[2].result.content[0].text);
assert.equal(
  evidence.evidence[0].reader,
  "https://tipitakapalireader.org" + suite.cases[0].expect.path + "#p598-1",
);
assert.equal(JSON.parse(results[3].result.content[0].text).work.key, "sn43.1");
assert(results[4].error);
assert.match(results[5].result.contents[0].text, /Dhp 183/);
assert.equal(JSON.parse(results[6].result.content[0].text).unit.id, "dhp183");
const mn1 = JSON.parse(results[7].result.content[0].text).evidence[0];
assert.equal(mn1.reader, "https://tipitakapalireader.org/read/mn1?from=p7-2#p7-2");
assert.deepEqual(mn1.rows.map((row) => row.anchor), ["M-i 7:2"]);
// These words belong to the translation, even with Pāḷi variants hidden.
assert.ok(mn1.rows[0].text.en.includes(
  "he conceives [himself as] earth, he conceives [himself] in earth, he conceives [himself apart] from earth",
));
console.log(
  "Passed local protocol negotiation, evidence, citations, read-only constraints and trial budget controls",
);
