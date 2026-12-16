import { test } from "node:test";
import assert from "node:assert/strict";
import { batches } from "./batches.mjs";

test("stable and progressive policies preserve every group and hard section break", () => {
  const groups = Array.from({ length: 105 }, (_, i) => i + "a".repeat(220));
  for (const policy of ["stable", "progressive"]) {
    const jobs = batches(groups, policy, new Set([33, 51]));
    assert.equal(jobs.map((j) => j.text).join("\n\n"), groups.join("\n\n"));
    for (const boundary of [33, 51])
      assert(jobs.some((j) => j.start === boundary));
    assert(jobs.every((j) => !j.oversize));
    assert.deepEqual(batches(groups, policy, new Set([33, 51])), jobs);
    if (policy === "progressive") assert.equal(jobs[0].end, 1);
  }
});
test("isolate oversized groups and keep short works together", () => {
  assert.equal(batches(["a", "b"]).length, 1);
  assert.deepEqual(
    batches(["a", "b".repeat(4600), "c"]).map((j) => j.oversize),
    [false, true, false],
  );
});
