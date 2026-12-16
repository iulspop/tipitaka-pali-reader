import { expect, test } from "vitest";
import { guard } from "./auth";
const secret = "a".repeat(42);
const authorization = "Basic " + btoa("admin:" + secret);
const url = "https://studio.test/api/status";
test("fail closed without a password and reject invalid credentials", () => {
  expect(guard(new Request(url))?.status).toBe(503);
  expect(guard(new Request(url), secret)?.status).toBe(401);
  expect(
    guard(
      new Request(url, {
        headers: { authorization: authorization.slice(0, -1) + "x" },
      }),
      secret,
    )?.status,
  ).toBe(401);
  expect(
    guard(new Request(url, { headers: { authorization } }), secret),
  ).toBeUndefined();
});
test("only accept same origin JSON writes", () => {
  const request = (origin: string, type = "application/json") =>
    new Request(url, {
      method: "POST",
      headers: { origin, authorization, "content-type": type },
    });
  expect(guard(request("https://other.test"), secret)?.status).toBe(403);
  expect(
    guard(request("https://studio.test", "text/plain"), secret)?.status,
  ).toBe(403);
  expect(guard(request("https://studio.test"), secret)).toBeUndefined();
});
