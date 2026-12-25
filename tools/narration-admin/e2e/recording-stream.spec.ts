import { expect, test, type WebSocketRoute } from "@playwright/test";

test("recording updates follow the visible live audio panel", async ({
  page,
}) => {
  let available = 1;
  const sockets: WebSocketRoute[] = [];
  let closed = 0;
  await page.routeWebSocket("**/api/recordings/live", (ws) => {
    sockets.push(ws);
    ws.onClose(() => {
      closed++;
    });
  });
  await page.route("**/api/status", (route) => route.fulfill({ status: 503 }));
  await page.route("**/api/recordings?*", (route) =>
    route.fulfill({
      json: {
        now: Date.now(),
        next: "",
        offline: false,
        incomplete: false,
        rows: [
          {
            address: "D-i:4",
            version: "v2",
            available,
            total: 10,
            updated: Date.now(),
            phase: "recording",
            spans: [],
          },
        ],
      },
    }),
  );
  await page.goto("/");
  const feed = page.locator(".rec-feed");
  await expect(feed.getByText("Live", { exact: true })).toBeVisible();
  await expect(feed).toContainText("1 / 10");
  available = 2;
  sockets[0].send("change");
  await expect(feed).toContainText("2 / 10");
  await sockets[0].close();
  await expect.poll(() => sockets.length).toBe(2);
  available = 3;
  sockets[1].send("change");
  await expect(feed).toContainText("3 / 10");
  await page.getByRole("switch", { name: "Synthetic data" }).click();
  await expect(feed.locator(".rec-status")).toHaveCount(0);
  await expect.poll(() => closed).toBeGreaterThan(0);
  expect(sockets.length).toBe(2);
});
