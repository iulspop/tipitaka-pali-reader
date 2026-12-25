// Same approved template for the synthetic rehearsal and a future daily reader.
import { DatabaseSync } from "node:sqlite";
import { loadWeeks } from "./weekly-sqlite.mjs";
import { fixtures, fixtureClock } from "./synthetic.mjs";
import { analytics, week } from "../queries/basin.mjs";
import { finding } from "../queries/finding.mjs";
import { createHash } from "node:crypto";
const rows = [...fixtures(10)].map((row) => ({
  ...row,
  release: "0123456789abcdef",
}));
const clock = fixtureClock + 86400000;
const memory = new Map();
const env = {
  STAGE: "offline synthetic",
  AGENTS: "1",
  QUERY: "1",
  SQL_TOKEN: "offline",
  TABLES: week(fixtureClock),
  MAX_TABLE_BYTES: 1e6,
  STATE: {
    async get(k) {
      const v = memory.get(k);
      return v ? new Response(v) : null;
    },
    async put(k, v) {
      memory.set(k, v);
      return { etag: "offline" };
    },
  },
};
const db = new DatabaseSync(":memory:");
loadWeeks(db, [env.TABLES], rows);
const realFetch = globalThis.fetch;
let summary;
try {
  globalThis.fetch = async (_url, opts) => {
    const { query } = JSON.parse(opts.body);
    return Response.json({
      success: true,
      result: { rows: db.prepare(query).all() },
    });
  };
  const run = () =>
    analytics(
      new Request("https://offline.invalid/api/analytics/query", {
        method: "POST",
        body: JSON.stringify({ window: "24h" }),
      }),
      env,
      "agent",
      clock,
    );
  summary = await (await run()).json();
  if ((await (await run()).json()).queryId !== summary.queryId)
    throw Error("Unstable daily snapshot");
  env.AGENTS = "0";
  if ((await run()).ok) throw Error("Cached result survived revocation");
  if (memory.get("agent/2026-12-23") !== "2") throw Error("Quota missing");
} finally {
  globalThis.fetch = realFetch;
}
const result = finding(summary, {
  question:
    "Did requested George narration start within 15 seconds without fallback?",
  name: "narration.start",
  contraryEvidence:
    "The fixture deliberately correlates browser family and cache misses. It cannot identify the cause.",
  followUp:
    "Replay identical warm and cold fixtures on each browser with a stub provider.",
});
result.reproducibleInput = createHash("sha256")
  .update(JSON.stringify(rows))
  .digest("hex");
if (result.release !== "0123456789abcdef")
  throw Error("Missing fixture release");
if (result.numerator !== 400 || result.denominator !== 500 || result.unknown)
  throw Error("Unexpected evidence");
// Independent reference for these one-start, one-finish fixture traces only.
// No Worker query builder, pairing, grading or rollup code is shared.
const reference = db
  .prepare(
    `
  SELECT COUNT(*) AS attempts, COUNT(f.event_id) AS finished,
         SUM(CASE WHEN f.outcome='success' AND f.delivered_voice='george'
                   AND f.occurred_at_ms-s.occurred_at_ms BETWEEN 0 AND 15000
                   THEN 1 ELSE 0 END) AS timely
    FROM tpr.${env.TABLES} s LEFT JOIN tpr.${env.TABLES} f
      ON s.trace_id=f.trace_id AND s.span_id=f.span_id AND f.phase='finish'
     AND s.name=f.name AND s.release=f.release
   WHERE s.name='narration.start' AND s.phase='start' AND s.release=?
     AND s.received_at_ms>=? AND s.received_at_ms<?`,
  )
  .get(result.release, ...result.window);
db.close();
if (
  reference.attempts !== result.denominator ||
  reference.timely !== result.numerator ||
  reference.attempts - reference.finished !== result.unknown
)
  throw Error("Independent SQL count mismatch");
console.log(JSON.stringify(result, null, 2));

// The export path only accepts the generated fixture above. No event input,
// credentials, deployment config or live snapshot can be supplied by the caller.
if (process.argv[2] === "--export") {
  const { mkdir, readFile, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { columns, enums, bounds, journeys, reader, service } =
    await import("../contracts/events.mjs");
  const { definitions } = await import("../queries/population.mjs");
  const { trialTarget, cachedStart } = await import("../queries/analysis.mjs");
  const { fieldCatalog } = await import("../contracts/catalog.mjs");
  const directory = process.argv[3];
  if (!directory || process.argv.length !== 4)
    throw Error("Supply a new export directory");
  await mkdir(directory, { mode: 0o700 });
  const objectives = Object.fromEntries(
    Object.entries(journeys).map(([name, limitMs]) => [
      name,
      { definition: definitions[name], limitMs, target: trialTarget(name) },
    ]),
  );
  objectives["narration.cached"] = {
    definition: "cached_start_v1",
    ...cachedStart,
    target: trialTarget("narration.cached"),
  };
  objectives.continuity = {
    definition: "continuity_v1",
    target: trialTarget("continuity"),
    unit: "intended foreground milliseconds",
    bad: "stalled milliseconds",
  };
  const contract = {
    version: 1,
    columns,
    enums,
    bounds,
    reader,
    service,
    objectives,
    catalog: fieldCatalog(),
  };
  const files = {
    "contract.json": JSON.stringify(contract, null, 2),
    "events.json": JSON.stringify(rows),
    "finding.json": JSON.stringify(result, null, 2),
    "replay.py": await readFile(new URL("./replay.py", import.meta.url)),
    "README.txt":
      "TPR synthetic narration review v1\n\nRun python3 -I replay.py from this directory with SQLite 3.37 or newer. No packages, account or network are required. Compare the result with finding.json. contract.json describes the exported fields and seven shadow objectives. events.json contains generated data only. The static replay checks the one-start, one-finish fixture. It cannot assess live service health. Checksums detect accidental changes. They do not authenticate a sender.\n",
  };
  const sha256 = {};
  for (const [name, bytes] of Object.entries(files)) {
    await writeFile(join(directory, name), bytes, { flag: "wx", mode: 0o600 });
    sha256[name] = createHash("sha256").update(bytes).digest("hex");
  }
  await writeFile(
    join(directory, "manifest.json"),
    JSON.stringify({ version: 1, synthetic: true, sha256 }, null, 2),
    { flag: "wx", mode: 0o600 },
  );
}
