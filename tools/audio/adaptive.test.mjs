import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  initializeWindows,
  updateWindow,
  horizon,
  nextSpan,
  demand,
  validWindow,
  retireWindows,
  windowReport,
} from "./adaptive.mjs";
import { initializeBooks, requestBook } from "./completion-queue.mjs";

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const q = (sql, ...args) => db.prepare(sql).all(...args);
  initializeWindows(q);
  initializeBooks(q);
  q("CREATE TABLE jobs(job,idx,doc,priority,state,owner,expires)");
  q("CREATE TABLE ledger(token,state,actual)");
  return q;
}
const id = "v2/doc";
const lease = {
  id,
  session: "a".repeat(24),
  seq: 1,
  elapsed: 0,
  groups: [
    [0, 0],
    [1, 30],
  ],
  network: "test",
};
test("time thresholds and congestion limit", (t) => {
  assert.deepEqual(
    [0, 29, 30, 119, 120, 599, 600].map(horizon),
    [60, 60, 120, 120, 180, 180, 300],
  );
  const q = fixture(t);
  assert.ok(validWindow(lease));
  assert.ok(
    !validWindow({
      ...lease,
      groups: [
        [0, 0],
        [1, 60],
      ],
    }),
  );
  updateWindow(q, lease, 0);
  updateWindow(
    q,
    {
      ...lease,
      seq: 2,
      elapsed: 30,
      groups: [
        [2, 0],
        [3, 65],
      ],
    },
    30000,
  );
  assert.deepEqual(demand(q, id, 30000, true), [[2, 0]]);
  assert.deepEqual(demand(q, id, 30000), [
    [2, 0],
    [3, 65],
  ]);
});
test("seek, shared demand, stop, expiry and migration preserve submitted jobs", (t) => {
  const q = fixture(t);
  requestBook(
    q,
    {
      doc: "doc",
      version: "v2",
      address: "guide",
      position: 0,
      total: 227,
      chars: 50000,
      remaining: 50000,
      legacy: false,
    },
    1,
  );
  retireWindows(q, 1);
  assert.equal(q("select state from books")[0].state, "idle");
  updateWindow(q, lease, 2);
  updateWindow(q, { ...lease, session: "b".repeat(24) }, 3);
  updateWindow(
    q,
    {
      ...lease,
      seq: 2,
      groups: [
        [220, 0],
        [222, 45],
      ],
    },
    4,
  );
  assert.deepEqual(demand(q, id, 4), [
    [0, 0],
    [220, 0],
    [1, 30],
    [222, 45],
  ]);
  assert.deepEqual(nextSpan(demand(q, id, 4), [[1]]), {
    start: 220,
    end: 221,
    seconds: 0,
  });
  const idx = JSON.stringify([
    220,
    0,
    0,
    null,
    [220, 221],
    null,
    "v2",
    true,
    "completion",
    [220, 221],
  ]);
  for (const state of ["running", "offered"])
    q(
      "insert into jobs values(?,?,?,3,?,'upgrade:doc',99999)",
      state,
      idx,
      "doc",
      state,
    );
  updateWindow(q, { ...lease, seq: 3, stop: true }, 5);
  assert.equal(updateWindow(q, lease, 6), false);
  retireWindows(q, 6);
  assert.deepEqual(
    q("select expires from jobs").map((r) => r.expires),
    [99999, 6],
  );
  assert.deepEqual(demand(q, id, 6), lease.groups);
  assert.deepEqual(demand(q, id, 60003), []);
});
test("usage counts only reported playback of the correct version", (t) => {
  const q = fixture(t);
  q("INSERT INTO ledger VALUES('token','done',10)");
  q("INSERT INTO generated_groups VALUES('token',?,0,1,NULL,1)", id);
  updateWindow(q, { ...lease, script: "roman" }, 2);
  assert.equal(windowReport(q, 2).unheardCredits, 10);
  updateWindow(q, { ...lease, seq: 2, script: "kannada" }, 3);
  assert.equal(windowReport(q, 3).heard, 1);
});
