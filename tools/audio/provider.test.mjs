import { test } from "node:test";
import assert from "node:assert/strict";
import { storeTake } from "./provider.mjs";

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
