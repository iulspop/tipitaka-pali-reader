import { test, expect } from "@playwright/test";

test("live overview works without SQL and survives an unavailable playback service", async ({ page }) => {
  await page.route("**/api/analytics/schema", route => route.fulfill({
    json: { explore: true, summaryOnly: true, targets: [{name:"reader.start",ms:5000,target:0.95}] }
  }));
  await page.route("**/api/analytics/geography", route => route.fulfill({
    json: { active:1, countries: [{code:"CA", active:1}], suppressed:0 }
  }));
  await page.route("**/api/playback-summary", route => route.fulfill({status:503}));
  await page.goto("/");
  await expect(page.locator(".ranking strong")).toHaveText("1");
  await expect(page.getByText("1 country shown")).toBeVisible();
  await expect(page.getByRole("button", { name: /Canada/ })).toBeVisible();
  await expect(page.getByText("Playback reports are unavailable.")).toBeVisible();
  await expect(page.getByText("95%")).toBeVisible();
  await page.route("**/api/playback-summary", route => route.fulfill({json:{starts:9,played:120000,reused:60000}}));
  await page.getByRole("button",{name:"Refresh", exact:true}).click();
  await expect(page.locator(".usage-grid")).toContainText("50%");
  await page.getByRole("switch").click();
  await expect(page.locator(".ranking strong")).toHaveText("128");
  await page.getByRole("switch").click();
  await expect(page.locator(".ranking strong")).toHaveText("1");
});
