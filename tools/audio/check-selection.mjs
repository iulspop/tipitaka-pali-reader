// Live SN 22.59 in mobile WebKit. Synthetic hold, trusted touch on the DOM button.
// Block writes and mute output. Compare scheduled PCM to the approved recording.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { webkit, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const id = "9e5095421a81d4e945079967686c8cb7ab6c06c79b39b9ed6223a24c52ccef14";
const read = (key) => readFileSync("build/narration/release/" + key);
const manifest = JSON.parse(read("index.json")).documents[id];
const { entries } = JSON.parse(read(manifest));

const browser = await webkit.launch({
  executablePath: process.env.WEBKIT_PATH,
});
try {
  const languages = ["pali", "en"];
  const page = await browser.newPage({
    ...devices["iPhone 13"],
    viewport: { width: 369, height: 654 },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  const offlineSeek = process.argv.includes("--offline-seek");
  let disconnected = false;
  const writes = [],
    received = [];
  await page.route("**/*", (route) => {
    const r = route.request(),
      u = new URL(r.url());
    if (r.method() !== "GET") {
      writes.push(u.pathname);
      return route.abort();
    }
    if (disconnected) return route.abort("internetdisconnected");
    return route.continue();
  });
  page.on("response", (response) => {
    const u = new URL(response.url());
    if (response.ok() && u.hostname === "tpr-audio.polyanova.workers.dev")
      received.push(u.pathname);
  });

  await page.addInitScript((languages) => {
    localStorage.setItem("flutter.ttsLanguages", JSON.stringify(languages));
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
    window.starts = [];
    window.taps = [];
    document.addEventListener(
      "click",
      (e) => {
        if (
          e
            .composedPath()
            .some((el) => el.getAttribute?.("aria-label") === "Read from here")
        )
          window.taps.push({ trusted: e.isTrusted, at: performance.now() });
      },
      true,
    );
    window.ended = [];

    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (t, ...args) {
      this.disconnect();
      const gain = this.context.createGain();
      gain.gain.value = 0;
      this.connect(gain);
      gain.connect(this.context.destination);
      const i = window.starts.length;
      this.addEventListener("ended", () => window.ended.push(i));
      window.starts.push({
        t,
        scheduledAt: performance.now(),
        d: this.buffer.duration,
        samples: Array.from(
          this.buffer.getChannelData(0).slice(4800, 5056),
          (x) => Math.round(x * 32768),
        ),
      });
      return start.call(this, t, ...args);
    };
  }, languages);
  await page.goto(
    // This probe checks sample scheduling on the Web Audio engine.
    "https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59&audioEngine=web",
  );
  await page.waitForTimeout(5000);

  async function hold(x, y) {
    await page.evaluate(
      async ([clientX, clientY]) => {
        const target = document.elementFromPoint(clientX, clientY);
        for (const type of ["pointerdown", "pointerup"]) {
          target.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              composed: true,
              pointerId: 51,
              pointerType: "touch",
              isPrimary: true,
              button: 0,
              buttons: type === "pointerdown" ? 1 : 0,
              clientX,
              clientY,
            }),
          );
          await new Promise((resolve) => setTimeout(resolve, 750));
        }
      },
      [x, y],
    );
  }

  const button = page.locator('button[aria-label="Read from here"]');
  async function select(x, y, previous) {
    await hold(x, y);
    await button.tap({ timeout: 3000 });
    await button.waitFor({ state: "detached", timeout: 2500 });
    await page.waitForFunction((n) => window.starts.length >= n + 2, previous, {
      timeout: 8000,
    });
  }
  // Select Blessed in the English opening. After follow scrolls the text,
  // select kho in the next Pāḷi line before the first buffer finishes.
  await select(273, 427, 0);
  await page.waitForTimeout(700);
  if (offlineSeek) {
    disconnected = true;
    await page.context().setOffline(true);
  }
  await select(100, 391, 2);
  await page.waitForFunction(
    () => window.ended.includes(0) && window.ended.includes(1),
    null,
    { timeout: 1500 },
  );
  const { starts, taps, ended } = await page.evaluate(() => ({
    starts: window.starts,
    taps: window.taps,
    ended: window.ended,
  }));
  assert.deepEqual(
    taps.map((tap) => tap.trusted),
    [true, true],
  );
  assert.equal(starts.length, 4);
  assert.deepEqual(writes, []);
  const asset = entries[0][0].asset;
  for (const key of [manifest, asset])
    assert(received.includes("/v2/assets/" + key));
  const raw = read(asset);
  assert.equal(createHash("sha256").update(raw).digest("hex"), asset);
  const pcm = raw.subarray(raw.readUInt32BE() + 4);
  const offsets = starts.map(({ samples }) => {
    const bytes = Buffer.alloc(samples.length * 2);
    samples.forEach((sample, i) => bytes.writeInt16LE(sample, i * 2));
    const pos = pcm.indexOf(bytes);
    assert(
      pos >= 0 && pos % 2 === 0 && pcm.lastIndexOf(bytes) === pos,
      "unknown or ambiguous scheduled PCM",
    );
    return pos / 48000 - 0.2;
  });
  const timing = read(entries[0][0].timing);
  const { passages } = JSON.parse(timing);
  // Check the actual word starts against the independently published map.
  // Mid-line starts include 50 ms of lead-in. Allow one 24 kHz sample.
  for (const [i, line, word, lang] of [
    [0, 3, 4, "en"],
    [2, 4, 1, "pi"],
  ]) {
    assert.equal(passages[line].lang, lang);
    assert(
      Math.abs(offsets[i] + 0.05 - passages[line].words[word][2]) <= 1 / 24000,
    );
    assert(Math.abs(offsets[i] + starts[i].d - offsets[i + 1]) <= 1 / 24000);
  }
  console.log({
    offlineSeek,
    clickToScheduleMs: taps.map((tap, i) =>
      Math.round(starts[2 * i].scheduledAt - tap.at),
    ),
    ended,
    offsets,
    seconds: starts.map((s) => s.d),
    writes,
  });
  for (const i of [0, 2])
    assert(Math.abs(starts[i].t + starts[i].d - starts[i + 1].t) < 0.001);
  assert(starts[2].t < starts[1].t);
} finally {
  await browser.close();
}
