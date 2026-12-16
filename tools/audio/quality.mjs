// Offline listening comparison. Run from tools/audio with private trial files.
// No provider, HTTP or publication calls. Never deploy the resulting HTML.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { trials, longTrial } from "./trials.mjs";
const root = "../../build/narration/",
  dir = root + "quality/";
const read = (p) => fs.readFileSync(dir + p);
const json = (p) => JSON.parse(read(p));
const digest = (b) => createHash("sha256").update(b).digest("hex");
const release = JSON.parse(fs.readFileSync(root + "release/index.json"));
function object(hash) {
  const data = fs.readFileSync(root + "release/" + hash);
  assert.equal(digest(data), hash);
  return data;
}
const result = { attempts: [], comparisons: [] };
const clips = {};
const cases = { ...trials };
if (fs.existsSync(dir + longTrial + ".trace"))
  cases[longTrial] = trials["discourse-stable"];
for (const [name, [id, start, end, chars]] of Object.entries(cases)) {
  const log = json(name + ".json"),
    take = json(name + ".take");
  assert.equal(log.state, "done");
  assert.equal(log.chars, chars);
  assert.equal(take.starts.length, chars);
  const pcm = Buffer.concat(
    Array.from({ length: Math.ceil(take.size / 1572864) }, (_, i) =>
      read(name + ".pcm" + i),
    ),
  );
  assert.equal(pcm.length, take.size);
  assert.equal(log.duration, pcm.length / 48000);
  assert(
    take.starts.every(
      (v, i) =>
        Number.isFinite(v) &&
        v >= 0 &&
        v <= log.duration + 0.1 &&
        (!i || v >= take.starts[i - 1]),
    ),
  );
  const groups = JSON.parse(fs.readFileSync("catalog/" + id)).slice(start, end);
  let pos = 0;
  clips[name] = groups.map((g, i) => {
    const left = pos;
    pos += g.length + 2;
    const cut = (j) =>
      Math.round(12000 * (take.starts[j] + take.starts[j - 2])) * 2;
    return pcm.subarray(
      i ? cut(left) : 0,
      i === groups.length - 1 ? pcm.length : cut(pos),
    );
  });
  assert(Buffer.concat(clips[name]).equals(pcm));
  result.attempts.push({ name, ...log, sha256: digest(pcm) });
}
const { data, arrivals } = json("frames.json");
let end = 0,
  received = 0,
  first = null,
  margin = Infinity;
const samples = [];
for (const line of data.split("\n")) {
  end += line.length + 1;
  if (!line.trim()) continue;
  const bytes = Buffer.from(JSON.parse(line).audio_base64, "base64");
  const ms = arrivals.find(([, length]) => length >= end - 1)[0];
  if (first === null) first = ms;
  else margin = Math.min(margin, received / 48 - (ms - first));
  received += bytes.length;
  samples.push(bytes);
}
assert(Buffer.concat(samples).equals(clips["crossing-stream"][0]));
const a = clips["crossing-1"][0],
  b = clips["crossing-stream"][0];
let dot = 0,
  xx = 0,
  yy = 0;
for (let i = 0; i < Math.min(a.length, b.length); i += 2) {
  const x = a.readInt16LE(i),
    y = b.readInt16LE(i);
  dot += x * y;
  xx += x * x;
  yy += y * y;
}
const streamStarts = json("crossing-stream.take").starts;
result.stream = {
  first,
  last: arrivals.at(-1)[0],
  frames: samples.length,
  margin,
  correlation: dot / Math.sqrt(xx * yy),
  maxAlignmentDelta: Math.max(
    ...json("crossing-1.take").starts.map((t, i) =>
      Math.abs(t - streamStarts[i]),
    ),
  ),
};
const items = [];
function compare(title, name, count, choices) {
  const [id] = trials[name];
  const manifest = JSON.parse(object(release.documents[id]));
  const original = manifest.entries.slice(0, count).map(([entry]) => {
    const data = object(entry.asset);
    return data.subarray(4 + data.readUInt32BE());
  });
  const versions = [];
  for (const [label, list] of Object.entries(choices)) {
    const groups = list
      .flatMap((n) =>
        n === "original"
          ? original
          : n === "opening"
            ? [original[0]]
            : clips[n],
      )
      .slice(0, count);
    assert.equal(groups.length, count);
    let elapsed = 0;
    const joins = groups.map((b, i) => {
      const start = elapsed;
      elapsed += b.length / 48000;
      return {
        start,
        step: i
          ? Math.abs(
              groups[i - 1].readInt16LE(groups[i - 1].length - 2) -
                b.readInt16LE(),
            ) / 32768
          : 0,
      };
    });
    const pcm = Buffer.concat(groups);
    const audio = execFileSync(
      "ffmpeg",
      [
        "-loglevel",
        "error",
        "-f",
        "s16le",
        "-ar",
        "24000",
        "-ac",
        "1",
        "-i",
        "pipe:0",
        "-b:a",
        "112k",
        "-f",
        "mp3",
        "pipe:1",
      ],
      { input: pcm, maxBuffer: 32 * 1024 * 1024 },
    );
    versions.push({
      label,
      duration: elapsed,
      starts: joins.map((j) => j.start),
      src: "data:audio/mpeg;base64," + audio.toString("base64"),
    });
    result.comparisons.push({ title, label, seconds: elapsed, joins });
  }
  const breaks = [];
  let previous = 0;
  for (const n of Object.values(choices).at(-1).slice(0, -1)) {
    previous += n === "opening" ? 1 : clips[n].length;
    if (previous < count) breaks.push(previous);
  }
  items.push({ title, versions, breaks });
}
compare("SN 1.1 · Crossing the Flood", "crossing-1", 7, {
  "One shot": ["original"],
  Progressive: ["crossing-1", "crossing-2", "crossing-3"],
});
compare("SN 22.59 · Opening", "discourse-1", 11, {
  "One shot": ["original"],
  Stable: ["discourse-stable"],
  Progressive: ["discourse-1", "discourse-2", "discourse-3"],
});
compare("Daily Chanting · Opening", "daily-2", 8, {
  "Individual groups": ["original"],
  "Section breaks": ["opening", "daily-2", "daily-3"],
});
compare("SN 1.1 · First passage", "crossing-stream", 1, {
  Standard: ["crossing-1"],
  Streaming: ["crossing-stream"],
});
if (clips[longTrial]) {
  const { frames, groups } = json(longTrial + ".trace");
  const parts = clips[longTrial];
  assert.equal(groups.length, parts.length - 1);
  let bytes = 0,
    chars = 0;
  for (const [, offset, size, first, length] of frames) {
    assert.equal(offset, bytes);
    assert.equal(first, chars);
    bytes += size;
    chars += length;
  }
  assert.equal(bytes, Buffer.concat(parts).length);
  const times = json(longTrial + ".take").starts;
  assert(times.slice(chars).every((t) => t * 48000 >= bytes));
  const baseline = json("discourse-stable.take").starts;
  const drift = times
    .map((t, i) => Math.abs(t - baseline[i]))
    .sort((a, b) => a - b);
  let earlier = 0,
    start = 0;
  const availability = parts.map((part, i) => {
    const ms = groups[i]?.[0] ?? json(longTrial + ".json").ms;
    start = Math.max(start, ms - earlier);
    earlier += part.length / 48;
    return ms;
  });
  // Timing equality alone cannot establish identical output. Compare the
  // volume envelope over 20 ms windows independently of waveform phase.
  function envelope(pcm) {
    const levels = [];
    let peak = 0,
      power = 0;
    for (let i = 0; i < pcm.length; i += 960) {
      let sum = 0;
      const end = Math.min(pcm.length, i + 960);
      for (let j = i; j < end; j += 2) {
        const value = pcm.readInt16LE(j);
        peak = Math.max(peak, Math.abs(value));
        sum += value * value;
      }
      levels.push(Math.sqrt((sum * 2) / (end - i)));
      power += sum;
    }
    const mean = levels.reduce((a, b) => a + b, 0) / levels.length;
    return {
      peak,
      rmsDb: 10 * Math.log10((2 * power) / pcm.length / 32768 ** 2),
      centered: levels.map((x) => x - mean),
    };
  }
  const standard = envelope(Buffer.concat(clips["discourse-stable"]));
  const stream = envelope(Buffer.concat(parts));
  const dot = (x, y) => x.reduce((sum, v, i) => sum + v * y[i], 0);
  const x = standard.centered,
    y = stream.centered;
  result.longStream = {
    peaks: [standard.peak, stream.peak],
    rmsDb: [standard.rmsDb, stream.rmsDb],
    envelopeCorrelation:
      x.length === y.length
        ? dot(x, y) / Math.sqrt(dot(x, x) * dot(y, y))
        : null,
    frames: frames.length,
    firstFrameMs: frames[0][0],
    availability,
    earliestStallFreeStartMs: start,
    medianDriftSeconds: drift[Math.floor(drift.length / 2)],
    maxDriftSeconds: drift.at(-1),
    sameAudio: Buffer.concat(parts).equals(
      Buffer.concat(clips["discourse-stable"]),
    ),
  };
  console.log(result.longStream);
  compare("SN 22.59 · 14 passages", "discourse-stable", parts.length, {
    Standard: ["discourse-stable"],
    Streaming: [longTrial],
  });
}
fs.writeFileSync(dir + "report.json", JSON.stringify(result, null, 2));
fs.writeFileSync(
  dir + "listen.html",
  fs
    .readFileSync("quality.html", "utf8")
    .replace("/*SAMPLES*/", () => JSON.stringify(items)),
);
console.log(result.stream);
console.table(result.attempts.map(({ sha256, ...r }) => r));
console.table(
  result.comparisons.map(({ title, label, seconds, joins }) => ({
    title,
    label,
    seconds,
    step: Math.max(...joins.map((j) => j.step)),
  })),
);
