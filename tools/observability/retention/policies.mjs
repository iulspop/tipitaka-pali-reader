// Offline plan and read-back check. Never performs a PUT or touches the catalog.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const policies = {
  REPORTS: { "activity/": 30 },
  AUDIT: { "audit/": 30 },
  STATE: {
    "cache/summary/": 1,
    "retention/activity-v1": 2,
    "daily/v1/": 365,
    "agents/daily/v1/": 30,
    "agent/": 7,
    "ingest/": 7,
    "geography/": 2,
    "associations/v1/": 5,
    "growth/v1/day/": 32,
    "growth/v1/snapshot": 35,
    "refused/": 7,
    "sql/": 40,
    "probe-attempts": 8,
    health: 8,
  },
};

export function rules(binding) {
  if (!Object.hasOwn(policies, binding)) throw Error("unknown binding");
  return Object.entries(policies[binding]).map(([prefix, days]) => ({
    id:
      "tpr-" +
      binding.toLowerCase() +
      "-" +
      prefix.replaceAll("/", "-").replace(/-$/, ""),
    enabled: true,
    conditions: { prefix },
    deleteObjectsTransition: {
      condition: { type: "Age", maxAge: days * 86400 },
    },
  }));
}

export function verify(binding, config) {
  const expected = new Map(rules(binding).map((r) => [r.conditions.prefix, r]));
  if (!Array.isArray(config?.rules)) throw Error("missing rules");
  for (const r of config.rules) {
    if (r.enabled === false || !r.deleteObjectsTransition) continue;
    const prefix = r.conditions?.prefix;
    const rule = expected.get(prefix);
    const expiry = r.deleteObjectsTransition.condition;
    if (
      !rule ||
      r.enabled !== true ||
      expiry?.type !== "Age" ||
      expiry.maxAge !== rule.deleteObjectsTransition.condition.maxAge ||
      Object.keys(r.conditions).length !== 1
    )
      throw Error("unexpected, duplicate or unsafe deletion rule");
    expected.delete(prefix);
  }
  if (expected.size)
    throw Error("missing expiration for " + [...expected.keys()].join(", "));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [, , binding, file] = process.argv;
  if (!file) console.log(JSON.stringify({ rules: rules(binding) }, null, 2));
  else {
    const data = JSON.parse(readFileSync(file, "utf8"));
    if (data.success === false) throw Error("failed read");
    verify(binding, data.result ?? data);
    console.log(binding + " expiry rules match");
  }
}

// Preserve existing non-deletion rules, including multipart cleanup.
// Reject conflicting identifiers or broader deletion scopes before writing.
export function withActivityExpiry(existing) {
  if (!Array.isArray(existing?.rules)) throw Error("missing rules");
  const [activity] = rules("REPORTS");
  const next = { rules: [...existing.rules] };
  if (!next.rules.some(rule => rule.id === activity.id ||
      (rule.enabled && rule.deleteObjectsTransition &&
       rule.conditions?.prefix === activity.conditions.prefix))) {
    next.rules.push(activity);
  }
  verify("REPORTS", next);
  return next;
}
