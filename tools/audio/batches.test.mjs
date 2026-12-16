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

import { splitInput } from "./batches.mjs";
test("oversized groups cut at natural boundaries without breaking Unicode or offsets", () => {
  const first = "ā".repeat(3000);
  const text = first + "\n\n" + "😄".repeat(3000) + " is long.";
  const parts = splitInput(text);
  assert.equal(parts[0].text, first);
  assert.equal(parts[1].start, 3002);
  for (const p of parts) {
    assert(p.text.length <= 4500 && p.text.isWellFormed());
    assert.equal(text.slice(p.start, p.start + p.text.length), p.text);
  }
});

import { missingRun } from "./batches.mjs";
test("new paid windows stop at available groups and section boundaries", () => {
  const window = { start: 2, end: 10 };
  const rows = Array.from({ length: 12 }, () => []);
  rows[3] = [{}];
  rows[8] = [{}];
  assert.deepEqual(missingRun(window, 5, rows, [6], false), [4, 6]);
  assert.deepEqual(missingRun(window, 6, rows, [6], false), [6, 8]);
  assert.deepEqual(missingRun(window, 4, rows, [6], true), [4, 8]);
  assert.deepEqual(missingRun(window, 5, [], [6], true), [2, 10]);
});
