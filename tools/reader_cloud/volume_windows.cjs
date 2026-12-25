// Metadata is derived from the exact same cleaned text and IDs used by
// requestStore.document. Never expose a digest of only the excerpt.
const { digest, requestStore } = require("./route_store.cjs");
const pilot = "vol/dhp-a-4468702d61~1";
const coordinate = (id) => {
  const [p, l] = id.slice(1).split("-").map(Number);
  return p * 1000000 + l;
};

async function buildWindows(c, read, mode = "pilot") {
  const out = {};
  for (const w of c.records) {
    if (mode !== "all" && (mode !== "pilot" || w.key !== pilot)) continue;
    if (
      w.indices.length <= 6 ||
      !["pi", "en"].every((l) => w.languages.includes(l))
    )
      continue;
    const store = requestStore(c, read);
    const doc = await store.document(w, ["pi", "en"]);
    if (doc.ids.length <= 1200) continue;
    let offset = 0;
    const edges = [];
    for (const index of w.indices) {
      const chunk = await store.chunk(index, ["pi", "en"]);
      const start = offset;
      for (const { p, l } of chunk) {
        if (p < w.start || (w.end && p >= w.end)) continue;
        if (doc.ids[offset] !== "p" + p + "-" + l)
          throw Error("Block order mismatch");
        offset++;
      }
      if (offset > start)
        edges.push([index, doc.ids[start], doc.ids[offset - 1], start]);
    }
    if (
      offset !== doc.ids.length ||
      doc.ids.some((id, i) => i && coordinate(id) <= coordinate(doc.ids[i - 1]))
    )
      continue;
    const meta = {
      version: 1,
      key: w.key,
      revision: c.revision,
      total: offset,
      revisions: doc.revisions,
      edges,
    };
    out[w.key] = [digest(JSON.stringify(meta)), meta];
  }
  return out;
}

async function readWindow(c, store, route, mode = "pilot") {
  const { work: w, options: q, from } = route;
  if (mode !== "all" && (mode !== "pilot" || w.key !== pilot)) return null;
  if (
    !from ||
    !q.from ||
    route.lang ||
    route.edition ||
    Object.keys(q).some((k) => k !== "from")
  )
    return null;
  const pair = c.windows?.[w.key];
  if (!pair) return null;
  try {
    const [hash, meta] = pair;
    if (
      hash !== digest(JSON.stringify(meta)) ||
      meta.version !== 1 ||
      meta.key !== w.key ||
      meta.revision !== c.revision ||
      meta.total <= 1200
    )
      return null;
    const { edges, total, revisions } = meta;
    const pos = coordinate(from);
    const center = edges.findIndex(
      ([, a, b]) => coordinate(a) <= pos && pos <= coordinate(b),
    );
    if (center < 0) return null;
    let left = Math.max(0, Math.min(center - 2, edges.length - 5));
    let end = Math.min(edges.length, left + 5);
    // Leave one extra neighbor on either side for no-script continuation links.
    while (left && edges[center][3] - edges[left][3] < 121) left--;
    while (
      end < edges.length &&
      edges[end][3] - (edges[center + 1]?.[3] ?? total) < 121
    )
      end++;
    if (end - left > 6 || end - left >= edges.length) return null;
    const offset = edges[left][3],
      stop = edges[end]?.[3] ?? total;
    const part = await store.document(
      w,
      ["pi", "en"],
      "latn",
      edges.slice(left, end).map((row) => row[0]),
    );
    const i = part.ids.indexOf(from);
    if (
      part.ids.length !== stop - offset ||
      part.ids[0] !== edges[left][1] ||
      part.ids.at(-1) !== edges[end - 1][2] ||
      i < 0 ||
      (offset && i < 121) ||
      (stop < total && i + 121 >= part.ids.length)
    )
      return null;
    return { ...part, revisions, total, offset };
  } catch {
    // Missing or stale optional metadata must not change route behavior.
    return null;
  }
}
module.exports = { buildWindows, readWindow, pilot };
