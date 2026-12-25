import { expect, test } from "vitest";
import { coverageWarning } from "./coverageWarning";

const saved = {
  fresh: false, missingProbes: 1, incompleteDates: [], partialToday: 0,
  refusedToday: { invalid: 0, limited: 0, unavailable: 0 },
  receipts: { last: 0, date: "2026-12-23", overdue: false, incomplete: true,
    firstReport: 1798162200000, liveGap: false },
};

test("stale report awaiting its first daily check has no evidence of lost activity", () => {
  expect(coverageWarning(saved)).toBeUndefined();
});
test("delivery gaps still warn even with a pending check", () => {
  expect(coverageWarning({...saved, incompleteDates: ["2026-12-23"]})).toBeTruthy();
  expect(coverageWarning({...saved, receipts:{...saved.receipts, liveGap:true}})).toBeTruthy();
  expect(coverageWarning({...saved, partialToday:1})).toBeTruthy();
  expect(coverageWarning({...saved, refusedToday:{...saved.refusedToday, unavailable:1}})).toBeTruthy();
});
