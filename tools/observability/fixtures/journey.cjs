// Optional verifier for existing release UI checks. Never send fixture traffic off-host.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const mode = process.env.TPR_JOURNEY;
const root = mode
  ? process.env.TPR_JOURNEY_ROOT || "build/observability-pilot"
  : "build/reader-preview";
async function track(page, origin, journey) {
  if (!mode) return async () => {};
  assert.ok(["on", "off"].includes(mode));
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const html = fs.readFileSync(root + "/index.html", "utf8");
  const steps = journey === "library" && html.includes("library_steps");
  const build = html.match(/const build = "([a-f0-9]{16})"/)?.[1];
  assert.ok(build, "Build the pilot with --observability");
  const dashboard =
    process.env.TPR_JOURNEY_DASHBOARD === "1"
      ? (await import("./reader-admin.mjs")).connect(
          build,
          mode === "on",
          html.includes("<script data-country-counts>"),
          false,
          journey,
        )
      : null;
  const lostReply = process.env.TPR_LOST_RECEIPT === "1";
  if (lostReply) assert.ok(dashboard && journey === "retry");
  let pendingReplay = null, replayed = 0;
  const rows = [];
  await page.addInitScript((enabled) => {
    if (location.protocol !== "http:") return;
    localStorage.setItem("tpr.experience.v1", enabled ? "yes" : "no");
    if (!enabled) localStorage.setItem("tpr.experience.country.v1", "off");
  }, mode === "on");
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.url().startsWith("https://fonts.gstatic.com/s/notocoloremoji/"))
      return route.fulfill({
        path:
          (process.env.FLUTTER_ROOT || "build/sdk3385") +
          "/engine/src/flutter/txt/third_party/fonts/NotoColorEmoji.ttf",
        headers: { "Access-Control-Allow-Origin": origin },
        contentType: "font/ttf",
      });
    if (req.url() === origin + "/api/telemetry?association") {
      assert.equal(mode, "on", "Opted-out browser association");
      if (
        req.method() !== "POST" ||
        !/^[a-f0-9]{32}$/.test(req.postDataJSON().browser)
      )
        throw Error("Unexpected association payload");
      return route.fulfill({
        status: dashboard ? await dashboard.submit(req) : 202,
      });
    }
    if (req.url() === origin + "/api/telemetry?country") {
      assert.equal(mode, "on", "Opted-out country count");
      if (req.method() !== "POST" || req.postData() !== null)
        throw Error("Unexpected country payload");
      return route.fulfill({
        status: dashboard ? await dashboard.submit(req) : 204,
      });
    }
    if (req.url() === origin + "/api/telemetry" && req.method() === "POST") {
      const status = dashboard ? await dashboard.submit(req) : 204;
      const batch = req.postDataJSON();
      if (pendingReplay) {
        assert.equal(req.postData(), pendingReplay, "Retry must preserve the whole batch");
        assert.equal(status, 202);
        replayed = batch.length;
        pendingReplay = null;
      } else {
        rows.push(...batch);
        if (lostReply && !replayed && batch.some(r => r.name === "search.execute")) {
          assert.equal(status, 202);
          pendingReplay = req.postData();
          // Intake has already recorded this batch. Lose only the response.
          return route.abort("connectionreset");
        }
      }
      return route.fulfill({ status });
    }
    if (
      new URL(req.url()).origin !== origin ||
      !["GET", "HEAD"].includes(req.method())
    )
      return route.abort();
    return route.fallback();
  });
  return async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    if (lostReply && mode === "on") {
      for (let i = 0; i < 50 && !replayed; i++) await page.waitForTimeout(100);
      assert.ok(replayed > 0, "Missing replay after accepted search batch");
      await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    }
    if (dashboard && ["bookmark", "retry"].includes(journey)) {
      // Stop the reading timer and drain in-flight batches before freezing
      // the SQL fixture and advancing its clock to the next UTC day.
      await page.goto("about:blank");
      await page.unrouteAll({ behavior: "wait" });
    }
    const expected = {
      library: steps
        ? ["library.navigate:success", "document.open:success"]
        : ["library.navigate"],
      tabs: ["reader.start:success"],
      bookmark: ["workspace.action:success"],
      retry: [
        "search.execute:failure",
        "search.execute:success",
        "search.resubmit",
      ],
      search: ["search.execute:success", "search.open_result"],
      preview: ["preview.paint"],
      selection: ["selection.action:success", "dictionary.lookup:success"],
    }[journey];
    const outcomes = () =>
      rows
        .filter((r) => r.phase !== "start")
        .map((r) => r.name + (r.outcome ? ":" + r.outcome : ""));
    if (mode === "on") {
      for (
        let i = 0;
        i < 50 && !expected.every((e) => outcomes().includes(e));
        i++
      )
        await page.waitForTimeout(100);
      for (const e of expected)
        assert.ok(
          outcomes().includes(e),
          journey + " missing " + e + " in " + outcomes(),
        );
      if (journey === "bookmark") {
        const actions = () =>
          rows.filter(
            (r) =>
              r.name === "workspace.action" && r.action.startsWith("bookmark_"),
          );
        for (let i = 0; i < 180 && actions().length < 4; i++)
          await page.waitForTimeout(100);
        assert.deepEqual(
          actions().map((r) => [r.action, r.outcome]),
          [
            ["bookmark_create", "success"],
            ["bookmark_remove", "success"],
            ["bookmark_undo", "success"],
            ["bookmark_open", "success"],
          ],
        );
        assert.doesNotMatch(
          JSON.stringify(rows),
          /Nonself|bhikkhave|bhikkhus|Anattalakkhaṇa|bhagavā/i,
        );
      }
      if (journey === "tabs" && process.env.TPR_WORKSPACE_CHECK) {
        const actions = rows
          .filter(
            (r) => r.name === "workspace.action" && r.outcome === "success",
          )
          .map((r) => r.action);
        for (const action of [
          "tab_open",
          "tab_close",
          "tab_restore",
          "choose_preview",
          "choose_open",
        ])
          assert.ok(
            actions.includes(action),
            "Missing " + action + " in " + actions,
          );
        assert.ok(!JSON.stringify(rows).includes("Study"));
      }
      if (steps) {
        const opens = rows.filter(
          (r) =>
            r.name === "document.open" &&
            r.phase === "start" &&
            r.entry_point === "library",
        );
        assert.ok(
          opens.some((r) => r.library_steps > 1 && r.library_backtracks >= 1),
          "Missing library steps and back navigation",
        );
        assert.ok(
          opens.some((start) =>
            rows.some(
              (r) =>
                r.phase === "finish" &&
                r.interaction_id === start.interaction_id &&
                r.outcome === "success",
            ),
          ),
        );
      }
      if (journey === "retry") {
        const attempts = rows.filter((r) => r.name === "search.execute");
        const starts = attempts.filter((r) => r.phase === "start");
        assert.equal(starts.length, 2);
        assert.equal(attempts.length, 4);
        assert.notEqual(starts[0].trace_id, starts[1].trace_id);
        assert.deepEqual(
          starts.map(
            (start) =>
              attempts.find(
                (r) =>
                  r.phase === "finish" &&
                  r.span_id === start.span_id &&
                  r.trace_id === start.trace_id,
              )?.outcome,
          ),
          ["failure", "success"],
        );
        const links = rows.filter((r) => r.name === "search.resubmit");
        assert.equal(links.length, 1);
        assert.equal(links[0].parent_span_id, starts[0].span_id);
        assert.doesNotMatch(JSON.stringify(rows), /illuminating/i);
      }
      if (journey === "search") {
        const submitted = rows.filter(
          (r) => r.name === "search.execute" && r.phase === "start",
        );
        const actions = rows.filter(
          (r) => r.name === "search.open_result" && r.parent_span_id,
        );
        assert.ok(
          submitted.some(
            (r) =>
              r.search_mode === "advanced" && r.search_scope === "collection",
          ),
        );
        assert.ok(
          rows.some(
            (r) => r.name === "search.execute" && r.search_mode === "direct",
          ),
        );
        assert.ok(rows.some((r) => r.name === "search.resubmit"));
        assert.ok(actions.length >= 2);
        for (const action of actions) {
          assert.ok(
            submitted.some(
              (r) =>
                r.trace_id === action.trace_id &&
                r.span_id === action.parent_span_id,
            ),
          );
          assert.ok(action.duration_ms <= 120000);
        }
        assert.ok(!JSON.stringify(rows).includes("flood"));
      }
      const { normalize } = await import("../contracts/events.mjs");
      const env = { READER_DEPLOYMENTS: [{ build, at: Date.now() - 3600000 }] };
      for (const row of rows) {
        assert.equal(row.reader_build, build);
        assert.equal(normalize(row, "reader", env).release, build);
      }
    } else {
      await page.waitForTimeout(200);
      assert.equal(rows.length, 0, "Unexpected telemetry after opt-out");
    }
    if (dashboard) await dashboard.check(page.context().browser(), rows.length, undefined, replayed);
    console.log(
      "JOURNEY " +
        JSON.stringify({
          build,
          journey,
          width: page.viewportSize().width,
          mode,
          outcomes: outcomes(),
        }),
    );
  };
}
module.exports = { root, track };
