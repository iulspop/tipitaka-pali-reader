import { sentenceCuts } from "./sentence-cuts.mjs";
import test from "node:test";
import assert from "node:assert/strict";
test("mirrors reader midpoint and preserves outer pauses with unaligned bytes", () => {
  const pcm = new Uint8Array(48001).subarray(1);
  const times = [0.1, 0.3, 0.4, 0.5];
  assert.deepEqual(sentenceCuts(pcm, times, [0, 3]), [0, 9600, 24000]);
  pcm.fill(1);
  pcm.fill(0, 2 * (10800 - 240), 2 * (10800 + 240));
  assert.deepEqual(sentenceCuts(pcm, times, [0, 3]), [0, 10800, 24000]);
  assert.deepEqual(sentenceCuts(pcm, times, [0]), [0, 24000]);
});
test("refuses malformed offsets and empty ranges", () => {
  const pcm = new Uint8Array(48000);
  for (const offsets of [[], [1], [0, 2], [0, 4], [0, 3, 3]])
    assert.throws(() => sentenceCuts(pcm, [0, 0.1, 0.2, 0.3], offsets));
  assert.throws(() => sentenceCuts(pcm, [0, 0, 0, 1], [0, 3]));
});
