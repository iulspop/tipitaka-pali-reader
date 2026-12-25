import test from "node:test";
import assert from "node:assert/strict";
import { journalHistory } from "./writer-history.mjs";

const start = Date.UTC(2026, 11, 27),
  close = start + 86400000;
const target = { table: "events_20261227_sun", stream: "a".repeat(32) };
const current = crypto.randomUUID(),
  previous = crypto.randomUUID();
const deployment = (at, id) => ({
  created_on: new Date(at).toISOString(),
  versions: [{ version_id: id, percentage: 100 }],
});
const history = [
  deployment(close, current),
  deployment(start - 60_000, previous),
];
const bindings = [
  { name: "DELIVERY_JOURNAL", type: "plain_text", text: "1" },
  { name: "STAGE", type: "plain_text", text: "production" },
  { name: "SUNDAY_FROM", type: "plain_text", text: "2026-12-27" },
  {
    name: "STATE",
    type: "r2_bucket",
    bucket_name: "tpr-telemetry-state-production",
  },
  { name: "STREAM_20261227_sun", type: "pipelines", pipeline: target.stream },
];
function review(list, older = bindings) {
  return journalHistory(target, close, close + 60000, current, (...cmd) => {
    if (cmd[1] === "deployments") return list;
    return { id: cmd[3], bindings: cmd[3] === previous ? older : [] };
  });
}
test("history pins split Sunday routing and checks every bound version, including rollbacks", () => {
  const result = review(history);
  assert.equal(result.releases, 2);
  const more = [
    history[0],
    deployment(start + 2000, previous),
    deployment(start + 1000, current),
    history[1],
  ];
  assert.notEqual(review(more).digest, result.digest);
  for (const change of [
    (b) => (b[0].text = "0"),
    (b) => (b[2].text = "2027-01-03"),
    (b) => (b[3].bucket_name = "different"),
    (b) => (b[4].name = "STREAM"),
    (b) => b.push({ ...b[4] }),
    (b) => b.pop(),
  ]) {
    const other = structuredClone(bindings);
    change(other);
    assert.throws(() => review(history, other));
  }
});
test("history rejects incomplete, reversed, ambiguous and split traffic releases", () => {
  for (const list of [
    history.slice(0, 1),
    history.slice().reverse(),
    [...history.slice(0, 1), ...history],
    [history[0], deployment(start, previous)],
    [
      history[0],
      {
        ...history[1],
        versions: [...history[0].versions, ...history[1].versions],
      },
    ],
  ])
    assert.throws(() => review(list));
});
