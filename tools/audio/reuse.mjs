// A match authorizes reuse of the exact wire asset. Timing addresses and
// preferred status belong to the target edition and never transfer.
import { hash } from "./catalog.mjs";
import { recipe } from "./provider.mjs";
import { read } from "./publication.mjs";

export const fingerprint = (text, lines) =>
  hash(
    JSON.stringify([
      recipe,
      text,
      lines.map(([, , lang, start]) => [lang, start]),
    ]),
  );

export async function remember(db, id, groups, start, map, additions) {
  if (!db) return;
  const rows = await Promise.all(
    additions.map(async ([i, entry]) => [
      await fingerprint(groups[i], map.rows[i - start]),
      id,
      i,
      entry.asset,
    ]),
  );
  for (let n = 0; n < rows.length; n += 100) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO reusable_groups(fingerprint,edition,position,asset)
     SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]') FROM json_each(?)`,
      )
      .bind(JSON.stringify(rows.slice(n, n + 100)))
      .run();
  }
}

export async function matches(env, current, groups, start, map) {
  const results = new Map();
  if (!env.DB || !current) return results;
  const keys = await Promise.all(
    map.rows.map((lines, n) => fingerprint(groups[start + n], lines)),
  );
  const found = new Map();
  for (let n = 0; n < keys.length; n += 100) {
    const { results: rows } = await env.DB.prepare(
      "SELECT * FROM reusable_groups WHERE fingerprint IN (SELECT value FROM json_each(?))",
    )
      .bind(JSON.stringify(keys.slice(n, n + 100)))
      .all();
    for (const row of rows) found.set(row.fingerprint, row);
  }
  const sources = new Map();
  const performance = await hash(JSON.stringify(recipe));
  for (const [i, key] of keys.entries()) {
    const row = found.get(key);
    if (!row) continue;
    const revision = current.documents[row.edition];
    if (!revision) continue;
    if (!sources.has(revision))
      sources.set(revision, await read(env.AUDIO, "v2/", revision));
    const source = sources.get(revision);
    const preferred = source.entries[row.position]?.[0];
    // Reject withdrawn, superseded or mismatched references. Never use a
    // private retake or copy a pronunciation edit into an unrelated edition.
    if (
      source.performance === performance &&
      source.edition === row.edition &&
      preferred?.asset === row.asset
    )
      results.set(start + i, preferred);
  }
  return results;
}
