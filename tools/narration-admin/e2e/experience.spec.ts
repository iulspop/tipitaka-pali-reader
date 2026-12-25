import { test, expect } from "@playwright/test";
import { analytics, week } from "../../observability/queries/basin.mjs";
import {
  fixtures,
  fixtureClock,
} from "../../observability/fixtures/synthetic.mjs";

for (const width of [1280, 375])
  test(`analyst investigation, saved filter, and separately authorized report at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const rows = [...fixtures(10)];
    const change = fixtureClock - 7200000 + 250;
    rows.forEach((row, i) => {
      row.release = (i < 500 ? "a" : "b").repeat(16);
    });
    const search = {
      ...rows[0],
      name: "search.execute",
      search_mode: "advanced",
      session_id: "c".repeat(32),
      trace_id: "d".repeat(32),
      interaction_id: "d".repeat(32),
    };
    rows.push(
      { ...search, event_id: "e".repeat(32) },
      {
        ...search,
        phase: "finish",
        event_id: "f".repeat(32),
        duration_ms: 150,
        outcome: "success",
        result_bucket: "one",
      },
      {
        ...search,
        name: "search.open_result",
        phase: "point",
        event_id: "a".repeat(32),
        duration_ms: 800,
        parent_span_id: search.span_id,
        rank_bucket: "first",
      },
    );

    const receipts = ["reader", "audio", "feedback"].map((producer) => ({
      producer,
      status: "quiet",
    }));
    const memory = new Map<string, string>();
    const env = {
      QUERY: "1",
      STREAM_UNTIL: String(fixtureClock + 86400000),
      COLLECT_UNTIL: String(fixtureClock + 7200000),
      RECEIPTS: "1",
      BATCH_FORECAST_AUDIO: "12",
      GROWTH_START: String(Date.UTC(2026, 11, 20)),
      PROBES: "1",
      STAGE: "offline",
      READER_DEPLOYMENTS: [
        { build: "a".repeat(16), at: change - 3600000 },
        { build: "b".repeat(16), at: change },
      ],
      SQL_TOKEN: "fixture",
      COLLECT_FROM: String(fixtureClock - 86400000),
      TABLES: week(fixtureClock),
      MAX_TABLE_BYTES: 1e6,
      STATE: {
        async get(k: string) {
          return memory.has(k) ? new Response(memory.get(k)) : null;
        },
        async put(k: string, v: string) {
          memory.set(k, v);
          return { etag: "local" };
        },
      },
    };
    const previous = globalThis.fetch;
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    let traceRequest;
    let queries = 0;
    try {
      globalThis.fetch = async (URL) => {
        if (!String(URL).startsWith("https://api.sql.cloudflarestorage.com/"))
          throw Error("Unexpected destination");
        return Response.json({ success: true, result: { rows } });
      };
      await page.route("**/api/analytics/*", async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (path.endsWith("/schema"))
          return route.fulfill({
            json: {
              explore: true,
              support: true,
              narration: false,
              audit: true,
            },
          });
        if (path.endsWith("/audit"))
          return route.fulfill({ json: { rows: [] } });
        if (path.endsWith("/health")) {
          memory.set(
            "health",
            JSON.stringify({
              checked: fixtureClock,
              started: fixtureClock - 3600000,
              due: 5,
              missing: 0,
              visibleByTen: 4,
              skipped: 2,
              intervals: 6,
              timelyIntervals: 3,
              probeQueryMs: 541,
              bytes: 194593,
            }),
          );
          memory.set(
            "ingest/receipts/2026-12-22/audio",
            JSON.stringify({
              batches: 13,
              submitted: 13,
              sent: 12,
              accepted: 12,
            }),
          );
          memory.set(
            "ingest/receipts/2026-12-22/reader",
            JSON.stringify({
              batches: 4,
              submitted: 16,
              sent: 16,
              accepted: 14,
            }),
          );
          // Eleven checks remain before the hold. Only 1 GB is left.
          memory.set("sql/2026-12/health", "99000000000");
          memory.set("sql/observed-table-bound", "100000000");
          memory.set(
            "daily/v1/2026-12-21",
            JSON.stringify({
              date: "2026-12-21",
              version: 1,
              groups: [],
              updated: fixtureClock,
              scanBytes: 0,
              delivery: {
                version: 1,
                requests: {
                  invalid: 3,
                  partial: 0,
                  throttled: 1,
                  unavailable: 0,
                },
                releases: [
                  {
                    producer: "reader",
                    release: "a9f6de11c7e9df5d",
                    submitted: 50,
                    sent: 50,
                    accepted: 50,
                    visible: 49,
                    duplicates: 1,
                    paired: 21,
                    missingStart: 1,
                    missingFinish: 2,
                    conflicts: 0,
                  },
                ],
                association: {
                  sessions: 8,
                  associated: 7,
                  browsers: 6,
                  active: 4,
                  complete: false,
                },
              },
              receipts: [
                {
                  producer: "reader",
                  submitted: 50,
                  sent: 50,
                  accepted: 50,
                  visible: 49,
                  unique: 48,
                  status: "mismatch",
                },
              ],
            }),
          );
          expect(req.method()).toBe("GET");
          return route.fulfill({
            json: await (
              await analytics(
                new Request(req.url()),
                env,
                "analyst",
                fixtureClock,
              )
            ).json(),
          });
        }
        if (path.endsWith("/daily")) {
          memory.set(
            "daily/v1/2026-12-21",
            JSON.stringify({
              date: "2026-12-21",
              receipts,
              playback: [
                {
                  release: "test",
                  windows: 2,
                  intended: 10000,
                  stalled: 50,
                  hidden: 12000,
                },
              ],
              version: 1,
              groups: [
                {
                  name: "narration.start",
                  release: "test",
                  n: 10,
                  good: 8,
                  bad: 1,
                  unknown: 1,
                  excluded: 2,
                },
              ],
            }),
          );
          const response = await analytics(
            new Request(req.url()),
            env,
            "analyst",
            fixtureClock,
          );
          return route.fulfill({ json: await response.json() });
        }
        const body = req.postDataJSON();
        if (path.endsWith("/support"))
          return route.fulfill({
            json: body.thread
              ? {
                  rows: [
                    {
                      from: "reader",
                      at: fixtureClock,
                      text: "Test report",
                      actions: [],
                      refs: [rows[0].trace_id],
                      mapping: "a".repeat(32),
                    },
                  ],
                }
              : { threads: [{ thread: "b".repeat(64), at: fixtureClock }] },
          });
        if (path.endsWith("/trace")) {
          traceRequest = body;
          return route.fulfill({
            json: {
              relatedQuery: {
                version: 1,
                journey: "narration.start",
                window: "24h",
                until: fixtureClock,
                release: rows[0].release,
                definition: "voice_start_v1",
                group: "entry_point",
              },
              rows: [
                { ...rows[0], entry_point: "resume" },
                { ...rows[1], queue_ms: 731, cache_layer: "miss" },
                {
                  ...rows[2],
                  producer: "audio",
                  name: "audio.resolve",
                  phase: "point",
                  linked_trace_id: rows[0].trace_id,
                  linked_span_id: rows[0].span_id,
                },
                {
                  ...rows[4],
                  producer: "audio",
                  name: "generation.attempt",
                  phase: "point",
                  retry_count: 1,
                },
                {
                  ...rows[6],
                  producer: "reader",
                  parent_span_id: "missing",
                  name: "document.open",
                },
              ],
            },
          });
        }
        const response = await analytics(
          new Request(req.url(), {
            method: "POST",
            body: JSON.stringify(body),
          }),
          env,
          "analyst",
          fixtureClock,
        );
        const data = await response.json();
        if (path.endsWith("/query") && ++queries === 1)
          Object.assign(data, { fresh: true, visible: fixtureClock - 19 * 60000,
            receipts: undefined, incompleteDates: [], partialToday: 0,
            refusedToday: { invalid: 0, limited: 0, unavailable: 0 } });
        return route.fulfill({ status: response.status, json: data });
      });
      await page.clock.install({ time: fixtureClock });
      await page.goto("/");
      await expect(page.getByRole("button",{name:"28d",exact:true})).toHaveAttribute("aria-pressed","true");
      await expect(page.getByPlaceholder("All builds")).toHaveCount(0);
      await page.getByRole("button",{name:"Filter by release"}).click();
      await expect(page.getByPlaceholder("All builds")).toBeVisible();
      await page.getByRole("button",{name:"Data coverage"}).click();
      await expect(page.locator(".report-health").getByText("Checks up to date")).toBeVisible();
      await expect(page.locator(".info-toggle span")).toHaveText("Data coverage");
      await page.clock.fastForward(61000);
      await expect(page.locator(".info-toggle span")).toHaveText("Data coverage");
      await expect(page.locator(".report-health").getByText("Delivery checks")).toBeVisible();
      await expect(page.locator(".objectives .pass, .objectives .miss").first()).toBeVisible();
      expect(queries).toBe(1);
      await expect(
        page.getByRole("heading", { name: "Reading around the world" }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Admin", exact: true })
        .press("Enter");
      await expect(page.getByText("Collection and cost")).toBeVisible();
      await expect(page.getByText(/Check the retention hold/)).toBeVisible();
      await expect(
        page.getByText(/Correction incomplete for 2026-12-20 UTC/),
      ).toBeVisible();
      await expect(
        page.getByText(/4 of 5 attempted probes visible within ten minutes/),
      ).toContainText("80.0%");
      await expect(
        page.getByText(/2 scheduled intervals without an attempt/),
      ).toContainText("Partial seven-day window");
      await expect(
        page.getByText(/100 GB allowance may run out early/),
      ).toBeVisible();
      await expect(page.getByText(/at least 100 MB per table/)).toBeVisible();
      await expect(
        page.getByText(/3 of 6 complete intervals on time/),
      ).toContainText("50.0%");
      await expect(
        page.getByText(/Latest probe query took 541 ms · 194[.]6 kB scanned/),
      ).toBeVisible();
      await expect(
        page.getByText("Latest daily comparison · 0 B scanned"),
      ).toBeVisible();
      const intake = page.getByRole("table", { name: "Intake today" });
      await expect(intake).toContainText("13 / 12 forecast");
      await expect(page.getByText(/exceeded the daily batch forecast/)).toBeVisible();
      await expect(intake).toContainText("1 withheld");
      await expect(intake).toContainText("2 unconfirmed");
      await expect(intake).toContainText("No batches");
      const delivery = page.getByRole("table", { name: "Event delivery" });
      await expect(delivery.getByText("mismatch")).toBeVisible();
      const attempts = page.getByRole("table", { name: "Attempts by release" });
      await expect(attempts).toContainText("a9f6de11c7e9df5d");
      await expect(attempts.getByText("Row mismatch")).toBeVisible();
      await expect(attempts.getByText("48", { exact: true })).toBeVisible();
      await expect(page.getByText(/7 of 8 sessions linked/)).toContainText(
        "Incomplete day excluded",
      );
      await expect(delivery.getByText("48", { exact: true })).toBeVisible();
      await expect(
        page.getByText(/Support link cleanup · check needed/),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.body.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page
        .getByRole("button", { name: "Reading experience" })
        .press("Enter");
      await expect(page.getByText(/Report loaded in \d+ ms/)).toBeVisible();
      await expect(page.getByText(/Scan size unknown/)).toBeVisible();
      await expect(page.getByLabel("Trace reference")).toHaveCount(0);
      const targetHelp = page.getByRole("button", {name:"How targets are measured"});
      const explanation = page.getByRole("tooltip").filter({hasText:"Only confirmed misses"});
      await expect(explanation).toBeHidden();
      await targetHelp.hover();
      await expect(explanation).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(explanation).toBeHidden();
      await expect(page.locator(".objectives td:nth-child(2)").filter({hasText:"—"}).and(page.locator(".pass,.miss"))).toHaveCount(0);
      const searchResults = page.getByRole("table", {
        name: "Search outcomes",
      });
      await expect(searchResults.getByText("advanced")).toBeVisible();
      await expect(
        searchResults.getByText("1 · 100.0%", { exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.body.scrollWidth),
      ).toBeLessThanOrEqual(width);
      // The previous report deliberately mismatched. Restore delivery before
      // expecting the dashboard to offer release comparisons.
      await expect(page.getByText(/Cohort and release comparisons are withheld/)).toBeVisible();
      memory.set("daily/v1/2026-12-21", JSON.stringify({
        date:"2026-12-21",version:1,updated:fixtureClock,receipts,intakeLoss:false,
      }));
      for (const producer of ["audio","reader"]) {
        const key = "ingest/receipts/2026-12-22/" + producer;
        const counter = JSON.parse(memory.get(key)!);
        memory.set(key, JSON.stringify({...counter,sent:counter.submitted,accepted:counter.submitted}));
      }
      await page
        .getByRole("button", { name: "Audio experience" })
        .press("Enter");
      await page.getByText(/Deployment · .*percentage points/).press("Enter");
      const builds = page.getByRole("table", { name: "Release comparison" });
      await expect(builds.getByText("250", { exact: true })).toHaveCount(2);
      await expect(builds.getByText("80.0%", { exact: true })).toHaveCount(2);
      const budget = page.getByText("Shadow budgets and cancellations");
      await budget.press("Enter");
      const budgets = page.getByRole("table", { name: "Shadow budgets" });
      await expect(budgets.getByRole("row")).toHaveCount(7);
      await expect(budgets.getByText("4.00×").first()).toBeVisible();
      await budget.press("Enter");
      const daily = page.getByText("28 days of saved totals");
      await daily.press("Enter");
      const table = page.getByRole("table", { name: "Daily journey totals" });
      await expect(table.getByRole("row")).toHaveCount(29);
      await expect(table.getByText("missing")).toHaveCount(27);
      await expect(table.getByText("80.0%")).toBeVisible();
      await expect(page.getByText(/Burndown requires/)).toBeVisible();
      const weekly = page.getByText("Weekly review · shadow targets").first();
      await weekly.press("Enter");
      await expect(page.getByText(/Incomplete evidence/)).toHaveCount(5);
      for (let i = 2; i <= 29; i++) {
        const date = new Date(fixtureClock - i * 86400000)
          .toISOString()
          .slice(0, 10);
        memory.set(
          "daily/v1/" + date,
          JSON.stringify({
            date,
            version: 1,
            corrected: true,
            updated: fixtureClock,
            groups:
              i === 29
                ? [
                    {
                      name: "narration.start",
                      release: "test",
                      n: 100,
                      good: 97,
                      bad: 2,
                      unknown: 1,
                      excluded: 3,
                    },
                  ]
                : [],
            playback: [],
            receipts,
          }),
        );
      }
      await page.getByRole("button", { name: "Refresh daily totals" }).click();
      await expect(
        page.getByText("Error budget remaining · -100.0%"),
      ).toBeVisible();
      await expect(table.getByText("-300.0%", { exact: true })).toBeVisible();
      await expect(page.locator("details svg polyline")).toHaveCount(2);
      await weekly.press("Enter");
      await expect(page.getByText(/Burn 0.40×–0.60×/)).toHaveCount(2);
      await expect(page.getByText(/Insufficient volume/)).toHaveCount(3);
      await daily.press("Enter");
      const listening = page.getByText("28 days of listening continuity");
      await listening.press("Enter");
      const durations = page.getByRole("table", {
        name: "Daily listening totals",
      });
      await expect(durations.getByRole("row")).toHaveCount(29);
      await expect(durations.getByText("99.5%", { exact: true })).toBeVisible();
      await expect(durations.getByText("50.0%", { exact: true })).toBeVisible();
      await expect(durations.getByText("12", { exact: true })).toBeVisible();
      await listening.press("Enter");
      await page.getByText(/Chart filters · 0 active/).click();
      await page
        .getByRole("combobox", { name: "entry point", exact: true })
        .selectOption("selection");
      await page
        .getByRole("combobox", { name: "browser family", exact: true })
        .selectOption("safari");
      await page.getByLabel("Break down by").selectOption("browser_family");
      await page.getByLabel("Then by").selectOption("cache_layer");
      await page.getByRole("button", { name: "Explore", exact: true }).click();
      await expect(
        page.getByRole("columnheader", { name: "cache_layer" }),
      ).toBeVisible();
      const cell = page.getByRole("button", { name: /attempts from/ }).first();
      await cell.press("Enter");
      await expect(cell).toHaveAttribute("aria-pressed", "true");
      await page
        .getByRole("button", { name: "Copy investigation link" })
        .click();
      await expect(page).toHaveURL(/band=/);
      await expect(page).toHaveURL(/definition=voice_start_v1/);
      await expect(page).toHaveURL(/filter.browser_family=safari/);
      await expect(page).toHaveURL(/then=cache_layer/);
      // Replay in a separate browser context with only viewer permissions.
      const viewer = await page
        .context()
        .browser()!
        .newPage({
          viewport: { width: 375, height: 740 },
          httpCredentials: {
            username: "admin",
            password: "test-only-password-for-isolated-local-run",
          },
        });
      try {
        const requests: string[] = [];
        await viewer.route("**/api/**", async (route) => {
          const req = route.request();
          const path = new URL(req.url()).pathname;
          requests.push(path);
          const res = await analytics(
            new Request(req.url(), {
              method: req.method(),
              body: req.postData(),
            }),
            env,
            "analyst",
            fixtureClock,
          );
          return route.fulfill({
            status: res.status,
            body: await res.text(),
            contentType: "application/json",
          });
        });
        await viewer.goto(page.url());
        await expect(
          viewer.getByText(/100 eligible attempts · .*safari/),
        ).toBeVisible();
        await expect(viewer.getByLabel("Then by")).toHaveValue("cache_layer");
        await expect(
          viewer.getByRole("button", { name: /attempts from/ }).first(),
        ).toHaveAttribute("aria-pressed", "true");
        for (const name of ["Admin", "Feedback"])
          await expect(
            viewer.getByRole("button", { name, exact: true }),
          ).toHaveCount(0);
        expect(requests).toContain("/api/analytics/query");
        expect(
          requests.filter(
            (path) =>
              !/^\/api\/analytics\/(schema|query|daily|health|geography)$/.test(
                path,
              ),
          ),
        ).toEqual([]);
      } finally {
        await viewer.close();
      }
      await page.reload();
      await expect(cell).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByLabel("Then by")).toHaveValue("cache_layer");
      await expect(page.getByText(/Chart filters · 2 active/)).toBeVisible();
      await expect(
        page.getByText(/100 eligible attempts · .*safari/),
      ).toBeVisible();
      const pinned = Number(
        new URLSearchParams(page.url().split("?")[1]).get("until"),
      );
      expect(pinned).toBeGreaterThan(0);
      const submit = async () => {
        const next = page.waitForRequest("**/api/analytics/query");
        await page
          .getByRole("button", { name: "Explore", exact: true })
          .click();
        return (await next).postDataJSON();
      };
      await page.getByLabel("Chart outcome").selectOption("failure");
      expect(await submit()).toMatchObject({
        until: pinned,
        group_by: ["browser_family", "cache_layer"],
      });
      const latest = page.waitForRequest("**/api/analytics/query");
      await page.getByRole("button", { name: "Use latest data" }).click();
      expect((await latest).postDataJSON()).not.toHaveProperty("until");
      await expect(page).toHaveURL(/#audio$/);
      await page.getByRole("button", { name: "Feedback" }).click();
      await page.getByRole("button", { name: /Conversation/ }).click();
      await page.getByRole("button", { name: "Trace 1" }).click();
      await expect(page.getByText(/narration.start · finish/)).toBeVisible();
      await expect(page.getByText(/Automatic restart/).first()).toBeVisible();
      await expect(
        page.getByText(/cache miss · 731 ms observed in queue/),
      ).toBeVisible();
      expect(traceRequest).toMatchObject({
        mapping: "a".repeat(32),
        trace: rows[0].trace_id,
      });
      await expect(page.getByText("Linked to narration.start")).toBeVisible();
      await expect(page.getByText("Detached work")).toBeVisible();
      await expect(
        page.getByText("Finish missing · Parent missing"),
      ).toBeVisible();
      await page
        .getByRole("button", { name: /Compare attempts on build/ })
        .click();
      await expect(page).toHaveURL(/group=entry_point/);
      await expect(page.getByLabel("Release", { exact: true })).toHaveValue(
        rows[0].release,
      );
      await expect(
        page.getByRole("heading", { name: "Audio experience", exact: true }),
      ).toBeVisible();
      expect(page.url()).not.toContain("a".repeat(32));
      expect(page.url()).not.toContain(rows[0].trace_id);
      expect(
        await page.evaluate(() => document.body.scrollWidth),
      ).toBeLessThanOrEqual(width);
      expect(errors).toEqual([]);
    } finally {
      globalThis.fetch = previous;
    }
  });

test("support opens the inbox and cannot reuse an investigation after removal", async ({
  page,
}) => {
  const attempted: string[] = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    attempted.push(path);
    if (path === "/api/analytics/schema")
      return route.fulfill({
        json: { explore: false, support: true, narration: false },
      });
    if (path === "/api/analytics/support")
      return route.fulfill({
        json: req.postDataJSON().thread
          ? {
              rows: [
                {
                  at: fixtureClock,
                  from: "reader",
                  text: "Example",
                  actions: [],
                  refs: ["a".repeat(32)],
                  mapping: "b".repeat(32),
                },
              ],
            }
          : { threads: [{ thread: "c".repeat(64), at: fixtureClock }] },
      });
    return route.fulfill({ status: 403 });
  });
  await page.goto("/#experience?window=28d");
  await page.getByRole("button", { name: /Conversation/ }).click();
  await page.getByRole("button", { name: "Trace 1" }).click();
  await expect(page.getByText(/expired or been removed/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Explore" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Experience" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Narration" })).toHaveCount(0);
  expect(attempted).toEqual([
    "/api/analytics/schema",
    "/api/analytics/support",
    "/api/analytics/support",
    "/api/analytics/trace",
  ]);
  expect(page.url()).not.toContain("b".repeat(32));
});

test("synthetic data is opt-in and isolated from live narration", async ({
  page,
}) => {
  await page.route("**/api/status", (route) => route.fulfill({ status: 503 }));
  await page.goto("/");
  const toggle = page.getByRole("switch", { name: "Synthetic data" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(
    page.getByRole("heading", { name: "Narration studio" }),
  ).toBeVisible();
  const liveRequests: string[] = [];
  const observeRequest = (req: import("@playwright/test").Request) => {
    const url = new URL(req.url());
    if (
      url.pathname.startsWith("/api/") &&
      url.pathname + url.search !== "/api/analytics/query?synthetic=1"
    )
      liveRequests.push(req.method() + " " + url.pathname);
  };
  page.on("request", observeRequest);
  const report = page.waitForResponse((r) =>
    r.url().endsWith("/api/analytics/query?synthetic=1"),
  );
  await toggle.click();
  const data = await (await report).json();
  expect(data.environment).toBe("synthetic");
  await expect(page.getByRole("heading", { name: "Browser growth" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Browser retention" })).toContainText("9 / 45 · 20.0%");
  await expect(page.getByText("Refresh growth")).toHaveCount(0);
  expect(data.indicators).toContainEqual(
    expect.objectContaining({ name: "narration.start", n: 500 }),
  );
  await expect(page.getByText(/500 simulated narration starts/)).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Service objectives" }).getByRole("row"),
  ).toHaveCount(8);
  await page.setViewportSize({ width: 375, height: 800 });
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Audio experience" }).click();
  await expect(page.getByText("Paired burn thresholds")).toBeVisible();
  const generation = page.getByRole("region", { name: "Narration generation" });
  await expect(generation).toContainText("10 distinct jobs · 2 retried");
  await expect(generation).toContainText("9 with reported cost");
  await expect(generation).toContainText("1 job with incomplete or uncertain cost evidence");
  await page.getByText("Operation details", { exact: true }).click();
  const stages = page.getByRole("table", { name: "Operation details" });
  await expect(stages).toContainText("audio.deliver");
  await expect(stages).toContainText("generation.settled");
  const continuity = page.getByRole("table", { name: "Listening burn rates" });
  await expect(continuity.getByRole("row")).toHaveCount(4);
  await expect(continuity).toContainText("24000.00 s");
  await expect(
    page.getByText(/240.000 seconds of stalls allowed/),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await expect(page.getByText("Narration studio")).toHaveCount(0);
  for (const name of ["Reading experience", "Feedback", "Admin", "Overview"]) {
    const button = page
      .getByRole("navigation", { name: "TPR Admin" })
      .getByRole("button", { name, exact: true });
    const response = page.waitForResponse((r) =>
      r.url().endsWith("/api/analytics/query?synthetic=1"),
    );
    await button.press("Enter");
    await response;
    await expect(button).toHaveAttribute("aria-pressed", "true");
    if (name === "Reading experience")
      await expect(page.getByText(/Share intents 18/)).toBeVisible();
    await expect(
      page.getByText(/500 simulated narration starts/),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.body.scrollWidth),
    ).toBeLessThanOrEqual(375);
  }
  page.off("request", observeRequest);
  expect(liveRequests).toEqual([]);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(
    page.getByRole("heading", { name: "Narration studio" }),
  ).toBeVisible();
});

test("owner retries a reply with the same id and can resolve a thread", async ({
  page,
}) => {
  const ids: string[] = [];
  let resolved = false;
  await page.route("**/api/analytics/*", (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path.endsWith("/schema"))
      return route.fulfill({
        json: {
          explore: false,
          support: true,
          narration: false,
          manageFeedback: true,
        },
      });
    const action = req.postDataJSON();
    if (path.endsWith("/support"))
      return route.fulfill({
        json: action.thread
          ? {
              resolved,
              rows: [
                {
                  at: fixtureClock,
                  from: "reader",
                  text: "Test",
                  refs: [],
                  actions: [],
                },
              ],
            }
          : { threads: [{ thread: "a".repeat(64), at: fixtureClock }] },
      });
    if (path.endsWith("/feedback")) {
      if (action.action === "reply") {
        ids.push(action.id);
        if (ids.length === 1) return route.fulfill({ status: 503 });
      }
      if (action.action === "resolve") resolved = true;
      return route.fulfill({ json: { ok: true } });
    }
    return route.abort();
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Conversation/ }).click();
  await page.getByRole("textbox", { name: "Reply" }).fill("Synthetic message");
  const send = page.getByRole("button", { name: "Send reply" });
  await send.click();
  await expect(page.getByRole("status")).toContainText("confirm delivery");
  await send.click();
  await expect(page.getByRole("textbox", { name: "Reply" })).toHaveValue("");
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBeTruthy();
  expect(ids[1]).toEqual(ids[0]);
  await page.getByRole("button", { name: "Mark resolved" }).click();
  await expect(page.getByRole("button", { name: "Reopen" })).toBeVisible();
});

for (const width of [1280, 375])
  test(`active readers remain visible during a diagnostic outage without inventing SLOs at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const requests: string[] = [];
    await page.route("**/api/playback-summary", (route) => {
      requests.push("/api/playback-summary");
      return route.fulfill({
        json: { starts: 17, played: 120000, reused: 60000 },
      });
    });
    await page.route("**/api/analytics/*", (route) => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      if (path.endsWith("/health"))
        return route.fulfill({ json: { budgetState: "paused" } });
      if (path.endsWith("/schema"))
        return route.fulfill({ json: { explore: true } });
      if (path.endsWith("/geography"))
        return route.fulfill({
          json: {
            active: 29, countries: [
              { code: "CA", active: 17 },
              { code: "IN", active: 12 },
            ],
            suppressed: 1,
          },
        });
      return route.fulfill({ status: 503 });
    });
    await page.goto("/");
    await expect(
      page.getByText(/Diagnostic results are unavailable/),
    ).toBeVisible();
    await expect(page.locator(".ranking strong")).toHaveText("29");
    await expect(page.getByRole("button", { name: /Canada/ })).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Service objectives" }),
    ).toHaveCount(0);
    await expect(page.locator(".usage-grid")).toContainText("50%");
    expect(
      requests.filter((p) => p.endsWith("/playback-summary")),
    ).toHaveLength(1);
    expect(
      await page.evaluate(() => document.body.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page
      .getByRole("button", { name: "Reading experience" })
      .press("Enter");
    await expect(page.getByRole("alert")).toContainText(
      "Investigation unavailable",
    );
    await expect(page.getByRole("alert")).toContainText(
      "Collection, probes and SQL are paused",
    );
    await expect(page.locator(".atlas")).toHaveCount(0);
    expect(requests.filter((p) => p.endsWith("/geography"))).toHaveLength(1);
  });

test("owner opens a private voice message on demand and retries the same reply", async ({
  page,
}) => {
  const thread = "a".repeat(64);
  const id = crypto.randomUUID();
  const replies: string[] = [];
  let downloads = 0,
    resolved = false;
  const wav = Buffer.alloc(8044);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(8000, 40);
  wav.fill(128, 44);
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/api/analytics/schema")
      return route.fulfill({
        json: {
          support: true,
          manageFeedback: true,
          explore: false,
          narration: false,
        },
      });
    const data = req.postDataJSON();
    if (path === "/api/analytics/support")
      return route.fulfill({
        json: data.thread
          ? {
              resolved,
              rows: [
                {
                  at: fixtureClock,
                  from: "reader",
                  text: "",
                  actions: [],
                  refs: [],
                  attachment: { type: "audio/wav", id },
                },
              ],
            }
          : { threads: [{ thread, at: fixtureClock }] },
      });
    expect(path).toBe("/api/analytics/feedback");
    expect(data.thread).toBe(thread);
    if (data.action === "media") {
      expect(data.id).toBe(id);
      downloads++;
      return route.fulfill({ body: wav, contentType: "audio/wav" });
    }
    if (data.action === "reply") {
      replies.push(data.id);
      if (replies.length === 1) return route.fulfill({ status: 503 });
    }
    resolved = data.action === "resolve";
    return route.fulfill({ json: { ok: true } });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/#experience?window=28d");
  await page.getByRole("button", { name: /Conversation/ }).click();
  const open = page.getByRole("button", { name: "Open voice message" });
  await expect(open).toBeVisible();
  expect(downloads).toBe(0);
  await open.click();
  const audio = page.locator(".inbox audio");
  await expect(audio).toBeVisible();
  await audio.evaluate(async (el: HTMLAudioElement) => {
    await el.play();
  });
  await expect
    .poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0);
  expect(downloads).toBe(1);
  await page.getByRole("textbox", { name: "Reply" }).fill("Fixture only");
  const send = page.getByRole("button", { name: "Send reply" });
  await send.click();
  await expect(page.getByText(/confirm delivery/)).toBeVisible();
  await send.click();
  await expect(open).toBeVisible();
  expect(replies).toHaveLength(2);
  expect(replies[0]).toBe(replies[1]);
  await page.getByRole("button", { name: "Mark resolved" }).click();
  await page.getByRole("button", { name: "Reopen", exact: true }).click();
  await expect(send).toBeVisible();
  expect(downloads).toBe(1);
});

test("private images and videos render inline and release their URLs on navigation", async ({
  page,
}) => {
  const thread = "d".repeat(64),
    other = "e".repeat(64);
  const image = crypto.randomUUID(),
    video = crypto.randomUUID();
  await page.goto("about:blank");
  const sample = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const ctx = canvas.getContext("2d")!;
    const stream = canvas.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    const frames: Blob[] = [];
    recorder.ondataavailable = (event) => frames.push(event.data);
    const ended = new Promise<void>((done) => {
      recorder.onstop = () => done();
    });
    recorder.start();
    for (let index = 0; index < 10; index++) {
      ctx.fillStyle = index % 2 ? "#a15a25" : "#eeb75a";
      ctx.fillRect(0, 0, 64, 48);
      await new Promise((done) => setTimeout(done, 80));
    }
    recorder.stop();
    await ended;
    stream.getTracks().forEach((track) => track.stop());
    return {
      png: canvas.toDataURL().split(",")[1],
      webm: Array.from(new Uint8Array(await new Blob(frames).arrayBuffer())),
    };
  });
  const requested: string[] = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    if (req.url().endsWith("/schema"))
      return route.fulfill({
        json: {
          support: true,
          manageFeedback: true,
          explore: false,
          narration: false,
        },
      });
    const data = req.postDataJSON();
    if (data.action === "media") {
      requested.push(data.id);
      return route.fulfill(
        data.id === image
          ? {
              contentType: "image/png",
              body: Buffer.from(sample.png, "base64"),
            }
          : { contentType: "video/webm", body: Buffer.from(sample.webm) },
      );
    }
    return route.fulfill({
      json: data.thread
        ? {
            rows:
              data.thread === other
                ? []
                : [
                    { type: "image/png", id: image },
                    { type: "video/webm", id: video },
                  ].map((attachment) => ({
                    attachment,
                    at: fixtureClock,
                    from: "reader",
                    text: "",
                    actions: [],
                    refs: [],
                  })),
          }
        : {
            threads: [thread, other].map((thread) => ({
              thread,
              at: fixtureClock,
            })),
          },
    });
  });
  await page.goto("/#experience?window=28d");
  const conversations = page.getByRole("button", { name: /Conversation/ });
  await conversations.first().click();
  await page.getByRole("button", { name: "Open image" }).click();
  await expect
    .poll(() =>
      page
        .locator(".inbox img")
        .evaluate((el: HTMLImageElement) => el.naturalWidth),
    )
    .toBe(64);
  await page.getByRole("button", { name: "Open video" }).click();
  const clip = page.locator(".inbox video");
  await clip.evaluate(async (el: HTMLVideoElement) => {
    await el.play();
  });
  await expect
    .poll(() => clip.evaluate((el: HTMLVideoElement) => el.currentTime))
    .toBeGreaterThan(0);
  expect(requested).toEqual([image, video]);
  const sources = await page
    .locator(".inbox img, .inbox video")
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("src")!));
  await conversations.last().click();
  await expect(clip).toHaveCount(0);
  expect(
    await page.evaluate(
      async (urls) =>
        Promise.all(
          urls.map(async (url) => {
            try {
              await fetch(url);
              return true;
            } catch {
              return false;
            }
          }),
        ),
      sources,
    ),
  ).toEqual([false, false]);
});
