import type { agentFields } from "./agentFields.generated";
type DeliveryFields = {
  [
    K in "operation" | "method" | "format" | "outcome"
  ]: (typeof agentFields)[K][number];
};
export type Row = DeliveryFields & {
  at: number;
  n: number;
  operator: string;
  purpose: string;
  host: string;
  trust: string;
  status: string;
  action: string;
  id: string;
  result: string;
  evidence: string;
};
export type Source = { state: string; through?: number; rows?: Row[]; intervals?: number; scope?: string; gaps?: number; earliest?: number };
export type AgentReport = {
  schema: number;
  period: string;
  release: string;
  generated: number;
  sources: Partial<
    Record<"edge" | "security" | "delivery" | "checks" | "webmcp" | "readiness" | "referrals", Source>
  >;
};
export const operators = ["OpenAI", "Google", "Anthropic", "Other"];
export const purposes = ["Indexing", "Retrieval", "Training", "Other"];
export const colours = ["#f8c885", "#75c8be", "#8daed8", "#b3a1d8", "#ffaf92"];
export const total = (rows: Row[]) => rows.reduce((sum, row) => sum + row.n, 0);
export const fmt = (n: number) => n.toLocaleString("en");
export const stamp = (ms: number) =>
  new Date(ms).toISOString().slice(5, 16).replace("T", " ");
export function synthetic(period: string): AgentReport {
  const now = Date.UTC(2026, 11, 25, 14),
    count =
      period === "1h" ? 12 : period === "24h" ? 24 : period === "7d" ? 7 : 28;
  const step = period === "1h" ? 300000 : period === "24h" ? 3600000 : 86400000;
  const edge = Array.from({ length: count }, (_, i) =>
    operators.flatMap((operator, j) =>
      purposes.map((purpose, k) => ({
        operator,
        purpose,
        at: now - (count - i) * step,
        n: Math.round(
          (300 +
            100 * Math.sin(i * 0.55) +
            i * 4 +
            (i === count - 9 ? 320 : 0)) /
            (1 + j) /
            (1 + k) ** 1.5,
        ),
        status: j === 3 && k === 3 ? "403" : j === 3 && k === 2 ? "3xx" : "2xx",
        host: j === 3 && k === 2 ? "palireader.org" : "tipitakapalireader.org",
        trust: k === 3 ? "claimed" : "verified",
      })),
    ),
  ).flat();
  const delivery = ["denied", "body", "invalid", "body", "body"].map(
    (outcome, i) => ({
      operation: i === 1 ? "reader" : "text",
      method: "GET",
      format: ["md", "html", "json", "json", "md"][i],
      outcome,
      n: [14, 172, 4, 122, 106][i],
      at: now - (i + 1) * 300000,
    }),
  );
  const checks = [
    "gloss-183",
    "sn-colon",
    "multiple-416",
    "root-183",
    "third-gloss",
    "unmarked-142",
    "repeat-2905",
    "repeat-2906",
    "story-183",
    "gloss-boundary",
    "sn-dot",
    "invalid-ref",
  ].map((id, i) => ({
    id,
    result: i === 0 ? "fail" : i === 4 ? "pending" : "pass",
    evidence: i === 0 ? "repetition" : "other",
  }));
  const source = (rows: unknown[]) => ({
    state: "complete",
    through: now,
    rows: rows as Row[],
  });
  return {
    schema: 1,
    period,
    generated: now,
    release: "sample-01",
    sources: {
      edge: source(edge),
      checks: source(checks),
      webmcp: source(Object.keys(webmcpChecks).map(id => ({
        id, result: id === "wm-assistant" ? "pending" : "pass",
      }))),
      delivery: source(delivery),
      referrals: source(
        operators.map((operator, i) => ({
          operator,
          n: [169, 111, 55, 30][i],
        })),
      ),
      security: source([{ action: "block", n: 16 }]),
    },
  };
}
export function series(rows: Row[]) {
  const times = [...new Set(rows.map((r) => r.at))].sort((a, b) => a - b);
  return times.map((at) => ({
    at,
    values: purposes.map((p) =>
      total(rows.filter((r) => r.at === at && r.purpose === p)),
    ),
  }));
}
export const webmcpChecks: Record<string, string> = {
  origin: "Trial origin and expiration",
  pages: "Reader, Library and Search registration scripts",
  module: "Tool module integrity",
  exclusion: "No tools on missing pages",
  "wm-support": "Browser API available in test profile",
  "wm-registration": "Tools survive the Flutter handoff",
  "wm-execution": "Reference, search and verification tools",
  "wm-citation": "MN 1 and Dhp 183 citations",
  "wm-selection": "One-time selection sharing",
  "wm-fallback": "Reader without WebMCP",
  "wm-assistant": "Independent assistant task",
};
export const checks: Record<string, string> = {
  "gloss-183": "Dhp 183 · Four glosses",
  "sn-colon": "SN 43:1 · Resolve",
  "multiple-416": "Dhp 416 · Both quotations",
  "root-183": "Dhp 183 · Root verse",
  "third-gloss": "Dhp 183 · Third gloss",
  "unmarked-142": "Dhp 142 · Unmarked quotation",
  "repeat-2905": "Dhp-a 2905 · Repetition",
  "repeat-2906": "Dhp-a 2906 · Repetition",
  "story-183": "Dhp 183 · Story",
  "gloss-boundary": "Dhp 183 · Boundary",
  "sn-dot": "SN 43.1 · Resolve",
  "invalid-ref": "Dhp 99999 · Unknown reference",
};
export const expected: Record<string, string> = {
  "sn-colon": "Resolve to sn43.1",
  "sn-dot": "Resolve to sn43.1",
  "multiple-416": "Both Dhp-a 5130:1 and 5141:1",
  "root-183": "Dhp 598:1 through 599:1",
  "third-gloss": "Dhp-a 2916:3 names the five hindrances.",
  "unmarked-142":
    "Dhp-a 2324:1 begins with verse number 142, without an opening quotation mark.",
  "repeat-2905": "A quotation of Dhp 183",
  "repeat-2906": "A quotation of Dhp 183",
  "story-183": "Dhp-a 2901 starts the story.",
  "gloss-boundary": "Exclude Dhp-a 2918:9. It belongs to verse 185.",
  "invalid-ref": "Unresolved, with no invented anchors.",
};
