import { test, expect } from "@playwright/test";
for (const width of [390, 768, 1440])
  test("Agents experience " + width, async ({ page, baseURL }) => {
    expect(
      (await fetch(baseURL + "/api/analytics/agents?window=28d")).status,
    ).toBe(401);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 880 });
    await page.route("**/api/analytics/schema", (r) =>
      r.fulfill({ json: { explore: true, agents: true } }),
    );
    await page.route("**/api/analytics/agents?*", (r) =>
      r.fulfill({ status: 403 }),
    );
    await page.goto("/#agents");
    await expect(page.getByText("Access denied.")).toBeVisible();
    await page.getByRole("switch", { name: "Synthetic data" }).click();
    await expect(page.getByText("Automated requests")).toBeVisible();
    await page.getByLabel("Operator", { exact: true }).selectOption("Google");
    await page.getByLabel("Report period").selectOption("7d");
    await page.getByLabel("Time interval").selectOption({ index: 2 });
    for (const name of ["Activity", "Library", "Checks", "Delivery"]) {
      await page.getByRole("button", { name, exact: true }).click();
      if (name === "Checks") {
        await expect(page.getByRole("heading", { name: "WebMCP" })).toBeVisible();
        await expect(page.getByText("Independent assistant task")).toContainText("pending");
        await expect(page.getByText("One-time selection sharing")).toContainText("pass");
        await page.getByRole("button", { name: "Compare passages" }).click();
        await expect(page.getByText("Dhp-a 2918:9")).toBeVisible();
        await expect(
          page.getByRole("link", { name: /Open source/ }),
        ).toHaveAttribute("href", /p2916-4/);
      }
      if (name === "Library") {
        await page.getByLabel("Format", { exact: true }).selectOption("HTML");
        await page.locator(".agents summary").click();
        await page.getByText("Sort by requests", { exact: false }).click();
      }
      if (name === "Delivery")
        await expect(page.getByText(/14 · denied/)).toBeVisible();
      await expect(page.getByLabel("Report period")).toHaveValue("7d");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: "../../build/agent-lab/admin-" + width + name + ".png",
      });
    }
  });
