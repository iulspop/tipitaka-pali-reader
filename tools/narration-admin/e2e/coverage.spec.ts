import { test, expect } from "@playwright/test";
test("combines pages, locates partial recordings and updates only changed editions", async ({
  page,
}) => {
  const ids = Array.from({ length: 26 }, (_, i) =>
    i.toString(16).padStart(64, "0"),
  );
  const documents = Object.fromEntries(ids.map((id) => [id, "a".repeat(64)]));
  const pages: string[][] = [];
  const partial = ids[25];
  await page.route("**/api/status", (r) =>
    r.fulfill({
      json: {
        config: { capacity: 1, enabled: 0 },
        plans: 26,
        documents,
        counts: [],
        attempts: [],
        legacy: [],
      },
    }),
  );
  await page.route("**/api/coverage?*", (r) => {
    const keys = new URL(r.request().url()).searchParams.get("ids")!.split(",");
    pages.push(keys);
    return r.fulfill({
      json: {
        rows: keys.map((edition) => ({
          edition,
          revision: documents[edition],
          label:
            edition === partial
              ? "DHP 1 · Paṇḍita"
              : "Test " + ids.indexOf(edition),
          document: "DHP",
          available: edition === partial ? 3 : 4,
          total: 4,
          firstGap: edition === partial ? 2 : null,
          prefixSeconds: edition === partial ? 20 : 80,
          seconds: edition === partial ? 60 : 80,
          runs:
            edition === partial
              ? [
                  { first: 1, last: 1, seconds: 20 },
                  { first: 3, last: 4, seconds: 40 },
                ]
              : [{ first: 1, last: 4, seconds: 80 }],
        })),
      },
    });
  });
  await page.route("**/api/review", (r) => {
    expect(r.request().postDataJSON()).toMatchObject({
      action: "open",
      edition: partial,
    });
    const take = { asset: "a", seconds: 20 };
    return r.fulfill({
      json: { document: "DHP", entries: [[take], [], [take], [take]] },
    });
  });
  await page.goto("/");
  await page.getByText("Check coverage").click();
  await expect(page.getByText(/25 of 26 editions complete/)).toBeVisible();
  expect(pages).toEqual([ids.slice(0, 20), ids.slice(20)]);
  await page.getByLabel("Recording coverage").selectOption("partial");
  await expect(page.getByText("1 shown")).toBeVisible();
  await page.getByLabel("Search recordings").fill("pandita");
  await page.getByText("Recorded stretches (2)").click();
  await expect(page.getByText("Group 2 · Missing")).toBeVisible();
  await page.getByRole("button", { name: "Groups 3–4 · 0:40" }).click();
  await expect(
    page.getByRole("combobox", { name: "Group", exact: true }),
  ).toHaveValue("2");
  documents[partial] = "b".repeat(64);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText(/Checked 25 of 26/)).toBeVisible();
  await expect(page.getByText("No matching recordings.")).toBeVisible();
  await page.getByRole("button", { name: "Refresh coverage" }).click();
  await expect(page.getByText(/25 of 26 editions complete/)).toBeVisible();
  expect(pages.at(-1)).toEqual([partial]);
  await page.getByRole("button", { name: "Refresh coverage" }).click();
  await expect(
    page.getByRole("button", { name: "Refresh coverage" }),
  ).toBeEnabled();
  expect(pages.length).toBe(3);
});

test("large libraries retain earlier totals and recover from a changed selection", async ({
  page,
}) => {
  const ids = Array.from({ length: 105 }, (_, i) =>
    i.toString(16).padStart(64, "0"),
  );
  const documents = Object.fromEntries(ids.map((id) => [id, "a".repeat(64)]));
  const calls: number[] = [];
  await page.route("**/api/status", (r) =>
    r.fulfill({
      json: {
        config: { capacity: 1, enabled: 0 },
        plans: 105,
        documents,
        counts: [],
        attempts: [],
        legacy: [],
      },
    }),
  );
  await page.route("**/api/coverage?*", (r) => {
    const keys = new URL(r.request().url()).searchParams.get("ids")!.split(",");
    calls.push(keys.length);
    if (calls.length === 6) return r.fulfill({ status: 409 });
    return r.fulfill({
      json: {
        rows: keys.map((edition) => ({
          edition,
          revision: documents[edition],
          label: "Test " + ids.indexOf(edition),
          document: "DHP",
          available: 1,
          total: 1,
          firstGap: null,
          prefixSeconds: 60,
          seconds: 60,
          runs: [{ first: 1, last: 1, seconds: 60 }],
        })),
      },
    });
  });
  await page.goto("/");
  await page.getByText("Check coverage").click();
  await expect(page.getByText(/Checked 100 of 105/)).toBeVisible();
  await page.getByText("Load next 5").click();
  await expect(page.getByText(/The library changed/)).toBeVisible();
  await expect(page.getByText(/100 of 100 editions complete/)).toBeVisible();
  await page.getByRole("button", { name: "Refresh coverage" }).click();
  await expect(page.getByText(/105 of 105 editions complete/)).toBeVisible();
  expect(calls).toEqual([20, 20, 20, 20, 20, 5, 5]);
});
