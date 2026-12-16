// Run from the repository root after baseline.mjs. No network or provider.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const { chromium, webkit, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
for (const [engine, profile, options] of [
  [chromium, "Pixel 5", { channel: "chrome" }],
  [webkit, "iPhone 13", { executablePath: process.env.WEBKIT_PATH }],
]) {
  const browser = await engine.launch(options);
  try {
    const page = await browser.newPage(devices[profile]);
    await page.route("**/*", (route) => route.abort());
    for (const name of ["sn1_1", "sn22_59", "daily"]) {
      const root = "build/narration/" + name;
      const reference = JSON.parse(readFileSync(root + ".json")).reads.reduce(
        (s, r) => s + r.seconds,
        0,
      );
      for (const ext of ["wav", "m4a", "mp3", "opus"]) {
        const result = await page.evaluate(
          async (data) => {
            const ctx = new OfflineAudioContext(1, 1, 24000);
            const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            const start = performance.now();
            try {
              const buffer = await ctx.decodeAudioData(bytes.buffer);
              const ms = performance.now() - start;
              if (!buffer.getChannelData(0).some((x) => Math.abs(x) > 0.001))
                throw Error("Silent audio");
              return { ms: Math.round(ms), seconds: buffer.duration };
            } catch (e) {
              return { error: e.message };
            }
          },
          readFileSync(root + "." + ext, "base64"),
        );
        console.log(
          profile,
          name,
          ext,
          result.error ?? [
            result.ms,
            Math.round((result.seconds - reference) * 1000),
          ],
        );
        if (
          ext === "wav" &&
          (result.error || Math.abs(result.seconds - reference) > 0.001)
        )
          process.exitCode = 1;
      }
    }
  } finally {
    await browser.close();
  }
}
