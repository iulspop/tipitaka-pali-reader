// Bind canonical reader addresses to the same, immutable narration plans as
// Flutter. Ship offsets and fingerprints only, never audio or provider input.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
const site = process.argv[2],
  root = "build/narration/",
  catalog = "build/audio-catalog/";
const index = new Map(),
  counts = new Map();
const hash = (s) => createHash("sha256").update(s).digest("hex");
const read = (p) => fs.readFileSync(p, "utf8");
for (let i = 0; i < 8; i++) {
  const dir = catalog + i + "/";
  for (const line of read(dir + "index")
    .trim()
    .split("\n")) {
    const [location, plan] = line.split(" ");
    index.set(location, { plan, dir });
    counts.set(plan, (counts.get(plan) || 0) + 1);
  }
}
const out = site + "/routing/narration/";
fs.mkdirSync(out, { recursive: true });
const shards = new Map();
// A route can start at a volume's first *printed* paragraph even when the
// narrator starts at 1. Other routes span several library entries. Join by
// actual book, paragraph and line, retaining the original group ordinals.
const works = JSON.parse(read(site + "/routing/catalog.json")).works;
const byBook = Map.groupBy(works, (w) => w[1]);
const plans = Map.groupBy([...index], ([location]) => location.split(":")[0]);
let n = 0,
  bytes = 0,
  combined = 0;
for (const [book, entries] of byBook) {
  const candidates = new Map(entries.map((w) => [w, []]));
  const sorted = entries.slice().sort((a, b) => a[2] - b[2]);
  for (const [address, { plan, dir }] of plans.get(book) ?? []) {
    const path =
      counts.get(plan) > 1
        ? "alias-maps/" +
          Buffer.from(address)
            .toString("base64")
            .replaceAll("+", "-")
            .replaceAll("/", "_")
        : "catalog-maps/" + plan;
    const map = JSON.parse(read(root + path + ".json"));
    if (map.plan !== plan) throw Error("Unexpected timing plan");
    const perWork = new Map();
    for (const [g, loc, lang, offset] of map.lines) {
      const [b, p, l] = loc.split(":");
      if (b !== book) throw Error("Invalid address " + address);
      let lo = 0,
        hi = sorted.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid][2] <= Number(p)) lo = mid + 1;
        else hi = mid;
      }
      const w = sorted[lo - 1];
      if (!w || (w[3] && Number(p) >= w[3])) continue;
      if (!perWork.has(w)) perWork.set(w, []);
      perWork.get(w).push([g, "p" + p + "-" + l, lang, offset]);
    }
    for (const [w, lines] of perWork)
      candidates.get(w).push({
        plan,
        dir,
        lines,
        map,
        preferred: address === book + ":" + w[2] + ":1",
      });
  }
  for (const [[work], options] of candidates) {
    const covered = new Set(),
      parts = [];
    options.sort(
      (a, b) => b.preferred - a.preferred || b.lines.length - a.lines.length,
    );
    for (const { plan, dir, lines, map } of options) {
      if (!lines.some(([, id, lang]) => !covered.has(id + lang))) continue;
      const raw = read(dir + plan);
      if (hash(raw) !== plan) throw Error("Invalid plan " + plan);
      const texts = JSON.parse(raw),
        groups = texts.map(() => []);
      const needed = new Set(
        lines.filter(([, id, lang]) => !covered.has(id + lang)).map(([g]) => g),
      );
      for (const [g, loc, lang, offset] of map.lines) {
        if (!needed.has(g)) continue;
        const [, p, l] = loc.split(":");
        groups[g].push(["p" + p + "-" + l, lang, offset]);
      }
      for (const g of needed)
        for (const [i, line] of groups[g].entries()) {
          const spoken = texts[g]
            .slice(line[2], groups[g][i + 1]?.[2])
            .trim()
            .normalize();
          line.push(hash(spoken).slice(0, 32));
          covered.add(line[0] + line[1]);
        }
      parts.push([plan, groups]);
    }
    if (!parts.length) throw Error("No narration source for " + work);
    if (parts.length > 1) combined++;
    const key = hash(work).slice(0, 2);
    if (!shards.has(key)) shards.set(key, []);
    shards
      .get(key)
      .push(
        JSON.stringify(work) +
          ":" +
          JSON.stringify(parts.length === 1 ? parts[0] : parts),
      );
    n++;
  }
}
for (const [key, entries] of shards) {
  const data = gzipSync("{" + entries.join(",") + "}", { level: 2 });
  fs.writeFileSync(out + key + ".bin", data);
  bytes += data.length;
}
console.log({ n, combined, bytes, shards: shards.size });
