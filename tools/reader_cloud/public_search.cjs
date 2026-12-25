const { createHash } = require("node:crypto");
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const origin = "https://tipitakapalireader.org";
function check(ok, status = 400) {
  if (!ok) throw Object.assign(Error("Invalid request"), { status });
}
function number(s, min, max) {
  check(/^\d+$/.test(s) && +s >= min && +s <= max);
  return +s;
}
function tokens(text, marks) {
  const words = [];
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    let key = m[0].toLowerCase();
    if (marks === "fold" && /\p{Script=Latin}/u.test(key))
      key = key.normalize("NFD").replace(/\p{M}/gu, "");
    if (key) words.push({ key, start: m.index, end: m.index + m[0].length });
  }
  return words;
}
function searchEngine(records, docs) {
  const languages = [
    ...new Set(records.flatMap((r) => Object.keys(docs[r.key]?.texts || {}))),
  ];
  const revision = hash(records.map((r) => [r, docs[r.key]?.revisions]));
  const choices = {
    lang: ["all", ...languages],
    in: ["all", "titles", "passages"],
    match: ["phrase", "all", "any", "prefix"],
    marks: ["fold", "exact"],
    sort: ["text", "following"],
    view: ["list", "concordance"],
    script: ["latn", ...Object.keys(docs[records[0].key]?.scripts || {})],
    work: records.map((r) => r.key),
    volume: [...new Set(records.map((r) => r.book))],
    collection: [...new Set(records.map((r) => r.collection))],
    edition: ["vri"],
    advanced: ["1"],
  };
  const indexes = new Map();
  function index(script, marks) {
    const name = script + "-" + marks;
    if (indexes.has(name)) return indexes.get(name);
    const rows = [],
      postings = new Map();
    for (const record of records) {
      const doc = docs[record.key];
      check(doc, 503);
      for (const [lang, lines] of Object.entries(doc.texts)) {
        if (script !== "latn" && lang !== "pi") continue;
        const texts = script === "latn" ? lines : doc.scripts[script];
        check(texts, 503);
        texts.forEach((line, i) => {
          if (!line) return;
          const text = line.normalize("NFC"),
            words = tokens(text, marks);
          const id = rows.push({ record, lang, text, words, i }) - 1;
          for (const { key } of words) {
            if (!postings.has(key)) postings.set(key, new Set());
            postings.get(key).add(id);
          }
        });
      }
    }
    if (indexes.size >= 4) indexes.delete(indexes.keys().next().value);
    const result = { rows, postings };
    indexes.set(name, result);
    return result;
  }
  function search(params, initialOffset = 0) {
    const p = {
      lang: "all",
      in: "all",
      match: "phrase",
      marks: "fold",
      sort: "text",
      view: "list",
      script: "latn",
      limit: "20",
      ...params,
    };
    for (const [k, v] of Object.entries(params))
      check(
        Object.hasOwn(choices, k)
          ? choices[k].includes(v)
          : ["q", "limit", "cursor", "revision"].includes(k),
      );
    check([p.work, p.volume, p.collection].filter(Boolean).length <= 1);
    check((p.script === "latn" && !p.edition) || p.lang === "pi");
    check(!p.revision || p.revision === revision, 409);
    const limit = number(p.limit, 1, 50);
    check(p.q && p.q.length <= 200);
    const keys = tokens(p.q.normalize("NFC"), p.marks).map((t) => t.key);
    check(
      keys.length &&
        keys.length <= 12 &&
        (p.match !== "prefix" || keys.length === 1),
    );
    const signature = hash([
      revision,
      Object.keys(p)
        .sort()
        .filter((k) => !["revision", "cursor", "advanced"].includes(k))
        .map((k) => [k, p[k]]),
    ]);
    let offset = initialOffset;
    if (p.cursor) {
      const parts = p.cursor.split(".");
      check(parts.length === 2 && parts[1] === signature, 409);
      offset = number(parts[0], 0, 50000);
    }
    const { rows, postings } = index(p.script, p.marks);
    const candidates = new Set();
    const add = (key) => {
      for (const id of postings.get(key) || []) candidates.add(id);
    };
    if (p.match === "prefix") {
      for (const key of postings.keys()) if (key.startsWith(keys[0])) add(key);
    } else if (p.match === "any") keys.forEach(add);
    else add(keys[0]);
    const hits = [];
    let truncated = false;
    for (const id of [...candidates].sort((a, b) => a - b)) {
      const { record: r, lang, text, words, i } = rows[id],
        doc = docs[r.key];
      if (
        ["work", "volume", "collection"].some(
          (k) =>
            p[k] &&
            p[k] !==
              { work: r.key, volume: r.book, collection: r.collection }[k],
        ) ||
        (p.lang !== "all" && p.lang !== lang) ||
        (p.edition && r.source !== "epitaka-vri")
      )
        continue;
      const anchor = doc.ids[i],
        title =
          (i === 0 && (!r.start || anchor === "p" + r.start + "-1")) ||
          doc.headings.includes(anchor);
      if (p.in !== "all" && title !== (p.in === "titles")) continue;
      if (
        p.match === "all" &&
        !keys.every((k) => words.some((w) => w.key === k))
      )
        continue;
      for (let j = 0; j < words.length; j++) {
        const w = words[j];
        if (
          !(p.match === "phrase"
            ? keys.every((k, n) => words[j + n]?.key === k)
            : p.match === "prefix"
              ? w.key.startsWith(keys[0])
              : keys.includes(w.key))
        )
          continue;
        const end = words[j + (p.match === "phrase" ? keys.length - 1 : 0)].end;
        const link = new URL(
          origin + "/read/" + r.key + "/" + lang + (p.edition ? "/vri" : ""),
        );
        if (p.script !== "latn") link.searchParams.set("script", p.script);
        link.hash = anchor;
        hits.push({
          work: r.key,
          lang,
          id: anchor,
          url: link.href,
          text,
          start: [...text.slice(0, w.start)].length,
          end: [...text.slice(0, end)].length,
          following:
            words[j + (p.match === "phrase" ? keys.length : 1)]?.key || "",
        });
        if (p.view === "list") break;
      }
      if (hits.length >= 50000) {
        truncated = true;
        break;
      }
    }
    if (p.sort === "following")
      hits.sort((a, b) =>
        a.following < b.following ? -1 : a.following > b.following ? 1 : 0,
      );
    const next = offset + limit;
    return {
      revision,
      truncated,
      total: hits.length,
      hits: hits.slice(offset, next),
      cursor: next < hits.length ? next + "." + signature : null,
    };
  }
  return { search, revision, choices };
}
module.exports = { tokens, origin, check, number, searchEngine };
