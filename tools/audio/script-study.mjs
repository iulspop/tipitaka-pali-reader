// Private offline study. Never write to the reader build or expose the key.
import { randomInt, createHash } from "node:crypto";
import {
  readFileSync as read,
  writeFileSync as write,
  existsSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { scriptTrials, trialRoot } from "./trials.mjs";
import { sentenceCuts } from "./sentence-cuts.mjs";
const root = "build/narration/pronunciation/";
const cases = JSON.parse(read(root + "cases.json"));
const keyFile = root + "answer-key.json";
const scripts = ["roman", "kannada", "sinhala", "devanagari"];
function shuffle() {
  const options = [...scripts];
  return scripts.map(() => options.splice(randomInt(options.length), 1)[0]);
}
const labeled = process.argv.includes("--labeled");
const key = labeled
  ? { ceto: scripts, flood: scripts }
  : existsSync(keyFile)
    ? JSON.parse(read(keyFile))
    : { ceto: shuffle(), flood: shuffle() };
let html = read("tools/audio/script-study.html", "utf8");
const sets = [];
for (const set of ["ceto", "flood"]) {
  assert.deepEqual([...key[set]].sort(), [...scripts].sort());
  const clips = [];
  for (const script of key[set]) {
    const name = set + "-" + script,
      text = read(root + name + ".txt", "utf8");
    const reuse = name === "flood-roman";
    const base = reuse ? "build/narration/quality/crossing-1" : root + name;
    const take = JSON.parse(read(base + ".take"));
    assert(
      take.prefix.startsWith(trialRoot + (reuse ? "crossing-1" : name) + "/"),
    );
    const [doc, start, end, chars, digest] = cases[name];
    if (!reuse) assert.deepEqual(scriptTrials[name], cases[name]);
    else
      assert.equal(
        text,
        JSON.parse(read("tools/audio/catalog/" + doc))
          .slice(start, end)
          .join("\n\n"),
      );
    assert.equal(text.length, chars);
    assert.equal(createHash("sha256").update(text).digest("hex"), digest);
    assert.equal(take.starts.length, chars);
    const pcm = Buffer.concat(
      Array.from({ length: Math.ceil(take.size / 1572864) }, (_, i) =>
        read(base + ".pcm" + i),
      ),
    );
    assert.equal(pcm.length, take.size);
    const offsets = [
      0,
      ...Array.from(text.matchAll(/\n\n/g), (m) => m.index + 2),
    ];
    const cuts = sentenceCuts(pcm, take.starts, offsets);
    const focus = set === "ceto" ? 6 : 2;
    const mp3 = execFileSync(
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
        "-map_metadata",
        "-1",
        "-b:a",
        "112k",
        "-f",
        "mp3",
        "pipe:1",
      ],
      { input: pcm, maxBuffer: 4 * 1024 * 1024 },
    );
    clips.push({
      ...(labeled
        ? {
            label: script[0].toUpperCase() + script.slice(1),
            focusLine: text.split("\n\n")[focus],
          }
        : {}),
      src: "data:audio/mpeg;base64," + mp3.toString("base64"),
      start: Math.max(0, cuts[focus] / 24000 - 0.25),
      end: cuts[focus + 1] / 24000 + 0.15,
    });
  }
  sets.push({
    clips,
    lines: read(root + set + "-roman.txt", "utf8").split("\n\n"),
  });
}
if (!labeled) write(keyFile, JSON.stringify(key, null, 2), { mode: 0o600 });
html = html.replace(
  "STUDY_ID",
  createHash("sha256").update(JSON.stringify(sets)).digest("hex").slice(0, 24),
);
html = html.replace("STUDY_CLIPS", () =>
  JSON.stringify(sets).replaceAll("<", "\\u003c"),
);
write(root + (labeled ? "compare-scripts.html" : "listen.html"), html);
