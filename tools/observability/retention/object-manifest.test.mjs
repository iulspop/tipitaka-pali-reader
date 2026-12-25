import assert from "node:assert/strict";
import test from "node:test";
import { objectDigest, verifyPage } from "./object-manifest.mjs";

async function fixture(n) {
  const files = Array.from({ length: n }, (_, i) => ({
    key: "metadata/" + String(i).padStart(5, "0"),
    etag: "identical",
    size: 4,
    version: "v1",
  }));
  return {
    files,
    intent: {
      objects: n,
      manifest: (await Promise.all(files.map(objectDigest))).join(""),
    },
  };
}
test("a changed key, size, ETag or replacement with identical bytes is never swept", async () => {
  const { files, intent } = await fixture(2);
  const verify = (objects) =>
    verifyPage(intent, { removed: 0 }, { objects, truncated: false });
  for (const diff of [
    { key: "new" },
    { version: "v2" },
    { etag: "other" },
    { size: 5 },
    { version: undefined },
  ]) {
    await assert.rejects(
      verify([{ ...files[0], ...diff }, files[1]]),
      /changed|Unversioned/,
    );
  }
  await assert.rejects(verify(files.slice(0, 1)), /Incomplete/);
  await assert.rejects(verify([...files].reverse()), /changed/);
  assert.equal(
    (await verify([...files, { key: "retirement.json" }])).processed,
    2,
  );
});
test("lost replies across page boundaries only permit gaps in previously claimed files", async () => {
  const { files, intent } = await fixture(1200);
  const resume = (count, objects, truncated = true) =>
    verifyPage(
      intent,
      { removed: 0, pending: { count } },
      { objects, truncated },
    );
  const page = await resume(500, [
    ...files.slice(0, 2),
    ...files.slice(500, 998),
  ]);
  assert.equal(page.processed, 998);
  const last = await resume(page.processed, files.slice(998), false);
  assert.equal(last.processed, 1200);
  await assert.rejects(resume(500, files.slice(501, 1001)), /changed/);
  await assert.rejects(resume(500, files.slice(0, 10)), /Incomplete/);
  await assert.rejects(resume(1201, [], false), /cursor/);
});
