// Run from the repository root after baseline.mjs. Keep all audio in ignored build output.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const root = "build/narration/";
const files = [];
for (const [name, title] of [
  ["sn1_1", "SN 1.1"],
  ["sn22_59", "SN 22.59"],
  ["daily", "Daily Chanting"],
]) {
  const base = root + name;
  const report = JSON.parse(readFileSync(base + ".json"));
  const clips = { separate: [] };
  for (const ext of ["wav", "m4a", "mp3", "opus"]) {
    const data = readFileSync(base + "." + ext);
    assert.equal(data.length, report[ext]);
    if (ext === "wav") {
      // FFmpeg writes ancillary chunks before data.
      let pos = 12;
      while (data.toString("ascii", pos, pos + 4) !== "data") {
        const length = data.readUInt32LE(pos + 4);
        pos += 8 + length + (length % 2);
      }
      pos += 8;
      for (const row of report.reads) {
        const end = pos + Math.round(row.seconds * 48000);
        assert.equal(
          createHash("sha256").update(data.subarray(pos, end)).digest("hex"),
          row.sha256,
        );
        clips.separate.push(
          execFileSync(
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
              "-c:a",
              "libopus",
              "-b:a",
              "64k",
              "-f",
              "opus",
              "pipe:1",
            ],
            { input: data.subarray(pos, end) },
          ).toString("base64"),
        );
        pos = end;
      }
      assert.equal(pos, data.length);
    }
    clips[ext] = data.toString("base64");
  }
  files.push({ name, title, join: report.reads[0].seconds, clips });
}
mkdirSync(root + "quality", { recursive: true });
writeFileSync(
  root + "quality/codecs.html",
  readFileSync(new URL("codecs.html", import.meta.url), "utf8").replace(
    "__PRIVATE_CLIPS__",
    () => JSON.stringify(files),
  ),
);
