// Run with Node and a Python interpreter with datafusion installed.
// This intercepts the generated SQL locally. No provider credentials.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { receiptSums } from "../ingest/receipt-sums.mjs";
import { retirementCounts } from "../queries/basin.mjs";
const start = Date.UTC(2026, 11, 21);
const env = {
  STAGE: "production",
  ACCOUNT: "a".repeat(32),
  QUERY: "1",
  SQL_TOKEN: "fixture",
  CATALOG_LAYOUT: "weekly",
  TABLES: "events_20261221",
  MAX_TABLE_BYTES: "10000000",
  PROJECTED_CENTS: "120",
  STATE: { get: async () => null, put: async () => ({ etag: "ok" }) },
};
const rows = Array.from({ length: 105 }, (_, i) => ({
  producer: "reader",
  origin: "reader",
  received_day: "2026-12-21",
  event_id: i.toString(16).padStart(32, "0"),
  received_at_ms: start + i,
}));
rows.push(rows[1]);
const original = globalThis.fetch;
try {
  globalThis.fetch = async (_, opts) => {
    const { query } = JSON.parse(opts.body);
    const child = spawnSync(
      process.env.PYTHON || "python3",
      [
        "-c",
        `
import json, sys, pyarrow as pa
from datafusion import SessionContext
data=json.load(sys.stdin)
ctx=SessionContext()
ctx.sql("CREATE SCHEMA tpr").collect()
ctx.register_record_batches("tpr.events_20261221", [pa.Table.from_pylist(data["rows"]).to_batches()])
print(json.dumps(ctx.sql(data["query"]).to_pylist()))
`,
      ],
      { input: JSON.stringify({ query, rows }), encoding: "utf8" },
    );
    if (child.status !== 0) throw Error(child.stderr || String(child.error));
    return Response.json({
      success: true,
      result: { rows: JSON.parse(child.stdout), metrics: { bytes_scanned: 1 } },
    });
  };
  const result = await retirementCounts(env, start, start + 7 * 86400000);
  const { sumA, sumB } = await receiptSums(rows);
  assert.deepEqual(result.rows, [
    {
      received_day: "2026-12-21",
      producer: "reader",
      origin: "reader",
      n: rows.length,
      oldest: start,
      newest: start + 104,
      sum_a: sumA,
      sum_b: sumB,
    },
  ]);
  console.log(
    "DataFusion and intake agree on both sums for 106 synthetic receipts.",
  );
} finally {
  globalThis.fetch = original;
}
