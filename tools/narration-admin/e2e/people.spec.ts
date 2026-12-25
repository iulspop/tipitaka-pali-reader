import { test, expect } from "@playwright/test";

test("owner invites a viewer and cancels a pending invitation on mobile", async ({
  page,
}) => {
  const members: object[] = [];
  await page.setViewportSize({ width: 375, height: 800 });
  await page.route("**/api/analytics/schema", (route) =>
    route.fulfill({
      json: { explore: true, people: true, audit: true, support: true },
    }),
  );
  await page.route("**/api/people", (route) =>
    route.fulfill({
      json: {
        owner: "owner@example.org",
        support: true,
        sending: true,
        members,
        expiresBefore: 0,
      },
    }),
  );
  await page.route("**/api/people/invite", (route) => {
    const input = route.request().postDataJSON();
    expect(input).toEqual({ role: "viewer", email: "guest@example.org" });
    members.push({ ...input, id: "invite", sent: Date.now() });
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/people/remove", (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: "invite" });
    members.pop();
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/#admin");
  await page.getByLabel("Email address").fill("guest@example.org");
  await page.getByText("Send invitation").click();
  await expect(page.getByText("guest@example.org")).toBeVisible();
  await page.getByText("Cancel invite").click();
  await page.getByText("Confirm removal").click();
  await expect(page.getByText("guest@example.org")).toHaveCount(0);
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(375);
});
