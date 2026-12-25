const assert = require("node:assert/strict");
const parse = require("./reading_address.cjs");
const registry = require("../../build/reader-registry.json");
const cases = require("./route_cases.json");
for (const [path, key] of Object.entries(cases.valid)) {
  assert.equal(
    parse(new URL(path, "https://example.org"), registry)?.work.key,
    key,
    path,
  );
}
for (const path of cases.invalid)
  assert.equal(
    parse(new URL(path, "https://example.org"), registry),
    null,
    path,
  );
