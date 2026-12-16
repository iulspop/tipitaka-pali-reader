// Offline migration audit. Run codec-study.mjs first to build the private page.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { encodePreview } from "./opus-preview.mjs";
const { webkit, chromium, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const root = "build/narration/release/";
function read(key) {
  const data = readFileSync(root + key);
  assert.equal(createHash("sha256").update(data).digest("hex"), key);
  return data;
}
const index = JSON.parse(readFileSync(root + "index.json"));
const assets = new Set();
for (const key of Object.values(index.documents))
  for (const row of JSON.parse(read(key)).entries)
    for (const entry of row) assets.add(entry.asset);
assert(assets.size);
const url = pathToFileURL(resolve("build/narration/quality/codecs.html")).href;
const browsers = [],
  pages = [];
const rows = [];
try {
  for (const [engine, profile, options] of [
    [chromium, "Pixel 5", { channel: "chrome" }],
    [webkit, "iPhone 13", { executablePath: process.env.WEBKIT_PATH }],
  ]) {
    const browser = await engine.launch(options);
    browsers.push(browser);
    const page = await browser.newPage(devices[profile]);
    await page.route("**/*", (route) =>
      route.request().url() === url ? route.continue() : route.abort(),
    );
    await page.goto(url);
    await page.waitForFunction(() => typeof restoreEdges === "function", null, {
      timeout: 3000,
    });
    pages.push(page);
  }
  for (const asset of assets) {
    const data = read(asset);
    const pcm = data.subarray(data.readUInt32BE() + 4);
    const count = pcm.length / 2;
    const { ogg, edges } = encodePreview(pcm);
    const sidecar = Buffer.from(edges, "base64");
    assert(sidecar.subarray(4, 484).equals(pcm.subarray(0, 480)));
    assert(sidecar.subarray(484).equals(pcm.subarray(-480)));
    // Compare an energetic 40 ms sample from each third, away from both edges.
    const anchors = [];
    for (let part = 0; part < 3; part++) {
      let peak = 0,
        at;
      for (
        let i = 2400 + Math.floor((count * part) / 3);
        i + 3360 < (count * (part + 1)) / 3;
        i += 960
      ) {
        let power = 0;
        for (let j = 0; j < 960; j++)
          power += pcm.readInt16LE(2 * (i + j)) ** 2;
        if (power > peak) {
          peak = power;
          at = i;
        }
      }
      assert(peak > 0);
      anchors.push([
        at,
        pcm.subarray(at * 2, at * 2 + 1920).toString("base64"),
      ]);
    }
    const checks = await Promise.all(
      pages.map((page) =>
        page.evaluate(
          async ({ ogg, edges, anchors }) => {
            const unpack = (s) =>
              new DataView(
                Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer,
              );
            const { samples } = await decode(ogg);
            const raw = unpack(edges);
            const errors = () => {
              let peak = 0;
              for (let i = 0; i < 120; i++)
                for (const [dest, src] of [
                  [i, i],
                  [samples.length - 1 - i, 479 - i],
                ]) {
                  peak = Math.max(
                    peak,
                    Math.abs(
                      samples[dest] - raw.getInt16(4 + src * 2, true) / 32768,
                    ),
                  );
                }
              return peak;
            };
            const before = errors();
            restoreEdges(samples, edges);
            const after = errors();
            const offsets = anchors.map(([start, encoded]) => {
              const bytes = unpack(encoded);
              const x = Float32Array.from(
                { length: 960 },
                (_, i) => bytes.getInt16(2 * i, true) / 32768,
              );
              const power = x.reduce((n, v) => n + v * v, 0);
              let best = -1,
                lag;
              for (let k = -2400; k <= 2400; k++) {
                let sum = 0,
                  yy = 0;
                for (let i = 0; i < 960; i++) {
                  const y = samples[start + k + i];
                  sum += x[i] * y;
                  yy += y * y;
                }
                const r = sum / Math.sqrt(yy * power);
                if (r > best) {
                  best = r;
                  lag = k;
                }
              }
              return [lag, best];
            });
            return { before, after, count: samples.length, offsets };
          },
          { ogg, edges, anchors },
        ),
      ),
    );
    rows.push({
      asset,
      count,
      size: Buffer.byteLength(ogg, "base64") + sidecar.length,
      checks,
    });
    if (rows.length % 25 === 0) console.log(rows.length, assets.size);
  }
} finally {
  await Promise.all(browsers.map((b) => b.close()));
}
writeFileSync("build/narration/quality/opus-audit.json", JSON.stringify(rows));
const all = rows.flatMap((r) => r.checks);
const anchors = all.flatMap((c) => c.offsets);
const bytes = rows.reduce((n, r) => n + r.size, 0),
  original = rows.reduce((n, r) => n + r.count * 2, 0);
console.log({
  groups: rows.length,
  bytes,
  original,
  ratio: bytes / original,
  anchors: anchors.length,
  shifted: anchors.filter(([k]) => k !== 0).length,
  lowest: Math.min(...anchors.map(([, r]) => r)),
  maxBefore: Math.max(...all.map((c) => c.before)),
  maxAfter: Math.max(...all.map((c) => c.after)),
});
assert(
  rows.every((row) =>
    row.checks.every((c) => c.after === 0 && c.count === row.count),
  ),
);
assert(anchors.every(([k, r]) => k === 0 && r > 0.8));
