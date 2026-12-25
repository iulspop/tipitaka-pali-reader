// Pure SQLite simulation. A network attempt is a test failure.
import assert from "node:assert/strict";
import { replay } from "./simulate-demand.mjs";
import { layers, documents } from "./versions.mjs";
globalThis.fetch = () => {
  throw Error("Network disabled");
};
const run = await replay({
  listeners: 10000,
  slots: 5,
  reuse: 0.2,
  early: true,
});
assert(run.peak <= 5);
const completion = await replay({
  listeners: 10000,
  slots: 5,
  reuse: 0.2,
  early: true,
  completion: true,
});
assert(completion.peak <= 5 && completion.backgroundCalls > 0);
const root = {
  version: 2,
  documents: Object.fromEntries(
    Array.from({ length: 1000 }, (_, n) => [n, "old-" + n]),
  ),
};
let legacy = 0;
const upgrades = new Set();
for (let n = 0; n < 10000; n++) {
  const id = n % 1000;
  const chosen = layers(root, id).find((v) => documents(root, v)[id]);
  assert.equal(chosen, "v1");
  legacy++;
  upgrades.add(id);
}
assert.equal(upgrades.size, 1000);
console.log({ run, completion, legacy, uniqueUpgrades: upgrades.size });
