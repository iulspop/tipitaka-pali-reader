import test from "node:test";
import assert from "node:assert/strict";
import { inspectReadScope, verifyReadScope } from "./read-scope.mjs";

const account = "a".repeat(32),
  id = "b".repeat(32),
  start = Date.UTC(2026, 11, 21);
const expires = "2027-02-02T00:00:00Z",
  input = { account, start, through: "2027-02-01", expiresOn: expires };
const record = { id, expires };
const key = (date) =>
  "com.cloudflare.edge.r2.bucket." +
  account +
  "_default_tpr-telemetry-production-" +
  date;
function token() {
  return {
    id,
    status: "active",
    expires_on: expires,
    policies: [
      {
        effect: "allow",
        permission_groups: [{ id: "6a018a9f2fc74eb6b293b0c548f38b39" }],
        resources: Object.fromEntries(
          [
            "20261221",
            "20261228",
            "20270104",
            "20270111",
            "20270118",
            "20270125",
          ].map((date) => [key(date), "*"]),
        ),
      },
      {
        effect: "allow",
        permission_groups: [
          { id: "45db74139a62490b9b60eb7c4f34994b" },
          { id: "f45430d92e2b4a6cb9f94f2594c141b8" },
        ],
        resources: { ["com.cloudflare.api.account." + account]: "*" },
      },
    ],
  };
}
test("exact read grants include separate Sunday destinations only after cutover", () => {
  const t = token(),
    split = { ...input, sundayFrom: "2027-01-31" };
  assert.equal(verifyReadScope(input, record, t, start).bucketItemRead, 6);
  assert.throws(() => verifyReadScope(split, record, t, start));
  t.policies[0].resources[key("20270131-sun")] = "*";
  const result = verifyReadScope(split, record, t, start);
  assert.equal(result.bucketItemRead, 7);
  assert.equal(result.installedTokenIdentity, "unverified");
  assert.throws(() => verifyReadScope(input, record, t, start));
});
test("reject stale, ambiguous, broader or narrower grants", () => {
  for (const change of [
    (t) => (t.id = account),
    (t) => (t.status = "disabled"),
    (t) => (t.not_before = "2027-01-02"),
    (t) => (t.expires_on = "2027-02-03"),
    (t) => t.policies.push(t.policies[0]),
    (t) => (t.policies[0].effect = "deny"),
    (t) => delete t.policies[0].resources[key("20261221")],
    (t) => (t.policies[0].resources["*"] = "*"),
    (t) => t.policies[1].permission_groups.push({ id: "write" }),
    (t) => (t.policies[1].resources = { "*": "*" }),
  ]) {
    const t = token();
    change(t);
    assert.throws(() => verifyReadScope(input, record, t, start));
  }
  assert.throws(() =>
    verifyReadScope(input, record, token(), Date.parse(expires)),
  );
});
test("refuse other accounts before metadata lookup and redact command failures", () => {
  for (const wrong of [true, false]) {
    let calls = 0;
    assert.throws(
      () =>
        inspectReadScope(input, record, "scope", (...args) => {
          calls++;
          assert.deepEqual(args.slice(-2), ["--profile", "scope"]);
          if (calls === 1)
            return {
              authenticated: true,
              accounts: [{ id: wrong ? id : account }],
            };
          throw Error("secret metadata");
        }),
      (e) =>
        e.message ===
        "Dashboard credential metadata unavailable for this account",
    );
    assert.equal(calls, wrong ? 1 : 2);
  }
});
