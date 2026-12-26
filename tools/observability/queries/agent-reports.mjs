import { delivery, periods, slot, bucket, signals } from "./agent-delivery.mjs";
import { projected } from "../contracts/budget.mjs";
const actions = ["Indexing", "Retrieval", "Training", "Other"];
const providers = ["OpenAI", "Google", "Anthropic", "Other"];
const statuses = ["2xx", "3xx", "403", "Other 4xx", "5xx"];
const sites = ["palireader.org", "tipitakapalireader.org"];
const webmcp = ["support","registration","execution","citation","selection","fallback","assistant"].map(k => "wm-"+k);
const cases = [
  "gloss-183",
  "root-183",
  "third-gloss",
  "story-183",
  "repeat-2905",
  "repeat-2906",
  "gloss-boundary",
  "multiple-416",
  "unmarked-142",
  "sn-colon",
  "sn-dot",
  "invalid-ref",
];
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const only = (row, keys) =>
  row &&
  typeof row === "object" &&
  Object.keys(row).length === keys.length &&
  keys.every((k) => Object.hasOwn(row, k));
// Only fixed, disjoint aggregate exports. No pass-through JSON or client labels.
export function acceptable(source, list) {
  if (source === "readiness") return Array.isArray(list) && list.length === 4 &&
    new Set(list.map(r=>r?.id)).size === 4 &&
    list.every(r => only(r,["id","result"]) &&
      ["origin","module","pages","exclusion"].includes(r.id) && ["pass","fail"].includes(r.result));
  // Independent controlled probes. Missing steps must stay pending.
  if (source === "webmcp") return Array.isArray(list) &&
    list.length === webmcp.length && new Set(list.map(r=>r?.id)).size === webmcp.length &&
    list.every(r => only(r, ["id","result"]) && webmcp.includes(r.id) &&
      ["pass","fail","pending"].includes(r.result));
  return (
    Array.isArray(list) &&
    list.length <= 4096 &&
    list.every((r) => {
      if (source === "checks")
        return (
          only(r, ["id", "result", "evidence"]) &&
          cases.includes(r.id) &&
          ["pass", "fail", "pending"].includes(r.result) &&
          ["gloss", "repetition", "other", "missing"].includes(r.evidence)
        );
      if (!count(r?.n)) return false;
      if (source === "edge")
        return (
          only(r, [
            "host",
            "operator",
            "purpose",
            "trust",
            "status",
            "at",
            "n",
          ]) &&
          sites.includes(r.host) &&
          providers.includes(r.operator) &&
          actions.includes(r.purpose) &&
          ["verified", "claimed", "unknown"].includes(r.trust) &&
          statuses.includes(r.status) &&
          count(r.at) &&
          r.at % slot === 0
        );
      if (source === "referrals")
        return only(r, ["operator", "n"]) && providers.includes(r.operator);
      if (source === "security")
        return (
          only(r, ["host", "action", "n"]) &&
          sites.includes(r.host) &&
          ["block", "challenge", "other"].includes(r.action)
        );
      return false;
    })
  );
}
export async function snapshot(db, source, release, period, through, rows) {
  if (
    !acceptable(source, rows) ||
    !Object.hasOwn(periods, period) ||
    !Number.isSafeInteger(through) ||
    through % slot !== 0 ||
    through > Date.now() ||
    !/^[0-9a-f]{16}$/.test(release) ||
    !["checks", "webmcp", "readiness", "edge", "security", "referrals"].includes(source) ||
    (source === "edge" &&
      rows.some((r) => r.at < through - periods[period] || r.at >= through))
  )
    throw Error("Invalid snapshot");
  return db
    .prepare(
      "INSERT INTO agent_reports VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET through=excluded.through,payload=excluded.payload WHERE excluded.through>=agent_reports.through",
    )
    .bind(source, release, period, through, JSON.stringify(rows))
    .run();
}
export async function agentReport(env, period, now = Date.now()) {
  const release = env.AGENT_RELEASE;
  const data = {
    schema: 1,
    release,
    period,
    generated: bucket(now),
    sources: {},
  };
  if (
    !env.AGENT_DB ||
    !/^[a-f0-9]{16}$/.test(release) ||
    !Object.hasOwn(periods, period) ||
    projected(env) == null ||
    projected(env) >= 350
  )
    return data;
  const reports = await env.AGENT_DB.prepare(
    "SELECT source,through,payload FROM agent_reports WHERE release=? AND period=?",
  )
    .bind(release, period)
    .all()
    .catch(() => null);
  for (const item of reports?.results || []) {
    const { source, through, payload } = item;
    if (
      !["edge", "checks", "webmcp", "readiness", "security", "referrals"].includes(source) ||
      through > now
    )
      continue;
    try {
      const rows = JSON.parse(payload);
      if (!acceptable(source, rows)) continue;
      const stale = now - through > (["checks", "webmcp","readiness"].includes(source) ? 7200000 : 1800000);
      data.sources[source] = {
        state: stale ? "delayed" : rows.length ? "complete" : "empty",
        through,
        rows: stale && source !== "webmcp" ? [] : rows,
      };
    } catch {}
  }
  data.sources.delivery = await delivery(env, period, now).catch(() => ({
    state: "unavailable",
  }));
  if (env.AGENT_SIGNALS === "on") {
    const live = await signals(env, period, now, data.sources.delivery).catch(()=>({}));
    data.sources.edge ??= live.edge;
    data.sources.referrals ??= live.referrals;
  }
  return data;
}
