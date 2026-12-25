// Metadata describes measurements. It grants no read access to stored values.
import { columns, enums, bounds, reader, service } from "./events.mjs";

const groups = [
  [
    "Platform",
    "intake",
    "Keep eligibility comparable across releases",
    "schema_version measurement_version sample_rate environment release",
  ],
  [
    "Platform",
    "intake",
    "Distinguish service operations, synthetic probes and consenting readers",
    "origin producer",
  ],
  [
    "Platform",
    "intake",
    "Bound receipt windows, table rollover and visibility lag",
    "received_at_ms received_day",
  ],
  [
    "Platform",
    "manual",
    "Order events and detect delayed delivery",
    "occurred_at_ms",
  ],
  [
    "Platform",
    "manual",
    "Deduplicate retries and reconstruct parentage",
    "trace_id event_id interaction_id span_id parent_span_id",
  ],
  [
    "Audio",
    "worker",
    "Attribute shared work once across independent playback attempts",
    "linked_trace_id linked_span_id job_ref",
  ],
  [
    "Reader",
    "browser",
    "Count active participating sessions and limit attribution to one session",
    "session_id active_ms",
  ],
  [
    "Platform",
    "manual",
    "Reconcile starts with terminal outcomes and diagnose failed operations",
    "name phase outcome error_code duration_ms",
  ],
  [
    "Reader",
    "browser",
    "Identify affected devices without raw user agents",
    "browser_family browser_major os_family visibility",
  ],
  [
    "Reader",
    "browser",
    "Compare discovery routes and detect excessive backtracking",
    "library_steps library_backtracks library_action entry_point",
  ],
  [
    "Reader",
    "browser",
    "Compare lookup strategies and identify missing local data",
    "lookup_strategy local_readiness",
  ],
  [
    "Reader",
    "browser",
    "Measure selection, tab, preview and bookmark use without recording text",
    "input_kind selection_kind action",
  ],
  [
    "Reader",
    "browser",
    "Compare discovery and reformulation without search terms",
    "search_mode search_scope rank_bucket result_bucket",
  ],
  [
    "Audio",
    "browser",
    "Distinguish foreground progress, stalls and manual stops",
    "intended_ms interruption_count advanced_ms stalled_ms window_end",
  ],
  [
    "Audio",
    "manual",
    "Separate provider wait, decoding and retry overhead",
    "queue_ms decode_ms retry_count",
  ],
  [
    "Audio",
    "manual",
    "Identify fallback and language-specific playback problems",
    "language_mode requested_voice delivered_voice",
  ],
  [
    "Audio",
    "manual",
    "Compare reuse, old recordings, encoding and pronunciation changes",
    "cache_layer freshness codec script",
  ],
  [
    "Audio",
    "worker",
    "Distinguish settled charges from successful publication",
    "charge_state artifact_state",
  ],
  [
    "Platform",
    "manual",
    "Classify queue states and request failures",
    "state status_class",
  ],
  [
    "Support",
    "manual",
    "Diagnose failed uploads without storing attachments",
    "media_kind",
  ],
  [
    "Platform",
    "deployment",
    "Compare changes after deployments and rollbacks",
    "release_action",
  ],
];
const examples = {
  environment: "staging",
  release: "fixture-a",
  origin: "reader",
  producer: "reader",
  received_day: "2026-12-22",
  occurred_at_ms: 1797897601840,
  received_at_ms: 1797897602000,
};
export function fieldCatalog() {
  const entries = {};
  for (const [owner, source, decision, names] of groups) {
    for (const field of names.split(" ")) {
      if (entries[field] || !columns[field])
        throw Error("unregistered field " + field);
      const linked = field.endsWith("_id") || field === "job_ref";
      const options = field === "name" ? [...reader, ...service] : enums[field];
      const length = field.endsWith("span_id") ? 16 : 32;
      entries[field] = {
        type: columns[field],
        owner,
        source,
        decision,
        unit: field.endsWith("_ms")
          ? "milliseconds"
          : columns[field] === "int64"
            ? "integer"
            : "label",
        ...(options ? { options } : {}),
        ...(bounds[field] != null
          ? { minimum: 0, maximum: bounds[field] }
          : {}),
        ...(linked ? { hexLength: length } : {}),
        example:
          examples[field] ?? options?.[0] ?? (linked ? "1".repeat(length) : 1),
        privacy: linked
          ? "restricted correlation"
          : source === "browser"
            ? "opt-in reader"
            : "technical",
        access: linked
          ? "internal correlation only"
          : enums[field] && field !== "phase"
            ? "aggregate dimension"
            : "registered measures",
        queryDays: 30,
        cleanupDays: 7,
      };
    }
  }
  if (Object.keys(entries).length !== Object.keys(columns).length)
    throw Error("incomplete event catalog");
  return entries;
}
