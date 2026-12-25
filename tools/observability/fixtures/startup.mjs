// Compare opt-out X against opt-in Y and optionally browser defaults Z.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const input = readFileSync(process.argv[2], "utf8")
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
const preliminary = process.argv.includes("--preliminary");
const modes = input.some((row) => row.variant === "Z") ? ["Y", "Z"] : ["Y"];
const pairSize = (modes.length + 1) * 2;
const rows = preliminary
  ? input.slice(0, input.length - (input.length % pairSize))
  : input;
if (preliminary)
  console.log(
    "Preliminary only. Unpaired loads omitted:",
    input.length - rows.length,
  );
const profiles = new Set(
  rows.map(
    ({
      build,
      read,
      script,
      kbps,
      contentKbps,
      latency,
      countryEnabled,
      countryHeld,
    }) =>
      JSON.stringify({
        build,
        read,
        script,
        kbps,
        contentKbps,
        latency,
        countryEnabled,
        countryHeld,
      }),
  ),
);
assert.equal(
  profiles.size,
  1,
  "mixed builds, country settings or network profiles",
);
const runs = new Set(rows.map((row) => row.run));
assert.ok(runs.size >= (preliminary ? 1 : 20), "insufficient paired runs");
assert.equal(rows.length, pairSize * runs.size);
function stats(state, variant) {
  const group = rows.filter((r) => r.state === state && r.variant === variant);
  assert.equal(group.length, runs.size);
  assert.equal(new Set(group.map((r) => r.run)).size, runs.size);
  for (const row of group) {
    assert.deepEqual(row.errors, []);
    if (variant === "Z") assert.equal(row.countryEnabled, true);
    if (row.countryEnabled !== undefined)
      assert.equal(
        row.countryOpens,
        Number(row.countryEnabled && variant !== "X"),
      );
    assert.ok(row.changed > 100000 && row.ms > 0 && row.readyBytes > 0);
    assert.ok(
      variant === "Y" ? row.telemetryBatches > 0 : row.telemetryBatches === 0,
    );
  }
  const times = group.map((r) => r.ms).sort((a, b) => a - b);
  const n = times.length;
  return {
    median: (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2,
    p95: times[Math.ceil(n * 0.95) - 1],
    maxReadyBytes: Math.max(...group.map((r) => r.readyBytes)),
  };
}
console.log([...profiles][0], runs.size, "paired runs");
for (const state of ["cold", "warm"]) {
  const off = stats(state, "X");
  for (const variant of modes) {
    const on = stats(state, variant);
    const delta = (key) => 100 * (on[key] / off[key] - 1);
    const review = delta("median") > 2 || delta("p95") > 5;
    console.log({
      state,
      variant,
      off,
      on,
      medianPercent: delta("median"),
      p95Percent: delta("p95"),
      review,
    });
    if (review && !preliminary) process.exitCode = 1;
  }
}
