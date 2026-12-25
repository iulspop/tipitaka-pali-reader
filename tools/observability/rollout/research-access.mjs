// Read only Access metadata. Never request, return or save a client secret.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { pathToFileURL } from "node:url";
import { researchBindings, researchHost } from "../contracts/research.mjs";
import { readCommand } from "./inventory.mjs";

const uuid = (id) =>
  typeof id === "string" &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
function scope(input) {
  const { account, stage, applicationId, serviceTokenId, audience, research } =
    input;
  if (
    typeof account !== "string" ||
    !/^[a-f0-9]{32}$/.test(account) ||
    !uuid(applicationId) ||
    !uuid(serviceTokenId)
  )
    throw Error("Invalid Access resource identity");
  const path = researchHost(stage) + "/api/research/*";
  const bindings = researchBindings(research, audience);
  return { path, bindings };
}
export function verifyResearchAccess(input, app, token, now = Date.now()) {
  const { path, bindings } = scope(input);
  const policies = app?.policies;
  const destinations = app?.destinations;
  if (
    app?.id !== input.applicationId ||
    app.type !== "self_hosted" ||
    app.aud !== bindings.AGENT_AUD ||
    app.domain !== path ||
    (app.self_hosted_domains !== undefined &&
      !same(app.self_hosted_domains, [path])) ||
    (destinations !== undefined &&
      (!Array.isArray(destinations) ||
        destinations.length !== 1 ||
        destinations[0]?.type !== "public" ||
        destinations[0].uri !== path ||
        !same(destinations[0].overrides ?? [], []))) ||
    app.options_preflight_bypass === true ||
    app.read_service_tokens_from_header ||
    !Array.isArray(policies) ||
    policies.length !== 1
  )
    throw Error("Unexpected research application scope");
  const policy = policies[0];
  if (
    policy?.decision !== "non_identity" ||
    !same(policy.include, [
      { service_token: { token_id: input.serviceTokenId } },
    ]) ||
    !same(policy.exclude ?? [], []) ||
    !same(policy.require ?? [], [])
  )
    throw Error("Expected one dedicated service policy");
  const expires = Date.parse(token?.expires_at);
  if (
    !Number.isSafeInteger(now) ||
    token?.id !== input.serviceTokenId ||
    token.client_id !== bindings.AGENT_CLIENT_ID ||
    !Number.isSafeInteger(expires) ||
    expires <= now ||
    (token.duration !== undefined && typeof token.duration !== "string") ||
    token.enabled !== true ||
    token.leak_reported_at != null ||
    token.revoked_at != null ||
    (token.status !== undefined && token.status !== "active")
  )
    throw Error("Missing, expired or mismatched research identity");
  return {
    stage: input.stage,
    path,
    expires: new Date(expires).toISOString(),
    serviceOnly: true,
    requestedEnabled: input.research.enabled,
  };
}
export function inspectResearchAccess(
  input,
  read = readCommand,
  clock = Date.now,
) {
  scope(input);
  let app, token;
  try {
    const who = read("auth", "whoami", "--json");
    if (
      who.authenticated !== true ||
      who.accounts?.length !== 1 ||
      who.accounts[0].id !== input.account
    )
      throw Error();
    app = read(
      "zero-trust",
      "access",
      "applications",
      "get",
      input.applicationId,
    );
    token = read(
      "zero-trust",
      "access",
      "service-tokens",
      "get",
      input.serviceTokenId,
    );
  } catch {
    throw Error("Research Access metadata unavailable or wrong account");
  }
  return verifyResearchAccess(input, app, token, clock());
}
export function inspectResearchPair(
  staging,
  production,
  read = readCommand,
  clock = Date.now,
) {
  scope(staging);
  scope(production);
  if (
    staging.stage !== "staging" ||
    production.stage !== "production" ||
    staging.account !== production.account ||
    staging.applicationId === production.applicationId ||
    staging.serviceTokenId === production.serviceTokenId ||
    staging.research.clientId === production.research.clientId ||
    new Set([
      staging.audience,
      production.audience,
      staging.research.audience,
      production.research.audience,
    ]).size !== 4
  )
    throw Error("Research environments must be isolated");
  const reports = [staging, production].map((input) =>
    inspectResearchAccess(input, read, clock),
  );
  const checked = clock();
  if (
    !Number.isSafeInteger(checked) ||
    reports.some((report) => Date.parse(report.expires) <= checked)
  )
    throw Error("Research identity expired during inspection");
  return reports;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const input = JSON.parse(readFileSync(process.argv[2], "utf8"));
    if (process.argv.length > 4) throw Error("Unexpected arguments");
    const report = process.argv[3]
      ? inspectResearchPair(
          input,
          JSON.parse(readFileSync(process.argv[3], "utf8")),
        )
      : inspectResearchAccess(input);
    console.log(JSON.stringify(report, null, 2));
  } catch {
    console.error(
      "Research Access check failed. Check account, policy, route, audience and service identity.",
    );
    process.exitCode = 1;
  }
}
