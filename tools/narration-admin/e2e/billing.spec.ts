import { test, expect } from "@playwright/test";

test("an old charge can be reviewed once while confirmed holds stay protected", async ({
  page,
}) => {
  const decisions: unknown[] = [];
  const held = {
    state: "uncertain",
    job: "takes/olderjob",
    token: "old-token",
    started: 1234,
    chars: 120,
    actual: 52,
    request_id: "provider-123",
    failure: "provider_429_unknown",
  };
  await page.route("**/api/status", (route) =>
    route.fulfill({
      json: {
        config: { capacity: 1, enabled: 1, budget: null },
        plans: 1,
        documents: {},
        legacy: [],
        counts: [{ state: "uncertain", n: 1 }],
        attempts: [
          {
            ...held,
            state: "done",
            job: "takes/recentjob",
            token: "new-token",
            request_id: "recent",
          },
        ],
        billing: decisions.length
          ? { open: 0, oldest: [] }
          : { open: 1, oldest: [held] },
      },
    }),
  );
  await page.route("**/api/reconcile", (route) => {
    decisions.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  const link = page.getByRole("link", { name: "Review provider charges (1)" });
  await link.click();
  const table = page.getByRole("table", { name: "Open billing reviews" });
  await expect(table).toContainText("provider-123");
  await expect(table).toContainText("52");
  page.once("dialog", (dialog) => dialog.dismiss());
  await table.getByText("Confirm unbilled").click();
  expect(decisions).toEqual([]);
  page.once("dialog", (dialog) => dialog.accept());
  await table.getByText("Confirm billed").click();
  await expect(table).toHaveCount(0);
  await expect(link).toHaveCount(0);
  expect(decisions).toEqual([
    { token: "old-token", decision: "confirmed_billed" },
  ]);
  await expect(page.getByText("recentjob")).toBeVisible();
});
