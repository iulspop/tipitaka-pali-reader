import { expect, test } from "vitest";
import { preferredPeriod, periods } from "./period";

test("initial HTML defaults to 28 days and accepts only supported periods", () => {
  expect(preferredPeriod("")).toBe("28d");
  expect(preferredPeriod("__Host-tpr-period=60d")).toBe("28d");
  expect(preferredPeriod("other=__Host-tpr-period=1h")).toBe("28d");
  for (const p of periods)
    expect(preferredPeriod("other=x; __Host-tpr-period="+p+"; last=y")).toBe(p);
  expect(preferredPeriod("__Host-tpr-period=7d","1h")).toBe("1h");
});
