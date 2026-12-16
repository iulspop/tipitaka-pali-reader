// Replay successive full snapshots of one group, last packet complete.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { previewResponse } from "./pool.mjs";
const files = process.argv.slice(2);
assert(
  files.length >= 2,
  "Pass successive prefix captures followed by the full group",
);
let previous = Buffer.alloc(0),
  full = 0,
  transferred = 0;
for (const [index, file] of files.entries()) {
  const packet = readFileSync(file);
  const response = await previewResponse(
    { bytes: Uint8Array.from(packet).buffer, prefix: index < files.length - 1 },
    previous.length,
  );
  const body = Buffer.from(await response.arrayBuffer());
  full += packet.length;
  transferred += body.length;
  if (index) {
    assert.match(response.headers.get("content-type"), /-delta$/);
    const end = 36 + body.readUInt32BE(32);
    const restored = Buffer.concat([
      body.subarray(32, end),
      previous,
      body.subarray(end),
    ]);
    assert(
      createHash("sha256")
        .update(restored)
        .digest()
        .equals(body.subarray(0, 32)),
    );
    assert(restored.equals(packet));
  } else assert(body.equals(packet));
  previous = packet.subarray(4 + packet.readUInt32BE());
}
console.log({ full, transferred, saved: full - transferred });
