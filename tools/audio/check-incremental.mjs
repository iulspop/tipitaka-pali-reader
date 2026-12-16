// Private deterministic replay of the saved long George Creative trial.
// No outbound requests. Run from repository root with the captured frames.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { earlyGroups, segment } from "./provider.mjs";
import { trials, longTrial } from "./trials.mjs";
import { createEncoder } from "./opus-encoder.mjs";
import { sentencePackets } from "./opus-packets.mjs";
import { SlowLink } from "./slow-link.mjs";

const encode = createEncoder(
  new WebAssembly.Module(
    readFileSync(new URL(import.meta.resolve("@evan/opus/wasm/opus.wasm"))),
  ),
);
const base = "build/narration/",
  trial = base + "quality/" + longTrial;
const json = (f) => JSON.parse(readFileSync(f));
const { frames } = json(trial + ".trace"),
  take = json(trial + ".take"),
  log = json(trial + ".json");
const [id, start, end] = trials["discourse-stable"];
const groups = json("tools/audio/catalog/" + id).slice(start, end);
const lines = json(base + "catalog-maps/" + id + ".json").lines;
const blocks = Array.from({ length: Math.ceil(take.size / 1572864) }, (_, i) =>
  readFileSync(trial + ".pcm" + i),
);
const bucket = {
  get: async (path, { range: { offset, length } }) => {
    const buf = blocks[Number(path.split("/").at(-1))].subarray(
      offset,
      offset + length,
    );
    assert.equal(buf.length, length);
    return new Response(buf);
  },
};
const pcm = Buffer.concat(blocks);
assert.equal(pcm.length, take.size);
assert.equal(groups.join("\n\n").length, take.starts.length);
const delivered = groups.map(() => []);
const parts = new Map();
let offset = 0,
  now = 0;
for (const [i, g] of groups.entries()) {
  parts.set(offset + "-" + g.length, i);
  offset += g.length + 2;
}
function receive(part, body, partial) {
  const i = parts.get(part);
  const header = 4 + new DataView(body.buffer, body.byteOffset).getUint32(0);
  const times = JSON.parse(new TextDecoder().decode(body.subarray(4, header)));
  const packets = sentencePackets(
    encode,
    body.subarray(header),
    times,
    lines.filter((l) => l[0] === start + i),
    { partial },
  );
  for (const [j, packet] of packets.entries()) {
    const before = delivered[i][j];
    if (before)
      assert.deepEqual(
        packet.bytes,
        before.bytes,
        "Changed early packet " + i + "/" + j,
      );
    else delivered[i].push({ ...packet, ready: now });
  }
}
const emit = earlyGroups(
  groups,
  (part, body) => receive(part, body, false),
  (part, body) => receive(part, body, true),
);
let size = 0,
  chars = 0;
for (const [ms, at, length, first, n] of frames) {
  assert.equal(at, size);
  assert.equal(chars, first);
  now = ms;
  await emit({
    offset: at,
    pcm: pcm.subarray(at, at + length),
    starts: take.starts.slice(first, first + n),
  });
  size += length;
  chars += n;
}
assert.equal(size, take.size);
const early = delivered.flat().length;
assert(early && delivered[0][0].ready < json(trial + ".trace").groups[0][0]);
now = log.ms;
for (const [part] of parts) {
  const [at, length] = part.split("-").map(Number);
  const response = await segment(bucket, take, at, length);
  receive(part, new Uint8Array(await response.arrayBuffer()), false);
}
const packets = delivered.flat();
assert.equal(
  packets.reduce((n, p) => n + p.samples * 2, 0),
  pcm.length,
);
console.log({
  early,
  total: packets.length,
  first: packets[0].ready,
  complete: now,
});

// Model a single sequential connection fetching up to three lines ahead.
// The transfer starts when both the preceding request and producer are ready.
// Excludes admission, receipt polling, CPU and local decoding. This is a
// transport estimate, not a claim about the current deployed app.
function replay(kbps, language, opus, opening = 1, outage = []) {
  const list = packets.filter(
    (p) => language === "both" || p.lang === language,
  );
  assert(list.length);
  const link = new SlowLink(kbps, { outage });
  const duration = list.reduce((n, p) => n + p.samples / 24, 0);
  const scheduled = [];
  let end = 0,
    stalls = 0,
    lost = 0,
    firstBytes;
  for (const [i, p] of list.entries()) {
    link.advance(Math.max(link.time, p.ready, scheduled[i - 3] ?? 0));
    const job = link.add(opus ? p.bytes.length : p.samples * 2);
    while (job.left) link.advance(link.time + 10);
    const available = link.time;
    if (i + 1 < opening) continue;
    if (i + 1 === opening) {
      firstBytes = Math.round(link.bytes);
      end = available;
      for (const previous of list.slice(0, i)) {
        scheduled.push(end);
        end += previous.samples / 24;
      }
    }
    if (i && available > end) {
      stalls++;
      lost += available - end;
    }
    scheduled.push(Math.max(available, end));
    end = scheduled.at(-1) + p.samples / 24;
  }
  return {
    kbps,
    language,
    opening,
    codec: opus ? "Opus" : "PCM",
    outage: outage.length > 0,
    firstMs: scheduled[0],
    firstBytes,
    stalls,
    stallMs: Math.round(lost),
    MBh: +((link.bytes * 3.6) / duration).toFixed(2),
  };
}
const results = [];
for (const kbps of [128, 256])
  for (const lang of ["pi", "en", "both"]) {
    for (const compressed of [false, true])
      results.push(replay(kbps, lang, compressed));
    results.push(replay(kbps, lang, true, 2));
    results.push(replay(kbps, lang, true, 2, [15000, 20000]));
  }
console.table(results);
