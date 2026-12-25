import { test, expect, vi, afterEach } from "vitest";
import { dashboardQuery, initialOverview } from "./reportCache";
const start = Date.UTC(2026, 11, 24, 12, 1);
afterEach(() => vi.useRealTimers());
function setup() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
  const store = new Map<string, string>();
  const env = {
    QUERY: "1",
    GEOGRAPHY: "1",
    PROJECTED_CENTS: "150",
    STATE: {
      async get(key: string) {
        const value = store.get(key);
        return value
          ? { etag: value, json: async () => JSON.parse(value) }
          : null;
      },
      async put(key: string, value: string, opt: R2PutOptions) {
        const pre = opt.onlyIf as R2Conditional;
        if (pre.etagMatches !== store.get(key)) return null;
        store.set(key, value);
        return {};
      },
    } as unknown as R2Bucket,
  };
  const live = vi.fn(async () =>
    Response.json({
      version: 1,
      window: "28d",
      journey: "narration.start",
      to: Math.floor(Date.now() / 300000) * 300000,
      visible: Date.now(),
      fresh: true,
      indicators: [],
      examples: [{ trace_id: "private-trace" }],
      canInspect: true,
    }),
  );
  function run(role = "owner", extra = {}, page = "overview") {
    return dashboardQuery(
      new Request("https://admin.invalid/api/analytics/query", {
        method: "POST",
        headers: { "X-TPR-Dashboard": page },
        body: JSON.stringify({
          version: 1,
          window: "28d",
          journey: "narration.start",
          measure: "attempt_counts",
          filters: [],
          group_by: [],
          ...extra,
        }),
      }),
      env,
      role,
      live,
    );
  }
  return { store, env, live, run };
}
test("role-scoped server snapshots skip repeat scans and never persist examples", async () => {
  const { env, live, store, run } = setup();
  await run();
  expect([...store.values()].join()).not.toContain("private-trace");
  expect((await run()).headers.get("X-TPR-Cache")).toBe("hit");
  expect(live).toHaveBeenCalledTimes(1);
  expect((await initialOverview(env, "owner", "28d"))?.report.canInspect).toBe(
    false,
  );
  expect(await initialOverview(env, "analyst", "28d")).toBeUndefined();
  expect(await initialOverview(env, "owner", "7d")).toBeUndefined();
  await run("owner", { release: "build" });
  await run("owner", { filters: [{ field: "outcome" }] });
  expect(live).toHaveBeenCalledTimes(3);
  env.GEOGRAPHY = "0";
  expect(await initialOverview(env, "owner", "28d")).toBeUndefined();
  env.GEOGRAPHY = "1";
  env.PROJECTED_CENTS = "400";
  expect(await initialOverview(env, "owner", "28d")).toBeUndefined();
});
test("a stale report arrives before live SQL resolves and ages out after 30 minutes", async () => {
  const { run, live, env } = setup();
  await run();
  vi.setSystemTime(start + 300000);
  let resolve!: (res: Response) => void;
  live.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
  const response = await run();
  const reader = response.body!.getReader();
  const next = async () =>
    JSON.parse(new TextDecoder().decode((await reader.read()).value));
  expect((await next()).report.fresh).toBe(false);
  resolve(await live());
  expect((await next()).report.fresh).toBe(true);
  expect((await run()).headers.get("X-TPR-Cache")).toBe("hit");
  vi.setSystemTime(start + 40 * 60000);
  expect(await initialOverview(env, "owner", "28d")).toBeUndefined();
  await run();
  expect((await run()).headers.get("X-TPR-Cache")).toBe("hit");
});
