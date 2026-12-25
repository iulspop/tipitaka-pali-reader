import { coverageWarning } from "./coverageWarning";
import { periods } from "./period";
import { snapshot, startSnapshots } from "./snapshots";
import { Skeleton } from "./Skeleton";
import { Reservation } from "./Controls";
import { type Page, Objectives, Burn, LiveSummary } from "./Dashboard";
import { isOption, options, type EnumField } from "./fields.generated";
import { createEffect, createSignal, For, Show, onCleanup, onMount } from "solid-js";

export type Indicator = {
  name: string;
  ms: number;
  good: number;
  bad: number;
  unknown: number;
  excluded: number;
  n: number;
  target: number;
  observed: number | null;
  coverage: number | null;
  conservative: number | null;
  notice?: boolean;
  windows?: ({
    hours: number;
    n: number;
    bad: number;
    burn: number | null;
    coverage: number | null;
  } | null)[];
  reviews?: {
    release: string;
    family: string;
    count: number;
    newFamily: boolean;
  }[];
  cancelled: number;
  allowed: number;
  burn: number | null;
  upper: number | null;
};
const reviewGuide: Record<string, string> = {
  "reader.start":
    "Compare cold and warm startup by browser and release. A tab that closes before sending a start is invisible.",
  "document.open":
    "Compare entry points and browser families before changing loading behavior. A visible passage does not confirm it was read.",
  "search.execute":
    "Check empty results and reformulations by search mode. A timely empty result counts as success.",
  "narration.start":
    "Separate queue waits from decode errors and device fallback. Only explicit George starts count. Position change cannot confirm audible sound.",
  "narration.cached":
    "Compare local and remote recordings by browser and codec. Unknown cache status is excluded.",
  "feedback.send":
    "Check acknowledgements before retrying delivery. A missing response can hide a successful write.",
};
type ReaderSession = "single" | "mixed" | "unknown";
type EventRow = {
  document?: {code:string;title:string};
  active_ms?: number;
  release?: string;
  span_id?: string;
  parent_span_id?: string;
  linked_trace_id?: string;
  linked_span_id?: string;
  trace_id: string;
  trace_job?: number;
  name: string;
  phase: string;
  occurred_at_ms: number;
  duration_ms?: number;
  outcome?: string;
  producer: string;
  error_code?: string;
  state?: string;
  codec?: string;
  cache_layer?: string;
  freshness?: string;
  script?: string;
  queue_ms?: number;
  decode_ms?: number;
  charge_state?: string;
  artifact_state?: string;
  retry_count?: number;
  lookup_strategy?: string;
  selection_kind?: string;
  input_kind?: string;
  window_end?: string;
  entry_point?: string;
  interruption_count?: number;
  intended_ms?: number;
  stalled_ms?: number;
  advanced_ms?: number;
  local_readiness?: string;
  action?: string;
};
function playbackIntent(entry?: string, state?: string) {
  if (entry === "resume") return "Automatic restart";
  if (entry === "selection") return "Read from here";
  if (entry === "play") return state === "paused" ? "Play after pause" : "Play";
}
function evidence(event: EventRow) {
  return [
    event.active_ms != null && event.active_ms + " ms reading",
    event.error_code,
    event.name === "narration.start" && event.phase === "start" &&
      playbackIntent(event.entry_point, event.state),
    event.action,
    event.lookup_strategy,
    event.local_readiness,
    event.selection_kind,
    event.input_kind,
    event.window_end,
    event.artifact_state,
    event.charge_state && "charge " + event.charge_state.replaceAll("_", " "),
    event.retry_count != null && "retries " + event.retry_count,
    event.decode_ms != null && event.decode_ms + " ms decoding",
    event.interruption_count != null &&
      "interruptions " + event.interruption_count,
    event.name === "narration.hidden" && "Background time excluded from continuity",
    event.intended_ms != null && event.intended_ms + " ms intended",
    event.advanced_ms != null && event.advanced_ms + " ms advanced",
    event.stalled_ms != null && event.stalled_ms + " ms stalled",
    !(event.entry_point === "play" && event.state === "paused") && event.state,
    event.cache_layer && "cache " + event.cache_layer,
    event.freshness &&
      (event.name === "narration.start" ? "selected passage " : "manifest ") +
        event.freshness,
    event.script && "script " + event.script,
    event.codec,
    event.queue_ms != null && event.queue_ms + " ms observed in queue",
  ]
    .filter(Boolean)
    .join(" · ");
}
type BuildCounts = Pick<
  Indicator,
  "n" | "good" | "bad" | "unknown" | "excluded" | "conservative"
> & {
  build: string;
  from: number;
  to: number;
};
export type Report = {
  documents?: {items: import("./DocumentActivity").Activity[]; partial:boolean; unattributed?:number} | null;
  releaseComparisons?: {
    before: BuildCounts;
    after: BuildCounts;
    rollback: boolean;
    incompatible: boolean;
    sparse: boolean;
    change: number | null;
  }[];
  usage?: {
    sessions: number;
    searches: number;
    opens: number;
    requested: number;
  };
  geography?: {
    active: number;
    countries: { code: string; active: number }[];
    suppressed: number;
  };
  burndown?: Record<string, Balance[]>;

  queryId: string;
  version: number;
  definition: string;
  eligible: number;
  filters?: { field: string; value: string }[];
  group_by?: string[];
  groups: {
    values: Record<string, string | null>;
    n: number;
    good: number;
    bad: number;
    unknown: number;
  }[];
  outcomes: Record<string, number>;

  canInspect: boolean;
  deployments: { build: string; at: number; rollback: boolean }[];
  releases: { name: string; first: number; starts: number }[];
  checked: number;
  oldestOutstanding: number;
  cleanup?: { checked: number; completed: number; current: boolean };
  lastAttempt: number;
  refusedToday: { invalid: number; limited: number; unavailable: number };
  continuousFrom?: number;
  streamUntil?: number;
  collectUntil?: number;
  sinkExpires?: number;
  canVerifyReadIdentity?: boolean;
  canReviewStorage?: boolean;
  healthReservedBytes: number;
  remainingProbeBytes?: number | null;
  agentReservedBytes?: number;
  reservedBytes: number;
  configuredTableBytes?: number | null;
  observedTableBytes?: number;
  receipts?: {
    last: number;
    date: string;
    overdue: boolean;
    liveGap?: boolean;
    previousLoss?: boolean;
    firstReport?: number;
    retryPending?: boolean;
    correctionGap?: string;
    updated?: number;
    correction?: string;
    scanBytes?: number | null;
    delivery?: {
      journal?: {
        producer: string;
        started: number | null;
        acknowledged: number | null;
        visible: number;
        status: string;
      }[];
      requests: {
        partial: number;
        invalid: number;
        throttled: number;
        unavailable: number;
      };
      association?: {
        sessions: number;
        associated: number;
        browsers: number;
        active: number;
        complete: boolean;
      };
      releases: {
        producer: string;
        release: string;
        submitted?: number;
        sent?: number;
        accepted?: number;
        visible: number;
        duplicates: number;
        paired: number;
        missingFinish: number;
        missingStart: number;
        conflicts: number;
      }[];
    };
    today?: {
      producer: string;
      batches?: number | null;
      forecast?: number;
      submitted: number | null;
      sent: number | null;
      accepted: number | null;
      capped: boolean;
    }[];
    incomplete: boolean;
    previous?: {
      producer: string;
      submitted: number | null;
      sent: number | null;
      accepted: number | null;
      visible: number;
      unique: number;
      status: string;
    }[];
  };
  partialToday?: number;
  budgetState?: string;
  projectedCents: number | null;
  billing?: {
    from: number;
    to: number;
    through: number;
    finalized: boolean;
    actualMicros: number;
    maintenanceMicros: number;
    agentMicros: number;
    forecastMicros: number;
  } | null;
  probeCount: number;
  scheduledCoverage?: { timely: number; intervals: number } | null;
  probeQueryMs?: number | null;
  probeScanBytes?: number | null;
  missingProbes: number;
  skippedProbes?: number | null;
  probeWindowComplete?: boolean;
  visibleByTen: number;
  band?: number;
  slot?: number;
  window: string;
  release?: string;
  library?: {
    platform: string;
    attempts: number;
    opened: number;
    unknown: number;
    steps: number;
    backtracks: number;
  }[];
  searches?: {
    pending: number;
    groups: {
      mode: string;
      submitted: number;
      opened: number;
      resubmitted: number;
      empty: number;
      known: number;
      first: number;
    }[];
  };
  continuity: number | null;
  continuityWindows?: ({
    hours: number;
    intended: number;
    stalled: number;
    burn: number | null;
  } | null)[];
  listening: {
    hidden?: number;
    interruptions?: number | null;
    windows: number;
    intended: number;
    stalled: number;
  };
  from: number;
  to: number;
  indicators: Indicator[];
  health: { pending: number; duplicates: number; orphans: number };
  fresh: boolean;
  incompleteDates?: string[];
  monitoringOnly?: boolean;
  awaitingFirstCheck?: boolean;
  visible: number;
  bytes?: number | null;
  journey: string;
  distribution: { ms: number; counts: number[] }[];
  comparison: null | {
    selected: number;
    baseline: number;
    sparse: boolean;
    values: {
      field: string;
      value: string;
      x: number;
      y: number;
      selectedShare: number | null;
      baselineShare: number | null;
      delta: number | null;
    }[];
  };
  examples?: {
    document?: {code:string;title:string};
    trace_id: string;
    grade: string;
    duration_ms: number;
    started: number;
    release: string;
  }[];
  activity: Record<string, number>;
  generation?: {
    jobs: number;
    reported: number;
    repeated: number;
    retried: number;
    unresolved: number;
    unlinked: number;
  };
  breakdown?: {
    name: string;
    value: string;
    total: number;
    failed: number;
    cancelled: number;
    unknown: number;
  }[];
};
const budgetNotes: Record<string, string> = {
  review: "Review large scans, file counts and ingestion growth.",
  limited:
    "Agent queries and expensive comparisons are paused. New investigations start at one hour.",
  partial:
    "Partial coverage. Only completion events and probes are collected. Interactive SQL is paused.",
  paused:
    "Collection, probes and SQL are paused. Review spending before resuming.",
  invalid:
    "The monthly cost estimate is missing or invalid. Collection, probes and SQL are paused.",
};
const pct = (n: number | null) =>
  n == null ? "—" : (n * 100).toFixed(1) + "%";
function scanSize(bytes?: number | null) {
  const size = formattedBytes(bytes);
  return size ? size + " scanned" : "Scan size unknown";
}

function formattedBytes(bytes?: number | null) {
  if (bytes == null || !Number.isSafeInteger(bytes) || bytes < 0)
    return null;
  if (bytes < 1000) return bytes + " B";
  const unit = bytes < 1e6 ? 1 : bytes < 1e9 ? 2 : 3;
  return (bytes / 1000 ** unit).toFixed(1) + " " + ["B", "kB", "MB", "GB"][unit];
}

const journeyLabels: Record<string,string> = {
  "reader.start": "Startup", "document.open": "Document", "search.execute": "Search",
  "feedback.send": "Feedback", "narration.start": "Narration", "narration.cached": "Cached audio",
};
const awaitingFirstCheck = (r?: Report) =>
  r?.awaitingFirstCheck && r.receipts?.firstReport && !r.incompleteDates?.length;
const reportTime = (n:number) => n ? new Date(n).toLocaleString(undefined, {month:"short", day:"numeric", hour:"numeric", minute:"2-digit"}) : "Unknown";
const time = (n: number) => (n ? new Date(n).toLocaleString() : "Unknown");
const dollars = (micros: number) =>
  micros > 0 && micros < 10000 ? "<$0.01" : "$" + (micros / 1000000).toFixed(2);

function BillingReview(props: { review: NonNullable<Report["billing"]> }) {
  const [now, setNow] = createSignal(Date.now());
  onMount(() => {
    const refresh = () => setNow(Date.now());
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    onCleanup(() => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    });
  });
  const closed = () => now() >= props.review.to;
  const stale = () => closed() || now() - props.review.through >= 7 * 86400000;
  return (
    <section aria-label="Reviewed spending">
      <h3>{props.review.finalized ? "Final invoice" : "Partial billing review"}</h3>
      <p>
        Incremental cost <strong>{dollars(props.review.actualMicros)}</strong>
        {" · "}Forecast at review {dollars(props.review.forecastMicros)}
        <br />
        From {time(props.review.from)} through {time(props.review.through)}
        <br />
        Includes {dollars(props.review.maintenanceMicros)} for maintenance and{" "}
        {dollars(props.review.agentMicros)} for agent reads.
      </p>
      <Show when={props.review.finalized}>
        <p classList={{ stale: props.review.actualMicros >= 5000000 }}>
          {props.review.actualMicros < 5000000
            ? "This cycle finished under $5."
            : "This cycle reached or exceeded $5."}
        </p>
      </Show>
      <Show when={stale()}>
        <p class="stale">{closed()
          ? "This billing cycle has ended. Current spending is unverified."
          : "Spending was last checked at least a week ago. Refresh the billing review."}</p>
      </Show>
    </section>
  );
}
type Balance = { allowed: number; remaining: number; lower: number };
type DailyRow = {
  listening?: {
    intended: number;
    stalled: number;
    hidden: number;
    windows: number;
  };
  budget?: Record<string, Balance>;
  date: string;
  status: "missing" | "provisional" | "corrected" | "incomplete";
  counts?: Record<
    string,
    Pick<Indicator, "good" | "bad" | "unknown" | "excluded">
  >;
};
function Burndown(props: {
  series: Balance[];
  period?: string;
  listening?: boolean;
}) {
  const floor = () => Math.min(0, ...props.series.map((d) => d.lower));
  const y = (value: number) => 10 + (120 * (1 - value)) / (1 - floor());
  const points = (key: "remaining" | "lower") =>
    "0,10 " +
    props.series
      .map((d, i) => ((i + 1) * 560) / props.series.length + "," + y(d[key]))
      .join(" ");
  return (
    <>
      <h3>Error budget remaining · {pct(props.series.at(-1)!.remaining)}</h3>
      <p>
        {props.period ?? "28 closed UTC days"} ·{" "}
        {props.listening
          ? (props.series[0].allowed / 1000).toFixed(3) +
            " seconds of stalls allowed at the 99% trial target."
          : props.series[0].allowed.toFixed(2) +
            " allowed misses at actual volume. Solid shows confirmed misses. Dashed includes unknowns."}{" "}
        A negative balance means the budget was exceeded.
      </p>
      <svg
        aria-hidden="true"
        viewBox="0 0 560 145"
        style={{ width: "100%", "max-width": "760px", overflow: "visible" }}
        fill="none"
        stroke="currentColor"
      >
        <path d={"M0 10H560 M0 " + y(0) + "H560"} opacity="0.4" />
        <polyline
          points={points("lower")}
          stroke-dasharray="4 4"
          stroke-width="2"
        />
        <polyline
          points={points("remaining")}
          stroke-width="2.5"
          stroke="var(--accent,currentColor)"
        />
      </svg>
      <p>
        {props.series.length} {props.period ? "intervals" : "days"} · oldest to
        newest · horizontal lines at 100% and 0%
      </p>
    </>
  );
}
type ReviewPeriod = {
  start: string;
  end: string;
  objectives?: Record<
    string,
    {
      target: number;
      eligible: number;
      bad: number;
      unknown: number;
      excluded: number;
      coverage: number | null;
      sparse: boolean;
      burn: number | null;
      worstBurn: number | null;
    }
  >;
};
function ShadowReview(props: { periods: ReviewPeriod[]; journey: string }) {
  const listening = () => props.journey === "continuity";
  const units = (n: number) =>
    listening() ? (n / 1000).toFixed(3) + " s" : n.toLocaleString();
  return (
    <details>
      <summary>Weekly review · shadow targets</summary>
      <p>
        Four weeks and their combined result through the day before yesterday
        (UTC). Each period requires every daily correction. Burn of 1× uses the
        entire allowance.
        {listening()
          ? " Stalls count against measured foreground time. Hidden time is excluded."
          : " Ranges include unknowns as possible misses. Coverage is the share with known outcomes. Fewer than one allowed miss means insufficient volume."}
      </p>
      <For each={props.periods}>
        {(period) => {
          const result = () => period.objectives?.[props.journey];
          return (
            <p>
              <strong>
                {period.start} – {period.end}
              </strong>
              {" · "}
              <Show when={result()} fallback="Incomplete evidence">
                {(r) => (
                  <>
                    {pct(r().target)} target · {units(r().eligible)} eligible ·{" "}
                    {units(r().bad)} {listening() ? "stalled" : "missed"} ·{" "}
                    {units(r().excluded)} excluded
                    {!listening() && (
                      <>
                        {" "}
                        · {r().unknown} unknown · {pct(r().coverage)} coverage
                      </>
                    )}
                    {r().sparse && " · Insufficient volume"}
                    <Show when={r().burn !== null}>
                      {" · "}Burn {r().burn?.toFixed(2)}×
                      {r().unknown > 0 && "–" + r().worstBurn?.toFixed(2) + "×"}
                      {" · "}Remaining {pct(1 - r().worstBurn!)}
                      {r().unknown > 0 && " to " + pct(1 - r().burn!)}
                    </Show>
                  </>
                )}
              </Show>
            </p>
          );
        }}
      </For>
    </details>
  );
}
function DailyTrend(props: { journey: string }) {
  const listening = () => props.journey === "continuity";
  const [review, setReview] = createSignal<ReviewPeriod[]>([]);
  const [days, setDays] = createSignal<DailyRow[]>([]);
  const balances = () =>
    days()
      .flatMap((d) => d.budget?.[props.journey] ?? [])
      .reverse();
  const [pending, setPending] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  async function refresh() {
    if (pending()) return;
    setPending(true);
    setFailed(false);
    setDays([]);
    try {
      const res = await fetch("/api/analytics/daily", { cache: "no-store" });
      if (!res.ok) throw Error();
      const data = (await res.json()) as {
        version: number;
        days: DailyRow[];
        review?: ReviewPeriod[];
      };
      if (data.version !== 1 || data.days?.length !== 28) throw Error();
      setReview(data.review ?? []);
      setDays(data.days.reverse());
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !days().length) void refresh();
      }}
    >
      <summary>
        {listening()
          ? "28 days of listening continuity"
          : "28 days of saved totals"}
      </summary>
      <p>
        {listening()
          ? "Foreground playback across all releases. Hidden time is unmeasured and excluded. Older summaries may lack listening data."
          : props.journey + " across all releases and outcomes."}{" "}
        The latest day is provisional until the next daily correction. Missing
        days have no saved summary. Delivery gaps and overdue corrections make a
        day incomplete and suspend the budget chart.
      </p>
      <button type="button" onClick={refresh} disabled={pending()}>
        Refresh daily totals
      </button>
      <Show when={pending()}>
        <Skeleton label="Loading daily totals" />
      </Show>
      <Show when={failed()}>
        <p role="alert">Daily totals unavailable.</p>
      </Show>
      <Show when={days().length}>
        <Show when={review().length}>
          <ShadowReview periods={review()} journey={props.journey} />
        </Show>
        <Show
          when={balances().length === 28}
          fallback={
            <p>
              Burndown requires 28 complete daily summaries and{" "}
              {listening()
                ? "measured listening time"
                : "at least one eligible attempt"}
              .
            </p>
          }
        >
          <Burndown series={balances()} listening={listening()} />
        </Show>
        <div style={{ "overflow-x": "auto" }}>
          <table
            aria-label={
              listening() ? "Daily listening totals" : "Daily journey totals"
            }
          >
            <thead>
              <tr>
                <For
                  each={
                    listening()
                      ? [
                          "UTC date",
                          "Summary",
                          "Measured (s)",
                          "Stalled (s)",
                          "Hidden (s)",
                          "Windows",
                          "Continuity",
                          "Remaining",
                        ]
                      : [
                          "UTC date",
                          "Summary",
                          "Good",
                          "Miss",
                          "Unknown",
                          "Excluded",
                          "Conservative",
                          "Remaining",
                          "Lower bound",
                        ]
                  }
                >
                  {(name) => <th>{name}</th>}
                </For>
              </tr>
            </thead>
            <tbody>
              <For each={days()}>
                {(d) => (
                  <tr>
                    <th scope="row">{d.date}</th>
                    <td>{d.status}</td>
                    <Show when={listening()}>
                      <Show
                        when={d.listening}
                        fallback={<td colSpan={6}>—</td>}
                      >
                        {(v) => (
                          <>
                            <td>{v().intended / 1000}</td>
                            <td>{v().stalled / 1000}</td>
                            <td>{v().hidden / 1000}</td>
                            <td>{v().windows}</td>
                            <td>
                              {pct(
                                v().intended
                                  ? 1 - v().stalled / v().intended
                                  : null,
                              )}
                            </td>
                            <td>
                              {pct(d.budget?.continuity?.remaining ?? null)}
                            </td>
                          </>
                        )}
                      </Show>
                    </Show>
                    <Show when={!listening()}>
                      <Show
                        when={d.counts?.[props.journey]}
                        fallback={<td colSpan={7}>—</td>}
                      >
                        {(c) => {
                          const n = () => c().good + c().bad + c().unknown;
                          return (
                            <>
                              <td>{c().good}</td>
                              <td>{c().bad}</td>
                              <td>{c().unknown}</td>
                              <td>{c().excluded}</td>
                              <td>{pct(n() ? c().good / n() : null)}</td>
                              <td>
                                {pct(
                                  d.budget?.[props.journey]?.remaining ?? null,
                                )}
                              </td>
                              <td>
                                {pct(d.budget?.[props.journey]?.lower ?? null)}
                              </td>
                            </>
                          );
                        }}
                      </Show>
                    </Show>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
    </details>
  );
}

type RelatedQuery = {
  version: number;
  journey: string;
  definition: string;
  release: string;
  window: string;
  until: number;
  group: string;
};
const dimensions = [
  "browser_family",
  "os_family",
  "entry_point",
  "language_mode",
  "cache_layer",
  "freshness",
  "visibility",
  "error_code",
  "search_mode",
  "search_scope",
  "result_bucket",
] as const satisfies readonly EnumField[];
const canGroup = (key: string) => dimensions.some((d) => d === key);

function StorageSchedule() {
  const progress: Record<string, string> = {
    claimed: "Detachment unconfirmed",
    detached: "Ready for file cleanup",
    sweeping: "File cleanup in progress",
    interrupted: "File cleanup interrupted",
    "awaiting-review": "Awaiting independent review",
  };
  type Schedule = {
    minimumCleanupMs: number;
    checked: number;
    rows: {
      from: number;
      close: number;
      deadline: number;
      phase: string;
      review: string;
      overdue: boolean;
      plannedCleanup: number;
      earliestCleanup?: number;
      queued: number | null;
      remainingMs: number;
    }[];
  };
  const [schedule, setSchedule] = createSignal<Schedule>();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal(false);
  const date = (at: number) => new Date(at).toISOString().slice(0, 10);
  async function refresh() {
    setBusy(true);
    setError(false);
    setSchedule(undefined);
    try {
      const response = await fetch("/api/analytics/storage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        cache: "no-store",
      });
      if (!response.ok) throw Error();
      const result = (await response.json()) as Schedule;
      if (!Array.isArray(result?.rows)) throw Error();
      setSchedule(result);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <button type="button" onClick={refresh} disabled={busy()}>
        {busy()
          ? "Checking storage…"
          : schedule()
            ? "Refresh storage deadlines"
            : "Check storage deadlines"}
      </button>
      <Show when={error()}>
        <p role="alert" class="stale">
          Storage schedule unavailable. Check the collection dates.
        </p>
      </Show>
      <Show when={schedule()}>
        {(report) => (
          <>
            <h3>Storage deadlines · UTC</h3>
            <p>
              Checked {time(report().checked)}. Weekly cleanup is planned for Sundays at 01:30 UTC. Each review covers deletion and access revocation.
            </p>
            <Show
              when={report().rows.some(
                (row) =>
                  row.remainingMs > 0 &&
                  row.remainingMs <= report().minimumCleanupMs &&
                  !["reviewed", "late"].includes(row.review),
              )}
            >
              <p class="stale">
                Allow at least {Math.ceil(report().minimumCleanupMs / 60000)}{" "}
                minutes for one cleanup page and a retry. Check pending cleanup immediately.
              </p>
            </Show>
            <div class="scroll">
              <table aria-label="Weekly storage deadlines">
                <thead>
                  <tr>
                    <th>From</th>
                    <th>Collection</th>
                    <th>Planned cleanup</th>
                    <th>Delete by</th>
                    <th>Review</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={report().rows}>
                    {(row) => (
                      <tr>
                        <th scope="row">{date(row.from)}</th>
                        <td>{row.phase}</td>
                        <td>
                          {row.plannedCleanup ? date(row.plannedCleanup) : "Unknown"}
                          <Show when={row.plannedCleanup <= report().checked && !progress[row.review] && !["reviewed", "late"].includes(row.review)}>
                            <span classList={{ stale: !row.queued }}>
                              {row.queued ? " · Queued" : " · Queue unconfirmed"}
                            </span>
                          </Show>
                        </td>
                        <td>
                          {date(row.deadline)}
                          <Show when={row.remainingMs > 0 && !["reviewed", "late"].includes(row.review)}>
                            <div classList={{ stale: row.remainingMs <= report().minimumCleanupMs }}>
                              {row.remainingMs < 60000 ? "Under 1 min" : row.remainingMs < 3600000
                                ? Math.floor(row.remainingMs / 60000) + " min"
                                : Math.floor(row.remainingMs / 360000) / 10 + " h"}
                              {row.earliestCleanup && row.earliestCleanup > Math.max(report().checked, row.plannedCleanup)
                                ? " after minimum age"
                                : row.plannedCleanup > report().checked ? " after scheduled start" : " left"}
                            </div>
                          </Show>
                        </td>
                        <td
                          classList={{
                            stale:
                              row.overdue ||
                              row.review === "late" ||
                              row.review === "interrupted" ||
                              row.review === "unavailable" ||
                              row.review === "unknown",
                          }}
                        >
                          {row.overdue
                            ? "Overdue · " + (progress[row.review] ?? "unverified")
                            : row.review === "reviewed"
                              ? "Verified on time"
                              : row.review === "late"
                                ? "Verified late"
                                : row.review === "unavailable"
                                  ? "Review service disconnected"
                                  : row.review === "unknown"
                                    ? "Check records"
                                    : progress[row.review] ?? (row.phase === "closed" ? "Awaiting review" : "—")}
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </>
        )}
      </Show>
    </section>
  );
}

function VerifyReadIdentity() {
  const [checking, setChecking] = createSignal(false);
  const [message, setMessage] = createSignal("");
  async function verify() {
    if (checking()) return;
    setChecking(true);
    setMessage("");
    try {
      const response = await fetch("/api/analytics/read-identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        cache: "no-store",
      });
      if (!response.ok) throw Error();
      const result = (await response.json()) as {
        status: string;
        checked?: number;
        expiry?: number;
      };
      switch (result.status) {
        case "matched":
          if (
            typeof result.checked !== "number" ||
            !Number.isSafeInteger(result.checked) ||
            (result.expiry !== undefined && (!Number.isSafeInteger(result.expiry) || result.expiry <= result.checked))
          )
            throw Error();
          setMessage(
            "Installed credential matched the release record at " +
              time(result.checked) +
              (result.expiry === undefined ? ". No scheduled expiry." : ". Expires " + time(result.expiry) + "."),
          );
          break;
        case "unconfigured":
          setMessage(
            "The release record or installed SQL credential is missing.",
          );
          break;
        case "expired":
          setMessage("The reviewed credential has expired.");
          break;
        case "mismatch":
          setMessage(
            "Credential identity, status or expiry differs from the release record.",
          );
          break;
        case "denied":
          setMessage("Cloudflare rejected the installed credential.");
          break;
        default:
          throw Error();
      }
    } catch {
      setMessage("Couldn’t verify the installed credential. Try again later.");
    } finally {
      setChecking(false);
    }
  }
  return (
    <div>
      <button type="button" onClick={verify} disabled={checking()}>
        {checking() ? "Checking…" : "Verify SQL credential"}
      </button>
      <p role="status">
        {message() ||
          "Checks identity and expiry. Permissions are reviewed during release assembly."}
      </p>
    </div>
  );
}

export function Experience(props: {
  compareBuild?: (query: RelatedQuery) => void;
  traceUntil?: number;
  reference?: string;
  mapping?: string;
  synthetic?: boolean;
  canSeeFeedback: boolean;
  page: Page;
  initial?: string;
  overview?: {at:number; report:Report};
  defaultWindow?: string;
  onPeriod?: (period:string)=>void;
  open: (p: Page, name?: string) => void;
}) {
  const detailed = props.page === "audio" || props.page === "reading";
  const defaultJourney =
    props.initial ??
    (props.page === "reading"
      ? "search.execute"
      : props.page === "feedback"
        ? "feedback.send"
        : "narration.start");
  const [focus, setFocus] = createSignal(defaultJourney);
  const [outcome, setOutcome] = createSignal(""),
    [group, setGroup] = createSignal(""),
    [secondGroup, setSecondGroup] = createSignal(""),
    [criteria, setCriteria] = createSignal<Record<string, string>>({}),
    [cutoff, setCutoff] = createSignal<number>();
  function restore(r: Report) {
    setCriteria(
      Object.fromEntries(
        (r.filters ?? [])
          .filter((f) => canGroup(f.field))
          .map((f) => [f.field, f.value]),
      ),
    );
    setGroup(r.group_by?.[0] || "");
    setSecondGroup(r.group_by?.[1] || "");
    setOutcome(r.filters?.find((f) => f.field === "outcome")?.value || "");
  }
  const [backup, setBackup] = createSignal(false);
  const [report, setReport] = createSignal<Report | undefined>(props.overview?.report),
    [windowKey, setWindow] = createSignal(
      props.traceUntil ? "1h" : (props.defaultWindow ?? "28d"),
    ),
    [journey, setJourney] = createSignal(
      defaultJourney === "narration.cached"
        ? "narration.start"
        : defaultJourney,
    );
  const [error, setError] = createSignal(""),
    [reportMs, setReportMs] = createSignal(0),
    [busy, setBusy] = createSignal(false),
    [readerSession, setReaderSession] = createSignal<ReaderSession>(),
    [trace, setTrace] = createSignal<EventRow[]>([]),
    [related, setRelated] = createSignal<RelatedQuery>(),
    [ref, setRef] = createSignal(""),
    [release, setRelease] = createSignal("");
  const warning = () => coverageWarning(report());
  // An open dashboard must age out without polling Basin or losing filters.
  createEffect(() => {
    const current = report();
    if (props.synthetic || !current || !(current.fresh || current.monitoringOnly)) return;
    const expiry = Math.min(
      current.visible + 20 * 60_000,
      current.collectUntil ?? Infinity,
      current.streamUntil ?? Infinity,
      current.sinkExpires ?? Infinity,
    );
    const expire = () => {
      if (!(Date.now() < expiry))
        setReport((value) =>
          value === current ? { ...current, fresh: false, monitoringOnly: false } : value,
        );
    };
    const timer = window.setTimeout(expire, Math.max(0, expiry - Date.now()));
    document.addEventListener("visibilitychange", expire);
    onCleanup(() => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", expire);
    });
    expire();
  });
  async function load(
    id?: string,
    cell?: {
      band?: number;
      slot?: number;
      until?: number;
      definition?: string;
    },
  ) {
    if (busy()) return;
    setBusy(true);
    setBackup(false);
    setError("");
    setTrace([]);
    setReaderSession(undefined);
    setRelated(undefined);
    try {
      if (props.page === "admin" && !props.synthetic) {
        const health = await fetch("/api/analytics/health", {
          cache: "no-store",
        });
        if (!health.ok) {
          setError("Collection health is unavailable.");
          return;
        }
        setReport((await health.json()) as Report);
        return;
      }
      const started = performance.now();
      const body = JSON.stringify({
            window:
              id && !props.reference
                ? (report()?.window ?? windowKey())
                : windowKey(),
            until: props.reference
              ? props.traceUntil
              : id
                ? report()?.to
                : cutoff(),
            ...(id
              ? {
                  trace: id,
                  mapping: id === props.reference ? props.mapping : undefined,
                }
              : {
                  version: 1,
                  measure: "attempt_counts",
                  group_by: [group(), secondGroup()].filter(Boolean),
                  filters: Object.entries({ outcome: outcome(), ...criteria() })
                    .filter(([, value]) => value)
                    .map(([field, value]) => ({ field, op: "eq", value })),
                  journey: journey(),
                  release: release() || undefined,
                  ...cell,
                }),
          });
      const saved = !id && !cell && !props.reference && !props.synthetic &&
        ["overview","reading","audio"].includes(props.page)
        ? snapshot<Report>(props.page + body) : undefined;
      const seed = props.overview;
      const initial = saved && seed && Date.now() - seed.at < 1800000 &&
        !release() && !cutoff() && !group() && !outcome() && !Object.values(criteria()).some(Boolean) &&
        seed.report.window === windowKey() && seed.report.journey === journey() ? seed.report : undefined;
      const local = saved?.read();
      const prior = initial && (!local || initial.to >= local.to) ? initial : local;
      if (prior && prior.version === 1 && Array.isArray(prior.indicators)) {
        setReport(prior);
        setReportMs(0);
      } else if (!id) setReport(undefined);
      const res = await fetch(
        "/api/analytics/" +
          (id ? "trace" : "query") +
          (props.synthetic ? "?synthetic=1" : ""),
        {
          method: "POST",
          headers: { "Content-Type": "application/json",
            ...(saved ? {"X-TPR-Dashboard":props.page} : {}) },
          body,
        },
      );
      if (res.status === 401 || res.status === 403) startSnapshots();
      if (!res.ok) saved?.save();
      if (res.status === 400 && cell?.definition) {
        setReport(undefined);
        setError(
          "Saved investigation unavailable. Check its definition version, filters and retention window.",
        );
        return;
      }
      if (!res.ok) throw Error(String(res.status));
      const data = (res.headers.get("content-type")?.includes("application/x-ndjson")
        ? await readRefresh(res, value => {
            if (!prior || value.to >= prior.to) {
              setReport(value);
              setReportMs(0);
            }
          }, () => saved?.save())
        : await res.json()) as Report & {
        rows: EventRow[];
        readerSession?: ReaderSession;
        relatedQuery?: RelatedQuery;
      };
      if (id) {
        setReaderSession(data.readerSession);
        setTrace(data.rows);
        if (props.reference && props.compareBuild)
          setRelated(data.relatedQuery);
        if (!data.rows.length)
          setError(
            "No matching events yet. Recent activity can take a few minutes to appear.",
          );
      } else {
        setReportMs(res.headers.has("X-TPR-Cache") ? 0 : Math.max(1, Math.round(performance.now() - started)));
        if (cell?.until != null) setCutoff(cell.until);
        // Keep the aggregate portion only. Owner trace links stay in memory.
        saved?.save({...data, examples: [], canInspect: false, rows: undefined,
          readerSession: undefined, relatedQuery: undefined} as Report);
        setReport(data);
        if (
          focus() !== "narration.cached" ||
          data.journey !== "narration.start"
        )
          setFocus(data.journey);
      }
    } catch {
      setReport(undefined);
      if (props.page === "admin" && !props.synthetic) {
        setError("Collection health is unavailable.");
        return;
      }
      if (props.synthetic) {
        setError("Sample unavailable.");
        return;
      }
      if (props.reference) {
        setError(
          "This activity is unavailable. The report may have expired or been removed.",
        );
        return;
      }
      setBackup(props.page === "overview" || props.page === "audio");
      let detail = "";
      try {
        const status = await fetch("/api/analytics/health", {
          cache: "no-store",
        });
        if (status.ok) {
          const h = (await status.json()) as Pick<
            Report,
            "checked" | "visible" | "budgetState"
          >;
          detail =
            " " +
            (budgetNotes[h.budgetState ?? ""] ?? "") +
            " Last successful check " +
            time(h.checked) +
            " · Last visible probe " +
            time(h.visible) +
            ".";
        }
      } catch {
        // The independent status store may also be unavailable.
      }
      setError(
        "Investigation unavailable. Check permissions and scan budget, or choose a shorter window." +
          detail,
      );
    } finally {
      setBusy(false);
    }
  }
  function saveView(r: Report) {
    const params = new URLSearchParams({
      window: r.window,
      journey: r.journey,
      until: String(r.to),
      version: String(r.version),
      query: r.queryId,
      definition: r.definition,
      group: r.group_by?.[0] || "",
      outcome: r.filters?.find((f) => f.field === "outcome")?.value || "",
    });
    for (const f of r.filters ?? [])
      if (canGroup(f.field)) params.set("filter." + f.field, f.value);
    setCutoff(r.to);
    if (r.group_by?.[1]) params.set("then", r.group_by[1]);
    if (r.release) params.set("release", r.release);
    if (r.band != null) {
      params.set("band", String(r.band));
      params.set("slot", String(r.slot));
    }
    history.replaceState(null, "", "#experience?" + params);
    navigator.clipboard
      .writeText(location.href)
      .catch(() => setError("Copy this investigation from the address bar."));
  }
  onMount(async () => {
    if (
      !props.synthetic &&
      !props.reference &&
      location.hash.startsWith("#experience?")
    ) {
      const params = new URLSearchParams(location.hash.split("?")[1]);
      if (params.has("version") && params.get("version") !== "1") {
        setError("This investigation uses a different definition version.");
        return;
      }
      if (
        (params.get("outcome") &&
          !isOption("outcome", params.get("outcome")!)) ||
        (params.get("group") && !canGroup(params.get("group")!)) ||
        (params.get("then") &&
          (!params.get("group") ||
            params.get("group") === params.get("then") ||
            !canGroup(params.get("then")!)))
      ) {
        setError("Unsupported investigation filter.");
        return;
      }
      const selected: Record<string, string> = {};
      for (const [key, value] of params) {
        if (!key.startsWith("filter.")) continue;
        const field = dimensions.find((d) => key === "filter." + d);
        if (!field || selected[field] || !isOption(field, value)) {
          setError("Unsupported investigation filter.");
          return;
        }
        selected[field] = value;
      }
      setCriteria(selected);
      setOutcome(params.get("outcome") || "");
      setGroup(params.get("group") || "");
      setSecondGroup(params.get("then") || "");
      setWindow(params.get("window") || props.defaultWindow || "28d");
      setJourney(params.get("journey") || "narration.start");
      setRelease(params.get("release") || "");
      await load(undefined, {
        until: Number(params.get("until")),
        definition: params.get("definition") ?? undefined,
        ...(params.has("band")
          ? {
              band: Number(params.get("band")),
              slot: Number(params.get("slot")),
            }
          : {}),
      });
      return;
    }
    if (props.reference) {
      setRef(props.reference);
      await load(props.reference);
      return;
    }
    await load();
  });
  const [panel,setPanel] = createSignal<"release" | "info">();
  const [draftBuild,setDraftBuild] = createSignal("");
  function choosePeriod(period:string) {
    if (period === windowKey()) return;
    setWindow(period);
    props.onPeriod?.(period);
    setCutoff(undefined);
    setReport(undefined);
    void load();
  }
  function applyBuild(value:string) {
    setRelease(value.trim());
    setPanel(undefined);
    void load();
  }
  return (
    <section class="experience">
      <Show when={props.reference}>
        <p>{props.traceUntil ? "From browser activity" : "From a feedback report"}</p>
      </Show>
      <Show when={!props.reference && props.page === "feedback"}><h2>Delivery performance</h2></Show>
      <Show when={!props.reference && props.page === "overview"}>
        <div class="overview-tools">
          <div class="time-choices" role="group" aria-label="Period">
            <For each={periods}>{p =>
              <button type="button" disabled={busy()} aria-pressed={windowKey() === p}
                onClick={() => choosePeriod(p)}>{p}</button>}
            </For>
          </div>
          <button class="build-toggle" type="button" aria-label="Filter by release"
            aria-expanded={panel()==="release"} title="Filter by release" onClick={()=>{
              setDraftBuild(release());
              setPanel(panel()==="release" ? undefined : "release");
            }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <path d="M3 7h4m5 0h9M3 17h9m5 0h4"/><circle cx="9.5" cy="7" r="2.5"/><circle cx="14.5" cy="17" r="2.5"/>
            </svg>
            <Show when={release()}><span>{release()}</span></Show>
          </button>
          <button class="info-toggle" type="button" title="Report details"
            aria-expanded={panel()==="info"} onClick={()=>setPanel(panel()==="info" ? undefined : "info")}>
            <span classList={{warning: !!warning()}}>{warning() ? "Partial coverage" : "Data coverage"}</span>
            <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="M10 9v5m0-8v.2"/></svg>
          </button>
        </div>
        <Show when={panel()==="release"}>
          <form class="release-edit" aria-label="Release filter" onSubmit={e=>{e.preventDefault();applyBuild(draftBuild())}}>
            <label>Release<input placeholder="All builds" value={draftBuild()} onInput={e=>setDraftBuild(e.currentTarget.value)}/></label>
            <button class="primary" disabled={busy()}>Apply</button>
            <Show when={release()}><button type="button" disabled={busy()} onClick={()=>applyBuild("")}>Clear</button></Show>
          </form>
        </Show>
        <Show when={panel()==="info"}>
          <div class="overview-info">
            <Show when={report()}>{r=><>
              <div class="report-health" classList={{partial: !!warning(), pending: !warning() && !r().fresh}}>
                <strong>{warning() ? "Incomplete coverage" : r().fresh ? "Checks up to date" : "Delivery checks"}</strong>
                <Show when={warning()}>{reason => <span>{reason()}</span>}</Show>
                <Show when={r().missingProbes > 0}>
                  <span>Delivery was unconfirmed for {r().missingProbes} of {r().probeCount} test events in the past seven days. This check alone can’t tell us whether reader activity was lost.</span>
                </Show>
                <Show when={r().skippedProbes}>
                  <span>Scheduled checks skipped in the past seven days · {r().skippedProbes}</span>
                </Show>
                <Show when={r().receipts?.firstReport}>
                  {at => <span>First daily delivery check scheduled for {reportTime(at())}.</span>}
                </Show>
                <Show when={r().incompleteDates?.length}>
                  <span>Missing or incomplete delivery checks for {r().incompleteDates?.join(", ")} UTC.</span>
                </Show>
              </div>
              <dl class="report-facts">
                <div><dt>Data available</dt><dd>{reportTime(r().from)} – <span>{reportTime(r().to)}</span></dd></div>
                <div><dt>Last probe</dt><dd>{reportTime(r().visible)}</dd></div>
                <div><dt>Report load</dt><dd>{reportMs() ? reportMs() + " ms" : "Saved report"}</dd></div>
                <div><dt>Data scanned</dt><dd>{formattedBytes(r().bytes) ?? "Unknown"}</dd></div>
              </dl>
            </>}</Show>
          </div>
        </Show>
      </Show>
      <Show when={!props.reference && props.page !== "admin" && props.page !== "overview"}>
        <form class="query-bar" classList={{compact:!detailed}} aria-label="Report filters"
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
        >
          <label class="period">
            Period{" "}
            <select
              value={windowKey()}
              disabled={busy()}
              onChange={e => choosePeriod(e.currentTarget.value)}
            >
              <For each={periods}>
                {(x) => <option value={x} selected={x === windowKey()}>{x}</option>}
              </For>
            </select>
          </label>
          <Show when={detailed}>
            <label class="journey">
              Journey{" "}
              <select
                value={journey()}
                onChange={(e) => setJourney(e.currentTarget.value)}
              >
                <For
                  each={
                    props.page === "audio"
                      ? ["narration.start"]
                      : [
                          "reader.start",
                          "document.open",
                          "search.execute",
                          "feedback.send",
                        ]
                  }
                >
                  {(x) => <option value={x} selected={x === journey()}>{journeyLabels[x] ?? x}</option>}
                </For>
              </select>
            </label>
          </Show>
          <label class="build">
            Release{" "}
            <input
              placeholder="All builds"
              value={release()}
              onInput={(e) => setRelease(e.currentTarget.value)}
            />
          </label>
          <Show when={detailed}>
            <details class="population-filters" open={!!(outcome() || group() || Object.values(criteria()).some(Boolean))}>
              <summary>
                Chart filters ·{" "}
                {Object.values(criteria()).filter(Boolean).length + (outcome() ? 1 : 0)} active{group() ? " · grouped" : ""}
              </summary>
              <div>
            <label>
              Chart outcome{" "}
              <select
                value={outcome()}
                onChange={(e) => setOutcome(e.currentTarget.value)}
              >
                <option value="">All outcomes</option>
                <For
                  each={[
                    "success",
                    "failure",
                    "timeout",
                    "fallback",
                    "unknown",
                    "cancel",
                  ]}
                >
                  {(o) => <option>{o}</option>}
                </For>
              </select>
            </label>
            <label>
              Break down by{" "}
              <select
                value={group()}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  if (!value || value === secondGroup()) setSecondGroup("");
                  setGroup(value);
                }}
              >
                <option value="">None</option>
                <For each={dimensions}>
                  {(g) => <option value={g}>{g.replaceAll("_", " ")}</option>}
                </For>
              </select>
            </label>
            <Show when={group()}>
              <label>
                Then by{" "}
                <select
                  value={secondGroup()}
                  onChange={(e) => setSecondGroup(e.currentTarget.value)}
                >
                  <option value="">None</option>
                  <For each={dimensions.filter((g) => g !== group())}>
                    {(g) => <option value={g}>{g.replaceAll("_", " ")}</option>}
                  </For>
                </select>
              </label>
            </Show>
                <For each={dimensions}>
                  {(field) => (
                    <label>
                      {field.replaceAll("_", " ")}
                      <select
                        value={criteria()[field] ?? ""}
                        onChange={(e) =>
                          setCriteria({
                            ...criteria(),
                            [field]: e.currentTarget.value,
                          })
                        }
                      >
                        <option value="">All</option>
                        <For each={options[field]}>
                          {(value) => (
                            <option value={value}>
                              {value.replaceAll("_", " ")}
                            </option>
                          )}
                        </For>
                      </select>
                    </label>
                  )}
                </For>
              </div>
              <button type="button" onClick={() => { setCriteria({}); setOutcome(""); setGroup(""); setSecondGroup(""); }}>
                Clear chart filters
              </button>
            </details>
          </Show>
          <button class="primary" disabled={busy()}>Explore</button>
        </form>
        <Show when={cutoff()}>
          {(until) => (
            <p>
              Window ends at {time(until())}{" "}
              <button
                type="button"
                disabled={busy()}
                onClick={() => {
                  setCutoff(undefined);
                  history.replaceState(null, "", "#" + props.page);
                  void load();
                }}
              >
                Use latest data
              </button>
            </p>
          )}
        </Show>
      </Show>
      <Show when={busy()}>
        <Show when={report()} fallback={<Skeleton hero={props.page === "overview"} label="Loading report" />}>
          <span class="refresh-status" role="status">Refreshing report…</span>
        </Show>
      </Show>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={backup() && !report()}>
        <LiveSummary page={props.page} targets={[]} period={windowKey()} fallback />
      </Show>
      <Show when={!report() && trace().length}>
        <Show when={related()}>
          {(query) => (
            <button onClick={() => props.compareBuild?.(query())}>
              Compare attempts on build {query().release}
            </button>
          )}
        </Show>
        <Timeline rows={trace()} session={readerSession()} />
      </Show>
      <Show when={report()}>
        {(r) => (
          <>
            <Show when={props.page === "admin"}>
              <h2>Observability costs</h2>
              <div class="costs">
                <article>
                  <h3>Monthly estimate</h3>
                  <strong>{r().projectedCents == null ? "—" : "$" + (r().projectedCents! / 100).toFixed(2)}</strong>
                  <p>{r().projectedCents == null ? "Monthly spend estimate unavailable." : "Monthly target · $5"}</p>
                  <Show when={r().projectedCents != null}>
                    <progress max="500" value={r().projectedCents ?? 0} aria-label="Estimated observability costs" />
                  </Show>
                </article>
                <Reservation title="Dashboard queries" bytes={r().reservedBytes} limit={500} />
                <Reservation title="Scheduled checks" bytes={r().healthReservedBytes} limit={100} />
              </div>
              <Show when={!props.synthetic && r().canVerifyReadIdentity}>
                <VerifyReadIdentity />
              </Show>
              <Show when={r().continuousFrom}>
                {(at) => <p>Continuous Basin collection from {time(at())}. Daily cleanup keeps up to 12 months of events.</p>}
              </Show>
              <Show when={!props.synthetic && !r().continuousFrom && r().canReviewStorage}>
                <StorageSchedule />
              </Show>
              <Show when={r().streamUntil}>
                {(until) => (
                  <p
                    classList={{
                      stale:
                        Math.min(until(), r().sinkExpires ?? Infinity) <=
                        Date.now() + 7 * 86400000,
                    }}
                  >
                    Weekly collection configured until {time(until())}.
                    <Show when={r().sinkExpires}>
                      {(expiry) => (
                        <> Sink credential expires {time(expiry())}.</>
                      )}
                    </Show>{" "}
                    <Show
                      when={
                        (r().collectUntil ?? Infinity) <
                        Math.min(until(), r().sinkExpires ?? Infinity)
                      }
                      fallback="Rotate before the earlier deadline to keep receiving events."
                    >
                      <strong class="stale">
                        Collection{" "}
                        {r().collectUntil! <= Date.now() ? "stopped" : "stops"}{" "}
                        at {time(r().collectUntil!)}. Check the retention hold
                        before resuming.
                      </strong>
                    </Show>
                  </p>
                )}
              </Show>
              <Show when={!props.synthetic && r().billing !== undefined}>
                <Show when={r().billing} fallback={<p class="stale">Actual spending is unverified. No valid billing review is available.</p>}>
                  {(review) => <BillingReview review={review()} />}
                </Show>
              </Show>
              <h2>Collection and cost</h2>
              <Show when={r().receipts}>
                {(status) => (
                  <>
                    <h3>Intake today · UTC</h3>
                    <p classList={{ stale: status().incomplete }}>
                      {status().incomplete ? "Incomplete coverage. " : ""}
                      {status().last
                        ? "Latest valid batch today · " + time(status().last)
                        : "No valid batches recorded today."}
                    </p>
                    <Show when={status().today}>
                      {(sources) => (
                        <div class="scroll">
                          <Show
                            when={sources().some(
                              (row) =>
                                row.forecast != null &&
                                (row.capped ||
                                  (row.batches ?? 0) > row.forecast),
                            )}
                          >
                            <p role="status" class="stale">
                              Intake has reached the counter limit or exceeded
                              the daily batch forecast. Review the monthly cost
                              estimate.
                            </p>
                          </Show>
                          <table aria-label="Intake today">
                            <thead>
                              <tr>
                                <th>Producer</th>
                                <th>Batches</th>
                                <th>Valid</th>
                                <th>Sent</th>
                                <th>Accepted</th>
                                <th>Intake</th>
                              </tr>
                            </thead>
                            <tbody>
                              <For each={sources()}>
                                {(row) => (
                                  <tr>
                                    <th scope="row">{row.producer}</th>
                                    <td
                                      classList={{
                                        stale:
                                          row.forecast != null &&
                                          (row.batches ?? 0) > row.forecast,
                                      }}
                                    >
                                      {row.batches ?? "—"}
                                      {row.capped ? "+" : ""}
                                      {row.forecast != null
                                        ? " / " + row.forecast + " forecast"
                                        : ""}
                                    </td>
                                    <td>{row.submitted ?? "—"}</td>
                                    <td>{row.sent ?? "—"}</td>
                                    <td>{row.accepted ?? "—"}</td>
                                    <td
                                      classList={{
                                        stale:
                                          row.capped ||
                                          row.submitted !== row.accepted,
                                      }}
                                    >
                                      {row.capped
                                        ? "Counter capped"
                                        : row.submitted == null
                                          ? "No batches"
                                          : row.submitted === row.accepted
                                            ? "Accepted"
                                            : [
                                                row.submitted > row.sent! &&
                                                  row.submitted -
                                                    row.sent! +
                                                    " withheld",
                                                row.sent! > row.accepted! &&
                                                  row.sent! -
                                                    row.accepted! +
                                                    " unconfirmed",
                                              ]
                                                .filter(Boolean)
                                                .join(" · ")}
                                    </td>
                                  </tr>
                                )}
                              </For>
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Show>
                    <h3>
                      Storage comparison
                      {status().previous ? " · " + status().date + " UTC" : ""}
                    </h3>
                    <Show when={status().delivery}>
                      <p>Latest daily comparison · {scanSize(status().scanBytes)}</p>
                    </Show>
                    <Show
                      when={status().delivery?.journal?.some(
                        (row) =>
                          row.status !== "matched" && row.status !== "quiet",
                      )}
                    >
                      <p class="stale">
                        Stream delivery is incomplete. Check the journal below
                        before interpreting low counts.
                      </p>
                    </Show>
                    <Show when={status().correctionGap}>
                      <p class="stale">
                        Correction incomplete for {status().correctionGap} UTC.
                        Check that day’s receipts before comparing results.
                      </p>
                    </Show>
                    <Show
                      when={status().previous}
                      fallback={
                        <p>
                          {status().firstReport
                            ? "First full-day comparison scheduled for " +
                              new Date(status().firstReport!)
                                .toISOString()
                                .slice(0, 16)
                                .replace("T", " ") +
                              " UTC."
                            : status().retryPending
                              ? "Awaiting the daily retry scheduled for 02:15 UTC."
                              : status().overdue
                                ? "Daily comparison overdue."
                                : "Awaiting daily comparison."}
                        </p>
                      }
                    >
                      {(sources) => (
                        <div class="scroll">
                          <table aria-label="Event delivery">
                            <thead>
                              <tr>
                                <For
                                  each={[
                                    "Producer",
                                    "Valid",
                                    "Sent",
                                    "Accepted",
                                    "Visible",
                                    "Unique",
                                    "Status",
                                  ]}
                                >
                                  {(label) => <th scope="col">{label}</th>}
                                </For>
                              </tr>
                            </thead>
                            <tbody>
                              <For each={sources()}>
                                {(row) => (
                                  <tr>
                                    <th scope="row">{row.producer}</th>
                                    <td>{row.submitted ?? "—"}</td>
                                    <td>{row.sent ?? "—"}</td>
                                    <td>{row.accepted ?? "—"}</td>
                                    <td>{row.visible}</td>
                                    <td>{row.unique}</td>
                                    <td>
                                      {row.status === "quiet"
                                        ? "No receipt"
                                        : row.status}
                                    </td>
                                  </tr>
                                )}
                              </For>
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Show>
                    <p>
                      Accepted counts successful stream submissions. Visible
                      includes duplicates. Late arrivals and incomplete counters
                      can explain differences. Intake counters stop at 3,000
                      batches per producer per UTC day.
                    </p>
                    <Show when={status().delivery}>
                      {(report) => (
                        <>
                          <h3>Attempt coverage · {status().date} UTC</h3>
                          <p>
                            {status().correction} · Updated{" "}
                            {time(status().updated ?? 0)}. Requests ·{" "}
                            {report().requests.invalid} invalid ·{" "}
                            {report().requests.partial} partial ·{" "}
                            {report().requests.throttled} throttled ·{" "}
                            {report().requests.unavailable} unavailable. Each
                            counter stops at 1,000. Loss before intake is
                            unknown.
                          </p>
                          <Show when={report().journal}>
                            {(journal) => (
                              <>
                                <h3>Stream delivery</h3>
                                <p>
                                  Rows before deduplication, excluding probes.
                                  Unconfirmed sends may still arrive. A dash
                                  means no journal entry was recorded.
                                </p>
                                <div class="scroll">
                                  <table aria-label="Stream delivery by producer">
                                    <thead>
                                      <tr>
                                        <th>Producer</th>
                                        <th>Started</th>
                                        <th>Acknowledged</th>
                                        <th>Visible</th>
                                        <th>Status</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      <For each={journal()}>
                                        {(row) => (
                                          <tr>
                                            <td>{row.producer}</td>
                                            <td>{row.started ?? "—"}</td>
                                            <td>{row.acknowledged ?? "—"}</td>
                                            <td>{row.visible}</td>
                                            <td>{row.status}</td>
                                          </tr>
                                        )}
                                      </For>
                                    </tbody>
                                  </table>
                                </div>
                              </>
                            )}
                          </Show>
                          <Show
                            when={report().releases.length}
                            fallback={<p>No stored events for this day.</p>}
                          >
                            <div class="scroll">
                              <table aria-label="Attempts by release">
                                <thead>
                                  <tr>
                                    <For
                                      each={[
                                        "Producer",
                                        "Build",
                                        "Submitted",
                                        "Withheld",
                                        "Unconfirmed",
                                        "Accepted",
                                        "Rows",
                                        "Unique",
                                        "Delivery",
                                        "Duplicates",
                                        "Paired",
                                        "Missing finish",
                                        "Missing start",
                                        "Conflicts",
                                      ]}
                                    >
                                      {(label) => <th scope="col">{label}</th>}
                                    </For>
                                  </tr>
                                </thead>
                                <tbody>
                                  <For each={report().releases}>
                                    {(row) => (
                                      <tr>
                                        <th scope="row">{row.producer}</th>
                                        <td>{row.release}</td>
                                        <td>{row.submitted ?? "—"}</td>
                                        <td>
                                          {row.submitted == null ||
                                          row.sent == null
                                            ? "—"
                                            : row.submitted - row.sent}
                                        </td>
                                        <td>
                                          {row.sent == null ||
                                          row.accepted == null
                                            ? "—"
                                            : row.sent - row.accepted}
                                        </td>
                                        <td>{row.accepted ?? "—"}</td>
                                        <td>{row.visible}</td>
                                        <td>{row.visible - row.duplicates}</td>
                                        <td>
                                          {row.accepted == null
                                            ? "Unknown"
                                            : row.accepted !== row.visible
                                              ? "Row mismatch"
                                              : row.submitted !== row.sent ||
                                                  row.sent !== row.accepted
                                                ? "Intake gap"
                                                : "Matched"}
                                        </td>
                                        <td>{row.duplicates}</td>
                                        <td>{row.paired}</td>
                                        <td
                                          classList={{
                                            stale: row.missingFinish > 0,
                                          }}
                                        >
                                          {row.missingFinish}
                                        </td>
                                        <td
                                          classList={{
                                            stale: row.missingStart > 0,
                                          }}
                                        >
                                          {row.missingStart}
                                        </td>
                                        <td
                                          classList={{
                                            stale: row.conflicts > 0,
                                          }}
                                        >
                                          {row.conflicts}
                                        </td>
                                      </tr>
                                    )}
                                  </For>
                                </tbody>
                              </table>
                            </div>
                            <p>
                              Rows use receipt time. Withheld events never
                              reached the stream. Unconfirmed events were sent
                              without acknowledgement. Dashes indicate
                              unavailable build counters, including older or
                              capped days. Pairs count once on the starting
                              build and day. Single events do not require a
                              finish.
                            </p>
                          </Show>
                          <Show when={report().association}>
                            {(links) => (
                              <p
                                classList={{
                                  stale:
                                    !links().complete ||
                                    links().associated !== links().sessions,
                                }}
                              >
                                Activity day · {links().associated} of{" "}
                                {links().sessions} sessions linked to{" "}
                                {links().browsers} browsers · {links().active}{" "}
                                active browsers.{" "}
                                {links().complete
                                  ? "Unlinked sessions are excluded from growth."
                                  : "Incomplete day excluded from comparisons."}
                              </p>
                            )}
                          </Show>
                        </>
                      )}
                    </Show>
                  </>
                )}
              </Show>
              <Show when={r().cleanup}>
                {(status) => (
                  <p classList={{ stale: !status().current }}>
                    Support link cleanup ·{" "}
                    {status().current ? "current" : "check needed"} · Last run{" "}
                    {time(status().checked)} · Last full pass{" "}
                    {time(status().completed)}
                  </p>
                )}
              </Show>
              <Show when={!r().fresh}>
                <p class="stale" role="status">
                  Collection health is unconfirmed. Check the latest probe and delivery totals.
                </p>
              </Show>
              <div class="health-grid">
              <article><h3>Delivery checks</h3>
              <p>
                Last check {time(r().checked)} · Last attempt{" "}
                {time(r().lastAttempt)}
                <Show when={r().oldestOutstanding}>
                  {" "}
                  · Oldest missing probe {time(r().oldestOutstanding)}
                </Show>
              </p>
              <p>
                Refused batches recorded today (UTC) ·{" "}
                {r().refusedToday.invalid} invalid · {r().refusedToday.limited}{" "}
                throttled · {r().refusedToday.unavailable} unavailable. Counts
                are lower bounds, capped at 1,000 each. Partially accepted
                batches · {r().partialToday ?? 0}.
              </p>
              <p>{budgetNotes[r().budgetState ?? ""]}</p>
              <Show when={r().remainingProbeBytes != null}>
                <p
                  classList={{
                    stale:
                      r().healthReservedBytes + (r().remainingProbeBytes ?? 0) >
                      100e9,
                  }}
                >
                  Scheduled checks could reserve another{" "}
                  {((r().remainingProbeBytes ?? 0) / 1e9).toFixed(2)} GB before
                  month end.
                  <Show
                    when={
                      r().healthReservedBytes + (r().remainingProbeBytes ?? 0) >
                      100e9
                    }
                  >
                    {" "}
                    The 100 GB allowance may run out early. Review scan sizes
                    before relying on probe coverage.
                  </Show>
                </p>
              </Show>
              </article>
              <article><h3>Probe visibility</h3>
              <p
                classList={{
                  stale:
                    !r().fresh ||
                    !r().scheduledCoverage ||
                    r().scheduledCoverage!.timely /
                      r().scheduledCoverage!.intervals <
                      0.95 ||
                    r().skippedProbes !== 0 ||
                    !!r().missingProbes ||
                    !r().probeCount ||
                    r().visibleByTen / r().probeCount < 0.95,
                }}
              >
                {r().probeCount
                  ? `${r().visibleByTen} of ${r().probeCount} attempted probes visible within ten minutes (${((100 * r().visibleByTen) / r().probeCount).toFixed(1)}%). ${r().missingProbes} unseen.`
                  : "No probe attempts have reached the ten-minute mark."}{" "}
                {r().skippedProbes == null
                  ? "Schedule coverage unknown."
                  : `${r().skippedProbes} scheduled intervals without an attempt.`}{" "}
                {r().probeWindowComplete
                  ? "Last seven days."
                  : "Partial seven-day window."}{" "}
                <Show
                  when={r().scheduledCoverage}
                  fallback="Interval coverage unavailable."
                >
                  {(coverage) => (
                    <strong>
                      {coverage().timely} of {coverage().intervals} complete
                      intervals on time
                      {" ("}
                      {(
                        (100 * coverage().timely) /
                        coverage().intervals
                      ).toFixed(1)}
                      %).
                    </strong>
                  )}
                </Show>{" "}
                Target 95%. Only the first attempt per interval counts.
                <Show when={r().probeQueryMs != null || r().probeScanBytes != null}>
                  {" "}Latest probe query
                  <Show when={r().probeQueryMs != null}>
                    {" "}took {r().probeQueryMs} ms
                  </Show>
                  {" · "}{scanSize(r().probeScanBytes)}.
                </Show>
              </p>
              </article></div>
              <Show when={r().configuredTableBytes === null}>
                <p class="stale">
                  SQL paused. Set a positive table size estimate.
                </p>
              </Show>
              <Show
                when={
                  (r().observedTableBytes ?? 0) >
                  (r().configuredTableBytes ?? Infinity)
                }
              >
                <p class="stale">
                  A scan exceeded the table size estimate. Reservations now use
                  at least {Math.ceil((r().observedTableBytes ?? 0) / 1e6)} MB
                  per table. Review weekly storage and the monthly cost
                  estimate.
                </p>
              </Show>
              <Show when={r().agentReservedBytes != null}>
                <p>Agent reservations · {((r().agentReservedBytes ?? 0) / 1e9).toFixed(2)} of 10 GB
                  this month. Agent scans also count toward exploration.</p>
              </Show>
            </Show>
            <Show when={props.page !== "admin"}>
              <Show when={props.page !== "overview" || !!props.reference}>
              <p class="report-time">
                {reportTime(r().from)} – {reportTime(r().to)} ·{" "}
                {!warning()
                  ? "Latest probe"
                  : awaitingFirstCheck(r()) ? "First daily check scheduled for " + reportTime(r().receipts!.firstReport!) + " · last probe" : "Incomplete coverage · last probe"}{" "}
                {reportTime(r().visible)} · {reportMs() ? `Report loaded in ${reportMs()} ms` : "Saved report"} ·{" "}
                {scanSize(r().bytes)}
              </p>
              <Show when={r().incompleteDates?.length}>
                <p class="coverage-note">
                  Missing or incomplete delivery checks for{" "}
                  {r().incompleteDates?.join(", ")} UTC.
                </p>
              </Show>
              </Show>
              <Objectives
                report={r()}
                page={props.page}
                canSeeFeedback={props.canSeeFeedback}
                open={props.open}
                focus={focus()}
                select={(name) => {
                  setFocus(name);
                  const j =
                    name === "narration.cached" ? "narration.start" : name;
                  if (j !== journey()) {
                    setJourney(j);
                    void load();
                  }
                }}
              />
            </Show>
            <Show when={detailed}>
              <Show when={r().indicators.find((s) => s.name === focus())}>
                {(s) => (
                  <>
                    <h2>{journeyLabels[s().name] ?? s().name} · Error budget</h2>
                    <div class="budget-grid">
                      <article>
                        <Show
                          when={
                            r().burndown?.[focus()]?.length
                              ? r().burndown?.[focus()]
                              : undefined
                          }
                          fallback={
                            <p>Burndown unavailable for this cohort.</p>
                          }
                        >
                          {(series) => (
                            <Burndown series={series()} period={r().window} />
                          )}
                        </Show>
                      </article>
                      <Burn indicator={s()} fresh={r().fresh} />
                    </div>
                  </>
                )}
              </Show>
              <Show when={!props.synthetic}>
                <DailyTrend journey={focus()} />
              </Show>
              <h2>Investigate {journeyLabels[r().journey]?.toLowerCase() ?? r().journey}</h2>
              <p>
                {time(r().from)} – {time(r().to)}　
                <Show when={!props.synthetic}>
                  <button onClick={() => saveView(r())}>
                    Copy investigation link
                  </button>
                </Show>
              </p>
              <p>
                Expand a journey for investigation steps and limits. Reports use
                five-minute cutoffs. {r().health.pending} pending ·{" "}
                {r().health.orphans} missing starts · {r().health.duplicates}{" "}
                duplicates
              </p>{" "}
              <div class="scroll">
                <table>
                  <thead>
                    <tr>
                      <For
                        each={[
                          "Journey",
                          "Good",
                          "Miss",
                          "Unknown",
                          "Excluded",
                          "Observed",
                          "Coverage",
                          "Conservative",
                          "Target",
                        ]}
                      >
                        {(h) => <th>{h}</th>}
                      </For>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={r().indicators}>
                      {(s) => (
                        <tr>
                          <td>
                            <details>
                              <summary>
                                {s.name}{" "}
                                {s.notice || s.reviews?.length
                                  ? "· Review"
                                  : ""}
                              </summary>
                              <p
                                style={{
                                  "max-width": "32ch",
                                  "white-space": "normal",
                                }}
                              >
                                {reviewGuide[s.name]}
                              </p>
                              <Show when={s.notice}>
                                <p>
                                  Elevated error budget use in both recent
                                  windows.
                                </p>
                              </Show>
                              <Show when={s.reviews?.length}>
                                <p>
                                  Settled misses in this report · up to 24 hours
                                  and 10 groups
                                </p>
                                <For each={s.reviews}>
                                  {(item) => (
                                    <p>
                                      {item.count} × {item.family} ·{" "}
                                      {item.release}
                                      {item.newFamily
                                        ? " · absent in previous day"
                                        : ""}
                                    </p>
                                  )}
                                </For>
                              </Show>
                            </details>
                          </td>
                          <td>{s.good}</td>
                          <td>{s.bad}</td>
                          <td>{s.unknown}</td>
                          <td>{s.excluded}</td>
                          <td>{pct(s.observed)}</td>
                          <td>{pct(s.coverage)}</td>
                          <td>{pct(s.conservative)}</td>
                          <td>
                            {pct(s.target)} in {s.ms / 1000}s
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
              <details>
                <summary>Shadow budgets and cancellations</summary>
                <p>
                  Burn shows confirmed misses divided by allowed misses. The
                  upper bound includes unresolved attempts. A cancellation
                  before the deadline is excluded. A later stop counts as a
                  miss.
                </p>
                <p>
                  Shadow thresholds · 6× for both 1 and 6 hours, or 3× for both
                  6 and 24 hours. Each window needs 50 eligible attempts, three
                  misses, 98% coverage and healthy probes. No paging. A dash
                  means incomplete time coverage or no attempts.
                </p>
                <Show when={!r().fresh}>
                  <p class="stale">
                    Coverage is incomplete. Review notices are suspended.
                  </p>
                </Show>
                <div class="scroll">
                  <table aria-label="Shadow budgets">
                    <thead>
                      <tr>
                        <For
                          each={[
                            "Journey",
                            "Eligible",
                            "Cancelled",
                            "Allowed misses",
                            "Burn",
                            "Upper bound",
                            "1 h",
                            "6 h",
                            "24 h",
                          ]}
                        >
                          {(name) => <th>{name}</th>}
                        </For>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={r().indicators}>
                        {(s) => (
                          <tr>
                            <th scope="row">{s.name}</th>
                            <td>{s.n}</td>
                            <td>{s.cancelled}</td>
                            <td>{s.n ? s.allowed.toFixed(2) : "—"}</td>
                            <td>
                              {s.burn == null ? "—" : s.burn.toFixed(2) + "×"}
                            </td>
                            <td>
                              {s.upper == null ? "—" : s.upper.toFixed(2) + "×"}
                            </td>
                            <For each={s.windows ?? [null, null, null]}>
                              {(w) => (
                                <td>
                                  {w?.burn == null
                                    ? "—"
                                    : w.burn.toFixed(2) +
                                      "× · " +
                                      w.bad +
                                      "/" +
                                      w.n +
                                      " · " +
                                      pct(w.coverage)}
                                </td>
                              )}
                            </For>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </details>
              <h2>{journeyLabels[r().journey] ?? r().journey} · Latency</h2>
              <p>
                {r().definition} · {r().eligible} eligible attempts ·{" "}
                {r()
                  .filters?.map(
                    (f) => f.field.replaceAll("_", " ") + " = " + f.value,
                  )
                  .join(" · ") || "no chart filters"}
                . Chart filters apply to latency, comparisons within the chart
                and examples only.
              </p>
              <For each={Object.entries(r().outcomes)}>
                {([k, n]) => (
                  <p>
                    {k}{" "}
                    <meter
                      min="0"
                      max={Math.max(1, r().eligible)}
                      value={n}
                      aria-label={k}
                    />{" "}
                    {n}
                  </p>
                )}
              </For>
              <Show when={r().group_by?.length}>
                <div class="scroll">
                  <table>
                    <thead>
                      <tr>
                        <For each={r().group_by}>{(key) => <th>{key}</th>}</For>
                        <th>Eligible</th>
                        <th>Good</th>
                        <th>Miss</th>
                        <th>Unknown</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={r().groups}>
                        {(g) => (
                          <tr>
                            <For each={r().group_by}>
                              {(key) => <td>{g.values[key] ?? "Missing"}</td>}
                            </For>
                            <td>{g.n}</td>
                            <td>{g.good}</td>
                            <td>{g.bad}</td>
                            <td>{g.unknown}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </Show>
              <p>
                Milliseconds, from oldest to newest in twelve equal intervals.
                Missing durations are excluded.
              </p>
              <div class="scroll">
                <table aria-label="Attempt counts by duration and time">
                  <tbody>
                    <For each={[...r().distribution].reverse()}>
                      {(b) => (
                        <tr>
                          <th>{b.ms}+</th>
                          <For each={b.counts}>
                            {(n, i) => (
                              <td
                                style={{
                                  background:
                                    "rgba(225,151,74," +
                                    Math.min(0.65, Math.log1p(n) * 0.23) +
                                    ")",
                                }}
                              >
                                {n ? (
                                  <button
                                    disabled={busy()}
                                    aria-pressed={
                                      b.ms === r().band && i() === r().slot
                                    }
                                    aria-label={
                                      n +
                                      " attempts from " +
                                      time(
                                        r().from +
                                          ((r().to - r().from) * i()) / 12,
                                      ) +
                                      " at least " +
                                      b.ms +
                                      " ms"
                                    }
                                    onClick={() => {
                                      restore(r());
                                      setWindow(r().window);
                                      setRelease(r().release || "");
                                      setJourney(r().journey);
                                      void load(undefined, {
                                        until: r().to,
                                        band: b.ms,
                                        slot: i(),
                                      });
                                    }}
                                  >
                                    {n}
                                  </button>
                                ) : (
                                  "·"
                                )}
                              </td>
                            )}
                          </For>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
              <h2>
                {r().band == null
                  ? "What differs for missed attempts?"
                  : "Selected interval " +
                    ((r().slot ?? 0) + 1) +
                    " · " +
                    r().band +
                    " ms bucket"}
              </h2>
              <Show
                when={r().comparison}
                fallback={
                  <p class="stale">
                    Delivery is incomplete. Cohort and release comparisons are
                    withheld for this period.
                  </p>
                }
              >
                {(comparison) => (
                  <>
                    <p>
                      {comparison().selected} selected · {comparison().baseline}{" "}
                      comparison attempts.{" "}
                      {comparison().sparse
                        ? "Too few examples to rank differences."
                        : "Differences are associations only."}
                    </p>
                    <For each={comparison().values.slice(0, 8)}>
                      {(v) => (
                        <p>
                          {v.field} · {v.value} — {v.x} selected (
                          {pct(v.selectedShare)}
                          ), {v.y} comparison ({pct(v.baselineShare)}){" "}
                          {v.delta != null
                            ? "(" +
                              (v.delta * 100).toFixed(1) +
                              " percentage points)"
                            : ""}
                        </p>
                      )}
                    </For>
                  </>
                )}
              </Show>
              <Show when={r().deployments?.length}>
                <h2>Reader deployments</h2>
                <ul>
                  <For each={r().deployments}>
                    {(item) => (
                      <li>
                        {time(item.at)} ·{" "}
                        {item.rollback ? "Rolled back to" : "Deployed"}{" "}
                        {item.build}
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <Show when={r().releaseComparisons?.length}>
                <h2>Before and after deployment</h2>
                <p>
                  {r().journey} · {r().definition} · all outcomes and entry
                  points. Equal periods on each side of the change include only
                  starts on the build deployed at that time. Open attempts get a
                  delivery grace period. Traffic mix may differ.
                </p>
                <For each={r().releaseComparisons}>
                  {(pair) => (
                    <details>
                      <summary>
                        {pair.rollback ? "Rollback" : "Deployment"} ·{" "}
                        {time(pair.after.from)} ·{" "}
                        {pair.incompatible
                          ? "Measurement definitions differ"
                          : pair.sparse
                            ? "Limited evidence"
                            : ((pair.change ?? 0) > 0 ? "+" : "") +
                              ((pair.change ?? 0) * 100).toFixed(1) +
                              " percentage points"}
                      </summary>
                      <div style={{ "overflow-x": "auto" }}>
                        <table aria-label="Release comparison">
                          <thead>
                            <tr>
                              <For
                                each={[
                                  "Build",
                                  "From",
                                  "Until",
                                  "Eligible",
                                  "Good",
                                  "Miss",
                                  "Unknown",
                                  "Excluded",
                                  "Good / eligible",
                                ]}
                              >
                                {(label) => <th scope="col">{label}</th>}
                              </For>
                            </tr>
                          </thead>
                          <tbody>
                            <For each={[pair.before, pair.after]}>
                              {(item, i) => (
                                <tr>
                                  <th scope="row">
                                    {i() ? "After" : "Before"} · {item.build}
                                  </th>
                                  <td>{time(item.from)}</td>
                                  <td>{time(item.to)}</td>
                                  <td>{item.n}</td>
                                  <td>{item.good}</td>
                                  <td>{item.bad}</td>
                                  <td>{item.unknown}</td>
                                  <td>{item.excluded}</td>
                                  <td>
                                    {pair.incompatible || pair.sparse
                                      ? "—"
                                      : pct(item.conservative)}
                                  </td>
                                </tr>
                              )}
                            </For>
                          </tbody>
                        </table>
                      </div>
                      <Show when={pair.sparse}>
                        <p>
                          At least five eligible starts per build are needed to
                          compare rates.
                        </p>
                      </Show>
                    </details>
                  )}
                </For>
              </Show>
              <Show when={r().releases.length}>
                <h2>Releases in this window</h2>
                <p>
                  First observed start per reader build. Unregistered builds
                  appear as unknown.
                </p>
                <For each={r().releases}>
                  {(item) => (
                    <button
                      class="attempt"
                      disabled={busy()}
                      onClick={() => {
                        restore(r());
                        setWindow(r().window);
                        setJourney(r().journey);
                        setRelease(item.name);
                        void load(undefined, { until: r().to });
                      }}
                    >
                      {time(item.first)} · {item.name} · {item.starts} starts
                    </button>
                  )}
                </For>
              </Show>
              <Show when={props.page === "reading"}>
                {" "}
                <Show when={r().library?.length}>
                  <h2>From library to document</h2>
                  <p>
                    Compare steps and backtracking across releases on the same
                    platform. Steps include the final tap and reset after two
                    minutes of inactivity or another document open. Counts stop
                    at 100. Background tabs and visits without an open attempt
                    are excluded.
                  </p>
                  <div class="scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Platform</th>
                          <th>Opened</th>
                          <th>Attempts</th>
                          <th>Unknown</th>
                          <th>Steps per attempt</th>
                          <th>Backtracks</th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={r().library}>
                          {(g) => (
                            <tr>
                              <td>{g.platform}</td>
                              <td>{g.opened}</td>
                              <td>{g.attempts}</td>
                              <td>{g.unknown}</td>
                              <td>{(g.steps / g.attempts).toFixed(1)}</td>
                              <td>{g.backtracks}</td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                </Show>
                <Show when={r().searches}>
                  {(searches) => (
                    <>
                      <h2>What happens after a search?</h2>
                      <p>
                        First action within two minutes of submission, across
                        the selected release and time window.{" "}
                        {searches().pending} recent searches are still settling.
                      </p>
                      <Show
                        when={searches().groups.length}
                        fallback={<p>No settled searches in this window.</p>}
                      >
                        <div class="scroll">
                          <table aria-label="Search outcomes">
                            <thead>
                              <tr>
                                <For
                                  each={[
                                    "Mode",
                                    "Submitted",
                                    "Result opened",
                                    "First result opened",
                                    "Submitted again",
                                    "Empty results",
                                  ]}
                                >
                                  {(name) => <th>{name}</th>}
                                </For>
                              </tr>
                            </thead>
                            <tbody>
                              <For each={searches().groups}>
                                {(g) => (
                                  <tr>
                                    <th scope="row">{g.mode}</th>
                                    <td>{g.submitted}</td>
                                    <td>
                                      {g.opened} · {pct(g.opened / g.submitted)}
                                    </td>
                                    <td>{g.first}</td>
                                    <td>
                                      {g.resubmitted} ·{" "}
                                      {pct(g.resubmitted / g.submitted)}
                                    </td>
                                    <td>
                                      {g.known
                                        ? g.empty +
                                          " / " +
                                          g.known +
                                          " · " +
                                          pct(g.empty / g.known)
                                        : "—"}
                                    </td>
                                  </tr>
                                )}
                              </For>
                            </tbody>
                          </table>
                        </div>
                        <p>
                          Opening a result records the choice. A reader may find
                          an answer without opening anything. Repeat submissions
                          can include unchanged searches. Empty results use only
                          successful searches with a known result count.
                        </p>
                      </Show>
                    </>
                  )}
                </Show>
              </Show>
              <Show when={props.page === "audio"}>
                <h2>Listening continuity</h2>
                <Show when={r().continuityWindows}>
                  <div class="scroll">
                    <table aria-label="Listening burn rates">
                      <thead>
                        <tr>
                          <th>Window</th>
                          <th>Stalled</th>
                          <th>Intended</th>
                          <th>Burn</th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={r().continuityWindows}>
                          {(w, i) => (
                            <tr>
                              <th scope="row">{[1, 6, 24][i()]} h</th>
                              <td>
                                {w ? (w.stalled / 1000).toFixed(2) + " s" : "—"}
                              </td>
                              <td>
                                {w
                                  ? (w.intended / 1000).toFixed(2) + " s"
                                  : "—"}
                              </td>
                              <td>
                                {w?.burn == null
                                  ? "—"
                                  : w.burn.toFixed(2) + "×"}
                              </td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                  <p>
                    1× uses the full stall allowance of one second per 100
                    seconds of intended playback. A dash means the window is
                    unavailable or no playback was measured.
                  </p>
                  <Show when={!r().fresh}>
                    <p class="stale">
                      Partial coverage. These rates describe recorded time only.
                    </p>
                  </Show>
                </Show>
                <Show when={r().burndown?.continuity}>
                  {(series) => (
                    <Burndown series={series()} period={r().window} listening />
                  )}
                </Show>
                <Show when={!props.synthetic}>
                  <DailyTrend journey="continuity" />
                </Show>
                <p>
                  <Show
                    when={r().listening?.intended}
                    fallback="No measurable listening time."
                  >
                    {pct(r().continuity)} continuity ·{" "}
                    {(r().listening.stalled / 1000).toFixed(1)} s stalled across{" "}
                    {(r().listening.intended / 1000).toFixed(1)} s of measured
                    foreground playback · 99% trial target.
                    <Show when={r().listening.interruptions != null}>
                      {" "}
                      {r().listening.interruptions} observed interruptions.
                    </Show>
                  </Show>{" "}
                  Device speech and hidden tabs are excluded. Position is a
                  proxy for sound. Stalls include waits between sentences when
                  lost progress exceeds half a second.
                  <Show when={r().listening?.hidden}>
                    {" "}
                    {((r().listening.hidden ?? 0) / 1000).toFixed(1)} s in
                    hidden tabs went unmeasured. Only completed intervals under
                    30 minutes are recorded.
                  </Show>
                </p>
              </Show>
              <h2>Recorded operations</h2>
              <p>
                <For each={Object.entries(r().activity)}>
                  {(e) => (
                    <span>
                      {e[0]} · {e[1]}　
                    </span>
                  )}
                </For>
              </p>
              <Show when={props.page === "audio" && r().generation}>
                {(summary) => (
                  <section aria-label="Narration generation">
                    <h3>Narration generation</h3>
                    <p>
                      {summary().jobs} distinct jobs · {summary().retried}{" "}
                      retried · {summary().reported} with reported cost ·{" "}
                      {summary().repeated} with multiple cost reports
                    </p>
                    <Show when={summary().unresolved || summary().unlinked}>
                      <p>
                        {summary().unresolved}{" "}
                        {summary().unresolved === 1 ? "job" : "jobs"} with
                        incomplete or uncertain cost evidence ·{" "}
                        {summary().unlinked} unlinked events. Attempts and
                        settlements can fall in different time windows.
                      </p>
                    </Show>
                  </section>
                )}
              </Show>
              <Show when={r().breakdown?.length}>
                <details>
                  <summary>Operation details</summary>
                  <p>
                    Counts cover the selected time and release. One document can
                    change state several times. Charge counts describe
                    reservations and cannot establish a dollar cost. Manifest
                    counts describe the first version offered. Narration starts
                    show the version selected for the opening passage when the
                    reader could identify it. Start controls and recording versions
                    describe the same attempts. Automatic restarts are excluded
                    from the startup objectives.
                  </p>
                  <div class="scroll">
                    <table aria-label="Operation details">
                      <thead>
                        <tr>
                          <th>Operation</th>
                          <th>Detail</th>
                          <th>Total</th>
                          <th>Failed</th>
                          <th>Cancelled</th>
                          <th>Unknown</th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={r().breakdown}>
                          {(item) => (
                            <tr>
                              <td>{item.name}</td>
                              <td>{(item.name === "narration.start" && playbackIntent(item.value)) || item.value.replaceAll("_", " ")}</td>
                              <td>{item.total}</td>
                              <td>{item.failed}</td>
                              <td>{item.cancelled}</td>
                              <td>{item.unknown}</td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                </details>
              </Show>
              <Show when={r().canInspect || trace().length}>
                <h2>Inspect an attempt</h2>
                <Show when={r().canInspect}>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void load(ref());
                    }}
                  >
                    <input
                      aria-label="Trace reference"
                      placeholder="Trace reference"
                      pattern="[a-f0-9]{32}"
                      required
                      value={ref()}
                      onInput={(e) => setRef(e.currentTarget.value)}
                    />
                    <button disabled={busy()}>Look up</button>
                  </form>
                </Show>
                <Show when={trace().length}>
                  <Timeline rows={trace()} session={readerSession()} />
                </Show>
                <For each={r().examples}>
                  {(item) => (
                    <button
                      class="attempt"
                      onClick={() => {
                        setRef(item.trace_id);
                        void load(item.trace_id);
                      }}
                    >
                      <Show when={item.document}>{d=><strong>{d().code} · {d().title} — </strong>}</Show>
                      {time(item.started)} · {item.release} · {item.grade} ·{" "}
                      {item.duration_ms ?? "—"} ms
                    </button>
                  )}
                </For>
              </Show>
            </Show>{" "}
          </>
        )}
      </Show>
    </section>
  );
}

function Timeline(props: { rows: EventRow[]; session?: ReaderSession }) {
  const rows = props.rows;
  const start = (e: EventRow) => e.occurred_at_ms - (e.duration_ms ?? 0);
  const left = Math.min(...rows.map(start));
  const span = Math.max(1, ...rows.map((e) => e.occurred_at_ms - left));
  const readerTrace = rows.find((r) => r.producer === "reader")?.trace_id;
  const spans = new Map<string, { label: string; phases: Set<string> }>();
  const producers = new Map<string, EventRow[]>();
  for (const row of rows) {
    const key = row.trace_id + "/" + row.span_id;
    if (!spans.has(key)) spans.set(key, { label: row.name, phases: new Set() });
    spans.get(key)!.phases.add(row.phase);
    if (!producers.has(row.producer)) producers.set(row.producer, []);
    producers.get(row.producer)!.push(row);
  }
  function relationships(row: EventRow) {
    const notes: string[] = [];
    const phases = spans.get(row.trace_id + "/" + row.span_id)!.phases;
    if (row.phase === "start" && !phases.has("finish"))
      notes.push("Finish missing");
    if (row.phase === "finish" && !phases.has("start"))
      notes.push("Start missing");
    if (row.trace_job) notes.push("Job " + row.trace_job);
    if (row.parent_span_id || row.linked_span_id) {
      const parent = spans.get(
        (row.linked_trace_id ?? row.trace_id) +
          "/" +
          (row.linked_span_id ?? row.parent_span_id),
      );
      const relation = row.linked_span_id ? "Linked to " : "Child of ";
      notes.push(parent ? relation + parent.label : "Parent missing");
    } else if (
      !row.trace_job &&
      row.producer === "audio" &&
      row.trace_id !== readerTrace
    ) {
      notes.push("Detached work");
    }
    return notes.join(" · ");
  }
  return (
    <div class="scroll">
      <Show when={props.session}>
        <p classList={{ stale: props.session !== "single" }}>
          {props.session === "single"
            ? "One reader session"
            : props.session === "mixed"
              ? "Multiple reader sessions. Check the events separately."
              : "Reader session unconfirmed"}
          {" · "}
          {time(left)}
        </p>
      </Show>
      <p>
        Grouped by producer. Clock differences can affect order. Missing events
        may be outside this window.
      </p>
      <table aria-label="Trace timeline">
        <thead>
          <tr>
            <th>Operation</th>
            <th>Start</th>
            <th>Duration</th>
            <th>Outcome and links</th>
          </tr>
        </thead>
        <For each={[...producers]}>
          {([producer, events]) => (
            <tbody>
              <tr>
                <th colSpan={4} scope="rowgroup">
                  {producer}
                </th>
              </tr>
              <For each={events.sort((a, b) => start(a) - start(b))}>
                {(event) => (
                  <tr>
                    <td>
                      {event.name} · {event.phase}
                      <Show when={event.producer === "reader"}>
                        <div>Build {event.release || "unknown"}</div>
                      </Show>
                      <div
                        aria-hidden="true"
                        style={{
                          height: "4px",
                          background: "currentColor",
                          "min-width": "2px",
                          width: (100 * (event.duration_ms ?? 0)) / span + "%",
                          "margin-left":
                            (100 * (start(event) - left)) / span + "%",
                        }}
                      />
                    </td>
                    <td>+{start(event) - left} ms</td>
                    <td>
                      {event.duration_ms == null
                        ? "—"
                        : event.duration_ms + " ms"}
                    </td>
                    <td>
                      <Show when={event.document}>{d=><div><strong>{d().code} · {d().title}</strong></div>}</Show>
                      {event.outcome} {evidence(event)}
                      <div>{relationships(event)}</div>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          )}
        </For>
      </table>
    </div>
  );
}

// Fetch may split a line at any byte, including inside a Unicode character.
async function readRefresh(res: Response, paint: (report: Report)=>void, clear: ()=>void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  for (;;) {
    const {done,value} = await reader.read();
    if (done) throw Error("Incomplete refresh");
    pending += decoder.decode(value,{stream:true});
    let end;
    while ((end = pending.indexOf("\n")) !== -1) {
      const item = JSON.parse(pending.slice(0,end));
      pending = pending.slice(end+1);
      if (item.error) {
        clear();
        if (item.error === 401 || item.error === 403) startSnapshots();
        throw Error(String(item.error));
      }
      if (!item.report) throw Error("Missing report");
      if (!item.at) return item.report;
      paint(item.report);
    }
  }
}
