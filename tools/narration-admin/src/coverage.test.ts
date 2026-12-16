import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { coverage, summarize } from "./coverage";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const take = { seconds: 6, asset: sha("pcm"), timing: sha("timing") };
const edition = sha("edition");
const manifest = (id: string) =>
  JSON.stringify({
    version: 2,
    edition: id,
    document: "SN:1",
    entries: [[take, { ...take, seconds: 11 }], [], [take]],
  });
it("counts preferred minutes with repeats, skips alternatives and identifies the first gap", () => {
  const raw = manifest(edition);
  expect(summarize(raw, edition, sha(raw), { "SN:1": "Test" })).toMatchObject({
    seconds: 12,
    prefixSeconds: 6,
    available: 2,
    total: 3,
    firstGap: 2,
    label: "Test",
  });
  expect(() => summarize(raw, sha("other"), sha(raw), {})).toThrow();
  expect(() => summarize(raw, edition, sha("wrong"), {})).toThrow();
});
it("pages only public manifests without reading any audio", async () => {
  const documents: Record<string, string> = {},
    data = new Map<string, string>();
  for (let n = 0; n < 21; n++) {
    const id = sha(String(n)),
      raw = manifest(id);
    documents[id] = sha(raw);
    data.set("v2/" + sha(raw), raw);
  }
  const bucket = {
    get: async (key: string) =>
      key === "v2/current"
        ? { json: async () => ({ documents }) }
        : { text: async () => data.get(key) },
  } as unknown as R2Bucket;
  const url = new URL("https://admin/api/coverage");
  const page = await (
    await coverage(bucket, url, {})
  ).json<{ rows: { edition: string }[]; next: string }>();
  expect(page.rows.length).toBe(20);
  url.searchParams.set("after", page.next);
  const rest = await (
    await coverage(bucket, url, {})
  ).json<{ rows: { edition: string }[]; next: string | null }>();
  expect(rest.next).toBeNull();
  expect([...page.rows, ...rest.rows].map((r) => r.edition)).toEqual(
    Object.keys(documents).sort(),
  );
});

it("measures playback from the opening through the first unpublished group", () => {
  for (const [entries, prefixSeconds, firstGap] of [
    [[[], [take]], 0, 1],
    [[[take], [take]], 12, null],
    [[[take], [{ ...take, seconds: 1.25 }], [], [take]], 7.25, 3],
  ] as const) {
    const raw = JSON.stringify({ ...JSON.parse(manifest(edition)), entries });
    expect(summarize(raw, edition, sha(raw), {})).toMatchObject({
      prefixSeconds,
      firstGap,
    });
  }
});

it("groups adjacent preferred takes across multiple missing stretches", () => {
  const entries = [[], [take, take], [take], [], [], [take], []];
  const raw = JSON.stringify({ ...JSON.parse(manifest(edition)), entries });
  expect(summarize(raw, edition, sha(raw), {}).runs).toEqual([
    { first: 2, last: 3, seconds: 12 },
    { first: 6, last: 6, seconds: 6 },
  ]);
});
it("limits specific lookup to current public revisions and preserves requested order", async () => {
  const ids = [sha("first"), sha("second"), sha("third")].sort();
  const documents = Object.fromEntries(
    ids.map((id) => [id, sha(manifest(id))]),
  );
  const keys: string[] = [];
  const bucket = {
    get: async (key: string) => {
      if (key === "v2/current") return { json: async () => ({ documents }) };
      keys.push(key);
      const id = ids.find((id) => "v2/" + documents[id] === key)!;
      return { text: async () => manifest(id) };
    },
  } as unknown as R2Bucket;
  const read = (query: string) =>
    coverage(bucket, new URL("https://admin/api/coverage?ids=" + query), {});
  for (const invalid of [
    "",
    "bad",
    ids[0] + "," + ids[0],
    ids[0] + "&after=" + ids[1],
    Array.from({ length: 21 }, (_, i) => sha(String(i))).join(","),
  ])
    expect((await read(invalid)).status).toBe(400);
  expect((await read(ids[0] + "," + sha("private"))).status).toBe(409);
  expect(keys).toHaveLength(0);
  const query = [ids[2], ids[0]];
  const result = await (
    await read(query.join(","))
  ).json<{ rows: { edition: string }[]; next: null }>();
  expect(result.rows.map((row) => row.edition)).toEqual(query);
  expect(result.next).toBeNull();
  expect(keys).toEqual(query.map((id) => "v2/" + documents[id]));
});

it("measures the first missing stretch and remaining text without sharing source data", async () => {
  const groups = ["private", "a", "bc", "def", "ghij"];
  for (const [published, first, remaining] of [
    [[0, 2, 4], 1, 4],
    [[1, 4], 7, 12],
    [[0, 1, 2], 7, 7],
    [[], 17, 17],
    [[0, 1, 2, 3, 4], 0, 0],
  ] as const) {
    const raw = JSON.stringify({
      ...JSON.parse(manifest(edition)),
      entries: groups.map((_, i) =>
        published.some((n) => n === i) ? [take] : [],
      ),
    });
    const bucket = {
      get: async (key: string) =>
        key === "v2/current"
          ? { json: async () => ({ documents: { [edition]: sha(raw) } }) }
          : { text: async () => raw },
    } as unknown as R2Bucket;
    let reads = 0;
    const read = async (fn: () => Promise<string[]>) =>
      (
        await coverage(bucket, new URL("https://admin/api/coverage"), {}, fn)
      ).text();
    const text = await read(async () => {
      reads++;
      return groups;
    });
    expect(text).not.toContain("private");
    expect(reads).toBe(remaining ? 1 : 0);
    expect(JSON.parse(text).rows[0].work).toEqual(
      remaining ? { first, remaining } : undefined,
    );
    for (const invalid of [
      async () => groups.slice(1),
      async () => {
        throw Error("offline");
      },
    ]) {
      const row = JSON.parse(await read(invalid)).rows[0];
      expect(row.available).toEqual(published.length);
      expect(row.work).toBeUndefined();
    }
  }
});
