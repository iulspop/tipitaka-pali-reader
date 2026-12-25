import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { recordingPage, type Snapshot } from "./recordingApi";
import { project } from "./recordingLibrary";
it("combines published versions with real activity and skips unchanged manifest reads", async () => {
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const id = hash("edition");
  const row = [{ asset: id, timing: id, seconds: 4 }];
  const raw = JSON.stringify({
    edition: id,
    version: 2,
    document: "M-i:280:1",
    entries: [row, []],
  });
  const root = {
    paliScript: "kannada",
    documents: { [id]: hash(raw) },
    romanDocuments: { [id]: hash(raw) },
  };
  let reads = 0;
  const bucket = {
    get: async (k: string) => {
      if (k === "v2/current") return { json: async () => root, etag: "abc" };
      expect(k).toBe("v2/" + hash(raw));
      reads++;
      return { text: async () => raw, uploaded: new Date(1) };
    },
  } as unknown as R2Bucket;
  const url = new URL("https://admin.local/api/recordings?known=abc");
  const now = 5000000;
  expect(
    (await recordingPage(bucket, url, async () => ({ rows: [], now }))).status,
  ).toBe(204);
  expect(reads).toBe(0);
  const res = await recordingPage(bucket, url, async () => ({
    rows: [{ doc: id, version: "v2", started: now - 10000, ended: null }],
    now,
  }));
  const data = (await res.json()) as Snapshot;
  const view = project(data, "");
  expect(view.cells.filter((c) => c.state)).toHaveLength(1);
  expect(view.activity[0]).toMatchObject({ code: "MN 10", state: 3 });
  expect(project(data, "v1").cells.find((c) => c.code === "MN 10")?.state).toBe(
    2,
  );
  expect(project(data, "v1").activity).toHaveLength(0);
});

it("keeps whole documents in progress between provider calls without inventing a span", async () => {
  const id = "a".repeat(64);
  const bucket = {
    get: async () => ({
      json: async () => ({ paliScript: "kannada", documents: {} }),
      etag: "same",
    }),
  } as unknown as R2Bucket;
  const job = {
    id: "v2/" + id,
    address: "annya_chant_daily:1:1",
    total: 227,
    published: 19,
  };
  for (const phase of ["recording", "waiting", "blocked", "observed"]) {
    const response = await recordingPage(
      bucket,
      new URL("https://admin.local/api/recordings?known=same"),
      async () => ({
        rows: [],
        now: Date.now(),
        books: [{ ...job, state: phase }],
      }),
    );
    if (phase === "observed") {
      expect(response.status).toBe(204);
      continue;
    }
    const snap = (await response.json()) as Snapshot;
    const view = project(snap, "");
    expect(view.activity[0]).toMatchObject({
      title: "Daily Chanting",
      state: phase === "recording" ? 3 : 2,
      take: { phase, available: 19, total: 227, spans: [] },
    });
    expect(project(snap, "v1").activity).toHaveLength(0);
  }
});

it("refreshes listening windows even with an unchanged audio index", async () => {
  const bucket = {
    get: async () => ({ json: async () => ({ documents: {} }), etag: "a" }),
  } as unknown as R2Bucket;
  const adaptive = { windows: [], active: 0, capacity: 5 };
  const r = await recordingPage(
    bucket,
    new URL("https://test/api/recordings?known=a"),
    async () => ({ rows: [], now: 1, adaptive }),
  );
  expect(((await r.json()) as Snapshot).adaptive).toEqual(adaptive);
});
