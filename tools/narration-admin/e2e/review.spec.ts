import { test, expect } from "@playwright/test";
test("review an alternative and record a private note without publishing", async ({
  page,
}) => {
  const id = "1".repeat(64);
  await page.route("**/api/status", (route) =>
    route.fulfill({
      json: {
        config: { enabled: 1, capacity: 1 },
        plans: 1,
        documents: { [id]: "2".repeat(64) },
        counts: [],
        attempts: [],
        legacy: [],
      },
    }),
  );
  const notes: unknown[] = [];
  await page.route("**/api/review", (route) => {
    const body = route.request().postDataJSON();
    switch (body.action) {
      case "open":
        return route.fulfill({
          json: {
            document: "SN 1.1",
            entries: [
              [
                { asset: "a", seconds: 2 },
                { asset: "b", seconds: 2 },
              ],
            ],
          },
        });
      case "listen":
        return route.fulfill({ body: Buffer.alloc(96004) });
      case "report":
        notes.push(body);
        return route.fulfill({ json: { ok: true } });
      case "notes":
        return route.fulfill({ json: notes });
      default:
        throw Error("Unexpected publish");
    }
  });
  await page.goto("/");
  await page.getByLabel("Edition").selectOption(id);
  await page.getByRole("button", { name: /Alternative 1/ }).click();
  await expect(page.getByText("Approve and publish")).toBeEnabled();
  await page.getByLabel("Quality note").fill("Check the vowel");
  await page.getByText("Save at playhead").click();
  await expect(page.getByText("Check the vowel")).toBeVisible();
  expect(notes).toHaveLength(1);
});
