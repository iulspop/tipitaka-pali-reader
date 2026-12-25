// One request per invocation. No scheduler, SQL, interactive session or retry.
import { pathToFileURL } from "node:url";
import { finding } from "./queries/finding.mjs";

import { researchHost } from "./contracts/research.mjs";
const questions = new Map([
  ["reader.start", "Did the reader start within five seconds?"],
  ["document.open", "Did documents open within two seconds?"],
  ["search.execute", "Did submitted searches finish within two seconds?"],
  ["narration.start", "Did narration start within fifteen seconds?"],
  ["narration.cached", "Did cached narration start within two seconds?"],
]);

export async function dailyResearch(
  { clientId, secret },
  send = fetch,
  now = Date.now(),
  expectedEnvironment = "production",
) {
  if (
    typeof clientId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}\.access$/.test(clientId) ||
    typeof secret !== "string" ||
    !secret.trim()
  )
    throw Error("Missing research service credentials");
  const endpoint =
    "https://" + researchHost(expectedEnvironment) + "/api/research/query";
  const response = await send(endpoint, {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(30000),
    headers: {
      "Content-Type": "application/json",
      "CF-Access-Client-Id": clientId,
      "CF-Access-Client-Secret": secret,
    },
    body: JSON.stringify({ window: "24h" }),
  });
  if (response.status !== 200)
    throw Error("Research unavailable (" + response.status + ")");
  const snapshot = await response.json();
  const day = 86400000;
  const {
    environment,
    from,
    to,
    indicators,
    queryId,
    suppressed,
    fresh,
    pending,
  } = snapshot;
  if (
    environment !== expectedEnvironment ||
    !["production", "staging"].includes(environment) ||
    snapshot.version !== 1 ||
    to !== Math.floor((now - 3600000) / day) * day ||
    from !== to - day ||
    typeof fresh !== "boolean" ||
    typeof queryId !== "string" ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(queryId) ||
    !Array.isArray(indicators) ||
    indicators.length > questions.size ||
    new Set(indicators.map((i) => i.name)).size !== indicators.length ||
    !Number.isSafeInteger(suppressed) ||
    suppressed < 0 ||
    !(
      pending === null ||
      (Number.isSafeInteger(pending) && (pending === 0 || pending >= 5))
    )
  )
    throw Error("Invalid daily snapshot");
  const findings = indicators.map(({ name, release }) => {
    if (
      !questions.has(name) ||
      typeof release !== "string" ||
      !/^(?:unknown|mixed|[a-f0-9]{16})$/.test(release)
    )
      throw Error("Unexpected indicator");
    return finding(snapshot, {
      name,
      question: questions.get(name),
      contraryEvidence: fresh
        ? "The daily aggregate cannot distinguish a build regression from a shift in reader traffic."
        : "Delivery checks were incomplete at capture. Missing attempts could change the result.",
      followUp: fresh
        ? "Compare with the previous complete day and check release mix in the owner dashboard."
        : "Reconcile intake counts and visible events before interpreting this window.",
    });
  });
  return {
    environment,
    queryId,
    window: [from, to],
    fresh,
    suppressed,
    pending,
    findings,
  };
}

export function researchInvocation(args, env) {
  if (args.length > 1 || (args.length && args[0] !== "--staging"))
    throw Error("Invalid research invocation");
  const stage = args.length ? "staging" : "production";
  const prefix =
    stage === "staging" ? "TPR_STAGING_RESEARCH_" : "TPR_RESEARCH_";
  return {
    stage,
    credentials: {
      clientId: env[prefix + "CLIENT_ID"],
      secret: env[prefix + "CLIENT_SECRET"],
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { stage, credentials } = researchInvocation(
      process.argv.slice(2),
      process.env,
    );
    const report = await dailyResearch(credentials, fetch, Date.now(), stage);
    console.log(JSON.stringify(report, null, 2));
  } catch {
    console.error(
      "Daily research unavailable. Check service access, the reporting window and scan allowance.",
    );
    process.exitCode = 1;
  }
}
