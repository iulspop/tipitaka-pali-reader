import { it, expect } from "vitest";
import { series, synthetic, total } from "./agentData";
import { agentSnapshot } from "./reportCache";
it("does not alias days, operators or reports", async () => {
  for (const [period, n] of [
    ["1h", 12],
    ["24h", 24],
    ["7d", 7],
    ["28d", 28],
  ] as const) {
    const rows = synthetic(period).sources.edge!.rows!;
    expect(series(rows)).toHaveLength(n);
    expect(
      series(rows)
        .flatMap((p) => p.values)
        .reduce((a, b) => a + b),
    ).toBe(total(rows));
  }
  const env = { QUERY: "1", AGENT_DASHBOARD: "on" };
  for (const role of ["operator", "support", "agent", "pending"])
    expect(await agentSnapshot(env, role, "1h")).toBeUndefined();
  expect(
    await agentSnapshot(env, "owner", "28d", "?window=28d&other=x"),
  ).toBeUndefined();
  expect(await agentSnapshot({}, "owner", "1h")).toBeUndefined();
  expect((await agentSnapshot(env, "analyst", "1h"))?.sources).toEqual({});
});
