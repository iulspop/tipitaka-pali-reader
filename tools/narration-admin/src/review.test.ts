import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { review } from "./review";
function fixture() {
  const data = new Map<string, string>();
  function save(s: string) {
    const id = createHash("sha256").update(s).digest("hex");
    data.set("v2/" + id, s);
    return id;
  }
  const edition = "1".repeat(64),
    a = save("A"),
    b = save("B"),
    timing = save("times");
  const revision = save(
    JSON.stringify({
      edition,
      entries: [
        [
          { asset: a, timing, seconds: 5 },
          { asset: b, timing, seconds: 4 },
        ],
      ],
    }),
  );
  data.set(
    "v2/current",
    JSON.stringify({ documents: { [edition]: revision } }),
  );
  let stale = false;
  const bucket = {
    async get(key: string) {
      const value = data.get(key);
      if (!value) return null;
      return {
        etag: "old",
        text: async () => value,
        arrayBuffer: async () => new TextEncoder().encode(value).buffer,
        json: async () => JSON.parse(value),
      };
    },
    async put(key: string, s: string, options?: any) {
      if (key === "v2/current") {
        expect(options.onlyIf.etagMatches).toBe("old");
        if (stale) return null;
      }
      data.set(key, s);
      return {};
    },
  } as unknown as R2Bucket;
  const run = (opts = {}) =>
    review(
      new Request("https://local/api/review", {
        method: "POST",
        body: JSON.stringify({
          edition,
          revision,
          group: 0,
          asset: b,
          action: "prefer",
          ...opts,
        }),
      }),
      bucket,
    );
  return { run, data, a, b, revision, race: () => (stale = true) };
}
it("preserves originals, rejects stale promotion and restores a reviewed group", async () => {
  const { run, a, revision } = fixture();
  const next = await (await run()).json<{ revision: string }>();
  expect((await run()).status).toBe(409);
  expect(
    await (await run({ asset: a, revision: next.revision })).json(),
  ).toEqual({ revision });
});
it("fails closed on a race or corrupt take", async () => {
  const f = fixture();
  f.race();
  expect((await f.run()).status).toBe(409);
  const g = fixture();
  g.data.set("v2/" + g.b, "damaged");
  expect((await g.run()).status).toBe(409);
});
it("restricts private reports to real playhead ranges and keeps notes out of delivery", async () => {
  const { run, data } = fixture(),
    opts = { action: "report", note: "stress", seconds: 9 };
  expect((await run(opts)).status).toBe(400);
  expect((await run({ ...opts, seconds: 2 })).ok).toBe(true);
  expect(
    [...data]
      .filter(([, v]) => v.includes("stress"))
      .map(([k]) => k.startsWith("private/")),
  ).toEqual([true]);
});
