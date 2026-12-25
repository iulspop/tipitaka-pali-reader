// Resolve public source material from the same immutable packs as /read.
// Neither free-form quote text nor an asset path ever crosses the write API.
import store from "../reader_cloud/route_store.cjs";
import { stable, verify, hash, definition } from "./catalog.mjs";
const { catalog, requestStore, digest } = store;
export function readingCues(rows) {
  let ms = 0;
  const points = rows.map(({ lang, text }, i) => {
    const start = ms;
    const words = [];
    for (const { segment, index, isWordLike } of new Intl.Segmenter(lang, {
      granularity: "word",
    }).segment(text)) {
      if (!isWordLike) continue;
      words.push([ms, index, index + segment.length]);
      ms += 350 + Math.min(300, segment.length * 12);
    }
    ms = Math.max(ms + 450, start + 1600);
    return [i, start, ms, words];
  });
  const seconds = (t) => t / 1000;
  return points.map(([row, a, b, words]) => [
    row,
    seconds(a),
    seconds(b),
    words.map(([t, l, h]) => [seconds(t), l, h]),
  ]);
}
export async function readingSource(assets, work, ids, languages) {
  if (
    !assets ||
    !Array.isArray(languages) ||
    languages.length > 3 ||
    new Set(languages).size !== languages.length ||
    languages.filter((l) => l !== "pi").length > 2 ||
    !languages.every(
      (l) => typeof l === "string" && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(l),
    )
  )
    return null;
  async function read(path) {
    const res = await assets.fetch(
      new Request("https://tipitakapalireader.org" + path),
    );
    if (!res.ok) throw Error("Reader pack unavailable");
    return Buffer.from(await res.arrayBuffer());
  }
  const [data, manifest] = await Promise.all(
    ["/routing/catalog.json", "/content/manifest.json"].map(read),
  );
  const index = JSON.parse(data);
  if (index.revision !== digest(manifest))
    throw Error("Reader release mismatch");
  const record = index.works.find(([key]) => key === work);
  if (!record) return null;
  const c = catalog({ ...index, works: [record] }, JSON.parse(manifest));
  const w = c.records[0];
  const langs = (languages.length ? languages : ["pi", "en"]).filter((l) =>
    w.languages.includes(l),
  );
  if (!langs.length) return null;
  const [para, line] = ids[0].slice(1).split("-").map(Number);
  if (para < w.start || (w.end && para >= w.end)) return null;
  // Bound reads even on very large volumes. The next request re-anchors
  // the window, so adjustment works across chunk boundaries too.
  const at = w.indices.findLastIndex((i) => {
    const [p, l] = c.blocks[i].block;
    return p < para || (p === para && l <= line);
  });
  const doc = await requestStore(c, read).document(
    w,
    langs,
    "latn",
    w.indices.slice(Math.max(0, at - 1), at + 3),
  );
  const pos = doc.ids.indexOf(ids[0]);
  if (pos < 0) return null;
  const group = (i) =>
    langs.flatMap((lang) => {
      const text = doc.texts[lang][i];
      return text?.trim()
        ? [
            {
              id: doc.ids[i],
              lang,
              text,
              revision: "line-" + digest(text).slice(0, 40),
            },
          ]
        : [];
    });
  const rows = [];
  for (let n = 0; n < ids.length; n++) {
    if (doc.ids[pos + n] !== ids[n]) break;
    const lines = group(pos + n);
    if (!lines.length || rows.length + lines.length > 32) break;
    rows.push(...lines);
  }
  if (!rows.length) return null;
  const count = new Set(rows.map((r) => r.id)).size;
  const pack = {
    work,
    title: w.title,
    edition: w.source === "tpr-chanting" ? "tpr-chanting" : "vri",
    script: "Latn",
    credit: "Tipiṭaka Pāḷi Reader",
    disclosure:
      rows.some((r) => r.lang !== "pi") && w.source !== "tpr-chanting"
        ? "AI-assisted translation"
        : "Published reader text",
    pack: index.revision,
    review: "published-text-v1",
    rights: { text: true },
    reading: langs,
    rows,
  };
  verify(pack);
  const neighbour = (i) => {
    if (!doc.ids[i]) return null;
    const extra = group(i);
    return extra.length && rows.length + extra.length <= 32 ? doc.ids[i] : null;
  };
  return {
    pack,
    rubrics: doc.rubrics,
    previous: neighbour(pos - 1),
    next: neighbour(pos + count),
  };
}
export async function readingChoice({ pack, previous, next }) {
  const cues = readingCues(pack.rows);
  return {
    revision: await hash(stable(pack)),
    title: pack.title,
    credit: pack.credit,
    disclosure: pack.disclosure,
    rows: pack.rows,
    request: definition(pack, "clip"),
    seconds: cues.at(-1)[2],
    cues,
    spokenLabel: "Reading clip · No audio",
    previous,
    next,
  };
}
