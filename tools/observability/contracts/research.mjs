// Only these two origins may receive Access service credentials. The staging
// origin is reserved for an isolated deployment and needs separate approval.
export function researchHost(stage) {
  if (stage === "production") return "admin.tipitakapalireader.org";
  if (stage === "staging") return "admin-staging.tipitakapalireader.org";
  throw Error("Unknown research environment");
}

export function researchBindings(research, dashboardAudience) {
  if (
    !research ||
    Object.keys(research).sort().join(",") !== "audience,clientId,enabled" ||
    typeof research.enabled !== "boolean" ||
    typeof research.audience !== "string" ||
    !/^[a-f0-9]{64}$/.test(research.audience) ||
    typeof dashboardAudience !== "string" ||
    !/^[a-f0-9]{64}$/.test(dashboardAudience) ||
    research.audience === dashboardAudience ||
    typeof research.clientId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}\.access$/.test(research.clientId)
  )
    throw Error("Invalid research service configuration");
  return {
    AGENT_AUD: research.audience,
    AGENT_CLIENT_ID: research.clientId,
    AGENTS: research.enabled ? "1" : "0",
  };
}

// Epoch milliseconds from the verified Access service-token metadata.
export function researchUnexpired(env, now = Date.now()) {
  return (
    typeof env.AGENT_EXPIRES === "string" &&
    /^\d{13}$/.test(env.AGENT_EXPIRES) &&
    Number(env.AGENT_EXPIRES) > now
  );
}
