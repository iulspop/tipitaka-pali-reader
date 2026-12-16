// Exercise the deployed Flutter UI using public recordings only.
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const { chromium } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
// Match 10 ms energy envelopes across encoders and sample rates. Check
// each sentence separately so a silent or missing English track fails.
function verify(path, sentences, native = false) {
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
  assert(audio);
  if (native) {
    // AVFoundation ends AAC at the end of speech and holds the last
    // video frame for the quiet tail. Inspect actual decoded frame times.
    const frames = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v",
        "-show_entries",
        "frame=pts_time",
        "-of",
        "json",
        path,
      ]),
    ).frames.map((f) => Number(f.pts_time));
    const expected = [0];
    let cursor = 0.2;
    for (const speech of sentences) {
      expected.push(cursor + speech.length / 200);
      cursor += speech.length / 100;
    }
    expected.push(cursor);
    console.log({ frames, audio: audio.duration });
    assert.equal(frames.length, expected.length);
    expected.forEach((time, i) => assert(Math.abs(frames[i] - time) < 0.15));
    assert(Math.abs(audio.duration - cursor) < 0.15);
    assert(Math.abs(video.duration - cursor - 0.5) < 0.15);
  } else {
    assert(Math.abs(+audio.duration - video.duration) < 0.25);
  }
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
  if (native) {
    assert(Math.abs(levels.length / 100 - audio.duration) < 0.06);
    while (levels.length < Math.round(video.duration * 100)) levels.push(0);
  }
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
    if (native) assert(Math.abs(end - source.length - (pos || 20)) < 10);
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
const apple = process.argv.includes("--apple");
const fileEncoder = process.argv.includes("--ffmpeg");
const encoder =
  apple && join(mkdtempSync(join(tmpdir(), "tpr-swift-")), "check");
if (apple) {
  execFileSync("xcrun", [
    "swiftc",
    "macos/Runner/ReadingClip.swift",
    "tools/audio/check-clip.swift",
    "-o",
    encoder,
  ]);
}
function checkNative(dir, file, sentences, waves) {
  waves.forEach((wave, i) =>
    writeFileSync(
      join(dir, "speech" + i + ".wav"),
      Buffer.from(wave, "base64"),
    ),
  );
  const times = [0];
  let cursor = 0.2;
  for (const speech of sentences) {
    times.push(cursor + speech.length / 200);
    cursor += speech.length / 100;
  }
  times.push(cursor + 0.2);
  times.forEach((time, i) => {
    const args = [
      "-loglevel",
      "error",
      "-ss",
      String(time),
      "-i",
      file,
      "-frames:v",
      "1",
    ];
    if (apple)
      execFileSync("ffmpeg", [
        ...args,
        "-pix_fmt",
        "rgba",
        "-f",
        "rawvideo",
        join(dir, "frame" + i + ".rgba"),
      ]);
    if (fileEncoder)
      execFileSync("ffmpeg", [...args, join(dir, "frame" + i + ".png")]);
  });
  if (apple) {
    execFileSync(encoder, [dir, String(sentences.length)], { timeout: 50000 });
    verify(join(dir, "apple.mp4"), sentences, true);
  }
  if (fileEncoder) {
    execFileSync(
      process.platform === "win32" ? "flutter.bat" : "flutter",
      [
        "test",
        "--no-pub",
        "-r",
        "expanded",
        "tools/audio/check_file_clip_test.dart",
      ],
      {
        env: {
          ...process.env,
          TPR_CLIP_DIR: dir,
          TPR_CLIP_COUNT: String(sentences.length),
        },
        shell: process.platform === "win32",
        stdio: "inherit",
        timeout: 90000,
      },
    );
    const output = join(dir, "file.mp4");
    verify(output, sentences);
    // Constant-rate output duplicates stills. Locate the largest changes
    // in decoded brightness instead of counting encoded frames.
    const stats = execFileSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-i",
        output,
        "-an",
        "-vf",
        "signalstats,metadata=print:key=lavfi.signalstats.YDIF:file=-",
        "-f",
        "null",
        "-",
      ],
      { encoding: "utf8" },
    );
    const expected = [...times.slice(1, -1), cursor];
    const changes = Array.from(
      stats.matchAll(/pts_time:(\S+)\s+lavfi\.signalstats\.YDIF=(\S+)/g),
      ([, time, delta]) => ({ time: Number(time), delta: Number(delta) }),
    )
      .sort((a, b) => b.delta - a.delta)
      .slice(0, expected.length)
      .map((c) => c.time)
      .sort((a, b) => a - b);
    console.log({ changes, expected });
    assert.equal(changes.length, expected.length);
    expected.forEach((time, i) => assert(Math.abs(changes[i] - time) < 0.15));
  }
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
 window.waves=[];
 proto.play=function(wav,...args){
   if (${apple || fileEncoder}) window.waves.push(new Uint8Array(wav).toBase64());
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
    if (apple || fileEncoder)
      checkNative(
        dir,
        file,
        sentences,
        await page.evaluate(() => window.waves),
      );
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
