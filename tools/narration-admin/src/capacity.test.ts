import { expect, test } from "vitest";
import { recordingWork, scenarios } from "./capacity";
const job = {
  state: "done",
  job: "takes/a",
  started: 100,
  ended: 64900,
  chars: 3000,
  actual: 1320,
};
const work = recordingWork([job, job, job])!;
test("excludes cached, private, failed and unfinished work and withholds incomplete costs", () => {
  expect(
    recordingWork([
      job,
      job,
      { ...job, job: "private/trials/x" },
      { ...job, state: "cached" },
      { ...job, state: "uncertain" },
      { ...job, ended: null },
    ]),
  ).toBeNull();
  expect(recordingWork([job, job, { ...job, actual: null }])).toEqual({
    ...work,
    credits: null,
  });
});
test("compares distinct daily starts against effective slots, account ceiling and optional budget", () => {
  const rows = scenarios(work, 1, 1, 5, null);
  expect(rows[0]).toMatchObject({ required: 0.75, limits: [] });
  expect(rows[3]).toMatchObject({
    calls: 8000,
    required: 6,
    chars: 24000000,
    credits: 10560000,
    limits: ["Above account limit"],
  });
  expect(scenarios(work, 2, 1, 5, 0)[0].limits).toEqual([
    "Above active slots",
    "Above daily budget",
  ]);
  expect(scenarios(work, NaN, 1, 5, null)).toEqual([]);
});
