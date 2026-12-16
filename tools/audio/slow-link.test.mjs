import { SlowLink } from "./slow-link.mjs";
import test from "node:test";
import assert from "node:assert/strict";
test("128 kbps shared, spare bandwidth immediately goes to remaining body", () => {
  const link = new SlowLink(128, { latency: 100, jitter: 0 });
  const small = link.add(4000),
    large = link.add(12000);
  link.advance(600);
  assert.equal(small.done, 600);
  assert.equal(large.left, 8000);
  assert.equal(link.bytes, 8000);
  link.advance(1200);
  assert.equal(large.done, 1100);
  assert.equal(link.bytes, 16000);
});
test("jitter, outage and recovery are independent of clock granularity", () => {
  for (const step of [1, 37, 5000]) {
    const link = new SlowLink(256, { outage: [250, 1250] });
    const a = link.add(16000),
      b = link.add(16000);
    for (let i = 0; i <= 5000; i += step) link.advance(i);
    assert.equal(b.done, 2100);
    assert.equal(a.done, 2140);
    assert.equal(link.bytes, 32000);
  }
});
