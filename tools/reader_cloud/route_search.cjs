const {
  tokens,
  searchEngine,
  check,
  number,
  origin,
} = require("./public_search.cjs");
async function references(c, read, q, scope) {
  if (!read || q.cursor || q.in === "passages") return [];
  const id = q.q.toLowerCase().replace(/\s+/g, "").replace(/[–—]/g, "-");
  if (!/^[a-z]+[0-9][0-9.:\-]*$/.test(id) || id.length > 64) return [];
  if (/^dhp\d+$/.test(id) && !c.unitsHash) return [];
  let found;
  try {
    found = await require("./research.cjs").resolve(c, read, id);
  } catch (err) {
    if (err.status === 404) return [];
    throw err;
  }
  const selected = new Set(found.members || [found.work]);
  return scope
    .filter(
      (w) =>
        selected.has(w.key) &&
        (!q.lang || q.lang === "all" || w.languages.includes(q.lang)),
    )
    .map((w) => {
      const url = new URL(
        "/read/" +
          w.key +
          (!q.lang || q.lang === "all" ? "" : "/" + q.lang) +
          (q.edition ? "/" + q.edition : ""),
        origin,
      );
      if (q.script && q.script !== "latn")
        url.searchParams.set("script", q.script);
      if (found.start) {
        url.searchParams.set("from", found.start);
        if (found.end !== found.start) url.searchParams.set("to", found.end);
        url.hash = found.start;
      }
      return {
        work: w.key,
        ref: found.kind === "verse" ? "DHP " + id.slice(3) : w.ref,
        title: w.label,
        url: url.href,
      };
    });
}
const { digest } = require("./route_store.cjs");
const scripts =
  "latn sinh deva thai laoo mymr khmr beng guru lana gujr telu knda mlym brah tibt cyrl".split(
    " ",
  );
function options(c) {
  const { choices } = searchEngine([c.records[0]], {});
  return {
    ...choices,
    script: scripts,
    lang: ["all", "pi", ...c.manifest.languages],
    category: [...new Set(c.records.map((r) => r.category))],
    work: c.records.map((r) => r.key),
    volume: [...c.byBook.keys()],
    collection: [...new Set(c.library.map((r) => r.collection))],
  };
}
// Keep one request bounded even for common words across millions of lines.
// A cursor pins both the snapshot and the query, including scope and ordering.
async function searchPage(c, store, url, choices, read) {
  const q = Object.fromEntries(url.searchParams);
  check(
    url.href.length <= 4096 && Object.keys(q).length === url.searchParams.size,
  );
  for (const k of ["work", "collection", "volume", "category", "edition"])
    if (q[k] === "") delete q[k];
  for (const [k, v] of Object.entries(q))
    check(
      Object.hasOwn(choices, k)
        ? choices[k].includes(v)
        : ["cursor", "limit", "revision", "q"].includes(k),
    );
  check(q.q?.trim() && q.q.length <= 200);
  check(
    [q.work, q.volume, q.category, q.collection].filter(Boolean).length <= 1,
  );
  check(!q.revision || q.revision === c.revision, 409);
  check((!q.edition && (!q.script || q.script === "latn")) || q.lang === "pi");
  const limit = number(q.limit || "20", 1, 50);
  const signature = digest(
    JSON.stringify([
      c.revision,
      Object.entries(q)
        .filter(([k]) => !["cursor", "revision"].includes(k))
        .sort(),
    ]),
  );
  let start = 0,
    offset = 0,
    languageIndex = 0;
  if (q.cursor) {
    const parts = q.cursor.split(".");
    check(parts.length === 4 && parts[3] === signature, 409);
    languageIndex = number(parts[0], 0, choices.lang.length - 2);
    start = number(parts[1], 0, 10000000);
    offset = number(parts[2], 0, 50000);
  }
  const script = q.script || "latn";
  const langs = q.lang && q.lang !== "all" ? [q.lang] : choices.lang.slice(1);
  const scope = c.records.filter(
    (r) =>
      (!q.work || q.work === r.key) &&
      (!q.volume || q.volume === r.book) &&
      (!q.category || q.category === r.category) &&
      (!q.collection || q.collection === r.collection) &&
      (!q.edition || r.source === "epitaka-vri"),
  );
  const jobs = [];
  const refs = await references(c, read, q, scope);
  if (refs.length && url.pathname === "/search")
    return { references: refs, hits: [] };
  check(languageIndex < langs.length, 409);
  const words = tokens(q.q.normalize("NFC"), "fold");
  check(
    words.length &&
      words.length <= 12 &&
      (q.match !== "prefix" || words.length === 1),
  );
  // Skip languages with no candidates without requiring an empty page turn.
  for (;;) {
    const lang = langs[languageIndex];
    let candidates;
    const shards = c.searchBlocks?.[lang];
    if (shards && script === "latn" && !["any", "prefix"].includes(q.match)) {
      const word = words[0].key;
      const ref = shards.findLast(([first]) => first <= word);
      const entries = ref ? await store.unpack(ref[1], "/routing/") : {};
      candidates = new Set(Object.hasOwn(entries, word) ? entries[word] : []);
    }
    for (const r of scope) {
      if (!r.languages.includes(lang)) continue;
      if (r.source === "tpr-chanting") {
        if (!candidates || candidates.has(r.key)) jobs.push([r, lang, []]);
      } else {
        const indices = candidates
          ? r.indices.filter((i) => candidates.has(i))
          : r.indices;
        for (let i = 0; i < indices.length; i += 3)
          jobs.push([r, lang, indices.slice(i, i + 3)]);
      }
    }
    if (jobs.length || start || languageIndex + 1 >= langs.length) break;
    languageIndex++;
  }
  check(start <= jobs.length, 409);
  const docs = Object.create(null),
    records = [];
  let end = start;
  const blocks = new Set();
  while (end < jobs.length && records.length < 90) {
    const [r, lang, indices] = jobs[end];
    if (
      docs[r.key] ||
      (end > start &&
        (lang !== jobs[start][1] || blocks.size >= 4 || !indices.length))
    )
      break;
    for (const i of indices) blocks.add(i);
    docs[r.key] = await store.document(r, [lang], script, indices);
    records.push(r);
    end++;
  }
  const p = { ...q, limit: String(limit) };
  for (const k of [
    "cursor",
    "revision",
    "category",
    "collection",
    "volume",
    "work",
  ])
    delete p[k];
  const result = records.length
    ? searchEngine(records, docs).search({ ...p, limit: "50" }, offset)
    : { hits: [], total: 0 };
  result.hits = result.hits.slice(0, limit);
  const next = offset + result.hits.length;
  const position =
    next < result.total
      ? [languageIndex, start, next]
      : end < jobs.length
        ? [languageIndex, end, 0]
        : languageIndex + 1 < langs.length
          ? [languageIndex + 1, 0, 0]
          : null;
  result.cursor = position ? [...position, signature].join(".") : null;
  result.partial = langs.length > 1 || start > 0 || end < jobs.length;
  result.revision = c.revision;
  if (refs.length) result.references = refs;
  return result;
}
module.exports = { options, searchPage, scripts };
