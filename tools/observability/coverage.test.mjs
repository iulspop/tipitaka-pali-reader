import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reader, service } from "./contracts/events.mjs";

test("manual coverage index tracks each registered producer event and source", () => {
  const root = new URL("../../", import.meta.url);
  const index = readFileSync(
    new URL("docs/observability-coverage.md", root),
    "utf8",
  );
  const entries = index
    .split("\n")
    .filter((line) => line.startsWith("| "))
    .slice(1);
  const events = entries.map((line) => {
    const fields = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    assert.equal(fields.length, 6);
    assert.ok(fields.every(Boolean));
    const [, file, event] = fields;
    const source = readFileSync(new URL(file, root), "utf8");
    assert.ok(
      source.includes('"' + event + '"') || source.includes("'" + event + "'"),
      file + " missing " + event,
    );
    return event;
  });
  assert.deepEqual(events.sort(), [...reader, ...service].sort());
});
