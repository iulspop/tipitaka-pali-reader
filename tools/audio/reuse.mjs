// A match authorizes reuse of the exact wire asset. Timing addresses and
// preferred status belong to the target edition and never transfer.
import { hash } from "./catalog.mjs";
import { recipe } from "./provider.mjs";
import { read } from "./publication.mjs";

export const fingerprint = (text, lines, generation = recipe) =>
  hash(
    JSON.stringify([
      generation,
      text,
      lines.map(([, , lang, start]) => [lang, start]),
    ]),
  );

export async function remember(
  db,
  id,
  groups,
  start,
  map,
  additions,
  generation = recipe,
) {
  if (!db) return;
  const rows = await Promise.all(
    additions.map(async ([i, entry]) => [
      await fingerprint(groups[i], map.rows[i - start], generation),
      id,
      i,
      entry.asset,
    ]),
  );
  for (let n = 0; n < rows.length; n += 100) {
    // Keep the first reference stable. A namespaced second slot allows a
    // different public source to survive withdrawals without a schema cutover.
    const data = JSON.stringify(rows.slice(n, n + 100));
    const candidates = `SELECT json_extract(value,'$[0]') AS fp,
      json_extract(value,'$[1]') AS ed, json_extract(value,'$[2]') AS pos,
      json_extract(value,'$[3]') AS digest FROM json_each(?)`;
    await db.batch([
      db
        .prepare(
          `INSERT OR IGNORE INTO reusable_groups(fingerprint,edition,position,asset)
        ${candidates}`,
        )
        .bind(data),
      db
        .prepare(
          `INSERT OR IGNORE INTO reusable_groups(fingerprint,edition,position,asset)
        SELECT 'alt:' || fp, ed, pos, digest FROM (${candidates})
        JOIN reusable_groups ON fingerprint = fp
        WHERE edition != ed OR position != pos
        ORDER BY edition = ed, pos`,
        )
        .bind(data),
    ]);
  }
}

export function groupKeys(groups, start, map, generation = recipe) {
  return Promise.all(
    map.rows.map((lines, n) =>
      fingerprint(groups[start + n], lines, generation),
    ),
  );
}

export async function matches(env, current, groups, start, map) {
  return lookupKeys(
    env,
    current,
    start,
    await groupKeys(groups, start, map, env.recipe),
  );
}

export async function lookupKeys(env, current, start, keys) {
  const results = new Map();
  if (!env.DB || !current) return results;
  const found = new Map();
  for (let n = 0; n < keys.length; n += 100) {
    const { results: rows } = await env.DB.prepare(
      "SELECT * FROM reusable_groups WHERE fingerprint IN (SELECT value FROM json_each(?))",
    )
      .bind(
        JSON.stringify(
          keys.slice(n, n + 100).flatMap((key) => [key, "alt:" + key]),
        ),
      )
      .all();
    for (const row of rows) found.set(row.fingerprint, row);
  }
  const sources = new Map();
  const performance = await hash(JSON.stringify(env.recipe ?? recipe));
  for (const [i, key] of keys.entries()) {
    for (const candidate of [key, "alt:" + key]) {
      const row = found.get(candidate);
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
      ) {
        results.set(start + i, preferred);
        break;
      }
    }
  }
  return results;
}
