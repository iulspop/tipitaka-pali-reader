import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:8895";
export default defineConfig({
  testDir: "./e2e",
  use: {
    baseURL,
    channel: "chrome",
    httpCredentials: {
      username: "admin",
      password: "test-only-password-for-isolated-local-run",
    },
  },
  webServer: {
    command:
      "wrangler dev --config dist/server/wrangler.json --local --port 8895 --var ADMIN_PASSWORD:test-only-password-for-isolated-local-run",
    port: 8895,
  },
});
