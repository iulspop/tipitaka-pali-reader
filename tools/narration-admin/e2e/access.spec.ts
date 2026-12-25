import { test, expect } from "@playwright/test";

for (const status of [403, 404, 503, 200]) {
  test(
    "saved link stays private during a failed role lookup " + status,
    async ({ page }) => {
      const requests: string[] = [];
      let restored = false;
      await page.route("**/api/**", async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        requests.push(path);
        if (path === "/api/analytics/schema") {
          if (restored) return route.fulfill({ json: { explore: true } });
          return route.fulfill({ status, json: { narration: "false" } });
        }
        return route.fulfill({ status: 403 });
      });
      const hash =
        "#experience?version=1&journey=search.execute&window=1h&release=test-release&definition=search_execute_v1&until=1797897600000";
      await page.goto("/" + hash);
      await expect(page.getByRole("alert")).toContainText(
        "verify your dashboard access",
      );
      expect(requests).toEqual(
        status === 403 || status === 404
          ? ["/api/analytics/schema", "/api/narration-access"]
          : ["/api/analytics/schema"],
      );
      await expect(page.getByRole("navigation")).toHaveCount(0);
      restored = true;
      const query = page.waitForRequest("**/api/analytics/query");
      await page.getByRole("button", { name: "Try again" }).press("Enter");
      expect((await query).postDataJSON()).toMatchObject({
        journey: "search.execute",
        window: "1h",
        release: "test-release",
        definition: "search_execute_v1",
        until: 1797897600000,
      });
      expect(new URL(page.url()).hash).toBe(hash);
      expect(requests).not.toContain("/api/status");
    },
  );
}
