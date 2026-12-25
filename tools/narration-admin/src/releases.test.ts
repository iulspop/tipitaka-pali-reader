import { expect, it } from "vitest";
import { releases, storage } from "./releases";
it("preview scopes, stale requests and rollback only change the selected version", async () => {
  const id = "a".repeat(64);
  let value = JSON.stringify({ documents: { [id]: "old" } });
  let writes = 0;
  const bucket = {
    async get() {
      return { etag: "test", json: () => JSON.parse(value) };
    },
    async put(key: string, data: string, opts: any) {
      expect(key).toBe("v2/current");
      expect(opts.onlyIf.etagMatches).toBe("test");
      writes++;
      value = data;
      return {};
    },
  } as unknown as R2Bucket;
  const run = (action: string, epoch: number, editions = [id]) =>
    releases(
      new Request("https://admin/api/releases", {
        method: "POST",
        body: JSON.stringify({ action, epoch, version: "v1", editions }),
      }),
      bucket,
      async (doc) => doc === id,
    );
  expect((await run("pilot", 0, ["b".repeat(64)])).status).toBe(409);
  expect((await run("pilot", 0)).status).toBe(200);
  expect((await run("activate", 0)).status).toBe(409);
  expect((await run("activate", 1)).status).toBe(200);
  expect((await run("rollback", 2)).status).toBe(200);
  expect(JSON.parse(value).rollout.active).toBe("v2");
  expect(JSON.parse(value).romanDocuments[id]).toBe("old");
  expect(writes).toBe(3);
});
it("storage inventory cannot delete or disclose keys", async () => {
  const bucket = {
    list: async () => ({
      objects: [
        { key: "takes/private", size: 120 },
        { key: "v2/abc", size: 70 },
      ],
      truncated: false,
    }),
  } as unknown as R2Bucket;
  expect(
    await (await storage(new URL("https://admin/api/storage"), bucket)).json(),
  ).toEqual({
    bytes: { "Original takes": 120, "Published library": 70 },
    cursor: null,
  });
});

it("requires valid catalog IDs for a document pilot and keeps version controls separate", async () => {
  const id = "a".repeat(64);
  let root: any = { version: 2, documents: {} };
  const bucket = {
    async get() {
      return { etag: "1", json: async () => root };
    },
    async put(_: string, body: string) {
      root = JSON.parse(body);
      return {};
    },
  } as unknown as R2Bucket;
  const run = (version: string, editions: string[] = []) =>
    releases(
      new Request("https://admin/api/releases", {
        method: "POST",
        body: JSON.stringify({
          epoch: root.rollout?.epoch ?? 0,
          action: "completion",
          version,
          editions,
        }),
      }),
      bucket,
      async (x) => x === id,
    );
  expect((await run("pilot", ["b".repeat(64)])).status).toBe(409);
  expect((await run("pilot", [id])).status).toBe(200);
  expect(root.rollout.completion.editions).toEqual([id]);
  expect((await run("paused")).status).toBe(200);
  expect(root.rollout.active).toBe("v2");
  expect(root.rollout.paused).toBe(false);
  expect(root.rollout.completion.mode).toBe("paused");
});
