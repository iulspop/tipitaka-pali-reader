// Only retain verified, public source units. A missing or contradictory
// alignment must never move a highlight to a coincidental match.
const { matchesLine } = require("./passage_selector.cjs");
const { createHash } = require("node:crypto");
function fromSnapshots(doc, packs) {
  const archive = Object.create(null);
  for (const { rows, alignment } of packs) {
    for (const { id, lang, revision, text } of rows) {
      if (
        doc.revisions[lang] === revision ||
        (revision.startsWith("line-") && !matchesLine(text, revision))
      )
        continue;
      const old = (archive[revision] ??= {
        ids: [],
        revisions: Object.create(null),
        texts: Object.create(null),
      });
      old.revisions[lang] = revision;
      const values = (old.texts[lang] ??= []);
      let at = old.ids.indexOf(id);
      if (at < 0) at = old.ids.push(id) - 1;
      if (values[at] === undefined) values[at] = text;
      else if (values[at] !== text) values[at] = null;
      const group = alignment?.[revision]?.[id];
      if (group) {
        doc.alignment ??= Object.create(null);
        const map = (doc.alignment[revision] ??= Object.create(null));
        if (map[id] && JSON.stringify(map[id]) !== JSON.stringify(group))
          map[id] = [];
        else map[id] = group;
      }
    }
  }
  return archive;
}
async function publishedArchive(db, doc, route) {
  if (!db) return {};
  const q = route.options;
  const parts = q.sel
    ? q.sel.split(",").map((s) => s.split(":"))
    : q.src
      ? [[route.from, route.lang, q.mark, q.src]]
      : [];
  // Current links are resolved entirely from the release assets.
  const old = parts.filter(([id, lang, , revision]) =>
    revision.startsWith("line-")
      ? !matchesLine(doc.texts[lang]?.[doc.ids.indexOf(id)], revision)
      : doc.revisions[lang] !== revision,
  );
  if (!old.length) return {};
  try {
    const { results } = await db
      .prepare(
        `SELECT t.digest, t.manifest FROM templates t
        WHERE t.enabled=1 AND t.work=?
        AND EXISTS(SELECT 1 FROM publications p WHERE p.template=t.digest AND p.state='ready')
        AND EXISTS(
          SELECT 1 FROM json_each(t.manifest,'$.rows') r
          WHERE json_extract(r.value,'$.revision') IN (SELECT value FROM json_each(?))
        ) LIMIT 65`,
      )
      .bind(
        route.work.key,
        JSON.stringify([...new Set(old.map((part) => part[3]))]),
      )
      .all();
    if (results.length > 64) return {};
    return fromSnapshots(
      doc,
      results.map(({ digest, manifest }) => {
        if (createHash("sha256").update(manifest).digest("hex") !== digest)
          throw Error("Invalid stored publication");
        return JSON.parse(manifest);
      }),
    );
  } catch {
    return {};
  }
}
module.exports = { fromSnapshots, publishedArchive };
