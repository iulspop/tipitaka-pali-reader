import assert from "node:assert/strict";
import test from "node:test";
import { auditTake } from "./audit-take.mjs";

const rows = [
  [0, "s:1", "pi", 0, [[0, 0, 1]]],
  [0, "s:1", "en", 3, [[0, 0, 1]]],
];
const text = "ā\n\na";
const map = {
  version: 2,
  seconds: 1,
  passages: [
    { place: "s:1", lang: "pi", start: 0, end: 0.5, words: [[0, 1, 0, 0.25]] },
    { place: "s:1", lang: "en", start: 0.5, end: 1, words: [[0, 1, 0.5, 1]] },
  ],
};
function wire(times = [0, 0.25, 0.3, 0.5], length = 48000, sample = 1) {
  const header = Buffer.from(JSON.stringify(times));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(header.length);
  return Buffer.concat([size, header, Buffer.alloc(length, sample)]);
}
test("audit checks the publisher's full bilingual word map", () => {
  assert.equal(auditTake(wire(), map, 1, text, rows), 2);
  for (const mutate of [
    (p) => (p.lang = "pi"),
    (p) => (p.place = "s:2"),
    (p) => (p.words[0][2] = 0.51),
    (p) => p.words.pop(),
  ]) {
    const edited = structuredClone(map);
    mutate(edited.passages[1]);
    assert.throws(() => auditTake(wire(), edited, 1, text, rows));
  }
});
test("audit rejects truncated, silent and misaligned takes", () => {
  for (const data of [
    wire(undefined, 47999),
    wire(undefined, 47998),
    wire(undefined, 48000, 0),
    wire([0, 0.25, 0.3, 0.5, 0.6]),
    wire([0, 0.25, 0.1, 0.5]),
    wire([0, 0.25, 0.3, 2]),
    Buffer.alloc(1),
  ])
    assert.throws(() => auditTake(data, map, 1, text, rows));
});
