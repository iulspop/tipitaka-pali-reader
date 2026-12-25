const { readFileSync } = require("node:fs");
const { gunzipSync } = require("node:zlib");
const { createHash } = require("node:crypto");
const parse = require("./reading_address.cjs");
function pages(root) {
  const [digest, size] = JSON.parse(readFileSync(root + "manifest.json")).pages;
  const bytes = readFileSync(root + digest);
  if (
    bytes.length !== size ||
    createHash("sha256").update(bytes).digest("hex") !== digest
  )
    throw Error("Wrong page map");
  return JSON.parse(gunzipSync(bytes));
}
function excerpt(raw) {
  if (!raw) return "";
  try {
    const encoded = raw.replaceAll(" ", "+");
    const bytes = Buffer.from(encoded, "base64");
    if (
      bytes.toString("base64").replace(/=+$/, "") === encoded.replace(/=+$/, "")
    ) {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (!/[\x00-\x1f]/.test(text)) return text;
    }
  } catch {}
  return raw;
}
function legacy(registry, docs, root, map) {
  return (url) => {
    const q = url.searchParams;
    if (
      !["/open", "/open/"].includes(url.pathname) &&
      !(url.pathname === "/" && q.has("read"))
    )
      return;
    if (
      url.href.length > 4096 ||
      new Set(q.keys()).size !== q.size ||
      ["read", "sutta", "book_id"].filter((k) => q.has(k)).length !== 1
    )
      return null;
    const via = ["share","clip"].includes(q.get("via")) ? q.get("via") : null;
    if (q.has("book_id")) {
      const book = q.get("book_id"),
        page = q.get("page_number") || "1";
      if (!/^[1-9]\d{0,5}$/.test(page)) return null;
      map ??= pages(root);
      const matches = map.filter((r) => r[0] === book && r[1] === +page);
      if (matches.length !== 1) return null;
      const row = matches[0];
      const work = registry.find(
        (w) =>
          w.book === row[2] && w.start <= row[3] && (!w.end || row[3] < w.end),
      );
      if (!work) return null;
      const doc = docs[work.key];
      const id = "p" + row[3] + "-" + row[4];
      const start = doc.ids.indexOf(id);
      if (start < 0) return null;
      const needle = excerpt(q.get("selected_text")).normalize("NFC").trim();
      let at = start;
      if (needle) {
        const next = map[map.indexOf(row) + 1];
        const end =
          next?.[0] === book && next[2] === row[2]
            ? doc.ids.indexOf("p" + next[3] + "-" + next[4])
            : -1;
        const hits = [];
        for (let i = start; i < (end < 0 ? doc.ids.length : end); i++)
          if (doc.texts.pi[i].normalize("NFC").includes(needle)) hits.push(i);
        if (hits.length !== 1) return null;
        at = hits[0];
      }
      const para = Number(doc.ids[at].slice(1).split("-")[0]);
      const destination = registry.find(
        (w) => w.book === row[2] && w.start <= para && (!w.end || w.end > para),
      );
      return destination
        ? "/read/" + destination.key + (via ? "?via=" + via : "") + "#" + doc.ids[at]
        : null;
    }
    const key = (q.get("sutta") || q.get("read") || "")
      .toLowerCase()
      .replace(/\s+/g, "");
    const w = registry.find((r) => r.key === key || r.aliases.includes(key));
    if (!w) return null;
    const clean = new URL("/read/" + w.key, url);
    for (const k of [
      "from",
      "to",
      "script",
      "primary",
      "secondary",
      "layout",
      "widths",
    ])
      if (q.has(k)) clean.searchParams.set(k, q.get(k));
    if (via) clean.searchParams.set("via", via);
    const parsed = parse(clean, registry);
    if (
      !parsed ||
      [parsed.from, parsed.to].some((id) => id && !docs[w.key].ids.includes(id))
    )
      return null;
    if (parsed.from) clean.hash = parsed.from;
    return clean.pathname + clean.search + clean.hash;
  };
}
module.exports = { legacy, excerpt };
