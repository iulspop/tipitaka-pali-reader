// Small reviewed pilot only. Run with writes paused and a private destination.
// This module is not imported by the public worker.
import { hash, stable } from "./catalog.mjs";
const tables = [
  "templates",
  "word_tracks",
  "publications",
  "jobs",
  "requests",
  "decisions",
];
async function rows(db) {
  const result = await db.batch(
    tables.map((name) =>
      db.prepare("SELECT * FROM " + name + " ORDER BY rowid LIMIT 5001"),
    ),
  );
  if (result.some((r) => r.results.length > 5000))
    throw Error("Use a full D1 export");
  return Object.fromEntries(tables.map((name, i) => [name, result[i].results]));
}
function required(data) {
  const objects = new Set();
  for (const t of data.templates) {
    if (!t.enabled) continue;
    const p = JSON.parse(t.manifest);
    for (const name of ["poster", "audio"]) {
      const spec = p[name];
      if (!spec) continue;
      objects.add("source/" + spec.sha);
      if (
        data.publications.some(
          (r) =>
            r.template === t.digest &&
            r.state === "ready" &&
            (name === "poster" || r.kind === "clip"),
        )
      )
        objects.add("ready/" + spec.sha);
    }
  }
  return objects;
}
async function copy(data, source, target) {
  for (const key of required(data)) {
    const bytes = await (await source.get(key))?.arrayBuffer();
    if (!bytes || (await hash(bytes)) !== key.split("/")[1])
      throw Error("Missing or changed object");
    await target.put(key, bytes);
  }
}
export async function backup(db, source, vault) {
  const data = await rows(db);
  if (data.jobs.some((j) => !j.finished))
    throw Error("Drain pending jobs first");
  await copy(data, source, vault);
  const body = stable(data);
  if (stable(await rows(db)) !== body)
    throw Error("Registry changed during backup");
  const pin = await hash(body);
  await vault.put("registry/" + pin, body);
  return pin;
}
export async function restore(db, bucket, vault, pin) {
  const body = await (await vault.get("registry/" + pin))?.text();
  if (!body || (await hash(body)) !== pin) throw Error("Invalid snapshot");
  const data = JSON.parse(body);
  data.word_tracks ??= [];
  if (Object.values(await rows(db)).some((items) => items.length))
    throw Error("Restore into an empty isolated registry");
  await copy(data, vault, bucket);
  const statements = [];
  for (const table of tables) {
    for (const row of data[table]) {
      const keys = Object.keys(row);
      if (!keys.every((k) => /^[a-z_]+$/.test(k)))
        throw Error("Unexpected column");
      statements.push(
        db
          .prepare(
            "INSERT INTO " +
              table +
              "(" +
              keys.join() +
              ") VALUES(" +
              keys.map(() => "?").join() +
              ")",
          )
          .bind(...Object.values(row)),
      );
    }
  }
  if (statements.length) await db.batch(statements);
  if (stable(await rows(db)) !== stable(data))
    throw Error("Restored registry mismatch");
}
