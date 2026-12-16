// Private, offline review of the primary groups from a verified delivery snapshot.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { group, localAsset } from "./verify-recode.mjs";
import { performanceCuts } from "./performance-cuts.mjs";

const root = "build/narration/",
  out = root + "recode/review/";
mkdirSync(out, { recursive: true });
const documents = JSON.parse(readFileSync(process.argv[2]));
const report = [];
const review = [];
const examples = new Map([
  ["S-i:51:1", "SN 1.7"],
  ["S-i:58:1", "SN 1.8"],
  ["S-i:64:1", "SN 1.9"],
]);

function clip(pcm, start, end) {
  const data = pcm.subarray(start * 2, end * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]).toString("base64");
}
let takes = 0,
  groups = 0,
  lines = 0,
  words = 0,
  samples = 0,
  excluded = 0;
function level(pcm, pos) {
  let sum = 0;
  for (let i = pos - 240; i < pos + 240; i++)
    sum += pcm.readInt16LE(i * 2) ** 2;
  return Math.round(10 * Math.log10(Math.max(1, sum / 480) / 32768 ** 2));
}
function audit(doc, run) {
  if (!run.length) return;
  takes++;
  groups += run.length;
  const { pcm, spans, cuts, adjusted } = performanceCuts(run);
  const audio = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  samples += audio.length / 2;
  assert(
    Buffer.concat(adjusted.map((g) => g.pcm)).equals(
      Buffer.concat(run.map((g) => g.pcm)),
    ),
  );
  lines += spans.length;
  for (const [i, s] of spans.entries()) {
    const g = run[s.group],
      [, place, lang, base, tokens] = g.lines[s.line];
    assert(cuts[i + 1] - cuts[i] >= 480);
    for (const [offset] of tokens) {
      const t = s.origin + Math.round(g.times[base + offset] * 24000);
      assert(Number.isSafeInteger(t));
      assert.equal(
        t - cuts[i],
        Math.round(g.times[base + offset] * 24000) -
          adjusted[s.group].shift -
          adjusted[s.group].cuts[s.line],
      );
      words++;
    }
    if (!i || spans[i - 1].lang === lang) continue;
    const a = spans[i - 1];
    if (
      a.lang === "en" &&
      lang === "pi" &&
      (examples.has(place) || Math.abs(cuts[i] - s.start) > 7200)
    ) {
      const before = spans.map((x) => x.start).concat(audio.length / 2);
      const clips = [before, cuts].map((c) => [
        clip(audio, Math.max(c[i - 1], c[i] - 60000), c[i]),
        clip(audio, c[i], Math.min(c[i + 1], c[i] + 60000)),
      ]);
      review.push({ label: examples.get(place) ?? place, clips });
    }
    report.push({
      doc,
      place,
      lang,
      group: g.index,
      line: s.line,
      across: a.group !== s.group,
      ms: Math.round((cuts[i] - s.start) / 24),
      before: level(audio, s.start),
      after: level(audio, cuts[i]),
      unsafe: cuts[i] <= a.lastWord || cuts[i] > s.firstWord,
    });
  }
}
for (const [doc, m] of Object.entries(documents)) {
  const rows = JSON.parse(
    readFileSync(root + "catalog-maps/" + doc + ".json"),
  ).lines;
  let run = [];
  for (const [i, [g]] of m.entries.entries()) {
    if (!g) continue;
    const prev = run.at(-1);
    if (
      prev &&
      (prev.index + 1 !== i ||
        !g.audio ||
        prev.audio !== g.audio ||
        !g.input ||
        prev.input !== g.input)
    ) {
      audit(doc, run);
      run = [];
      excluded++;
    }
    run.push(group(g, i, rows, localAsset(g.asset)));
  }
  audit(doc, run);
}
const stats = (rows) => ({
  joins: rows.length,
  moved: rows.filter((r) => r.ms).length,
  loudBefore: rows.filter((r) => r.before > -45).length,
  loudAfter: rows.filter((r) => r.after > -45).length,
  worse: rows.filter((r) => r.after > -45 && r.after > r.before).length,
  unsafe: rows.filter((r) => r.unsafe).length,
});
console.log({
  takes,
  groups,
  lines,
  words,
  samples,
  excluded,
  all: stats(report),
  across: stats(report.filter((r) => r.across)),
});
writeFileSync(
  out + "joins.json",
  JSON.stringify(report.sort((a, b) => b.after - a.after)),
);
const page = readFileSync(
  new URL("./review-cuts.html", import.meta.url),
  "utf8",
);
review.sort(
  (a, b) =>
    Number(b.label.startsWith("SN ")) - Number(a.label.startsWith("SN ")) ||
    a.label.localeCompare(b.label, "en", { numeric: true }),
);
writeFileSync(
  out + "listen.html",
  page.replace(
    'id="clips">[]',
    () => 'id="clips">' + JSON.stringify(review).replaceAll("<", "\\u003c"),
  ),
);
