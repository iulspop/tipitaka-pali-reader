// Offline resource fragments for fresh staging Workers. Do not merge with a
// production config. Worker entry points and routing are intentionally absent.
import { rules } from "../retention/policies.mjs";

export function stagingBindings(config) {
  const { STAGE, TABLE, NEXT_TABLE } = config.vars;
  const state = config.r2_buckets.find((b) => b.binding === "STATE");
  if (
    STAGE !== "staging" ||
    config.name !== "tpr-telemetry-staging" ||
    state?.bucket_name !== "tpr-telemetry-state-staging"
  )
    throw Error("isolated staging intake required");
  const reports = {
    binding: "REPORTS",
    bucket_name: "tpr-private-feedback-staging",
  };
  const audit = { binding: "AUDIT", bucket_name: "tpr-admin-audit-staging" };
  const disabled = {
    workers_dev: false,
    preview_urls: false,
    observability: config.observability,
  };
  const producer = {
    ...disabled,
    services: [{ binding: "TELEMETRY", service: config.name }],
  };
  return {
    reader: {
      ...producer,
      vars: { COLLECT: "0", SUPPORT_LINKS: "0", GEOGRAPHY: "0" },
      r2_buckets: [reports],
      ratelimits: [
        {
          name: "LIMIT",
          namespace_id: "18501",
          simple: { limit: 12, period: 60 },
        },
        {
          name: "OBS_LIMIT",
          namespace_id: "18502",
          simple: { limit: 30, period: 60 },
        },
      ],
    },
    audio: { ...producer, vars: { COLLECT: "0" } },
    admin: {
      ...disabled,
      vars: {
        STAGE,
        CATALOG_LAYOUT: "weekly",
        TABLES: [TABLE, NEXT_TABLE].join(","),
        QUERY: "0",
        MANAGE_FEEDBACK: "0",
        GEOGRAPHY: "0",
        PROBES: "0",
        DAILY: "0",
        RECEIPTS: "0",
        AGENTS: "0",
        ACCESS_ROLES: "{}",
        PROJECTED_CENTS: "450",
      },
      r2_buckets: [state, audit, reports],
      triggers: { crons: ["*/10 * * * *", "30 1 * * *"] },
    },
    retention: {
      ...disabled,
      vars: { CLEANUP: "0" },
      r2_buckets: [state, reports],
    },
    lifecycle: [state, audit, reports].map(({ binding, bucket_name }) => ({
      bucket_name,
      rules: rules(binding),
    })),
    requiredBeforeEnable: {
      admin: [
        "ACCOUNT",
        "SQL_TOKEN",
        "MAX_TABLE_BYTES",
        "ADMIN_HOST",
        "ACCESS_AUD",
        "ACCESS_ISSUER",
        "ACCESS_ROLES",
        "PROJECTED_CENTS",
        "READER_DEPLOYMENTS",
      ],
      audio: ["OBS_JOB_KEY"],
      intake: ["PROJECTED_CENTS", "READER_DEPLOYMENTS", "RELEASE"],
    },
  };
}
