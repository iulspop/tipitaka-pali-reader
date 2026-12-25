import { analytics } from "../../observability/queries/basin.mjs";
import { test, expect } from "@playwright/test";
import { storageSchedule } from "../../observability/queries/storage.mjs";

for (const width of [375, 1280]) {
  test(
    "owner can review storage deadlines without SQL at " + width + "px",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      let reads = 0;
      await page.route("**/api/**", async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (path.endsWith("/schema"))
          return route.fulfill({ json: { explore: true, audit: true } });
        if (path.endsWith("/audit"))
          return route.fulfill({ json: { rows: [] } });
        if (path.endsWith("/health")) {
          const result = await analytics(
            new Request(req.url()),
            {
              STAGE: "production",
              STATE: { get: async () => null },
              PROJECTED_CENTS: "450",
              QUERY: "0",
            },
            "owner",
            Date.UTC(2027, 11, 24),
          );
          return route.fulfill({ json: await result.json() });
        }
        if (path.endsWith("/storage")) {
          reads++;
          expect(req.method()).toBe("POST");
          expect(req.postDataJSON()).toEqual({});
          if (reads > 3) return route.fulfill({ status: 503 });
          return route.fulfill({
            json: await storageSchedule(
              {
                STATE: { get: async () => null },
                ...(reads === 2
                  ? {
                      RETIREMENT_REVIEW: {
                        fetch: async (req: Request) =>
                          Response.json({
                            stage: "production",
                            table: new URL(req.url).pathname.split("/").pop(),
                            review: "interrupted",
                          }),
                      },
                    }
                  : {}),
                STAGE: "production",
                CATALOG_LAYOUT: "weekly",
                COLLECT_FROM: String(Date.UTC(2026, 11, 23)),
                STREAM_UNTIL: String(Date.UTC(2027, 1, 1)),
              },
              reads === 3 ? Date.UTC(2027, 11, 19, 2)
                : reads === 2 ? Date.UTC(2027, 11, 20, 23, 50) : Date.UTC(2027, 11, 24),
            ),
          });
        }
        return route.fulfill({ status: 503, json: {} });
      });
      await page.goto("/");
      await page
        .getByRole("button", { name: "Admin", exact: true })
        .press("Enter");
      const check = page.getByRole("button", {
        name: "Check storage deadlines",
      });
      await expect(check).toBeVisible();
      expect(reads).toBe(0);
      await check.press("Enter");
      const table = page.getByRole("table", {
        name: "Weekly storage deadlines",
      });
      await expect(table).toContainText("2027-12-21");
      await expect(table).toContainText("46.5 h after scheduled start");
      await expect(table).toContainText("2028-01-25");
      await expect(table).toContainText("Overdue · unverified");
      await expect(table).toContainText("Review service disconnected");
      await expect(table).toContainText("2027-12-19");
      await expect(page.getByText(/Allow at least 19 minutes/)).toHaveCount(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page
        .getByRole("button", { name: "Refresh storage deadlines" })
        .press("Enter");
      await expect(table).toContainText("File cleanup interrupted");
      await expect(table).toContainText("10 min left");
      await expect(page.getByText(/Allow at least 19 minutes/)).toBeVisible();
      await expect(table).not.toContainText("Queue unconfirmed");
      await page
        .getByRole("button", { name: "Refresh storage deadlines" })
        .press("Enter");
      await expect(table).toContainText("46 h left");
      await page
        .getByRole("button", { name: "Refresh storage deadlines" })
        .press("Enter");
      await expect(table).toHaveCount(0);
      await expect(
        page.getByText(/Storage schedule unavailable/),
      ).toBeVisible();
    },
  );
}
