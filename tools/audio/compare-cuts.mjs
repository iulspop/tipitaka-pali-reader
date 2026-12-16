// Local evaluation only. Read existing public takes. No provider or writes to Cloudflare.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { performanceCuts } from "./performance-cuts.mjs";
import { createEncoder } from "./opus-encoder.mjs";
import { sentencePackets } from "./opus-packets.mjs";
const root = "build/narration/",
  dir = root + "splits/";
mkdirSync(dir, { recursive: true });
const wasm = new WebAssembly.Module(
  readFileSync(new URL(import.meta.resolve("@evan/opus/wasm/opus.wasm"))),
);
const rates = [24, 32, 40, 48, 64];
const totals = rates.map(() => 0);
const ids = ["a0cd3949f6", "4c0c1b0a67", "58b2e6a1bc"];
const hash = (data) => createHash("sha256").update(data).digest("hex");
async function get(path) {
  const r = await fetch("https://tpr-audio.polyanova.workers.dev/v2/" + path);
  assert(r.ok);
  const b = Buffer.from(await r.arrayBuffer());
  if (path.startsWith("assets/")) assert.equal(hash(b), path.split("/")[1]);
  return b;
}
const candidates = {};
function save(bytes) {
  const key = hash(bytes);
  writeFileSync(dir + key, bytes);
  return key;
}
const docs = [],
  report = [];
let samples = 0,
  lines = 0;
for (const [i, short] of ids.entries()) {
  const name = "SN 1." + (7 + i);
  const index = Array.from({ length: 8 }, (_, j) =>
    readFileSync(root + "catalog-index/" + j + "/index", "utf8"),
  ).join("\n");
  const plans = [
    ...new Set(index.split(/\s+/).filter((x) => x.startsWith(short))),
  ];
  assert.equal(plans.length, 1);
  const id = plans[0];
  const m = JSON.parse(
    await get("assets/" + JSON.parse(await get("documents/" + id)).manifest),
  );
  assert.equal(m.edition, id);
  const rows = JSON.parse(
    readFileSync(root + "catalog-maps/" + id + ".json"),
  ).lines;
  const groups = [];
  for (const [j, [entry]] of m.entries.entries()) {
    const file = dir + (7 + i) + "-" + j;
    let data;
    try {
      data = readFileSync(file);
    } catch {}
    if (!data || hash(data) !== entry.asset) {
      data = await get("assets/" + entry.asset);
      writeFileSync(file, data);
    }
    const at = data.readUInt32BE() + 4;
    groups.push({
      ...entry,
      index: j,
      times: JSON.parse(data.subarray(4, at)),
      pcm: data.subarray(at),
      lines: rows.filter((l) => l[0] === j),
    });
  }
  const { pcm, spans, cuts, adjusted } = performanceCuts(groups);
  assert.deepEqual(Buffer.concat(adjusted.map((g) => g.pcm)), Buffer.from(pcm));
  const old = [...spans.map((s) => s.start), pcm.length / 2];
  const rms = (k) => {
    const v = new DataView(pcm.buffer);
    let e = 0;
    for (let j = k - 240; j < k + 240; j++) e += v.getInt16(2 * j, true) ** 2;
    return Math.round(10 * Math.log10(e / 480 / 32768 ** 2 + 1e-12));
  };
  const joins = [];
  for (let j = 1; j < spans.length; j++) {
    const transition = spans[j - 1].group !== spans[j].group;
    if (transition) joins.push(j);
    report.push({
      name,
      j,
      transition,
      lang: spans[j].lang,
      ms: Math.round((cuts[j] - old[j]) / 24),
      before: rms(old[j]),
      after: rms(cuts[j]),
    });
  }
  const clips = [];
  const variants = (candidates["sn1." + (7 + i)] = { id, rates: {} });
  for (const [n, rate] of rates.entries()) {
    const enc = createEncoder(wasm, rate * 1000);
    const packets = adjusted.flatMap((g) =>
      sentencePackets(enc, g.pcm, g.times, g.lines, {
        boundaries: g.cuts,
        shift: g.shift,
      }),
    );
    assert.equal(packets.length, spans.length);
    for (const [j, p] of packets.entries()) {
      const s = spans[j],
        [, , , base, words] = groups[s.group].lines[s.line];
      assert.equal(p.samples, cuts[j + 1] - cuts[j]);
      const v = new DataView(p.bytes.buffer);
      for (const [w, [offset]] of words.entries())
        assert.equal(
          v.getInt32(964 + w * 4, true) + cuts[j],
          s.origin + Math.round(groups[s.group].times[base + offset] * 24000),
        );
      totals[n] += p.bytes.length;
    }
    const manifest = structuredClone(m);
    let k = 0;
    for (const [group, entries] of manifest.entries.entries()) {
      entries[0].opus = groups[group].lines.map(() => {
        const p = packets[k++];
        return [save(p.bytes), p.samples];
      });
    }
    variants.rates[rate] = save(JSON.stringify(manifest));
    // Same two complete lines for every codec comparison.
    if (i === 1)
      clips.push(
        packets.slice(4, 6).map((p, j) => {
          const s = spans[j + 4],
            words = groups[s.group].lines[s.line][4].length;
          return { words, packet: Buffer.from(p.bytes).toString("base64") };
        }),
      );
  }
  samples += pcm.length / 2;
  lines += spans.length;
  const excerpts = [];
  for (const j of joins) {
    const prev = spans[j - 1],
      next = spans[j];
    if (prev.lang !== "en" || next.lang !== "pi" || j + 1 >= spans.length)
      continue;
    // Compare the English tail plus the next English onset, and the Pali onset separately.
    const part = (a, b) => Buffer.from(pcm.subarray(2 * a, 2 * b));
    for (const lang of ["en", "pi"]) {
      const pair = [old, cuts].map((c) =>
        Buffer.concat(
          lang === "en"
            ? [
                part(Math.max(c[j - 1], c[j] - 43200), c[j]),
                part(c[j + 1], Math.min(c[j + 2], c[j + 1] + 43200)),
              ]
            : [part(c[j], Math.min(c[j] + 48000, c[j + 1]))],
        ).toString("base64"),
      );
      excerpts.push({ lang, join: prev.group + 1, pair });
    }
  }
  docs.push({ name, excerpts, clips });
}
writeFileSync(dir + "candidates.json", JSON.stringify(candidates, null, 2));
const size = rates.map((kbps, i) => ({
  kbps,
  bytes: totals[i],
  MBh: Math.round(((totals[i] * 86.4) / samples) * 100) / 100,
  saving: Math.round(100 * (1 - totals[i] / totals.at(-1))),
}));
console.table(report.filter((x) => x.transition));
console.table(size);
writeFileSync(
  dir + "measurements.json",
  JSON.stringify({ samples, lines, size, report }, null, 2),
);
const html = readFileSync(
  new URL("./compare-cuts.html", import.meta.url),
  "utf8",
);
writeFileSync(
  dir + "listen.html",
  html.replace("/*DATA*/", JSON.stringify({ docs, rates })),
);
