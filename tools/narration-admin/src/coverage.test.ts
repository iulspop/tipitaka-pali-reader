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
