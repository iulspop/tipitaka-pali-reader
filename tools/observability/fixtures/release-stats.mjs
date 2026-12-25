// Compare whole visits. Reject truncated runs and mismatched artifacts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = values.length;
  return {
    median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    p95: sorted[Math.ceil(0.95 * n) - 1],
    max: sorted[n - 1],
  };
}
// Resource Timing timestamps are rounded by the browser fixture. A request
// starting in the ready millisecond cannot establish that it delayed startup.
// These intervals show where to investigate, never grounds to discard a visit.
function phases(row) {
  const { syncMs, resources, posts } = row.diagnostics;
  assert(Number.isFinite(syncMs) && syncMs >= 0 && syncMs <= row.ms);
  const manifests = resources.filter(([name]) => name === "manifest.json");
  assert.equal(manifests.length, 1, "Missing or ambiguous catalog request");
  const [, start, end] = manifests[0];
  assert(
    Number.isFinite(start) &&
      start >= 0 &&
      Number.isFinite(end) &&
      end >= start &&
      end <= Math.round(row.ms),
    "Invalid catalog interval",
  );
  const { boundMs, initMs } = row.diagnostics;
  if (row.preferences === "context") {
    assert(
      Number.isFinite(boundMs) &&
        boundMs >= 0 &&
        Number.isFinite(initMs) &&
        initMs >= 0 &&
        boundMs + initMs <= start + 0.5,
      "Invalid inline startup interval",
    );
  }
  const completed = Math.min(end, row.ms);
  return {
    beforeCatalogMs: Math.min(start, completed),
    catalogMs: completed - Math.min(start, completed),
    afterCatalogMs: row.ms - completed,
    bridgeSyncMs: syncMs,
    ...(row.preferences === "context"
      ? {
          beforeBindingMs: boundMs,
          inlineInitMs: initMs,
          afterInitToCatalogMs: Math.max(0, start - boundMs - initMs),
        }
      : {}),
    earlyTelemetryRequests: posts.filter(
      ([, sent]) => sent < Math.round(row.ms),
    ).length,
  };
}

// Both arms have reporting enabled. This diagnostic cannot pass a release gate.
export function compareUpload(rows) {
  const pairs = rows.length / 2;
  assert(pairs >= 20 && pairs % 2 === 0, "Need balanced warm pairs");
  const { build, profile } = rows[0];
  assert.match(build, /^[a-f0-9]{16}$/);
  assert(["desktop", "touch"].includes(profile));
  const normal = [],
    deferred = [];
  for (const [i, row] of rows.entries()) {
    assert.equal(row.experiment, "warm-upload");
    assert.equal(row.build, build);
    assert.equal(row.profile, profile);
    assert.equal(row.run, Math.floor(i / 2));
    const delayed = i % 2 !== row.run % 2;
    assert.equal(row.mode, delayed ? "deferred" : "normal");
    assert([row.ms, row.requested, row.sent].every(Number.isFinite));
    assert(
      row.requested >= 0 && row.requested < row.ms && row.sent >= row.requested,
    );
    assert.equal(row.sent >= row.ms, delayed);
    (delayed ? deferred : normal).push(row.ms);
  }
  const savings = normal.map((ms, i) => ms - deferred[i]);
  return {
    build,
    profile,
    pairs,
    normal: stats(normal),
    deferred: stats(deferred),
    medianSavedMs: stats(savings).median,
    fasterWhenDeferred: savings.filter((v) => v > 0).length,
    normalFirstSavedMs: stats(savings.filter((_, i) => i % 2 === 0)).median,
    deferredFirstSavedMs: stats(savings.filter((_, i) => i % 2 === 1)).median,
  };
}

export function compareRelease(rows) {
  const n = rows.length / 4;
  assert(Number.isInteger(n) && n >= 20, "Need at least 20 complete pairs");
  const identity = ({
    build,
    profile,
    viewport,
    browser,
    kbps,
    latency,
    preferences,
  }) => ({
    build,
    profile,
    viewport,
    browser,
    kbps,
    latency,
    preferences: preferences ?? "preload",
  });
  const reference = identity(rows[0]);
  assert(["context", "preload"].includes(reference.preferences));
  const profiled = rows[0].diagnostics != null;
  const timing = { cold: [[], []], warm: [[], []] };
  assert.match(reference.build, /^[a-f0-9]{16}$/);
  const phone = ["ios-safari", "android-chrome"].includes(reference.profile);
  assert(
    phone || ["touch", "desktop"].includes(reference.profile),
    "Unsupported release profile",
  );
  if (phone) {
    assert.equal(reference.preferences, "context");
    assert.equal(reference.kbps, 30000);
    assert.equal(reference.latency, 30);
    assert.match(
      reference.browser,
      new RegExp("^" + reference.profile + " [0-9]+([.][0-9]+)*$"),
    );
    for (const dim of ["width", "height"])
      assert(
        Number.isSafeInteger(reference.viewport[dim]) &&
          reference.viewport[dim] > 0,
      );
  }
  const times = { cold: [[], []], warm: [[], []] };
  for (const [i, row] of rows.entries()) {
    assert.deepEqual(identity(row), reference, "Mixed profile or build");
    const run = Math.floor(i / 4);
    const enabled = (run % 2 === 0) === i % 4 >= 2;
    assert.equal(row.run, run);
    assert.equal(row.enabled, enabled);
    assert.equal(row.state, i % 2 ? "warm" : "cold");
    if (phone)
      assert.equal(
        row.fetchedMain,
        row.state === "cold",
        "Invalid device cache state",
      );
    assert(Number.isFinite(row.ms) && row.ms > 0 && row.bytes > 0);
    assert.equal(row.countryOpens, Number(enabled));
    for (const k of ["batches", "associations"]) {
      assert(Number.isSafeInteger(row[k]) && row[k] >= 0);
      assert.equal(row[k] > 0, enabled);
    }
    times[row.state][Number(enabled)].push(row.ms);
    assert.equal(
      row.diagnostics != null,
      profiled,
      "Mixed timing instrumentation",
    );
    if (profiled) timing[row.state][Number(enabled)].push(phases(row));
  }
  const comparisons = Object.entries(times).map(([state, [off, on]]) => {
    const disabled = stats(off),
      defaults = stats(on);
    const delta = (k) => ((defaults[k] - disabled[k]) * 100) / disabled[k];
    const differences = on.map((value, i) => value - off[i]);
    const paired = stats(differences);
    return {
      state,
      disabled,
      defaults,
      medianPercent: delta("median"),
      p95Percent: delta("p95"),
      pairedMedianMs: paired.median,
      // A ratio of group medians can differ from the typical paired visit.
      // Keep the release thresholds on the original group statistics.
      pairedMedianPercent: stats(differences.map((ms, i) => 100 * ms / off[i])).median,
      pairsOverTwoPercent: differences.filter((ms, i) => 100 * ms > 2 * off[i]).length,
      // Compare corresponding visits. These overlapping intervals are
      // diagnostic only and their medians must not be added together.
      ...(profiled
        ? {
            phasePairs: Object.fromEntries(
              Object.keys(timing[state][0][0]).map((key) => {
                const [baseline, enabled] = timing[state].map((arm) =>
                  arm.map((t) => t[key]),
                );
                const differences = enabled.map((v, i) => v - baseline[i]);
                return [
                  key,
                  {
                    disabled: stats(baseline),
                    defaults: stats(enabled),
                    pairedMedian: stats(differences).median,
                    increasedPairs: differences.filter((d) => d > 0).length,
                  },
                ];
              }),
            ),
          }
        : {}),
      // Report order effects and tail runs without dropping any observations.
      slowerPairs: differences.filter((ms) => ms > 0).length,
      enabledFirstMedianMs: stats(differences.filter((_, i) => i % 2 === 1))
        .median,
      disabledFirstMedianMs: stats(differences.filter((_, i) => i % 2 === 0))
        .median,
      tailPairs: on.flatMap((ms, run) =>
        ms >= defaults.p95 || off[run] >= disabled.p95
          ? [
              {
                run,
                enabledMs: ms,
                disabledMs: off[run],
                ...(profiled
                  ? {
                      enabledTiming: timing[state][1][run],
                      disabledTiming: timing[state][0][run],
                    }
                  : {}),
              },
            ]
          : [],
      ),
      readyWithinFiveSeconds: on.filter((ms) => ms <= 5000).length,
      absoluteReview: defaults.p95 > 5000,
      overheadReview: delta("median") > 2 || delta("p95") > 5,
      review: defaults.p95 > 5000 || delta("median") > 2 || delta("p95") > 5,
    };
  });
  return { ...reference, pairs: n, comparisons };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const isolate = process.argv[2] === "--isolate-upload";
  const compare = isolate ? compareUpload : compareRelease;
  const results = process.argv.slice(isolate ? 3 : 2).map((file) =>
    compare(
      readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ),
  );
  assert.equal(
    new Set(results.map((r) => r.build)).size,
    1,
    "Supply one release",
  );
  if (!isolate)
    assert.equal(
      new Set(results.map((r) => r.preferences)).size,
      1,
      "Mixed preference setup",
    );
  console.log(JSON.stringify(results, null, 2));
  if (!isolate && results.some((r) => r.comparisons.some((c) => c.review)))
    process.exitCode = 1;
}
