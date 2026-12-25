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
  let requested = 0;
  await page.route("**/api/candidate", (route) => {
    const body = route.request().postDataJSON();
    if (body.confirm) {
      requested++;
      return route.fulfill({ json: { state: "waiting" } });
    }
    return route.fulfill({ json: { estimate: 234, confirm: "hash" } });
  });
  await page.getByText("Regenerate a group or adjust pronunciation").click();
  await page.getByLabel("Written word").fill("Bhikkhu");
  await page.getByLabel("Spoken spelling").fill("Bhik-khu");
  page.once("dialog", (d) => d.dismiss());
  await page.getByText("Estimate paid take").click();
  await expect(page.getByText("Estimate paid take")).toBeEnabled();
  expect(requested).toBe(0);
  page.once("dialog", (d) => d.accept());
  await page.getByText("Estimate paid take").click();
  await expect(page.getByText(/Request accepted/)).toBeVisible();
  expect(requested).toBe(1);
});
test("sample denominators and unknown billing stay distinct", async ({
  page,
}) => {
  await page.route("**/api/status", (route) =>
    route.fulfill({
      json: {
        config: { enabled: 1, capacity: 1 },
        plans: 1,
        documents: {},
        counts: [],
        attempts: [],
        legacy: [],
        usage: { submitted: 120, reported: null, attempts: 1, measured: 0 },
        pressure: { stressed: true, speed: 2 },
        playback: {
          played: 60000,
          reused: 15000,
          starts: 2,
          latency: 4000,
          transitions: 10,
          stalls: 1,
          stalled: 340,
          fallback: 1,
        },
      },
    }),
  );
  await page.goto("/");
  await expect(page.getByText("25.0%")).toBeVisible();
  await expect(page.getByText("10.0%")).toBeVisible();
  await expect(page.getByText(/No reported cost/)).toBeVisible();
  await expect(page.getByRole("alert", {name: "Generation queue pressure"})).toContainText("Queue under pressure");
});
