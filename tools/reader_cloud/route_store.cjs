// Read immutable release packs. Keep decoded text scoped to a single request.
const libraryOrder = require("./library_order.json");
const { gunzipSync } = require("node:zlib");
const { createHash } = require("node:crypto");
const { decode } = require("../narration-admin/node_modules/html-entities");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function clean(text, pali) {
  let s = text || "";
  if (/[<&]/.test(s)) s = decode(s.replace(/<[a-zA-Z!?/][^>]*>/g, ""));
  return (pali ? s.replace(/\[[^\]]*\]/g, "") : s).replace(/\s+/g, " ").trim();
}
function catalog(data, manifest) {
  const starts = {},
    blocks = [];
  for (const [book, [, list]] of Object.entries(manifest.volumes)) {
    starts[book] = blocks.length;
    for (const block of list) blocks.push({ book, block });
  }
  const records = data.works.map(
    ([key, book, start, end, ref, label, languages, first]) => {
      const chant = key.startsWith("chanting/");
      const title = [ref, label].filter(Boolean).join("  ");
      const collection = key.match(/^[a-z]+/)[0];
      const indices = [];
      if (!chant) {
        const list = manifest.volumes[book][1];
        for (let i = 0; i < list.length; i++) {
          if (end && list[i][0] >= end) break;
          if (
            !list[i + 1] ||
            list[i + 1][0] > start ||
            (list[i + 1][0] === start && list[i + 1][1] > 1)
          )
            indices.push(starts[book] + i);
        }
      }
      if (start !== first[0] || first[1] !== 1 || (!chant && !indices.length))
        throw Error("Missing start " + key);
      return {
        key,
        book,
        start,
        end,
        title,
        ref,
        label,
        category: data.categories[book] || (chant ? "Chanting" : "Supplement"),
        collection,
        languages,
        indices,
        published: true,
        source: chant ? "tpr-chanting" : "epitaka-vri",
        aliases: chant ? [book + "~1"] : [],
      };
    },
  );
  const keys = new Map(),
    byBook = new Map();
  for (const r of records) {
    for (const name of [r.key, ...r.aliases]) {
      if (keys.has(name)) throw Error("Duplicate route " + name);
      keys.set(name, r);
    }
    if (!byBook.has(r.book)) byBook.set(r.book, []);
    byBook.get(r.book).push(r);
  }
  // Use TPR book order only for browsing. Search cursors and the public
  // registry retain their original positions within the release.
  const library = [...new Set([...libraryOrder, ...byBook.keys()])].flatMap(
    (id) => byBook.get(id) ?? [],
  );
  const headings = new Map(
    Object.entries(data.headers).map(([book, ids]) => [book, new Set(ids)]),
  );
  return {
    manifest,
    searchBlocks: data.searchBlocks,
    records,
    library,
    shelf: data.shelf || {},
    keys,
    byBook,
    blocks,
    headings,
    revision: data.revision,
    windows: data.windows,
  };
}
function requestStore(c, read) {
  const memo = new Map();
  function unpack(ref, folder = "/content/") {
    const [hash, size] = ref;
    if (!memo.has(hash))
      memo.set(
        hash,
        read(folder + hash).then((bytes) => {
          if (bytes.length !== size || digest(bytes) !== hash)
            throw Error("Release pack mismatch");
          return JSON.parse(gunzipSync(bytes));
        }),
      );
    return memo.get(hash);
  }
  function chunk(index, languages) {
    const key = index + ":" + languages.join(",");
    if (!memo.has(key)) memo.set(key, decodeChunk(index, languages));
    return memo.get(key);
  }
  async function decodeChunk(index, languages) {
    const { book, block } = c.blocks[index];
    const [rows, ...layers] = await Promise.all([
      unpack(block[2]),
      ...languages.map(async (l) => {
        if (l === "pi") return null;
        const group = c.manifest.translationGroups[l];
        if (!group) return unpack(block[4][l]);
        const pack = await unpack(group.packs[Math.floor(index / group.size)]);
        return pack[index % group.size];
      }),
    ]);
    return rows.map(([p, l, v], i) => ({
      p,
      l,
      heading: l === 1 && c.headings.get(book)?.has(p),
      values: languages.map((lang, n) =>
        clean(lang === "pi" ? v : layers[n][i], lang === "pi"),
      ),
    }));
  }
  async function document(w, requested, script = "latn", subset = w.indices) {
    const languages = w.languages.filter((l) => requested.includes(l));
    const ids = [],
      headings = [],
      rubrics = [],
      texts = Object.fromEntries(languages.map((l) => [l, []])),
      scripts = {},
      revisions = {};
    if (script !== "latn" && languages.includes("pi")) scripts[script] = [];
    function append(p, l, heading, values, metadata = false) {
      if (p < w.start || (w.end && p >= w.end)) return;
      const id = "p" + p + "-" + l;
      ids.push(id);
      if (heading) headings.push(id);
      if (metadata) rubrics.push(id);
      languages.forEach((lang, i) => texts[lang].push(values[i]));
      if (scripts[script]) {
        const pali = texts.pi.at(-1);
        scripts[script].push(
          metadata ? pali : globalThis.tprConvert(script, pali),
        );
      }
    }
    if (w.source === "tpr-chanting") {
      const guide = JSON.parse(await read("/routing/" + w.book + ".json"));
      guide.forEach((line, i) => {
        if (Array.isArray(line))
          append(
            i + 1,
            1,
            line[0] > 0,
            languages.map((l) => line[l === "pi" ? 1 : 2]),
            line[0] !== 0,
          );
      });
    } else {
      // Overlap asset reads for long volumes without queuing the entire book.
      // Promise.all preserves source order for anchors and revision digests.
      const batch = Math.max(1, Math.floor(6 / (languages.length || 1)));
      for (let i = 0; i < subset.length; i += batch) {
        const chunks = await Promise.all(
          subset.slice(i, i + batch).map((index) => chunk(index, languages)),
        );
        for (const rows of chunks)
          for (const row of rows)
            append(row.p, row.l, row.heading, row.values);
      }
    }
    if (!ids.length) throw Error("Empty work " + w.key);
    for (const [l, lines] of Object.entries(texts))
      revisions[l] = digest(JSON.stringify([...ids, ...lines]));
    return {
      ids,
      headings,
      rubrics,
      texts,
      scripts,
      revisions,
      title: w.title,
      source: w.source,
    };
  }
  return { document, unpack, chunk, get packReads() {
    return [...memo.keys()].filter(key => !key.includes(":")).length;
  } };
}
module.exports = { catalog, requestStore, digest };
