import test from "node:test";
import assert from "node:assert/strict";
import { checkPipelineMetrics } from "./pipeline-metrics.mjs";

const account = "a".repeat(32),
  pipelineId = "b".repeat(32),
  sinkId = "c".repeat(32),
  streamId = "d".repeat(32);
const target = {
  account,
  table: "events_20261221",
  pipeline: pipelineId,
  sink: sinkId,
  stream: streamId,
};
const closed = Date.UTC(2026, 11, 28);
const sample = {
  op: [
    {
      dimensions: { pipelineId, streamId },
      sum: { recordsIn: 10, decodeErrors: 0 },
    },
  ],
  sink: [{ dimensions: { pipelineId, sinkId }, sum: { recordsWritten: 10 } }],
  dropped: [],
};
function run(series, rows = 10, errors = null) {
  return checkPipelineMetrics(
    target,
    rows,
    closed,
    closed + 1900,
    "fixture",
    async (_, opts) => {
      const { query } = JSON.parse(opts.body);
      if (
        !query.includes('datetime_geq:"2026-12-21T00:00:00Z"') ||
        !query.includes('datetime_lt:"2026-12-28T00:00:01Z"')
      )
        throw Error();
      return Response.json({
        errors,
        data: { viewer: { accounts: [series] } },
      });
    },
  );
}
test("pipeline totals are restricted to the original input and output through a complete post-fence second", async () => {
  assert.deepEqual(await run(sample), {
    until: closed + 1000,
    input: 10,
    output: 10,
  });
  for (const change of [
    (s) => (s.op[0].dimensions.streamId = sinkId),
    (s) => (s.sink[0].dimensions.pipelineId = streamId),
    (s) => s.op[0].sum.decodeErrors++,
    (s) => (s.sink[0].sum.recordsWritten = 5),
    (s) => s.op.push(s.op[0]),
    (s) => (s.op.length = 0),
    (s) => s.dropped.push({ count: 1 }),
  ]) {
    const series = structuredClone(sample);
    change(series);
    await assert.rejects(run(series), /disagree/);
  }
  await assert.rejects(run(sample, 10, [{ message: "partial" }]), /Incomplete/);
  await assert.rejects(
    checkPipelineMetrics(target, 10, closed, closed + 999, "fixture"),
    /post-fence/,
  );
});
test("an empty destination without a series has no measured counts", async () => {
  assert.deepEqual(await run({ op: [], sink: [], dropped: [] }, 0), {
    until: closed + 1000,
    input: null,
    output: null,
  });
  await assert.rejects(run(sample, 0), /disagree/);
});
