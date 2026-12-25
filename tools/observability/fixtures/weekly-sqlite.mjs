import assert from "node:assert/strict";
import { columns } from "../contracts/events.mjs";
import { week } from "../ingest/rotation.mjs";

// Use the same typed weekly schema for the standalone reference and Worker tests.
export function loadWeeks(db, names, rows) {
  db.exec("ATTACH DATABASE ':memory:' AS tpr");
  const fields = Object.keys(columns);
  const schema = fields
    .map((f) => '"' + f + '" ' + (columns[f] === "int64" ? "INTEGER" : "TEXT"))
    .join(",");
  const inserts = new Map();
  for (const name of names) {
    assert.match(name, /^events_\d{8}$/);
    db.exec("CREATE TABLE tpr." + name + " (" + schema + ") STRICT");
    inserts.set(
      name,
      db.prepare(
        "INSERT INTO tpr." +
          name +
          " VALUES (" +
          fields.map(() => "?").join(",") +
          ")",
      ),
    );
  }
  for (const row of rows) {
    for (const f of Object.keys(row)) assert.ok(fields.includes(f), f);
    inserts
      .get(week(row.received_at_ms))
      .run(...fields.map((f) => row[f] ?? null));
  }
}
