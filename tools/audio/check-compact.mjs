// Check every preferred pilot packet in both mobile engines. No writes.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { sentenceCuts } from "./sentence-cuts.mjs";
const { webkit, chromium, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const root = "build/narration/",
  compact =
    root + (process.argv.includes("--wasm") ? "compact-wasm/" : "compact/");
const index = JSON.parse(readFileSync(compact + "index.json"));
function read(dir, digest) {
  assert.match(digest, /^[a-f0-9]{64}$/);
  const bytes = readFileSync(dir + digest);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), digest);
  return bytes;
}
assert.deepEqual(JSON.parse(read(compact, index.release)), index.alternate);
const browsers = [],
  pages = [];
let packets = 0,
  words = 0,
  total = 0,
  bytes = 0;
try {
  for (const [engine, options, profile] of [
    [webkit, { executablePath: process.env.WEBKIT_PATH }, "iPhone 13"],
    [chromium, { channel: "chrome" }, "Pixel 5"],
  ]) {
    const browser = await engine.launch(options);
    browsers.push(browser);
    pages.push(await browser.newPage({ ...devices[profile], offline: true }));
  }
  for (const [master, variant] of Object.entries(index.alternate)) {
    const legacy = JSON.parse(read(root + "release/", master)),
      manifest = JSON.parse(read(compact, variant));
    const map = JSON.parse(
      readFileSync(root + "catalog-maps/" + legacy.edition + ".json"),
    );
    for (const [i, row] of manifest.entries.entries()) {
      if (!row.length) continue;
      const data = read(root + "release/", row[0].asset),
        h = data.readUInt32BE() + 4,
        pcm = data.subarray(h),
        times = JSON.parse(data.subarray(4, h));
      total += data.length;
      const lines = map.lines.filter((r) => r[0] === i);
      const cuts = sentenceCuts(
        pcm,
        times,
        lines.map((r) => r[3]),
      );
      assert.equal(row[0].opus.length, lines.length);
      for (const [j, [digest, n]] of row[0].opus.entries()) {
        assert.equal(n, cuts[j + 1] - cuts[j]);
        const packet = read(compact, digest);
        bytes += packet.length;
        assert.equal(packet.readUInt32LE(), n);
        assert(
          packet
            .subarray(4, 484)
            .equals(pcm.subarray(cuts[j] * 2, cuts[j] * 2 + 480)),
        );
        assert(
          packet
            .subarray(484, 964)
            .equals(pcm.subarray(cuts[j + 1] * 2 - 480, cuts[j + 1] * 2)),
        );
        const [, , , base, marks] = lines[j];
        for (const [w, [k]] of marks.entries()) {
          assert.equal(
            packet.readInt32LE(964 + w * 4) + cuts[j],
            Math.round(times[base + k] * 24000),
          );
          words++;
        }
        const ogg = packet.subarray(964 + 4 * marks.length).toString("base64");
        await Promise.all(
          pages.map(async (page) => {
            const decoded = await page.evaluate(async (text) => {
              const ctx = new OfflineAudioContext(1, 1, 24000);
              const data = await ctx.decodeAudioData(
                Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer,
              );
              return [
                data.numberOfChannels,
                data.sampleRate,
                data.length,
                data.getChannelData(0).every(Number.isFinite),
              ];
            }, ogg);
            assert.deepEqual(decoded, [1, 24000, n, true], digest);
          }),
        );
        packets++;
      }
      delete row[0].opus;
    }
    assert.deepEqual(manifest, legacy);
  }
  console.log({ packets, words, total, bytes, savings: 1 - bytes / total });
} finally {
  for (const browser of browsers) await browser.close();
}
