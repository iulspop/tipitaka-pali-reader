import assert from "node:assert/strict";
import { timing } from "./publication.mjs";

// Validate the complete wire format against the publisher's edition, even
// when the manifest and asset digests are internally consistent.
export function auditTake(data, map, seconds, text, rows) {
  const header = 4 + data.readUInt32BE();
  assert(header < data.length && (data.length - header) % 2 === 0);
  assert.equal(seconds, (data.length - header) / 48000);
  const starts = JSON.parse(data.subarray(4, header));
  assert(Array.isArray(starts) && starts.length > 0);
  assert.equal(starts.length, text.length);
  assert(
    data.subarray(header).some((b) => b),
    "Silent PCM",
  );
  assert.deepEqual(map, timing(rows, starts, seconds));
  return map.passages.reduce((n, passage) => n + passage.words.length, 0);
}
