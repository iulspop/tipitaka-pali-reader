import { clientRelease } from "./deployments.mjs";
// A closed vocabulary. Never encode arbitrary errors, document keys or search text.
export const journeys = {
  "reader.start": 5000,
  "document.open": 2000,
  "search.execute": 2000,
  "narration.start": 15000,
  "feedback.send": 30000,
};
export const reader = [
  ...Object.keys(journeys),
  "preview.paint",
  "preview.handoff",
  "preview.intent",
  // Keep the ingestion schema stable. Larger counts remain available
  // exactly in Server-Timing, and share one over-budget bucket here.
  ...Array.from({length:12}, (_,i) => "preview.packs_" + (i+1)),
  "preview.packs_over",
  "home.search_ready",
  "home.matches",
  "home.action",
  "home.fallback",
  "reader.active",
  "share.landing",
  "clip.editor",
  "clip.publish",
  "clip.share",
  "clip.fallback",
  "clip.landing",
  "clip.eligible",
  "clip.play",
  "clip.started",
  "clip.error",
  "clip.engaged",
  "clip.complete",
  "clip.continue",
  "clip.context",
  "clip.reshare",
  "library.navigate",
  "workspace.action",
  "search.open_result",
  "search.resubmit",
  "dictionary.lookup",
  "selection.action",
  "narration.window",
  "narration.hidden",
];
export const service = [
  "audio.resolve",
  "audio.admit",
  "audio.deliver",
  "generation.attempt",
  "generation.settled",
  "audio.encode",
  "audio.publish",
  "document.completion",
  "feedback.delivery",
  "release.published",
  "telemetry.probe",
];
const workspaceActions = [
  "tab_open", "tab_close", "tab_switch", "tab_restore",
  "choose_preview", "choose_open",
  "bookmark_create", "bookmark_open", "bookmark_remove", "bookmark_undo",
];
export const enums = {
  input_kind: ["touch", "pointer", "keyboard"],
  selection_kind: ["word", "range"],
  lookup_strategy: ["exact", "inflected", "none"],
  local_readiness: ["warm", "cold", "unknown"],
  library_action: ["expand", "collapse", "enter", "back", "open"],
  window_end: [
    "interval",
    "pause",
    "stop",
    "end",
    "seek",
    "hidden",
    "freeze",
    "interrupted",
    "gap",
    "change",
  ],
  release_action: ["publish", "rollback"],
  charge_state: [
    "reported",
    "unmeasured",
    "rejected",
    "uncertain",
    "cached",
    "not_submitted",
  ],
  artifact_state: ["published", "skipped", "failed"],
  phase: ["start", "finish", "point"],
  outcome: ["success", "failure", "cancel", "timeout", "fallback", "unknown"],
  error_code: [
    "offline",
    "denied",
    "provider",
    "decode",
    "unavailable",
    "network",
    "timeout",
    "invalid",
    "capacity",
    "interrupted",
    "missing",
    "other",
  ],
  entry_point: [
    "selection",
    "play",
    "resume",
    "navigation",
    "library",
    "search",
    "direct",
  ],
  browser_family: ["safari", "chrome", "firefox", "other"],
  os_family: ["ios", "android", "desktop", "other"],
  visibility: ["visible", "hidden"],
  language_mode: ["pali", "english", "interleaved", "other"],
  requested_voice: ["george", "device"],
  delivered_voice: ["george", "device"],
  cache_layer: ["local", "r2", "hit", "miss", "unknown"],
  freshness: ["current", "legacy", "unknown"],
  codec: ["opus", "pcm", "other"],
  script: ["kannada", "roman", "other"],
  search_mode: ["simple", "advanced", "direct"],
  search_scope: ["library", "collection", "volume"],
  rank_bucket: ["first", "top_five", "later", "unknown"],
  result_bucket: ["none", "one", "few", "many"],
  media_kind: ["image", "video", "audio", "none"],
  action: ["copy", "share", "play", "save", ...workspaceActions],
  state: [
    "observed",
    "recording",
    "waiting",
    "encoding",
    "verifying",
    "paused",
    "superseded",
    "ready",
    "queued",
    "blocked",
    "partial",
    "observe",
    "failed",
    "pending",
  ],
  status_class: ["2xx", "3xx", "4xx", "5xx"],
};
export const bounds = {
  duration_ms: 3600000,
  library_steps: 100,
  library_backtracks: 100,
  active_ms: 60000,
  intended_ms: 60000,
  interruption_count: 60000,
  advanced_ms: 60000,
  stalled_ms: 60000,
  queue_ms: 3600000,
  decode_ms: 3600000,
  retry_count: 100,
  browser_major: 999,
};
const identifiers = {
  trace_id: 32,
  event_id: 32,
  interaction_id: 32,
  span_id: 16,
  parent_span_id: 16,
  linked_trace_id: 32,
  linked_span_id: 16,
  job_ref: 32,
  session_id: 32,
};
export const dimensions = [
  "name",
  "origin",
  "producer",
  "release",
  ...Object.keys(enums),
  "browser_major",
];
export const columns = {
  ...Object.fromEntries(
    [
      "schema_version",
      "measurement_version",
      "sample_rate",
      "occurred_at_ms",
      "received_at_ms",
      ...Object.keys(bounds),
    ].map((k) => [k, "int64"]),
  ),
  ...Object.fromEntries(
    [
      ...Object.keys(identifiers),
      ...dimensions.filter((k) => k !== "browser_major"),
      "environment",
      "received_day",
    ].map((k) => [k, "string"]),
  ),
};
export function id(n = 32) {
  return crypto.randomUUID().replaceAll("-", "").slice(0, n);
}
export function validId(v, n = 32) {
  return (
    typeof v === "string" &&
    v.length === n &&
    /^[a-f0-9]+$/.test(v) &&
    !/^0+$/.test(v)
  );
}
// Clip observations are a closed subset of the envelope. Never accept source,
// publication or document identifiers, even those allowed for reader events.
const clipBase = new Set(["schema_version","name","phase","occurred_at_ms","reader_build","event_id",
  "session_id","trace_id","span_id","interaction_id","parent_span_id","browser_major",
  "browser_family","os_family","visibility"]);
function clipContract(row) {
  const extra = new Set();
  const pair = ["clip.publish","clip.share"].includes(row.name);
  if (pair === (row.phase === "point")) return false;
  if (pair && row.phase === "finish") {
    extra.add("duration_ms");
    extra.add("outcome");
    if(row.outcome === "failure") extra.add("error_code");
  }
  if (row.name === "clip.share") {
    extra.add("action"); extra.add("media_kind"); extra.add("entry_point");
    if (!["direct","selection"].includes(row.entry_point) ||
        !["copy","share"].includes(row.action) ||
        !["none","image","video"].includes(row.media_kind)) return false;
  }
  // Earlier clients emitted a bare media play event, including autoplay.
  if (["clip.play", "clip.started"].includes(row.name) && "entry_point" in row) {
    extra.add("entry_point");
    if (row.entry_point !== "play" &&
        !(row.name === "clip.started" && row.entry_point === "direct")) return false;
  }
  if (row.name === "clip.editor") {
    extra.add("entry_point");
    if (!["selection","play","library","navigation"].includes(row.entry_point)) return false;
  }
  if (row.name === "clip.error") {
    extra.add("error_code");
    if (!row.error_code) return false;
  }
  if (row.name === "clip.fallback") {
    extra.add("outcome");
    if (!["failure","success"].includes(row.outcome)) return false;
  }
  return Object.keys(row).every(k => clipBase.has(k) || extra.has(k));
}
export function validate(row, source, now = Date.now()) {
  if (
    !row ||
    Array.isArray(row) ||
    typeof row !== "object" ||
    JSON.stringify(row).length > 4096
  )
    return false;
  const browser = source === "reader";
  if (
    Object.hasOwn(row, "library_steps") ||
    Object.hasOwn(row, "library_backtracks")
  ) {
    if (
      !browser ||
      row.name !== "document.open" ||
      row.entry_point !== "library" ||
      !(row.library_steps >= 1 && row.library_backtracks < row.library_steps)
    )
      return false;
  }
  if (row.name === "reader.active" ? !(row.active_ms > 0) : Object.hasOwn(row,"active_ms"))
    return false;
  if (!browser) {
    if (row.phase !== "point" || row.session_id !== undefined) return false;
    if (source === "deployment") {
      if (row.name !== "release.published" || !row.release_action) return false;
    } else if (source === "probe") {
      if (row.name !== "telemetry.probe") return false;
    } else if (source === "feedback") {
      if (row.name !== "feedback.delivery") return false;
    } else if (
      source !== "audio" ||
      ["telemetry.probe", "feedback.delivery", "release.published"].includes(
        row.name,
      )
    )
      return false;
  } else if (
    typeof row.name === "string" && row.name.startsWith("clip.")
      ? !clipContract(row)
      : Object.hasOwn(journeys, row.name)
      ? row.phase === "point"
      : row.name !== "selection.action" && row.phase !== "point"
  )
    return false;

  if (
    !(browser ? reader : service).includes(row.name) ||
    row.schema_version !== 1 ||
    !enums.phase.includes(row.phase)
  )
    return false;
  if (
    !Number.isSafeInteger(row.occurred_at_ms) ||
    (source === "deployment"
      ? row.occurred_at_ms > now || now - row.occurred_at_ms > 7 * 86400000
      : Math.abs(now - row.occurred_at_ms) > 600000)
  )
    return false;
  if (
    !["trace_id", "event_id", "interaction_id", "span_id"].every((k) =>
      validId(row[k], identifiers[k]),
    )
  )
    return false;
  if (
    (row.phase === "finish" && (!row.outcome || row.duration_ms == null)) ||
    (row.phase === "start" && (row.outcome || row.duration_ms != null))
  )
    return false;
  if (row.name === "workspace.action") {
    if (!workspaceActions.includes(row.action) || !row.outcome) return false;
  } else if (workspaceActions.includes(row.action)) return false;
  if (
    row.name === "narration.hidden" &&
    !(row.duration_ms > 0 && row.duration_ms < 1800000)
  )
    return false;
  if (
    row.name === "narration.window" &&
    (!(row.intended_ms > 0) || !(row.stalled_ms <= row.intended_ms) ||
      (row.advanced_ms !== undefined &&
        row.advanced_ms + row.stalled_ms > row.intended_ms))
  )
    return false;
  return Object.entries(row).every(([k, v]) => {
    if (["name", "schema_version", "occurred_at_ms"].includes(k)) return true;
    if (k === "reader_build")
      return browser && typeof v === "string" && /^[a-f0-9]{16}$/.test(v);
    if (Object.hasOwn(identifiers, k))
      return (
        !(
          browser &&
          ["job_ref", "linked_trace_id", "linked_span_id"].includes(k)
        ) && validId(v, identifiers[k])
      );
    if (k === "release_action" && source !== "deployment") return false;
    if (["charge_state", "artifact_state"].includes(k) && source !== "audio")
      return false;
    if (Object.hasOwn(enums, k)) return enums[k].includes(v);
    if (Object.hasOwn(bounds, k))
      return Number.isSafeInteger(v) && v >= 0 && v <= bounds[k];
    return false;
  });
}
export function normalize(row, source, env, now = Date.now()) {
  if (!validate(row, source, now)) throw new TypeError("schema");
  const { reader_build, ...fields } = row;
  return {
    ...fields,
    received_at_ms: now,
    received_day: new Date(now).toISOString().slice(0, 10),
    producer: source,
    origin:
      source === "reader"
        ? "reader"
        : source === "probe"
          ? "synthetic"
          : "service",
    release:
      source === "reader"
        ? clientRelease(env, reader_build, now)
        : env.RELEASE || "local",
    environment: env.STAGE || "local",
    measurement_version: 1,
    sample_rate: 1,
  };
}
export function toOTLP(r) {
  if (r.phase === "start") return;
  const end = BigInt(r.occurred_at_ms);
  return {
    traceId: r.trace_id,
    spanId: r.span_id,
    parentSpanId: r.parent_span_id,
    name: r.name,
    // OTLP JSON enum values. Only actual provider requests are client spans.
    kind:
      r.name === "generation.attempt"
        ? 3
        : [
              "audio.resolve",
              "audio.admit",
              "audio.deliver",
              "feedback.delivery",
            ].includes(r.name)
          ? 2
          : 1,
    startTimeUnixNano: String((end - BigInt(r.duration_ms || 0)) * 1000000n),
    endTimeUnixNano: String(end * 1000000n),
    status: {
      code: ["failure", "timeout"].includes(r.outcome)
        ? 2
        : r.outcome === "success"
          ? 1
          : 0,
    },
    links:
      r.linked_trace_id && r.linked_span_id
        ? [{ traceId: r.linked_trace_id, spanId: r.linked_span_id }]
        : [],
    attributes: Object.entries(r)
      .filter(
        ([k, v]) =>
          Object.hasOwn(columns, k) && !k.endsWith("_id") && v != null,
      )
      .map(([key, v]) => ({
        key,
        value:
          typeof v === "number" ? { intValue: String(v) } : { stringValue: v },
      })),
  };
}

// Convert already normalized, deduplicated events for a private OTLP export.
// Never fabricate terminal spans for pending or missing outcomes.
export function traceExport(events) {
  const groups = new Map();
  for (const event of events) {
    const span = toOTLP(event);
    if (!span) continue;
    const { producer, environment, release, measurement_version } = event;
    if (
      !producer ||
      !environment ||
      !release ||
      !Number.isSafeInteger(measurement_version)
    )
      throw Error("normalized events required");
    const key = JSON.stringify([
      producer,
      environment,
      release,
      measurement_version,
    ]);
    if (!groups.has(key)) {
      const attributes = Object.entries({
        "service.name": "tpr." + producer,
        "service.version": release,
        "deployment.environment.name": environment,
      }).map(([key, stringValue]) => ({ key, value: { stringValue } }));
      groups.set(key, {
        resource: { attributes },
        scopeSpans: [
          {
            scope: { name: "tpr.manual", version: String(measurement_version) },
            spans: [],
          },
        ],
      });
    }
    groups.get(key).scopeSpans[0].spans.push(span);
  }
  return { resourceSpans: [...groups.values()] };
}
