import assert from "node:assert/strict";
import test from "node:test";
import { compareRelease, compareUpload } from "./fixtures/release-stats.mjs";

function visits() {
  return Array.from({ length: 80 }, (_, i) => {
    const run = Math.floor(i / 4),
      enabled = (run % 2 === 0) === i % 4 >= 2;
    return {
      run,
      enabled,
      build: "1234567890abcdef",
      browser: "chrome",
      profile: "desktop",
      viewport: { width: 1440, height: 900 },
      kbps: 30000,
      latency: 30,
      state: i % 2 ? "warm" : "cold",
      ms: enabled ? (run === 19 ? 1500 : run === 18 ? 1050 : 1020) : 1000,
      bytes: 123,
      countryOpens: +enabled,
      batches: +enabled,
      associations: +enabled,
    };
  });
}
test("release review uses nearest rank and strict thresholds", () => {
  const rows = visits();
  for (const c of compareRelease(rows).comparisons) {
    assert.equal(c.defaults.p95, 1050);
    assert.equal(c.medianPercent, 2);
    assert.equal(c.p95Percent, 5);
    assert.equal(c.pairedMedianMs, 20);
    assert.equal(c.pairedMedianPercent, 2);
    assert.equal(c.pairsOverTwoPercent, 2);
    assert.equal(c.slowerPairs, 20);
    assert.equal(c.enabledFirstMedianMs, 20);
    assert.equal(c.disabledFirstMedianMs, 20);
    assert.equal(c.tailPairs.at(-1).enabledMs, 1500);
    assert.equal(c.review, false);
  }
  rows[74].ms++;
  for (const r of rows)
    if (r.enabled && r.state === "warm" && r.run < 18) r.ms++;
  assert.deepEqual(
    compareRelease(rows).comparisons.map((c) => c.review),
    [true, true],
  );
});
test("reject incomplete, mixed, reordered or leaking runs", () => {
  assert.throws(() => compareRelease(visits().slice(1)));
  for (const change of [
    { build: "aaaaaaaaaaaaaaaa" },
    { state: "warm" },
    { run: 1 },
    { ms: NaN },
    { countryOpens: 1 },
    { batches: 1 },
    { associations: 1 },
  ]) {
    const rows = visits();
    Object.assign(rows[0], change);
    assert.throws(() => compareRelease(rows));
  }
});
test("a slow control cannot hide a cold startup miss", () => {
  const rows = visits();
  for (const row of rows)
    if (row.state === "cold") row.ms = row.run === 0 ? 5100 : 5000;
  let [cold] = compareRelease(rows).comparisons;
  assert.equal(cold.readyWithinFiveSeconds, 19);
  assert.equal(cold.review, false);
  for (const row of rows) if (row.state === "cold" && row.run === 1) row.ms++;
  [cold] = compareRelease(rows).comparisons;
  assert.equal(cold.overheadReview, false);
  assert.equal(cold.absoluteReview, true);
  assert.equal(cold.review, true);
});

test("profiled tail visits retain catalog, bridge and upload timing without changing gates", () => {
  const rows = visits();
  const original = compareRelease(rows);
  for (const row of rows) {
    row.diagnostics = {
      syncMs: row.enabled ? 0.5 : 0.1,
      resources: [["manifest.json", 100, 400, 400000]],
      posts: row.enabled
        ? [
            ["", 30, 40],
            ["?country", row.ms, row.ms + 2],
          ]
        : [],
    };
  }
  const result = compareRelease(rows);
  for (const [i, c] of result.comparisons.entries()) {
    assert.equal(c.review, original.comparisons[i].review);
    const last = c.tailPairs.at(-1);
    assert.deepEqual(last.enabledTiming, {
      beforeCatalogMs: 100,
      catalogMs: 300,
      afterCatalogMs: 1100,
      bridgeSyncMs: 0.5,
      earlyTelemetryRequests: 1,
    });
    assert.equal(last.disabledTiming.earlyTelemetryRequests, 0);
  }
  rows[0].diagnostics.resources = [];
  assert.throws(() => compareRelease(rows), /catalog request/);
  delete rows[0].diagnostics;
  assert.throws(() => compareRelease(rows), /Mixed timing/);
});

test("warm upload experiment checks actual dispatch and separates visit order", () => {
  const rows = Array.from({ length: 40 }, (_, i) => {
    const run = Math.floor(i / 2);
    const delayed = i % 2 !== run % 2;
    const ms = 400 + (i % 2 ? 10 : 0) - (delayed ? 2 : 0);
    return {
      experiment: "warm-upload",
      build: "1234567890abcdef",
      profile: "touch",
      run,
      mode: delayed ? "deferred" : "normal",
      requested: 40,
      sent: delayed ? ms + 1 : 41,
      ms,
    };
  });
  const result = compareUpload(rows);
  assert.equal(result.normalFirstSavedMs, -8);
  assert.equal(result.deferredFirstSavedMs, 12);
  assert.equal(result.medianSavedMs, 2);
  assert.equal(result.fasterWhenDeferred, 10);
  assert.throws(() => compareRelease(rows));
  assert.throws(() => compareUpload(rows.slice(2)));
  rows[1].sent = 45;
  assert.throws(() => compareUpload(rows));
});

test("preseeded visits isolate inline initialization and reject mixed preference setup", () => {
  const rows = visits();
  for (const row of rows) {
    row.preferences = "context";
    row.diagnostics = {
      boundMs: 40,
      initMs: row.enabled ? 1.1 : 0.1,
      syncMs: row.enabled ? 0.2 : 0,
      resources: [["manifest.json", 100, 400, 400000]],
      posts: [],
    };
  }
  for (const comparison of compareRelease(rows).comparisons) {
    assert.equal(comparison.phasePairs.inlineInitMs.pairedMedian, 1);
    assert.equal(comparison.phasePairs.inlineInitMs.increasedPairs, 20);
    assert.equal(comparison.phasePairs.afterInitToCatalogMs.pairedMedian, -1);
    assert.equal(comparison.phasePairs.catalogMs.pairedMedian, 0);
    assert.equal(comparison.review, false);
  }
  delete rows[1].preferences;
  assert.throws(() => compareRelease(rows), /Mixed profile/);
  rows[1].preferences = "context";
  rows[1].diagnostics.initMs = 90;
  assert.throws(() => compareRelease(rows), /Invalid inline/);
});

test("phone comparisons require complete cold and warm visits on one browser", () => {
  for (const profile of ["ios-safari", "android-chrome"]) {
    const rows = visits().map((r) => ({
      ...r,
      profile,
      browser: profile + " 17.2",
      preferences: "context",
      fetchedMain: r.state === "cold",
    }));
    assert.equal(compareRelease(rows).pairs, 20);
    for (const change of [
      { profile: "touch" },
      { fetchedMain: true },
      { browser: "webkit" },
      { viewport: { width: 320, height: 760 } },
    ]) {
      const invalid = rows.slice();
      invalid[1] = { ...rows[1], ...change };
      assert.throws(() => compareRelease(invalid));
    }
    assert.throws(
      () =>
        compareRelease(rows.map((r) => ({ ...r, profile: "smoke-webkit" }))),
      /Unsupported release profile/,
    );
    assert.throws(() =>
      compareRelease(rows.map((r) => ({ ...r, browser: "chrome" }))),
    );
  }
});
