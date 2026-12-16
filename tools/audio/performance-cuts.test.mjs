import { test } from "node:test";
import assert from "node:assert/strict";
import { performanceCuts } from "./performance-cuts.mjs";
import { sentencePackets } from "./opus-packets.mjs";
import { createEncoder } from "./opus-encoder.mjs";
import { readFileSync } from "node:fs";
const wasm = new WebAssembly.Module(
  readFileSync(new URL(import.meta.resolve("@evan/opus/wasm/opus.wasm"))),
);
function example() {
  return [0, 1].map((index) => ({
    index,
    audio: "same",
    input: "take",
    pcm: Buffer.alloc(48000, 8),
    times: [0.08, 0.5],
    lines: [
      [
        index,
        "address",
        index ? "pi" : "en",
        0,
        [
          [0, 0, 1],
          [1, 1, 2],
        ],
      ],
    ],
  }));
}
test("a consonant leaking 30 ms into English moves intact to Pali with word times preserved", () => {
  const groups = example();
  groups[0].pcm.fill(0, 30000, 48000 - 1440);
  const { adjusted, cuts } = performanceCuts(groups);
  assert(cuts[1] < 24000 - 1440);
  assert.deepEqual(
    Buffer.concat(adjusted.map((g) => g.pcm)),
    Buffer.concat(groups.map((g) => g.pcm)),
  );
  assert(adjusted[0].pcm.subarray(-480).every((x) => x === 0));
  for (const rate of [24, 32, 40, 48, 64]) {
    const encode = createEncoder(wasm, rate * 1000);
    for (const [i, g] of adjusted.entries()) {
      const [p] = sentencePackets(encode, g.pcm, g.times, g.lines, {
        boundaries: g.cuts,
        shift: g.shift,
      });
      assert.equal(p.samples, cuts[i + 1] - cuts[i]);
      const data = new DataView(p.bytes.buffer);
      for (const [j, t] of g.times.entries())
        assert.equal(
          cuts[i] + data.getInt32(964 + 4 * j, true),
          i * 24000 + Math.round(t * 24000),
        );
    }
  }
});
test("keep the original cut for continuous sound or a 20 ms closure inside a word", () => {
  const groups = example();
  groups[0].pcm.fill(0, 45000, 45960);
  assert.deepEqual(performanceCuts(groups).cuts, [0, 24000, 48000]);
});
test("recover a late splice only across a sustained pause", () => {
  const groups = example();
  // 180 ms pause, ending 310 ms before the old cut.
  groups[0].pcm.fill(0, 12240 * 2, 16560 * 2);
  const cut = performanceCuts(groups).cuts[1];
  assert(cut > 12240 && cut < 16560);
  // A 90 ms closure this far away is too ambiguous.
  groups[0].pcm.fill(8, 12240 * 2, 14400 * 2);
  assert.equal(performanceCuts(groups).cuts[1], 24000);
});
test("leave quiet or same-language joins alone", () => {
  const groups = example();
  groups[0].pcm.fill(0, 30000);
  groups[1].pcm.fill(0, 0, 2400);
  assert.equal(performanceCuts(groups).cuts[1], 24000);
  groups[1].pcm.fill(8);
  groups[1].lines[0][2] = "en";
  assert.equal(performanceCuts(groups).cuts[1], 24000);
});
test("a long final word owns quiet gaps before its last character", () => {
  const groups = example();
  groups[0].lines[0][4] = [
    [0, 0, 1],
    [1, 2, 5],
  ];
  groups[0].times = [0.08, 0.5, 0.72, 0.96];
  groups[0].pcm.fill(0, 16000 * 2, 22000 * 2);
  const result = performanceCuts(groups);
  assert.equal(result.spans[0].finalChar, 23040);
  assert.equal(result.cuts[1], 24000);
  groups[0].times.pop();
  assert.throws(() => performanceCuts(groups), /final character/);
});
test("never splice across unverified takes, missing groups or edits", () => {
  for (const change of [
    { audio: null },
    { index: 3 },
    { audio: "other" },
    { input: "other" },
  ]) {
    const groups = example();
    Object.assign(groups[1], change);
    assert.throws(() => performanceCuts(groups), /Unrelated/);
  }
});
