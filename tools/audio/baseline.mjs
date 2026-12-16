// Run from repository root with the sharded audio catalog. Cache reads only.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { batches } from "./batches.mjs";

const dir = "build/narration";
fs.mkdirSync(dir, { recursive: true });
const root = "build/audio-catalog";
for (const [name, id] of Object.entries({
  sn1_1: "7c92c9f0d5c1cba2dc78dfde76d8b7ba6f78a7b89f794700aeb81fdf9d560b9b",
  sn22_59: "9e5095421a81d4e945079967686c8cb7ab6c06c79b39b9ed6223a24c52ccef14",
  daily: "6201b18a71cc659e2183e02e30ac5bed70603fc23d35250d684da6fb5cb483a8",
})) {
  const path = fs
    .readdirSync(root)
    .map((d) => root + "/" + d + "/" + id)
    .find((p) => fs.existsSync(p));
  const raw = fs.readFileSync(path);
  assert.equal(createHash("sha256").update(raw).digest("hex"), id);
  const groups = JSON.parse(raw);
  const report = {
    id,
    groups: groups.length,
    oneShot: groups.join("\n\n").length,
    reads: [],
  };
  for (const policy of ["stable", "progressive", "paragraph"])
    report[policy] = batches(groups, policy).map((x) => x.text.length);
  const map = JSON.parse(fs.readFileSync(dir + "/maps/" + id + ".json"));
  report.natural = batches(groups, "stable", new Set(map.sections)).map(
    (x) => x.text.length,
  );
  const release = JSON.parse(fs.readFileSync(dir + "/release/index.json"));
  const manifest = JSON.parse(
    fs.readFileSync(dir + "/release/" + release.documents[id]),
  );
  const audio = [];
  for (let i = 0; i < 2; i++) {
    const digest = manifest.entries[i][0].asset;
    const start = performance.now();
    const response = await fetch(
      "https://tpr-audio.polyanova.workers.dev/v2/assets/" + digest,
      { method: "GET", redirect: "error", signal: AbortSignal.timeout(45000) },
    );
    assert.equal(response.status, 200);
    const buf = Buffer.from(await response.arrayBuffer());
    const ms = Math.round(performance.now() - start);
    assert.equal(createHash("sha256").update(buf).digest("hex"), digest);
    const header = 4 + buf.readUInt32BE();
    const times = JSON.parse(buf.subarray(4, header));
    const pcm = buf.subarray(header);
    assert.equal(times.length, groups[i].length);
    assert(pcm.length > 0 && pcm.length % 2 === 0);
    const seconds = pcm.length / 48000;
    assert(
      times.every(
        (t, j) =>
          Number.isFinite(t) &&
          t >= 0 &&
          t <= seconds + 0.1 &&
          (!j || t >= times[j - 1]),
      ),
    );
    report.reads.push({
      ms,
      seconds,
      chars: times.length,
      first: times[0],
      last: times.at(-1),
      sha256: createHash("sha256").update(pcm).digest("hex"),
    });
    audio.push(pcm);
  }
  report.boundaryStep =
    Math.abs(
      audio[0].readInt16LE(audio[0].length - 2) - audio[1].readInt16LE(),
    ) / 32768;
  for (const ext of ["wav", "m4a", "mp3", "opus"]) {
    const out = dir + "/" + name + "." + ext;
    execFileSync(
      "ffmpeg",
      [
        "-loglevel",
        "error",
        "-y",
        "-f",
        "s16le",
        "-ar",
        "24000",
        "-ac",
        "1",
        "-i",
        "pipe:0",
        ...(ext === "wav" ? [] : ["-b:a", "64k"]),
        out,
      ],
      { input: Buffer.concat(audio) },
    );
    report[ext] = fs.statSync(out).size;
  }
  fs.writeFileSync(dir + "/" + name + ".json", JSON.stringify(report, null, 2));
  console.log(name, report.oneShot, report.reads, report.boundaryStep);
}
