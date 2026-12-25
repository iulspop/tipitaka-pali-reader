import test from "node:test";
import assert from "node:assert/strict";
import { readIdentity } from "./read-identity.mjs";
const env = {
  ACCOUNT: "a".repeat(32),
  SQL_TOKEN_ID: "b".repeat(32),
  SQL_TOKEN: "private-secret",
  SQL_TOKEN_EXPIRES: "1800000000000",
};
const expiry = Number(env.SQL_TOKEN_EXPIRES);
const active = {
  id: env.SQL_TOKEN_ID,
  status: "active",
  expires_on: new Date(expiry).toISOString(),
};
test("SQL credential verification checks the pinned identity, account and validity without returning private values", async (t) => {
  let response;
  const read = () => readIdentity(env, () => expiry - 100);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(
      url,
      "https://api.cloudflare.com/client/v4/accounts/" +
        env.ACCOUNT +
        "/tokens/verify",
    );
    assert.equal(options.headers.Authorization, "Bearer " + env.SQL_TOKEN);
    assert.equal(options.redirect, "manual");
    return response();
  });
  response = () =>
    Response.json({
      success: true,
      result: { ...active, secret: env.SQL_TOKEN },
    });
  assert.deepEqual(await read(), {
    status: "matched",
    checked: expiry - 100,
    expiry,
  });
  for (const patch of [
    { id: env.ACCOUNT },
    { status: "disabled" },
    { expires_on: null },
    { not_before: active.expires_on },
  ]) {
    response = () =>
      Response.json({ success: true, result: { ...active, ...patch } });
    assert.deepEqual(await read(), { status: "mismatch" });
  }
  for (const fail of [
    () => Response.redirect("https://invalid.test/"),
    () => Response.json({ success: false, result: active }),
    () => {
      throw Error(env.SQL_TOKEN);
    },
  ]) {
    response = fail;
    assert.deepEqual(await read(), { status: "unavailable" });
  }
  const calls = fetch.mock.calls.length;
  assert.deepEqual(await readIdentity(env, () => expiry), {
    status: "expired",
  });
  assert.deepEqual(await readIdentity({ ...env, SQL_TOKEN_ID: undefined }), {
    status: "unconfigured",
  });
  assert.equal(fetch.mock.calls.length, calls);
});
