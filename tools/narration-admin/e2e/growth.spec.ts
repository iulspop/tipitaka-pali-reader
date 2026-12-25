import { test, expect, type Page } from "@playwright/test";
const alias = "aa11bb22cc33";
const sample = {
  version: 1,
  updated: Date.now(),
  through: new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10),
  dau: 6,
  wau: 10,
  mau: null,
  returning: 4,
  previousReturning: 2,
  weekly: { new: 3, retained: 6, reactivated: 1, previous: 12 },
  activation: { n: 3, activated: 2, open: 1, lookup: 1, play: 1 },
  retention: {
    d1: { status: "incomplete", missingCohortDays: 1 },
    d7: { status: "ready", n: 10, returned: 3 },
    d30: { status: "pending" },
    w2: { status: "ready", n: 10, returned: 5 },
    w3: { status: "pending" },
    w4: { status: "pending" },
  },
  sharing: {
    intent: 3,
    copy: 1,
    handoff: 1,
    cancel: 1,
    landing: 1,
    activated: 1,
  },
  engagement: {
    reading_ms: 120000,
    listening_ms: 60000,
    combined_ms: 160000,
    engaged: 7,
    at30: 8,
    at120: 3,
  },
  coverage: { days: 7, mapped: 12, sessions: 15 },
};
async function serve(
  page: Page,
  summaryOnly: boolean,
  owner: boolean,
  event = "document.open",
) {
  const calls: { url: string; body: unknown }[] = [];
  await page.route("**/api/**", (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    calls.push({ url: req.url(), body: req.postDataJSON() });
    if (path.endsWith("/schema"))
      return route.fulfill({
        json: {
          explore: true,
          summaryOnly,
          audit: owner,
          growth: true,
          browser: owner,
          targets: [],
        },
      });
    if (path.endsWith("/growth")) return route.fulfill({ json: sample });
    if (path.endsWith("/geography"))
      return route.fulfill({ json: { countries: [], suppressed: 0 } });
    if (path.endsWith("/browser") && owner)
      return route.fulfill({
        json: {
          through: sample.through,
          browsers: [
            {
              alias,
              activeDays: 2,
              sessions: 4,
              events: [
                {
                  at: sample.updated,
                  name: event,
                  outcome: "success",
                  duration_ms: 120,
                  trace_id: "c".repeat(32),
                },
              ],
            },
          ],
        },
      });
    if (path.endsWith("/audit")) return route.fulfill({ json: { rows: [] } });
    return route.fulfill({ status: 503 });
  });
  await page.goto("/");
  return calls;
}
for (const summary of [true, false])
  test(
    "browser growth works independently of SQL in " +
      (summary ? "summary" : "full") +
      " mode",
    async ({ page }) => {
      const calls = await serve(page, summary, false);
      await expect(
        page.getByText("12 of 15 sessions mapped", { exact: false }),
      ).toBeVisible();
      await expect(page.getByText(/Stale snapshot/)).toBeVisible();
      const table = page.getByRole("table", { name: "Browser retention" });
      await expect(table.getByRole("row", { name: /Day 7/ })).toContainText(
        "3 / 10 · 30.0%",
      );
      await expect(table.getByRole("row", { name: /Day 30/ })).toContainText(
        "Pending",
      );
      await expect(table.getByRole("row", { name: /Day 1 / })).toContainText(
        "Incomplete · 1 missing cohort day",
      );
      await expect(page.getByText("2 / 3 · 66.7%")).toBeVisible();
      await expect(page.getByText("Refresh growth")).toHaveCount(0);
      await page.setViewportSize({ width: 375, height: 760 });
      expect(
        await page.evaluate(() => document.body.scrollWidth),
      ).toBeLessThanOrEqual(375);
      await page.getByRole("switch").click();
      await expect(table).toContainText("9 / 45 · 20.0%");
      const clips = page.locator(".clip-growth");
      await expect(clips).toContainText("25% engaged");
      await expect(clips.getByRole("progressbar", {name: "Tapped Play"})).toHaveAttribute("value", "12");
      await expect(clips.getByRole("progressbar", {name: "Autoplay"})).toHaveAttribute("value", "0");
      await expect(clips).toContainText("Starts per tap 83.3%");
      await expect(clips).toContainText("Completions per start 30%");
      await expect(clips).toContainText("Reshare attempts 3 (12.5%)");
      await expect(table).not.toContainText("3 / 10 · 30.0%");
      await expect(page.getByText("Refresh growth")).toHaveCount(0);
      await page.getByRole("button", { name: "Admin", exact: true }).click();
      await expect(page.getByText(/Browser activity · Owner/)).toHaveCount(0);
      expect(calls.filter((c) => c.url.endsWith("/growth"))).toHaveLength(1);
      expect(calls.some((c) => c.url.includes("/browser"))).toBe(false);
    },
  );
test("browser activity reads are explicit, owner-only, and omit aliases from URLs", async ({
  page,
}) => {
  const calls = await serve(page, true, true);
  await page.getByRole("button", { name: "Admin", exact: true }).click();
  const panel = page.getByText("Browser activity · Owner only");
  await panel.press("Enter");
  expect(calls.some((c) => c.url.includes("/browser"))).toBe(false);
  await page.getByLabel("Browser alias").fill(alias);
  await page.getByRole("button", { name: "Look up activity" }).click();
  await page.getByText(/2 active days/).click();
  await expect(
    page.getByRole("table", { name: "Browser timeline" }),
  ).toContainText("120 ms");
  expect(calls.find((c) => c.url.endsWith("/browser"))?.body).toEqual({
    alias,
  });
  expect(calls.every((c) => !c.url.includes(alias))).toBeTruthy();
  expect(page.url()).not.toContain(alias);
  await expect(page.getByText("Inspect trace")).toHaveCount(0);
  await panel.press("Enter");
  await expect(page.getByText(/2 active days/)).toHaveCount(0);
});

for (const event of ["document.open", "narration.start"])
  test(`owner follows ${event} to a bounded trace with build and session context`, async ({
    page,
  }) => {
    await serve(page, false, true, event);
    const trace = "c".repeat(32);
    const release = "1234567890abcdef";
    let requestBody;
    await page.route("**/api/analytics/trace", (route) => {
      requestBody = route.request().postDataJSON();
      const base = {
        name: event,
        producer: "reader",
        trace_id: trace,
        span_id: "a".repeat(16),
        release,
      };
      return route.fulfill({
        json: {
          readerSession: "single",
          rows: [
            { ...base, phase: "start", occurred_at_ms: sample.updated - 120 },
            {
              ...base,
              phase: "finish",
              occurred_at_ms: sample.updated,
              duration_ms: 120,
              outcome: "success",
            },
            ...(event === "narration.start"
              ? [
                  {
                    ...base,
                    phase: "point",
                    name: "narration.window",
                    parent_span_id: base.span_id,
                    span_id: "b".repeat(16),
                    occurred_at_ms: sample.updated + 2000,
                    intended_ms: 2000,
                    advanced_ms: 1300,
                    stalled_ms: 700,
                    window_end: "hidden",
                  },
                  {
                    ...base,
                    phase: "point",
                    name: "narration.hidden",
                    parent_span_id: base.span_id,
                    span_id: "c".repeat(16),
                    occurred_at_ms: sample.updated + 6500,
                    duration_ms: 4500,
                  },
                ]
              : []),
          ],
        },
      });
    });
    await page.getByRole("button", { name: "Admin", exact: true }).click();
    await page.getByText("Browser activity · Owner only").press("Enter");
    await page.getByLabel("Browser alias").fill(alias);
    await page.getByRole("button", { name: "Look up activity" }).click();
    await page.getByText(/2 active days/).click();
    await page.getByRole("button", { name: "Inspect trace" }).click();
    const table = page.getByRole("table", { name: "Trace timeline" });
    await expect(table).toContainText("Build " + release);
    await expect(table).toContainText("success");
    await expect(table).not.toContainText("missing");
    if (event === "narration.start") {
      await expect(table).toContainText(
        "2000 ms intended · 1300 ms advanced · 700 ms stalled",
      );
      await expect(table).toContainText("4500 ms");
      await expect(table).toContainText(
        "Background time excluded from continuity",
      );
      await expect(table.getByText("Child of narration.start")).toHaveCount(2);
    }
    await expect(page.getByText(/One reader session/)).toBeVisible();
    expect(requestBody).toEqual({
      window: "1h",
      trace,
      until: expect.any(Number),
    });
    expect(page.url()).not.toContain(trace);
    expect(page.url()).not.toContain(alias);
  });

test("owner sees partial cost evidence expire without another scan", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.install({ time: sample.updated });
  await serve(page, true, true);
  let checks = 0;
  await page.route("**/api/analytics/health", (route) => {
    checks++;
    return route.fulfill({
      json: {
        refusedToday: { invalid: 0, limited: 0, unavailable: 0 },
        projectedCents: 220,
        reservedBytes: 0,
        budgetState: "normal",
        billing: {
          from: sample.updated - 14 * 86400000,
          to: sample.updated + 16 * 86400000,
          through: sample.updated - 7 * 86400000 + 30000,
          finalized: false,
          actualMicros: 650000,
          maintenanceMicros: 100000,
          agentMicros: 20000,
          forecastMicros: 2100000,
        },
      },
    });
  });
  await page.getByRole("button", { name: "Admin", exact: true }).click();
  const review = page.getByRole("region", { name: "Reviewed spending" });
  await expect(review).toContainText("Partial billing review");
  await expect(review).toContainText("Incremental cost $0.65");
  await expect(review).toContainText("Forecast at review $2.10");
  await expect(review).toContainText(
    "Includes $0.10 for maintenance and $0.02 for agent reads",
  );
  await expect(review).not.toContainText("under $5");
  await expect(review).not.toContainText("at least a week ago");
  await page.clock.fastForward(61000);
  await expect(review).toContainText("at least a week ago");
  expect(checks).toBe(1);
});


test("growth pending shows a quiet empty state", async ({page}) => {
  await serve(page, true, false);
  await page.route("**/api/analytics/growth", route => route.fulfill({status:204}));
  await page.reload();
  await expect(page.getByText("First daily report pending")).toBeVisible();
  await expect(page.getByText("Refresh growth")).toHaveCount(0);
});
