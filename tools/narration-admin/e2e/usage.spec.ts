import { test, expect } from "@playwright/test";

test("keeps UTC admission separate from rolling usage and estimated credits", async ({
  page,
}) => {
  const config = { capacity: 1, enabled: 1, budget: null as number | null };
  const usage = {
    submitted: 2500,
    reported: 180,
    measured: 4,
    attempts: 10,
    seconds: 80,
    unpriced: 500,
    pendingChars: 110,
    estimatedExtra: 225 as number | null,
    samples: 3,
    reservedToday: 1110,
  };
  await page.route("**/api/status", (route) =>
    route.fulfill({
      json: {
        config,
        usage,
        plans: 0,
        documents: {},
        counts: [],
        attempts: ["cached", "not_submitted", "done"].map((state, i) => ({
          state,
          started: 1000,
          ended: 2000,
          job: "takes/" + i,
          chars: 1200,
        })),
        legacy: [],
      },
    }),
  );
  await page.goto("/");
  await expect(
    page.getByText(/1,110 characters reserved since midnight UTC/),
  ).toContainText("Unlimited daily characters");
  for (const label of [
    "Available from cache",
    "Stopped before submission",
    "done",
  ]) {
    const cells = page
      .getByRole("row")
      .filter({ hasText: label })
      .getByRole("cell");
    await expect(cells.nth(2)).toHaveText(label === "done" ? "1,200" : "0");
  }
  const cost = page.getByText(/180 reported credits/);
  await expect(cost).toContainText("Estimated additional cost of 225 credits");
  await expect(cost).toContainText("110 characters in progress");
  config.budget = 2000;
  usage.estimatedExtra = null;
  usage.samples = 2;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText(/890 remaining today/)).toBeVisible();
  await expect(cost).toContainText("An estimate needs three");
  config.budget = 1000;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText("Daily limit reached", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Daily character limit reached" }),
  ).toContainText("0 remaining today");
  usage.reservedToday = 0;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText("Generation enabled", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/1,000 remaining today/)).toBeVisible();
});
