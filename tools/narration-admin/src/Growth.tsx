import { ActivityPlaceholder } from "./ActivityPlaceholder";
import { snapshot, startSnapshots } from "./snapshots";
import { Skeleton } from "./Skeleton";
import { createSignal, For, Show, onMount, onCleanup } from "solid-js";

type Total = number | null;
type Cohort = {
  missingCohortDays?: number;
  n: Total;
  returned: Total;
  status: "ready" | "pending" | "incomplete";
};
const periods = {
  d1: "Day 1",
  d7: "Day 7",
  d30: "Day 30",
  w2: "Days 7–13",
  w3: "Days 14–20",
  w4: "Days 21–27",
};
type GrowthSnapshot = {
  version: 1;
  updated: number;
  through: string;
  dau: Total;
  wau: Total;
  mau: Total;
  returning: Total;
  previousReturning: Total;
  weekly: { new: Total; retained: Total; reactivated: Total; previous: Total };
  activation: {
    n: Total;
    activated: Total;
    open: Total;
    lookup: Total;
    play: Total;
  };
  retention: Record<keyof typeof periods, Cohort>;
  clips?: Record<string,number> | null;
  sharing: {
    intent: Total;
    copy: Total;
    handoff: Total;
    cancel: Total;
    landing: Total;
    activated: Total;
  };
  coverage: { sessions: Total; mapped: Total; days: number };
  engagement: {
    reading_ms: Total;
    listening_ms: Total;
    combined_ms: Total;
    engaged: Total;
    at30: Total;
    at120: Total;
    lookup?: Total;
    save?: Total;
    share?: Total;
  };
};
const num = (v: Total) => (v == null ? "—" : v.toLocaleString("en"));
const mins = (v: Total) =>
  v == null
    ? "—"
    : (v / 60000).toLocaleString("en", { maximumFractionDigits: 1 }) + " min";
const rate = (n: Total, d: Total) =>
  n == null || d == null
    ? "—"
    : d === 0
      ? "No eligible browsers"
      : num(n) + " / " + num(d) + " · " + ((100 * n) / d).toFixed(1) + "%";
const delta = (now: Total, prev: Total) =>
  now == null || prev == null
    ? "Comparison pending"
    : (now > prev ? "+" : "") + num(now - prev) + " vs previous 7 days";
const stamp = (v: number) =>
  new Date(v).toLocaleString("en", { timeZone: "UTC" }) + " UTC";
function Values(props: { items: [string, string, string?][] }) {
  return (
    <div class="growth-cards">
      <For each={props.items}>
        {(item) => (
          <div>
            {item[0]}
            <strong>{item[1]}</strong>
            {item[2]}
          </div>
        )}
      </For>
    </div>
  );
}
function Cohorts(props: { snapshot: GrowthSnapshot }) {
  return (
    <>
      <h3>Return by first observed day</h3>
      <p>
        Each row includes only browsers whose full return window has elapsed.
        Weekly rows count a return on any day in the range.
      </p>
      <div class="scroll">
        <table aria-label="Browser retention">
          <thead>
            <tr>
              <th>Return window</th>
              <th>Returned / eligible</th>
              <th>Retention</th>
            </tr>
          </thead>
          <tbody>
            <For each={Object.entries(periods)}>
              {([key, label]) => {
                const cohort = () =>
                  props.snapshot.retention[key as keyof typeof periods];
                const ready = () =>
                  cohort()?.status === "ready" &&
                  cohort().n != null &&
                  cohort().returned != null;
                return (
                  <tr>
                    <th scope="row">{label}</th>
                    <td>
                      {ready()
                        ? rate(cohort().returned, cohort().n)
                        : cohort()?.status === "pending"
                          ? "Pending"
                          : cohort()?.missingCohortDays
                            ? `Incomplete · ${cohort().missingCohortDays} missing cohort day${cohort().missingCohortDays === 1 ? "" : "s"}`
                            : "Incomplete"}
                    </td>
                    <td>
                      <Show when={ready() && cohort().n}>
                        <meter
                          aria-label={label + " retention"}
                          min={0}
                          max={cohort().n!}
                          value={cohort().returned!}
                        />
                      </Show>
                    </td>
                  </tr>
                );
              }}
            </For>
          </tbody>
        </table>
      </div>
    </>
  );
}
function Activation(props: { value: GrowthSnapshot["activation"] }) {
  return (
    <>
      <h3>First-session activation</h3>
      <p>
        First observed sessions with a passage open, successful lookup or
        advancing playback. Paths can overlap.
      </p>
      <strong>{rate(props.value.activated, props.value.n)}</strong>
      <p>
        Passage opens {num(props.value.open)} · Lookups{" "}
        {num(props.value.lookup)} · Playback {num(props.value.play)}
      </p>
    </>
  );
}
function Engagement(props: { value: GrowthSnapshot["engagement"] }) {
  return (
    <>
      <h3>Engagement</h3>
      <p>
        Active reading {mins(props.value.reading_ms)} · Listening{" "}
        {mins(props.value.listening_ms)} · Combined{" "}
        {mins(props.value.combined_ms)}
      </p>
      <p>
        Engaged browser-days at 60 s or by action · {num(props.value.engaged)}.
        At 30 s · {num(props.value.at30)}. At 120 s · {num(props.value.at120)}.
      </p>
      <p>
        Lookup days {num(props.value.lookup ?? null)} · Bookmark or save days{" "}
        {num(props.value.save ?? null)} · Share days{" "}
        {num(props.value.share ?? null)}. Concurrent time counts once in the
        combined measure. Quiet reading can be undercounted.
      </p>
    </>
  );
}
// Daily retries finish by 02:45 UTC. A correction may have a recent write
// timestamp while still covering only an older day.
function behind(through: string) {
  const due = Math.floor((Date.now() - 165 * 60000) / 86400000) - 1;
  return through < new Date(due * 86400000).toISOString().slice(0, 10);
}
function sampleGrowth(): GrowthSnapshot {
  const updated = Date.now();
  const cohort = (returned: number, n: number): Cohort => ({ status: "ready", returned, n });
  return {
    version: 1, updated,
    through: new Date(updated - 86400000).toISOString().slice(0, 10),
    dau: 26, wau: 84, mau: 128, returning: 33, previousReturning: 27,
    weekly: { new: 25, retained: 48, reactivated: 11, previous: 71 },
    activation: { n: 25, activated: 21, open: 19, lookup: 9, play: 12 },
    retention: {
      d1: cohort(36, 96), d7: cohort(24, 80), d30: cohort(9, 45),
      w2: cohort(32, 72), w3: cohort(22, 64), w4: cohort(16, 52),
    },
    clips: {version:1,days:7,visits:24,eligible:20,play:12,taps:12,tapStarts:10,automatic:0,started:10,engaged:5,complete:3,
      errors:2,continued:6,context:5,reshare:3,afterEngagement:2,editors:21,published:13,
      publishAttempts:15,intents:11,resolved:7,copied:2,cancelled:1,failed:0,unknown:1,pending:0,unmapped:0},
    sharing: { intent: 18, copy: 10, handoff: 6, cancel: 2, landing: 8, activated: 5 },
    coverage: { days: 7, mapped: 124, sessions: 128 },
    engagement: {
      reading_ms: 526 * 60000, listening_ms: 400 * 60000, combined_ms: 864 * 60000,
      engaged: 102, at30: 112, at120: 78, lookup: 32, save: 24, share: 14,
    },
  };
}

function ClipGrowth(props: { value: Record<string,number> }) {
  const c = () => props.value;
  const ratio = (n:number,d:number) => d ? (100*n/d).toLocaleString("en",{maximumFractionDigits:1})+"%" : "—";
  return <article class="clip-growth">
    <div class="summary-period"><h3>Sharing &amp; clips</h3><span>{c().days} of 7 days · All releases</span></div>
    <div class="growth-split"><div>
      <strong>{ratio(c().engaged,c().eligible)} engaged</strong>
      <p>{num(c().engaged)} of {num(c().eligible)} eligible visits covered at least half of the clip.</p>
      <For each={[["Tapped Play","taps"],["Autoplay","automatic"],["All starts","started"],["Half covered","engaged"],["90% covered","complete"]]}>
        {([title,key])=><div class="clip-bar"><span>{title}</span><progress aria-label={title} value={c()[key] ?? 0} max={Math.max(1,c().eligible)} /><span>{c()[key] == null ? "—" : num(c()[key])}</span></div>}
      </For>
      <p>Starts per tap {ratio(c().tapStarts,c().taps)} · Completions per start {ratio(c().complete,c().started)} · Errors {c().errors}</p>
    </div><div>
      <strong>From {num(c().visits)} visible visits</strong>
      <p>Read in context {c().continued} ({ratio(c().continued,c().visits)}) · Reshare attempts {c().reshare} ({ratio(c().reshare,c().visits)}) · After engagement {c().afterEngagement}</p>
      <p>{c().context} marked passage arrivals counted separately.</p>
      <strong>Creators</strong>
      <p>{c().editors} previews · {c().published} of {c().publishAttempts} publish attempts ready</p>
      <p>{c().intents} share or copy attempts · {c().resolved} share sheets resolved · {c().copied} copied · {c().cancelled} cancelled or unavailable · {c().failed} failed · {c().unknown} unknown</p>
    </div></div>
    <details><summary>How visits are counted</summary><p>Visible pages can include repeat visits. Playback requires reporting permission. Starts per tap includes only visits that explicitly requested playback before progress began. All starts includes autoplay and older visits with an unknown start method. We count distinct foreground progress within 20 minutes. Sending and delivery cannot be confirmed. {c().unmapped} unmapped sessions across days · {c().pending} pending visits.</p></details>
  </article>
}

export function Growth(props: { reading: boolean; synthetic?: boolean }) {
  const [data, setData] = createSignal<GrowthSnapshot>(),
    [loading, setLoading] = createSignal(true),
    [waiting, setWaiting] = createSignal(false),
    [notice, setNotice] = createSignal("");
  const abort = new AbortController();
  onCleanup(() => abort.abort());
  const saved = snapshot<GrowthSnapshot>("growth");
  async function load() {
    setLoading(true);
    setNotice("");
    try {
      const r = await fetch("/api/analytics/growth", {
        cache: "no-store",
        signal: abort.signal,
      });
      if (r.status === 403 || r.status === 401) {
        saved.save();
        setData(undefined);
        startSnapshots();
        setNotice("Access to growth reports is unavailable.");
        return;
      }
      if (r.status === 204 || r.status === 404) {
        saved.save();
        setData(undefined);
        setWaiting(true);
        return;
      }
      if (!r.ok) throw Error();
      const v = (await r.json()) as GrowthSnapshot;
      if (!v || !v.through) {
        saved.save();
        setData(undefined);
        setWaiting(true);
        return;
      }
      if (
        v.version !== 1 ||
        !v.coverage ||
        !v.retention ||
        !v.activation ||
        !v.engagement ||
        !v.weekly ||
        !v.sharing ||
        !Number.isFinite(v.updated)
      )
        throw Error();
      saved.save(v);
      setData(v);
    } catch {
      setNotice(
        data()
          ? "Refresh failed. Showing the last available snapshot."
          : "Growth report unavailable.",
      );
    } finally {
      setLoading(false);
    }
  }
  onMount(() => {
    if (props.synthetic) { setData(sampleGrowth()); setLoading(false); return; }
    setData(saved.read());
    void load();
  });
  return (
    <section class="experience growth">
      <div class="summary-period">
        <h2>{props.reading ? "Reading and sharing" : "Browser growth"}</h2>
      </div>
      <Show when={waiting()}>
        <ActivityPlaceholder growth title="First daily report pending"
          hint={props.reading ? "Reading time and sharing activity will appear here." : "The first report will show active browsers. Return rates will follow as readers come back."} />
      </Show>
      <Show when={notice()}><p role="status">{notice()}</p></Show>
      <Show when={loading() && !data()}>
        <Skeleton label="Loading browser activity" />
      </Show>
      <Show when={data()}>
        {(v) => (
          <>
            <p classList={{ stale: behind(v().through) }}>
              {behind(v().through) ? "Stale snapshot · " : ""}
              Through {v().through} UTC · Updated {stamp(v().updated)} · v
              {v().version} · All releases
            </p>
            <p>
              Participating browsers across tabs · {num(v().coverage.mapped)} of{" "}
              {num(v().coverage.sessions)} sessions mapped · {v().coverage.days}{" "}
              of 7 days available. A storage reset can make a returning browser
              appear new.
            </p>
            <Show when={!props.reading}>
              <Values
                items={[
                  [
                    "Returning engaged",
                    num(v().returning),
                    delta(v().returning, v().previousReturning),
                  ],
                  ["Active · 1 day", num(v().dau)],
                  [
                    "Active · 7 days",
                    num(v().wau),
                    delta(v().wau, v().weekly.previous),
                  ],
                  ["Active · 30 days", num(v().mau)],
                ]}
              />
              <p>
                Returning engaged browsers met the engagement threshold on at
                least two UTC days in the last week. A dash indicates
                insufficient coverage.
              </p>
              <p>
                7-day growth · First observed {num(v().weekly.new)} · Retained{" "}
                {num(v().weekly.retained)} · Reactivated{" "}
                {num(v().weekly.reactivated)}
              </p>
            </Show>
            <Show when={v().coverage.days < 7}>
              <p class="stale">
                Partial week. Activation, engagement and sharing cover available
                days only.
              </p>
            </Show>
            <div class="growth-split">
              <article>
                <Activation value={v().activation} />
                <Engagement value={v().engagement} />
              </article>
              <article>
                <Show
                  when={!props.reading}
                  fallback={
                    <>
                      <h3>Sharing</h3>
                      <p>
                        Share intents {num(v().sharing.intent)} · Copies{" "}
                        {num(v().sharing.copy)} · Share sheets resolved{" "}
                        {num(v().sharing.handoff)} · Cancelled{" "}
                        {num(v().sharing.cancel)}
                      </p>
                      <p>
                        Marked landings {num(v().sharing.landing)} · Activated{" "}
                        {num(v().sharing.activated)}
                      </p>
                      <p>
                        A handoff cannot confirm delivery. A marked landing
                        alone cannot establish a referral.
                      </p>
                    </>
                  }
                >
                  <Cohorts snapshot={v()} />
                </Show>
              </article>
            </div>
            <Show when={v().clips}>{value => <ClipGrowth value={value()} />}</Show>
          </>
        )}
      </Show>
    </section>
  );
}

type BrowserRow = {
  alias: string;
  activeDays: number;
  sessions: number;
  events: {
    document?: {code:string; title:string};
    at: number;
    name: string;
    outcome: string;
    duration_ms?: number;
    trace_id?: string;
  }[];
};
export function BrowserActivity(props: {
  inspect?: (id: string, until: number) => void;
}) {
  const [rows, setRows] = createSignal<BrowserRow[]>([]),
    [through, setThrough] = createSignal(""),
    [alias, setAlias] = createSignal(""),
    [busy, setBusy] = createSignal(false),
    [message, setMessage] = createSignal("");
  let abort: AbortController | undefined;
  function clear() {
    abort?.abort();
    abort = undefined;
    setAlias("");
    setThrough("");
    setRows([]);
    setMessage("");
    setBusy(false);
  }
  onCleanup(() => abort?.abort());
  async function load() {
    if (busy()) return;
    const key = alias().trim().toLowerCase();
    clear();
    if (key && !/^[a-f0-9]{12}$/.test(key)) {
      setMessage("Enter a 12-character browser alias.");
      return;
    }
    setBusy(true);
    const handle = (abort = new AbortController());
    try {
      const r = await fetch("/api/analytics/browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(key ? { alias: key } : {}),
        signal: handle.signal,
      });
      if (!r.ok) throw Error();
      const data = (await r.json()) as {
        through: string;
        browsers: BrowserRow[];
      };
      if (handle !== abort) return;
      if (
        !Array.isArray(data.browsers) ||
        data.browsers.some((b) => !Array.isArray(b.events))
      )
        throw Error();
      setRows(data.browsers);
      setThrough(data.through);
      if (!data.browsers.length) setMessage("No matching browser activity.");
    } catch {
      if (handle === abort)
        setMessage(
          "Browser activity is unavailable. Check access or try again.",
        );
    } finally {
      if (handle === abort) setBusy(false);
    }
  }
  return (
    <section class="experience growth">
      <details
        onToggle={(e) => {
          if (!e.currentTarget.open) clear();
        }}
      >
        <summary>Browser activity · Owner only</summary>
        <p>
          Lookups are audited. Leave the alias blank to request recent browsers.
          Closing this panel clears the results.
        </p>
        <form
          autocomplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
        >
          <label>
            Browser alias
            <input
              type="text"
              spellcheck={false}
              autocomplete="off"
              autocapitalize="off"
              disabled={busy()}
              value={alias()}
              onInput={(e) => setAlias(e.currentTarget.value)}
            />
          </label>
          <button disabled={busy()}>Look up activity</button>
          <button type="button" onClick={clear}>
            Clear activity
          </button>
        </form>
        <p role="status">{busy() ? "Loading activity…" : message()}</p>
        <Show when={through()}>
          <p>Through {through()} UTC · Recent events only</p>
        </Show>
        <For each={rows()}>
          {(b) => (
            <details>
              <summary>
                {b.alias} · {b.activeDays} active days · {b.sessions} sessions
              </summary>
              <div class="scroll">
                <table aria-label="Browser timeline">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Action</th>
                      <th>Outcome</th>
                      <th>Duration</th>
                      <th>Trace</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={b.events}>
                      {(event) => (
                        <tr>
                          <td>{stamp(event.at)}</td>
                          <td>{event.name}<Show when={event.document}>{d=><div><strong>{d().code} · {d().title}</strong></div>}</Show></td>
                          <td>{event.outcome ?? (event.document ? "—" : "Unknown")}</td>
                          <td>
                            {event.duration_ms == null
                              ? "—"
                              : num(event.duration_ms) + " ms"}
                          </td>
                          <td>
                            <Show
                              when={
                                props.inspect &&
                                event.at >= Date.now() - 29 * 86400000 &&
                                event.trace_id &&
                                /^[a-f0-9]{32}$/.test(event.trace_id)
                              }
                            >
                              <button
                                onClick={() =>
                                  props.inspect?.(
                                    event.trace_id!,
                                    Math.floor(
                                      Math.min(Date.now(), event.at + 1800000) /
                                        300000,
                                    ) * 300000,
                                  )
                                }
                              >
                                Inspect trace
                              </button>
                            </Show>
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </For>
      </details>
    </section>
  );
}
