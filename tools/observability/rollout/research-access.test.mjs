import test from "node:test";
import assert from "node:assert/strict";
import {
  inspectResearchAccess,
  inspectResearchPair,
  verifyResearchAccess,
} from "./research-access.mjs";
const now = Date.UTC(2026, 11, 23);
function fixture() {
  const input = {
    account: "a".repeat(32),
    stage: "staging",
    audience: "b".repeat(64),
    applicationId: crypto.randomUUID(),
    serviceTokenId: crypto.randomUUID(),
    research: {
      audience: "c".repeat(64),
      clientId: "isolated.access",
      enabled: false,
    },
  };
  const domain = "admin-staging.tipitakapalireader.org/api/research/*";
  const app = {
    id: input.applicationId,
    type: "self_hosted",
    aud: input.research.audience,
    domain,
    self_hosted_domains: [domain],
    destinations: [{ type: "public", uri: domain }],
    policies: [
      {
        decision: "non_identity",
        include: [{ service_token: { token_id: input.serviceTokenId } }],
        exclude: [],
        require: [],
      },
    ],
  };
  const token = {
    enabled: true,
    id: input.serviceTokenId,
    client_id: input.research.clientId,
    expires_at: new Date(now + 60000).toISOString(),
    client_secret: "never-print",
  };
  return { input, app, token };
}
test("read-only research preflight pins account, isolated route, audience and single service identity", () => {
  const { input, app, token } = fixture();
  const calls = [];
  const read = (...cmd) => {
    calls.push(cmd);
    if (cmd[0] === "auth")
      return { authenticated: true, accounts: [{ id: input.account }] };
    assert.deepEqual(cmd.slice(0, 2), ["zero-trust", "access"]);
    assert.equal(cmd[3], "get");
    return cmd[2] === "applications" ? app : token;
  };
  const report = inspectResearchAccess(input, read, () => now);
  assert.equal(calls.length, 3);
  assert.equal(report.requestedEnabled, false);
  assert.equal(report.serviceOnly, true);
  for (const value of [
    input.account,
    app.id,
    app.aud,
    token.client_id,
    token.client_secret,
    token.id,
  ])
    assert.ok(!JSON.stringify(report).includes(value));
  assert.throws(
    () => inspectResearchAccess({ ...input, account: "f".repeat(32) }, read),
    /wrong account/,
  );
  assert.equal(calls.length, 4);
  assert.throws(
    () =>
      inspectResearchAccess(input, () => {
        throw Error(token.client_secret);
      }),
    /metadata unavailable/,
  );
});
test("research preflight rejects broad, shared, expired and incomplete grants", () => {
  const { input, app, token } = fixture();
  const verify = (a = app, t = token, i = input) =>
    verifyResearchAccess(i, a, t, now);
  for (const patch of [
    { stage: "production" },
    { stage: "invalid" },
    { audience: app.aud },
    { applicationId: crypto.randomUUID() },
    { serviceTokenId: crypto.randomUUID() },
  ])
    assert.throws(() => verify(app, token, { ...input, ...patch }));
  for (const patch of [
    { domain: "admin-staging.tipitakapalireader.org/*" },
    { destinations: [...app.destinations, ...app.destinations] },
    { self_hosted_domains: [] },
    { aud: input.audience },
    { policies: [] },
    { policies: [...app.policies, ...app.policies] },
    {
      destinations: [
        {
          ...app.destinations[0],
          overrides: [{ behavior: "public", path_pattern: "*" }],
        },
      ],
    },
    { options_preflight_bypass: true },
  ])
    assert.throws(() => verify({ ...app, ...patch }));
  for (const patch of [
    { decision: "allow" },
    { decision: "bypass" },
    { include: [{ everyone: {} }] },
    { include: [...app.policies[0].include, { any_valid_service_token: {} }] },
    { include: [{ service_token: { token_id: crypto.randomUUID() } }] },
  ])
    assert.throws(() =>
      verify({ ...app, policies: [{ ...app.policies[0], ...patch }] }),
    );
  for (const patch of [
    { enabled: false },
    { enabled: undefined },
    { leak_reported_at: now },
    { expires_at: null },
    { expires_at: new Date(now).toISOString() },
    { revoked_at: now },
    { client_id: "other.access" },
    { id: crypto.randomUUID() },
  ])
    assert.throws(() => verify(app, { ...token, ...patch }));
});
test("paired access review rejects shared identities and audiences before metadata reads", () => {
  const stage = fixture(),
    prod = fixture();
  const a = stage.input,
    b = prod.input;
  b.stage = "production";
  b.audience = "d".repeat(64);
  b.research.audience = prod.app.aud = "e".repeat(64);
  b.research.clientId = prod.token.client_id = "live.access";
  prod.app.domain =
    prod.app.self_hosted_domains[0] =
    prod.app.destinations[0].uri =
      "admin.tipitakapalireader.org/api/research/*";
  let reads = 0;
  const read = (...args) => {
    reads++;
    if (args[0] === "auth")
      return { authenticated: true, accounts: [{ id: b.account }] };
    return [stage.app, stage.token, prod.app, prod.token].find(
      (item) => item.id === args.at(-1),
    );
  };
  for (const changed of [
    { ...b, applicationId: a.applicationId },
    { ...b, serviceTokenId: a.serviceTokenId },
    { ...b, audience: a.research.audience },
    { ...b, research: { ...b.research, clientId: a.research.clientId } },
    { ...b, research: { ...b.research, audience: a.audience } },
  ])
    assert.throws(
      () => inspectResearchPair(a, changed, read, () => now),
      /isolated/,
    );
  assert.equal(reads, 0);
  assert.equal(inspectResearchPair(a, b, read, () => now).length, 2);
  assert.equal(reads, 6);
  let calls = 0;
  assert.throws(
    () =>
      inspectResearchPair(a, b, read, () =>
        ++calls === 3 ? now + 60000 : now,
      ),
    /expired during inspection/,
  );
});
