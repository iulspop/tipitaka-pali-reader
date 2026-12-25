// From repo root. Pass two immutable pilot directories for a release comparison.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
const roots = process.argv.slice(2);
if (!roots.length) roots.push("build/observability-pilot");
assert.ok(roots.length <= 2);
const cases = {
  preview_selection: [390],
  mobile_library: [320, 375, 430],
  mobile_tabs: [320, 375, 430],
  mobile_search: [320, 375, 430],
  selection: [390],
};
function run(root) {
  const summary = new Map();
  const build = readFileSync(root + "/index.html", "utf8").match(
    /const build = "([a-f0-9]{16})"/,
  )?.[1];
  assert.ok(build, "Expected a --reading-preview --observability build");
  for (const [name, widths] of Object.entries(cases)) {
    for (const mode of ["off", "on"]) {
      const result = spawnSync(
        process.execPath,
        ["tools/reader_cloud/" + name + "_check.cjs"],
        {
          encoding: "utf8",
          timeout: 180000,
          env: {
            ...process.env,
            TPR_JOURNEY_ROOT: root,
            TPR_JOURNEY: mode,
            IOS: "1",
            WIDE: "",
            WIDTH: "",
            ENGINE: "webkit",
            EXECUTABLE: process.env.WEBKIT_PATH,
          },
        },
      );
      if (result.error) throw result.error;
      assert.equal(result.status, 0, name + " " + mode + " " + result.stderr);
      const rows = result.stdout
        .split("\n")
        .filter((s) => s.startsWith("JOURNEY "))
        .map((s) => JSON.parse(s.slice(8)));
      assert.deepEqual(
        rows.map((r) => r.width).sort((a, b) => a - b),
        widths,
      );
      for (const row of rows) {
        assert.equal(row.build, build);
        assert.equal(row.mode, mode);
        const key = name + "/" + row.width + "/" + mode;
        const counts = {};
        for (const outcome of row.outcomes)
          counts[outcome] = (counts[outcome] || 0) + 1;
        summary.set(key, counts);
        console.log(JSON.stringify({ build, key, counts }));
      }
    }
  }
  return { summary, build };
}
const baseline = run(roots[0]);
if (roots.length === 2) {
  const candidate = run(roots[1]);
  assert.notEqual(
    baseline.build,
    candidate.build,
    "Both roots identify the same release",
  );
  assert.deepEqual(
    candidate.summary,
    baseline.summary,
    "Review changed outcomes before approving this release",
  );
}
