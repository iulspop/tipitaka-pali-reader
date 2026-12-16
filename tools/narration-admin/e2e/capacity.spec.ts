import { test, expect } from "@playwright/test";
test("planning changes neither paid limits nor playback settings", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.url());
  });
  await page.route("**/api/status", (r) =>
    r.fulfill({
      json: {
        config: {
          capacity: 1,
          effective: 1,
          enabled: 1,
          accountCeiling: 5,
          budget: null,
        },
        plans: 1,
        documents: {},
        counts: [],
        legacy: [],
        attempts: Array.from({ length: 3 }, (_, i) => ({
          state: "done",
          job: "takes/" + i,
          started: 100,
          ended: 64900,
          actual: 1320,
          chars: 3000,
          duration: 120,
        })),
      },
    }),
  );
  await page.goto("/");
  await page.getByText("Estimate daily listening capacity").click();
  const table = page.getByRole("table", { name: "Daily listening estimates" });
  await expect(table).toContainText("10,560,000");
  await page.getByLabel("New batches per uncached listener").fill("2");
  await expect(table).toContainText("21,120,000");
  await expect(page.getByLabel("Provider slots")).toHaveValue("1");
  await page.setViewportSize({ width: 375, height: 780 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(writes).toEqual([]);
});
