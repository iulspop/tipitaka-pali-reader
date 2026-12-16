import { test } from "node:test";
import assert from "node:assert/strict";
import { generate, storeTake } from "./provider.mjs";

test("silent PCM cannot become a reusable master", async () => {
  // Node 24 lacks the Workers base64 decoder. This test runs in isolation.
  Uint8Array.fromBase64 ??= (data) => Buffer.from(data, "base64");
  const keys = [];
  const body = Response.json({
    audio_base64: Buffer.alloc(48000).toString("base64"),
    alignment: { characters: ["a"], character_start_times_seconds: [0] },
  }).body;
  await assert.rejects(
    storeTake({ put: (key) => keys.push(key) }, "takes/test", "a", body),
    /incomplete_alignment/,
  );
  assert.ok(!keys.includes("takes/test"));
});

test("provider access errors preserve HTTP retry dates without logging sensitive details", async (t) => {
  const report = {};
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { detail: { status: "quota_exceeded", message: "private account data" } },
      {
        status: 401,
        headers: { "retry-after": new Date(Date.now() + 600000).toUTCString() },
      },
    ),
  );
  await assert.rejects(
    generate({ ELEVENLABS_API_KEY: "mock" }, "unused", "test", report),
    { message: "provider_401_quota_exceeded" },
  );
  assert(report.retryAfter >= 599 && report.retryAfter <= 600);
  assert(!JSON.stringify(report).includes("private"));
});
