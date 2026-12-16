// Replay a private timestamped capture on loopback. No provider requests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
const { chromium, webkit, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const read = (name) =>
  readFileSync(new URL("../../build/" + name, import.meta.url));
const js = read("stream-probe/main.dart.js");
const { arrivals, data } = JSON.parse(read("narration/quality/frames.json"));
const expected = createHash("sha256")
  .update(read("narration/quality/crossing-stream.pcm0"))
  .digest("hex");
let pos = 0;
const frames = [];
for (const line of data.split("\n")) {
  pos += line.length + 1;
  if (!line.trim()) continue;
  frames.push({
    ms: arrivals.find(([, size]) => size >= pos - 1)[0],
    bytes: Buffer.from(line + "\n"),
  });
}
const profiles = [
  [80, 4000, 0, 0],
  [250, 800, 1000, 0],
  [250, 800, 1000, 800],
];
const prefix = "/" + randomUUID() + "/";
const server = createServer((req, res) => {
  const [index, path] = req.url.slice(prefix.length).split("/");
  const profile = profiles[Number(index)];
  if (
    !req.url.startsWith(prefix) ||
    !Array.isArray(profile) ||
    path === undefined
  )
    return res.writeHead(404).end();
  if (req.url.endsWith("/assets/FontManifest.json"))
    return res.writeHead(200, { "Content-Type": "application/json" }).end("[]");
  if (
    [
      "canvaskit/canvaskit.js",
      "canvaskit/canvaskit.wasm",
      "canvaskit/chromium/canvaskit.js",
      "canvaskit/chromium/canvaskit.wasm",
    ].includes(req.url.slice(prefix.length + 2))
  ) {
    const asset = req.url.slice(prefix.length + 2);
    return res
      .writeHead(200, {
        "Content-Type": asset.endsWith(".wasm")
          ? "application/wasm"
          : "application/javascript",
      })
      .end(read("stream-probe/" + asset));
  }
  if (path.startsWith("?"))
    return res
      .writeHead(200, { "Content-Type": "text/html" })
      .end(
        '<base href="./"><link rel="icon" href="data:,"><button style="position:fixed;left:60px;top:60px;z-index:9999;padding:25px" disabled>Play</button><script>window._flutter={loader:{didCreateEngineInitializer:async i=>{const runner=await i.initializeEngine({canvasKitBaseUrl:new URL("canvaskit/",document.baseURI).href});await runner.runApp();document.querySelector("button").disabled=false}}}</script><script src="probe.js"></script>',
      );
  if (path === "probe.js")
    return res
      .writeHead(200, { "Content-Type": "application/javascript" })
      .end(js);
  if (path !== "frames") return res.writeHead(404).end();
  res.writeHead(200, {
    "Content-Type": "application/x-ndjson",
    "Cache-Control": "no-store",
  });
  const [delay, kbps, jitter] = profile;
  let time = 0;
  frames.forEach(({ ms, bytes }, i) => {
    time =
      Math.max(time, ms + delay + (i === 2 ? jitter : 0)) +
      (bytes.length * 8) / kbps;
    setTimeout(() => {
      res.write(bytes);
      if (i === frames.length - 1) res.end();
    }, time);
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
async function run(ios) {
  const browser = ios
    ? await webkit.launch({ executablePath: process.env.WEBKIT_PATH })
    : await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
  try {
    await Promise.all(
      profiles.map(async ([delay, kbps, jitter, ms], i) => {
        const page = await browser.newPage({
          ...devices[ios ? "iPhone 13" : "Pixel 5"],
          serviceWorkers: "block",
        });
        page.on("pageerror", (e) =>
          console.error(String(e.stack).slice(0, 260)),
        );
        await page.addInitScript(() => {
          const start = AudioBufferSourceNode.prototype.start;
          window.pcm = [];
          window.gaps = [];
          document.addEventListener(
            "click",
            () => (window.tap = performance.now()),
            true,
          );
          AudioBufferSourceNode.prototype.start = function (t) {
            if (!window.pcm.length)
              window.startMs = Math.round(performance.now() - window.tap);
            else window.gaps.push(Math.round((t - window.end) * 1000));
            window.end = t + this.buffer.duration;
            window.pcm.push(
              Int16Array.from(this.buffer.getChannelData(0), (n) => n * 32768),
            );
            this.disconnect();
            const mute = this.context.createGain();
            mute.gain.value = 0;
            this.connect(mute);
            mute.connect(this.context.destination);
            return start.call(this, t);
          };
        });

        page.on("response", (r) => {
          if (i === 0 && r.status() !== 200) console.log(r.url().slice(-55));
        });
        const origin = "http://127.0.0.1:" + server.address().port;
        await page.route(
          (url) => url.origin !== origin,
          (route) => route.abort(),
        );
        await page.goto(origin + prefix + i + "/?ms=" + ms);
        await page.locator("button").tap();
        await page.waitForFunction(() => document.title.length > 0, null, {
          timeout: 45000,
        });
        assert.equal(await page.title(), "done");
        const result = await page.evaluate(async () => {
          const hash = await crypto.subtle.digest(
            "SHA-256",
            await new Blob(window.pcm).arrayBuffer(),
          );
          return {
            hash: Array.from(new Uint8Array(hash), (n) =>
              n.toString(16).padStart(2, "0"),
            ).join(""),
            startMs: window.startMs,
            gaps: window.gaps,
          };
        });
        assert.equal(result.hash, expected);
        console.log({
          ios,
          delay,
          kbps,
          jitter,
          ms,
          startMs: result.startMs,
          gaps: result.gaps.filter((n) => n > 0),
        });
      }),
    );
  } finally {
    await browser.close();
  }
}
try {
  await Promise.all([run(true), run(false)]);
} finally {
  server.close();
}
