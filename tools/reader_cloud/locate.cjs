const { tokens, check, origin } = require("./public_search.cjs");
const { digest } = require("./route_store.cjs");
// Limit adjacency to the same verse. Never bridge missing translations.
module.exports = async function locate(p, c, store, read, units) {
  const { q, lemma, lang = "pi", marks = "exact", cursor } = p;
  check(
    Object.keys(p).every((k) =>
      ["q", "lemma", "lang", "marks", "cursor"].includes(k),
    ),
  );
  check(
    !!q !== !!lemma &&
      (q || lemma).length <= 200 &&
      ["fold", "exact"].includes(marks),
  );
  check(!lemma || (lang === "pi" && marks === "exact"));
  const pattern = q ? tokens(q.normalize("NFC"), marks).map((w) => w.key) : [];
  check(lemma || (pattern.length && pattern.length <= 16));
  const signature = digest(JSON.stringify([c.revision, lang, marks, q, lemma]));
  const offset = cursor ? Number(cursor.split(".")[0]) : 0;
  check(
    cursor === undefined ||
      (Number.isInteger(offset) &&
        offset > 0 &&
        cursor === offset + "." + signature),
    409,
  );
  let forms;
  if (lemma) {
    const data = await read("/routing/forms-" + c.formsHash + ".json");
    check(digest(data) === c.formsHash, 503);
    const index = JSON.parse(data);
    forms = new Set(Object.hasOwn(index, lemma) ? index[lemma] : []);
  }
  const chapters = c.byBook.get("Dhp"),
    hits = [];
  check(chapters[0].languages.includes(lang), 404);
  const doc = await store.document(
    { ...chapters[0], end: null },
    [lang],
    "latn",
    [...new Set(chapters.flatMap((w) => w.indices))],
  );
  const positions = new Map(doc.ids.map((id, i) => [id, i]));
  for (let n = 1; n <= 423; n++) {
    const id = "dhp" + n,
      unit = units[id],
      words = [];
    for (let i = positions.get(unit.start); i <= positions.get(unit.end); i++) {
      const text = doc.texts[lang][i].normalize("NFC");
      if (!text) {
        words.push(null);
        continue;
      }
      for (const token of tokens(text, marks))
        words.push({ ...token, text, i });
    }
    for (let j = 0; j < words.length; j++) {
      const a = words[j];
      if (
        !a ||
        !(forms
          ? forms.has(a.key)
          : pattern.every((k, i) => k === words[j + i]?.key))
      )
        continue;
      const b = words[j + (pattern.length || 1) - 1];
      const first = doc.ids[a.i],
        last = doc.ids[b.i];
      hits.push({
        id,
        work: unit.work,
        lang,
        first,
        last,
        start: [...a.text.slice(0, a.start)].length,
        end: [...b.text.slice(0, b.end)].length,
        lines: doc.texts[lang].slice(a.i, b.i + 1),
        reason: lemma ? "dictionary" : marks,
        ...(lemma ? { lemma, form: a.key } : {}),
        reader:
          origin +
          "/read/" +
          unit.work +
          "/" +
          lang +
          "?from=" +
          first +
          "&to=" +
          last +
          "#" +
          first,
      });
    }
  }
  check(offset <= hits.length, 409);
  return {
    scope: "Dhp verses",
    total: hits.length,
    hits: hits.slice(offset, offset + 50),
    cursor: hits.length > offset + 50 ? offset + 50 + "." + signature : null,
  };
};
