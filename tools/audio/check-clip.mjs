// Exercise the deployed Flutter UI using public recordings only.
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const { chromium } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
// Match 10 ms energy envelopes across encoders and sample rates. Check
// each sentence separately so a silent or missing English track fails.
function verify(path, sentences) {
  const info = JSON.parse(
    execFileSync("ffprobe", [
      "-loglevel",
      "error",
      "-show_streams",
      "-of",
      "json",
      path,
    ]),
  );
  const video = info.streams.find((s) => s.codec_name === "h264");
  const audio = info.streams.find((s) => s.codec_name === "aac");
  assert.deepEqual([video?.width, video?.height], [720, 1280]);
  assert(audio && Math.abs(+audio.duration - video.duration) < 0.25);
  const samples = execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-i",
      path,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "24000",
      "-f",
      "s16le",
      "-",
    ],
    { maxBuffer: 4 * 1024 * 1024 },
  );
  const levels = envelope(samples);
  let pos = 0;
  const scores = [];
  for (const source of sentences) {
    assert(source.length > 20 && Math.max(...source) > 0);
    let best = 0,
      end = 0;
    for (
      let start = pos;
      start <= Math.min(pos + 100, levels.length - source.length);
      start++
    ) {
      let xy = 0,
        xx = 0,
        yy = 0;
      for (let j = 0; j < source.length; j++) {
        const x = source[j],
          y = levels[start + j];
        xy += x * y;
        xx += x * x;
        yy += y * y;
      }
      const score = xy / Math.sqrt(xx * yy);
      if (score > best) {
        best = score;
        end = start + source.length;
      }
    }
    assert(best > 0.85, "Audio envelope mismatch " + best);
    scores.push(best.toFixed(3));
    pos = end;
  }
  const tail = (levels.length - pos) / 100;
  assert(tail >= 0.25 && tail < 1.5, "Unexpected ending duration " + tail);
  assert(Math.max(...levels.slice(-20)) < 100, "Ending contains audio");
  console.log({ duration: video.duration, scores, tail });
}
// Shared between the recorder observation in Chrome and decoded AAC in Node.
function envelope(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const levels = [];
  for (let i = 0; i + 480 <= bytes.length; i += 480) {
    let sum = 0;
    for (let j = i; j < i + 480; j += 2) sum += view.getInt16(j, true) ** 2;
    levels.push(Math.sqrt(sum / 240));
  }
  return levels;
}
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
async function check(next) {
  const page = await browser.newPage({
    viewport: { width: 1320, height: 800 },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  const dir = mkdtempSync(join(tmpdir(), "tpr-clip-"));
  console.log(dir);
  const blocked = [];
  try {
    page.setDefaultTimeout(7000);
    await page.route("**/*", (r) => {
      const req = r.request();
      if (req.method() !== "GET") {
        blocked.push(new URL(req.url()).pathname);
        return r.abort();
      }
      return r.continue();
    });
    page.on("pageerror", (e) => console.log(e.message));
    await page.addInitScript(() => {
      localStorage.setItem(
        "flutter.ttsLanguages",
        JSON.stringify(["pali", "en"]),
      );
      localStorage.setItem(
        "flutter.reader.layout.v1",
        JSON.stringify(
          JSON.stringify({
            mode: "interleaved",
            language: "",
            second: "en",
            category: "",
            fraction: 0.5,
          }),
        ),
      );
    });
    await page.goto(
      "https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59",
    );
    await page.locator("flt-semantics-placeholder").evaluate((n) => n.click());
    await page.waitForTimeout(3000);
    await page.evaluate(`(envelope => {
 const proto=window.TprReadingClip.prototype;
 const play=proto.play;
 window.sentences=[];
 proto.play=function(wav,...args){
   window.sentences.push(envelope(wav.subarray(44)));
   return play.call(this,wav,...args);
 };
})(${envelope})`);
    await page.mouse.click(1249, 77);
    await page.waitForTimeout(450);
    for (const label of [
      "Voice and speed",
      "Record reading clip",
      "Record clip",
      next ? "After next sentence" : "After this sentence",
    ]) {
      await page.getByText(label, { exact: true }).last().click();
      console.log(label);
    }
    const save = page.getByText("Save MP4", { exact: true });
    await save.waitFor({ timeout: 20000 });
    const pending = page.waitForEvent("download");
    await save.click();
    const file = join(dir, "clip.mp4");
    await (await pending).saveAs(file);
    const sentences = await page.evaluate(() => window.sentences);
    assert.equal(sentences.length, next ? 2 : 1);
    verify(file, sentences);
    assert.deepEqual(blocked, []);
  } catch (error) {
    await page.screenshot({ path: join(dir, "debug.png") });
    throw error;
  } finally {
    await page.close();
  }
}
try {
  await check(false);
  await check(true);
} finally {
  await browser.close();
}
