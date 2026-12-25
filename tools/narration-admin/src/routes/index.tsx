import { AudioMap } from "../AudioMap";
import { Agents, type AgentReport } from "../Agents";
import { preferredPeriod, rememberPeriod, prefersSynthetic, rememberSynthetic } from "../period";
import { Skeleton } from "../Skeleton";
import { startSnapshots } from "../snapshots";
import { Icon, PageHeading } from "../Controls";
import { Growth, BrowserActivity } from "../Growth";
import { People } from "../PeoplePanel";
import { pages, LiveSummary, type Target, Audit, type Page } from "../Dashboard";
import { Reports } from "../Reports";
import { Experience, type Report } from "../Experience";
import { ReleasePanel } from "../ReleasePanel";
import { CapacityPlan } from "../CapacityPlan";
import { ReviewPanel } from "../ReviewPanel";
import { createFileRoute } from "@tanstack/solid-router";
import { createSignal, For, onMount, onCleanup, Show } from "solid-js";
import { getGlobalStartContext } from "@tanstack/solid-start";
export const Route = createFileRoute("/")({
  loader: () => (getGlobalStartContext() as {dashboard?:string} | undefined)?.dashboard ?? null,
  component: Studio,
});
type Config = {
  capacity: number;
  accountCeiling?: number;
  effective?: number;
  enabled: number;
  observed: number | null;
  budget: number | null;
  resume: number;
  hold?: "credits" | "access" | "rate" | null;
};
type Attempt = {
  token: string;
  job: string;
  started: number;
  ended: number | null;
  chars: number;
  actual: number | null;
  duration: number | null;
  state: string;
  failure: string | null;
  request_id: string | null;
};
const pressureReasons = {
  age: "A queued job has waited over 15 seconds.",
  demand:
    "Reported uncached listening reached 80% of estimated generation capacity in the last five minutes.",
  stalls:
    "More than 5% of reported transitions stalled in the last five minutes.",
};
const priorities = {
  start: "New starts",
  stall: "Playback waiting",
  prefetch: "Upcoming audio",
};
type Status = {
  overduePublications?: {
    token: string;
    doc: string;
    group: number;
    draft: boolean;
    due: number;
  }[];
  releases?: { pending: number; overdue: number };
  overlapWaits?: number;
  backlog?: {
    intent: keyof typeof priorities;
    pending: number;
    oldestSeconds: number | null;
    overTen: number;
  }[];
  admissions?: {
    intent: keyof typeof priorities;
    overTen?: number;
    admitted: number;
    expired: number;
    cleared: number;
    p95: number | null;
  }[];
  playback?: {
    played: number | null;
    reused: number | null;
    starts: number | null;
    latency: number | null;
    transitions: number | null;
    stalls: number | null;
    stalled: number | null;
    fallback: number | null;
  };
  pressure?: {
    stressed: boolean;
    speed: number | null;
    demand: number;
    samples?: number;
    reasons?: (keyof typeof pressureReasons)[];
  };
  usage?: {
    reservedToday?: number;
    samples?: number;
    estimatedExtra?: number | null;
    unpriced?: number;
    pendingChars?: number;
    submitted: number | null;
    reported: number | null;
    measured: number;
    attempts: number;
    seconds: number | null;
  };
  config: Config;
  counts: { state: string; n: number; oldest: number }[];
  attempts: Attempt[];
  billing?: { open: number; oldest: Attempt[] };
  plans: number;
  documents: Record<string, string>;
  legacy: { failure: string | null; n: number; chars: number }[];
};
const fmt = (n: number) => n.toLocaleString("en");
async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (!r.ok)
    throw Error("Could not complete this request. Check access and try again.");
  return r.json();
}
const ratio = (
  n: number | null,
  d: number | null,
  multiplier: number,
  suffix: string,
) => (d && n !== null ? ((n / d) * multiplier).toFixed(1) + suffix : "—");
function duration(seconds: number | null) {
  if (seconds === null) return "—";
  if (seconds < 60) return seconds + " s";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes + " min" + (rest ? " " + rest + " s" : "");
}
function Backlog(props: {
  rows: NonNullable<Status["backlog"]>;
  overlapWaits?: number;
}) {
  return (
    <section>
      <h2>Waiting now</h2>
      <div class="scroll">
        <table aria-label="Waiting now">
          <thead>
            <tr>
              <th>Priority</th>
              <th>Jobs</th>
              <th>Oldest wait</th>
              <th>Over 10 min</th>
            </tr>
          </thead>
          <tbody>
            <For each={props.rows}>
              {(row) => (
                <tr>
                  <td>{priorities[row.intent]}</td>
                  <td>{fmt(row.pending)}</td>
                  <td>{duration(row.oldestSeconds)}</td>
                  <td>{fmt(row.overTen)}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <p>
        Public jobs waiting for their first generation slot, including offers
        awaiting a claim. Each shared job counts once.
        <Show when={props.overlapWaits !== undefined}>
          {" "}
          {fmt(props.overlapWaits ?? 0)}{" "}
          {props.overlapWaits === 1 ? "job is" : "jobs are"} waiting for a
          shared passage.
        </Show>
      </p>
    </section>
  );
}
function Admissions(props: { rows: NonNullable<Status["admissions"]> }) {
  const detail = () => props.rows.some((row) => row.overTen !== undefined);
  return (
    <section>
      <h2>Generation queue · last 24 hours</h2>
      <div class="scroll">
        <table aria-label="Generation queue">
          <thead>
            <tr>
              <th>Priority</th>
              <th>Admitted</th>
              <th>Wait p95</th>
              <Show when={detail()}>
                <th>Admitted after 10 min</th>
              </Show>
              <th>Expired</th>
              <th>Cleared</th>
            </tr>
          </thead>
          <tbody>
            <For each={props.rows}>
              {(row) => (
                <tr>
                  <td>{priorities[row.intent]}</td>
                  <td>{fmt(row.admitted)}</td>
                  <td>{row.p95 === 601 ? ">10 min" : duration(row.p95)}</td>
                  <Show when={detail()}>
                    <td>
                      {row.overTen === undefined ? "—" : fmt(row.overTen)}
                    </td>
                  </Show>
                  <td>{fmt(row.expired)}</td>
                  <td>{fmt(row.cleared)}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <p>
        Each shared job counts once at its final queue priority. Wait p95 shows
        how long 95% of admitted jobs waited for a slot. We round up to seconds
        through ten minutes, then to minutes. Generation time is excluded.
      </p>
      <p>
        Expired jobs lost demand before admission. A pause or provider hold
        cleared the others. Private requests and retries are excluded.
      </p>
    </section>
  );
}
function Playback(props: { status: Status }) {
  const wait = () =>
    props.status.counts.find((row) => row.state === "waiting")?.oldest;
  const age = () =>
    props.status.backlog
      ? Math.max(
          0,
          ...props.status.backlog.map((row) => row.oldestSeconds ?? 0),
        )
      : wait()
        ? Math.max(0, Math.round((Date.now() - wait()!) / 1000))
        : 0;
  return (
    <section>
      <h2>Listening · last 24 hours</h2>
      <Show when={props.status.pressure?.stressed || age() > 60}>
        <p role="alert" aria-label="Generation queue pressure">
          Queue under pressure.{" "}
          <For
            each={props.status.pressure?.reasons}
            fallback={<>Oldest wait {duration(age())}.</>}
          >
            {(reason) => <>{pressureReasons[reason]} </>}
          </For>{" "}
          Check provider response times and credit availability.
        </p>
      </Show>
      <Show when={props.status.releases?.pending}>
        <p>Awaiting publication · {props.status.releases?.pending}</p>
        <Show when={props.status.releases?.overdue}>
          <p role="alert">
            Publication overdue · {props.status.releases?.overdue}. Check saved
            masters and queue errors before requesting any new recordings.
          </p>
        </Show>
      </Show>
      <Show when={props.status.playback}>
        {(p) => (
          <>
            <Show
              when={p().played || p().fallback || p().starts}
              fallback={<p>No playback reports yet.</p>}
            >
              <div class="metrics">
                <For
                  each={[
                    ["Minutes", ((p().played ?? 0) / 60000).toFixed(1)],
                    ["Reused", ratio(p().reused, p().played, 100, "%")],
                    [
                      "First group",
                      ratio(p().latency, p().starts, 0.001, " s"),
                    ],
                    ["Stalls", ratio(p().stalls, p().transitions, 100, "%")],
                    [
                      "Stalled time",
                      ((p().stalled ?? 0) / 1000).toFixed(1) + " s",
                    ],
                    ["Fallbacks", fmt(p().fallback ?? 0)],
                  ]}
                >
                  {(entry) => (
                    <div>
                      <small>{entry[0]}</small>
                      <strong>{entry[1]}</strong>
                    </div>
                  )}
                </For>
              </div>
              <p>
                Playback reports · {fmt(p().starts ?? 0)} first groups ready and{" "}
                {fmt(p().transitions ?? 0)} group changes. Audio can be
                ready even when the browser blocks playback. First group measures
                average audio fetch time. Stalls count waits over 250 ms between
                groups. Reuse measures completed listening time served from
                cache. Each report caps first-group wait and total stalled time
                at ten minutes.
              </p>
            </Show>
          </>
        )}
      </Show>
      <Show when={props.status.usage}>
        {(u) => (
          <p>
            {fmt(u().submitted ?? 0)} characters submitted ·{" "}
            {u().reported == null
              ? "No reported cost"
              : fmt(u().reported!) + " reported credits"}{" "}
            across {u().measured} of {u().attempts} attempts ·{" "}
            {((u().seconds ?? 0) / 60).toFixed(1)} audio minutes generated.
            <Show when={u().unpriced}>
              <br />
              {fmt(u().unpriced!)} completed or confirmed billed characters lack
              a cost report.{" "}
              {u().estimatedExtra == null
                ? "An estimate needs three priced recordings in the last 24 hours."
                : "Estimated additional cost of " +
                  fmt(u().estimatedExtra!) +
                  " credits based on the weighted rate across " +
                  fmt(u().samples!) +
                  " paid recordings in the last 24 hours."}
            </Show>
            <Show when={u().pendingChars}>
              <br />
              {fmt(u().pendingChars!)} characters in progress or awaiting
              billing confirmation are excluded from the estimate.
            </Show>
          </p>
        )}
      </Show>
      <p>
        Oldest wait {duration(age())} · Recent generation speed{" "}
        {props.status.pressure?.speed?.toFixed(1) ?? "unknown"}
        {props.status.pressure?.speed ? "× real time" : ""}
        <Show when={props.status.pressure?.samples != null}>
          {" · "}
          {props.status.pressure?.samples} timed recordings in the last 24 hours
          (up to 30, excluding benchmarks)
          <Show when={props.status.pressure!.samples! < 3}>
            {" · "}At least three are needed for speed estimates.
          </Show>
        </Show>
      </p>
    </section>
  );
}
function DailyBudget(props: { reserved: number; limit: number | null }) {
  const available = () =>
    props.limit === null ? null : Math.max(0, props.limit - props.reserved);
  return (
    <p role={available() === 0 ? "alert" : undefined}>
      {available() === 0
        ? "Daily character limit reached. Saved audio remains available. "
        : ""}
      {fmt(props.reserved)} characters reserved since midnight UTC ·{" "}
      {available() === null
        ? "Unlimited daily characters"
        : fmt(available()!) + " remaining today"}
      . Includes work in progress and unresolved charges.
    </p>
  );
}

function Studio() {
  type Config = {
    narration: boolean;
    explore: boolean;
    agents?: boolean;
    support: boolean;
    audit?: boolean;
    people?: boolean;
    passkeys?: boolean;
    manageFeedback?: boolean;
    summaryOnly?: boolean;
    growth?: boolean;
    browser?: boolean;
    targets?: Target[];
    defaultWindow?: string;
    overview?: {at:number; report:Report};
  };
  type View = {
    page: Page;
    sample: boolean;
    focus?: string;
    traceUntil?: number;
    reference?: string;
    mapping?: string;
  };
  const [accessError, setAccessError] = createSignal(false);
  const payload = Route.useLoaderData()();
  const boot = payload ? JSON.parse(payload) as {
    config: Config; synthetic?: boolean; scope: string; overview?: Config["overview"]; page: Page; agents?:AgentReport;
  } : undefined;
  const [config, setConfig] = createSignal<Config | undefined>(
    boot && {...boot.config,overview:boot.overview}),
    [view, setView] = createSignal<View>();
  const available = (c: Config, s: boolean) =>
    (Object.keys(pages) as Page[]).filter(
      (p) =>
        p==="agents" ? !!c.agents && c.explore : s ||
        (c.explore && p !== "feedback" && (p !== "admin" || c.audit)) ||
        (c.support && p === "feedback") ||
        (p === "audio" && c.narration),
    );
  if (boot) {
    const choices = available(boot.config, !!boot.synthetic);
    const page = choices.includes(boot.page) ? boot.page : choices[0];
    if (page) setView({page,sample:!!boot.synthetic});
    if (typeof window !== "undefined") startSnapshots(boot.config.explore ? boot.scope : undefined);
  }
  function restore(c: Config) {
    const [hash, params] = location.hash.slice(1).split("?"),
      key = new URLSearchParams(params).get("journey");
    const page =
      hash === "experience"
        ? key?.startsWith("narration")
          ? "audio"
          : "reading"
        : hash === "narration"
          ? "audio"
          : hash;
    let sample = view()?.sample ?? false;
    if (!view() && (c.explore || c.narration)) {
      try { sample = prefersSynthetic(document.cookie); } catch {}
    }
    const choices = available(c, sample);
    const next = choices.find((k) => k === page) ?? choices[0];
    if (next) setView({ page: next, sample });
  }
  onMount(() => {
    let alive = true;
    const update = () => {
      const c = config();
      if (c) restore(c);
    };
    window.addEventListener("popstate", update);
    onCleanup(() => {
      alive = false;
      window.removeEventListener("popstate", update);
    });
    if (boot) {
      if (location.hash && location.hash !== "#" + view()?.page) restore(boot.config);
      return;
    }
    void (async () => {
      try {
        const meta = document.querySelector<HTMLMetaElement>('meta[name="tpr-dashboard"]');
        let initial;
        try { if (meta) initial = JSON.parse(decodeURIComponent(meta.content)); } catch {}
        let res = initial?.config ? Response.json(initial.config)
          : await fetch("/api/analytics/schema", { cache: "no-store" });
        // Operators and local Basic-auth installs do not have analytics access.
        // Ask for their specific capability before mounting any controls.
        if (res.status === 403 || res.status === 404)
          res = await fetch("/api/narration-access", { cache: "no-store" });
        if (!res.ok || !res.headers.get("Content-Type")?.includes("application/json"))
          throw Error();
        const c = (await res.json()) as Config;
        if (!c || !["explore", "support", "narration"].some((key) =>
          Object.hasOwn(c, key)) ||
          [c.explore, c.narration, c.support, c.audit, c.people, c.manageFeedback,
           c.browser, c.passkeys, c.growth, c.summaryOnly].some((v) =>
             v !== undefined && typeof v !== "boolean")) throw Error();
        if (alive) {
          startSnapshots(c.explore ? initial?.scope : undefined);
          try { c.defaultWindow = preferredPeriod(document.cookie, c.defaultWindow); } catch {}
          setConfig({...c,overview:initial?.overview?.report?.window === c.defaultWindow ? initial.overview : undefined});
          restore(c);
        }
      } catch {
        if (alive) setAccessError(true);
      }
    })();
  });
  function open(
    page: Page,
    focus?: string,
    reference?: string,
    mapping?: string,
    sample = view()?.sample ?? false,
    traceUntil?:number,
  ) {
    const session = config();
    if (!session || !available(session, sample).includes(page)) return;
    const route = boot ? (page === "overview" ? "/" : "/?page=" + page) : "";
    history.replaceState(history.state, "", route + "#" + page);
    setView({ page, focus, reference, mapping, sample, traceUntil });
    window.scrollTo(0, 0);
  }
  return (
    <Show when={config()} fallback={
      <Show when={accessError()} fallback={<main><h1>TPR Admin</h1><Skeleton hero label="Loading dashboard" /></main>}>
        <main>
          <h1>TPR Admin</h1>
          <p role="alert">Couldn’t verify your dashboard access.</p>
          <button onClick={() => location.reload()}>Try again</button>
        </main>
      </Show>
    }>
      {(c) => (
        <Show
          when={view()}
          fallback={<main>No dashboard access configured.</main>}
        >
          <nav class="areas" aria-label="TPR Admin">
            <strong>
              <svg
                width="30"
                height="30"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  fill="currentColor"
                  d="M12 22C12 14 4 13 4 7.6C4 3.6 8 2.2 11.6 5.2L12 3L12.4 5.2C16 2.2 20 3.6 20 7.6C20 13 12 14 12 22Z"
                />
              </svg>
              TPR Admin
            </strong>
            <div class="tabs">
            <For each={available(c(), !!view()?.sample)}>
              {(p) => (
                <button
                  aria-label={pages[p]}
                  aria-pressed={view()?.page === p}
                  onClick={() => open(p)}
                >
                  <Icon name={p} /><span>{p === "audio" ? "Audio" : p === "reading" ? "Reading" : p==="agents"?"Agents":pages[p]}</span>
                </button>
              )}
            </For>
            </div>
            <Show when={c().narration || c().explore}>
              <button
                class="sample-switch"
                role="switch"
                aria-checked={!!view()?.sample}
                onClick={() => {
                  rememberSynthetic(!view()?.sample);
                  open(
                    view()?.page==="agents"?"agents":view()?.sample ? available(c(), false)[0] : "overview",
                    undefined,
                    undefined,
                    undefined,
                    !view()?.sample,
                  );
                }}
              >
                Synthetic data
              </button>
            </Show>
            <Show when={c().passkeys}>
              <button class="logout" title="Sign out" aria-label="Sign out" onClick={async () => {
                startSnapshots();
                const result = await fetch("/auth/logout",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
                if(result.ok)location.replace("/");
              }}><Icon name="exit" /></button>
            </Show>
          </nav>
          <Show when={view()} keyed>
            {(v) => (
              <>
                <Show
                  when={
                    v.reference ||
                    v.sample ||
                    c().explore ||
                    (v.page === "audio" && c().narration) || v.page === "feedback"
                  }
                >
                  <main data-page={v.page}>
                    <PageHeading sample={v.sample} showSections={!v.reference && v.page !== "overview" && v.page!=="agents"}
                      title={v.reference ? "Shared activity" : v.page === "overview" ? "Reading around the world" :
                        v.page === "feedback" ? "Feedback inbox" : pages[v.page]} />
                    <Show when={v.page==="agents"}>
                      <Agents sample={v.sample} period={c().defaultWindow} initial={boot?.agents}
                        change={period=>{rememberPeriod(period); setConfig(old=>old&&{...old,defaultWindow:period,overview:undefined})}} />
                    </Show>
                    <Show when={v.page === "audio" && !v.reference && (v.sample || c().narration)}>
                      <AudioMap sample={v.sample}/>
                    </Show>
                    <Show when={v.page === "feedback" && !v.reference}>
                      <Reports
                        synthetic={v.sample}
                        manage={!!c().manageFeedback && !v.sample}
                        investigate={(id, grant) =>
                          open("feedback", undefined, id, grant)
                        }
                      />
                    </Show>
                    <Show when={v.page === "admin" && c().people && !v.sample}>
                      <People />
                    </Show>
                    <Show
                      when={v.page!=="agents" && (v.reference || v.sample || c().explore)}

                    >
                      <Show when={v.sample || !c().summaryOnly || v.reference || v.page === "admin"}
                        fallback={<LiveSummary page={v.page} targets={c().targets ?? []} period={c().defaultWindow} />}>
                      <Experience
                        page={v.page}
                        open={open}
                        initial={v.focus}
                        overview={v.page === (boot?.page ?? "overview") && !v.sample && !v.focus && !v.reference ? c().overview : undefined}
                        compareBuild={
                          c().explore && v.reference && !v.sample
                            ? (query) => {
                                const params = new URLSearchParams({
                                  version: String(query.version),
                                  journey: query.journey,
                                  definition: query.definition,
                                  window: query.window,
                                  until: String(query.until),
                                  group: query.group,
                                  release: query.release,
                                });
                                history.replaceState(
                                  null,
                                  "",
                                  "#experience?" + params,
                                );
                                restore(c());
                                window.scrollTo(0, 0);
                              }
                            : undefined
                        }
                        defaultWindow={v.sample ? "28d" : c().defaultWindow}
                        onPeriod={period => {
                          if (v.sample || v.reference) return;
                          rememberPeriod(period);
                          setConfig(current => current && {...current, defaultWindow:period, overview:undefined});
                          if (location.hash.startsWith("#experience?"))
                            history.replaceState(history.state, "", "/?page=" + v.page + "#" + v.page);
                        }}
                        traceUntil={v.traceUntil}
                        reference={v.reference}
                        mapping={v.mapping}
                        canSeeFeedback={v.sample || c().support}
                        synthetic={v.sample}
                      />
                      </Show>
                    </Show>
                    <Show when={!v.reference && (v.sample || c().growth) && (v.page === "overview" || v.page === "reading")}>
                      <Growth synthetic={v.sample} reading={v.page === "reading"} />
                    </Show>
                    <Show when={!v.sample && !v.reference && c().browser && v.page === "admin"}>
                      <BrowserActivity inspect={c().summaryOnly ? undefined : (id, until) => open("reading", undefined, id, undefined, false, until)} />
                    </Show>
                    <Show when={v.page === "admin" && c().audit && !v.sample}>
                      <Audit />
                    </Show>
                  </main>
                </Show>
                <Show when={!v.sample && v.page === "audio" && c().narration}>
                  <Narration />
                </Show>
              </>
            )}
          </Show>
        </Show>
      )}
    </Show>
  );
}
function Narration() {
  const [status, setStatus] = createSignal<Status>(),
    [error, setError] = createSignal(""),
    [busy, setBusy] = createSignal(false),
    [note, setNote] = createSignal("");
  const [capacity, setCapacity] = createSignal(1),
    [budget, setBudget] = createSignal("");
  async function refresh() {
    try {
      const next = await api<Status>("status");
      if (!status()) {
        setCapacity(next.config.capacity);
        setBudget(next.config.budget?.toString() ?? "");
      }
      setStatus(next);
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  onMount(() => {
    void refresh();
    const id = setInterval(refresh, 30000);
    onCleanup(() => clearInterval(id));
  });
  const jobs = (state: string) =>
    status()?.counts.find((x) => x.state === state)?.n ?? 0;
  const reviews = () =>
    status()?.billing?.oldest ??
    status()?.attempts.filter((a) => a.state === "uncertain") ??
    [];
  const openReviews = () => status()?.billing?.open ?? reviews().length;
  async function change(path: string, body: unknown) {
    setBusy(true);
    setNote("");
    try {
      await api(path, body);
      await refresh();
      setNote(path === "republish" ? "Publication queued" : "Saved");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    change("configure", {
      capacity: capacity(),
      budget: budget() === "" ? null : Number(budget()),
      enabled: !!status()?.config.enabled,
    });
  const toggle = () => {
    const c = status()!.config;
    if (
      confirm(
        c.enabled
          ? "Pause all new paid work? Current requests will finish."
          : "Allow paid requests again?",
      )
    )
      void change("configure", {
        capacity: c.capacity,
        budget: c.budget,
        enabled: !c.enabled,
      });
  };
  return (
    <main class="studio">
      <header>
        <div>
          <small>Audio operations</small>
          <h1>Narration studio</h1>
        </div>
        <button onClick={refresh}>Refresh</button>
      </header>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={status()} fallback={<Skeleton label="Loading audio library" />}>
        {(s) => (
          <>
            <div class="band">
              <span>
                <b>
                  {!s().config.enabled
                    ? "Generation paused"
                    : s().config.resume > Date.now()
                      ? "Provider cooldown"
                      : s().config.hold
                        ? "Checking recovery on demand"
                        : s().config.budget != null &&
                            (s().usage?.reservedToday ?? 0) >=
                              s().config.budget!
                          ? "Daily limit reached"
                          : "Generation enabled"}
                </b>{" "}
                · George Creative
              </span>
              <button class="action" disabled={busy()} onClick={toggle}>
                {s().config.enabled ? "Pause paid work" : "Resume paid work"}
              </button>
            </div>
            <Show when={openReviews() > 0}>
              <p role="alert">
                <a href="#billing-review">
                  Review provider charges ({openReviews()})
                </a>
              </p>
            </Show>
            <Show when={s().config.resume > Date.now() || s().config.hold}>
              <p role="alert">
                {s().config.resume > Date.now()
                  ? (s().config.hold === "credits"
                      ? "ElevenLabs reported insufficient credits. "
                      : s().config.hold === "access"
                        ? "ElevenLabs denied access. Check key permissions. "
                        : "ElevenLabs requested a slowdown. ") +
                    "Generation is on hold until " +
                    new Date(s().config.resume).toLocaleString() +
                    ". "
                  : "The cooldown ended. "}
                {s().config.hold &&
                  "When enabled, one new request can run at a time until synthesis succeeds. "}
                Saved audio remains available.
              </p>
            </Show>
            <div class="metrics">
              <For
                each={[
                  ["Waiting", jobs("waiting") + jobs("offered")],
                  ["Generating", jobs("running")],
                  ["On hold", jobs("uncertain")],
                  ["Recorded documents", Object.keys(s().documents).length],
                  ["Catalog plans", fmt(s().plans)],
                ]}
              >
                {(entry) => (
                  <div>
                    <small>{entry[0]}</small>
                    <strong>{entry[1]}</strong>
                  </div>
                )}
              </For>
            </div>
            <Show when={s().backlog}>
              {(rows) => (
                <Backlog rows={rows()} overlapWaits={s().overlapWaits} />
              )}
            </Show>
            <Show when={s().admissions}>
              {(rows) => <Admissions rows={rows()} />}
            </Show>
            <Playback status={s()} />
            <Show when={s().overduePublications?.length}>
              <section>
                <h2>Overdue publications</h2>
                <p>
                  Retry delivery from saved audio. Private takes stay private.
                  No new speech is generated.
                </p>
                <For each={s().overduePublications}>
                  {(item) => (
                    <div class="band">
                      <span>
                        {item.draft ? "Private draft" : "Recording"} ·{" "}
                        {item.doc.slice(0, 12)} · Group {item.group + 1}
                      </span>
                      <button
                        disabled={busy()}
                        onClick={() => {
                          if (
                            confirm(
                              "Retry publication of this saved recording?",
                            )
                          )
                            void change("republish", {
                              token: item.token,
                              due: item.due,
                            });
                        }}
                      >
                        Retry publication
                      </button>
                    </div>
                  )}
                </For>
              </section>
            </Show>
            <section>
              <h2>Capacity</h2>
              <Show when={s().usage?.reservedToday != null}>
                <DailyBudget
                  reserved={s().usage!.reservedToday!}
                  limit={s().config.budget}
                />
              </Show>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                <label>
                  Provider slots
                  <input
                    required
                    min="1"
                    max={s().config.accountCeiling ?? 5}
                    type="number"
                    value={capacity()}
                    onInput={(e) => setCapacity(e.currentTarget.valueAsNumber)}
                  />
                </label>
                <label>
                  Daily characters · UTC
                  <input
                    min="0"
                    type="number"
                    placeholder="Unlimited"
                    value={budget()}
                    onInput={(e) => setBudget(e.currentTarget.value)}
                  />
                </label>
                <button disabled={busy()}>Save limits</button>
                <span role="status">{note()}</span>
              </form>
              <p>
                Account limit {s().config.accountCeiling ?? 5} · Effective slots{" "}
                {s().config.effective ?? s().config.capacity} · Provider header{" "}
                {s().config.observed ?? "unknown"}. Cached audio stays available
                when generation is paused.
              </p>
              <CapacityPlan
                attempts={s().attempts}
                slots={s().config.effective ?? s().config.capacity}
                ceiling={s().config.accountCeiling ?? 5}
                budget={s().config.budget}
                paused={!s().config.enabled || s().config.resume > Date.now()}
              />
            </section>
            <section>
              <ReleasePanel api={api} refresh={refresh} />
              <ReviewPanel documents={s().documents} refresh={refresh} />
              <Show when={reviews().length > 0}>
                <h2 id="billing-review">Billing review</h2>
                <p>
                  Verify each request with ElevenLabs. A billed recording stays
                  on hold. Marking it unbilled allows a new paid request.
                </p>
                <Show when={openReviews() > reviews().length}>
                  <p>
                    Showing the oldest {reviews().length} of {openReviews()}.
                    The next case appears after a decision.
                  </p>
                </Show>
                <div class="scroll">
                  <table aria-label="Open billing reviews">
                    <thead>
                      <tr>
                        <th>Started</th>
                        <th>Provider request</th>
                        <th>Characters</th>
                        <th>Reported credits</th>
                        <th>Failure</th>
                        <th>Verified outcome</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={reviews()}>
                        {(a) => (
                          <tr>
                            <td>{new Date(a.started).toLocaleString()}</td>
                            <td>
                              {a.request_id ?? "No request ID"}
                              <br />
                              <small>{a.job.slice(6, 16)}</small>
                            </td>
                            <td>{fmt(a.chars)}</td>
                            <td>{a.actual ?? "Unknown"}</td>
                            <td>{a.failure ?? "Unknown"}</td>
                            <td>
                              <For
                                each={[
                                  "confirmed_billed",
                                  "confirmed_unbilled",
                                ]}
                              >
                                {(decision) => (
                                  <button
                                    disabled={busy()}
                                    onClick={() => {
                                      const billed =
                                        decision === "confirmed_billed";
                                      if (
                                        confirm(
                                          "Did ElevenLabs confirm that request " +
                                            (a.request_id ?? a.job) +
                                            " was " +
                                            (billed
                                              ? "billed? This recording will stay on hold."
                                              : "unbilled? This allows another paid request."),
                                        )
                                      )
                                        void change("reconcile", {
                                          token: a.token,
                                          decision,
                                        });
                                    }}
                                  >
                                    {decision === "confirmed_billed"
                                      ? "Confirm billed"
                                      : "Confirm unbilled"}
                                  </button>
                                )}
                              </For>
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </Show>
              <h2>Recent attempts</h2>
              <Show
                when={s().attempts.length}
                fallback={<p>No V2 generation attempts recorded.</p>}
              >
                <div class="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Started</th>
                        <th>Input</th>
                        <th>Submitted</th>
                        <th>Reported cost</th>
                        <th>Audio</th>
                        <th>Time</th>
                        <th>Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={s().attempts}>
                        {(a) => (
                          <tr>
                            <td>{new Date(a.started).toLocaleString()}</td>
                            <td title={a.request_id ?? a.job}>
                              {a.job.slice(6, 16)}
                            </td>
                            <td>
                              {a.state === "cached" ||
                              a.state === "not_submitted"
                                ? "0"
                                : fmt(a.chars)}
                            </td>
                            <td>{a.actual ?? "—"}</td>
                            <td>{a.duration?.toFixed(1) ?? "—"} s</td>
                            <td>
                              {a.ended
                                ? ((a.ended - a.started) / 1000).toFixed(1) +
                                  " s"
                                : "—"}
                            </td>
                            <td>
                              {a.state === "not_submitted"
                                ? "Stopped before submission"
                                : a.state === "cached"
                                  ? "Available from cache"
                                  : a.state}{" "}
                              {a.failure}
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </Show>
            </section>
            <section>
              <h2>All provider submissions</h2>
              <p>
                Submitted characters include retries. A timeout alone cannot
                confirm a charge.
              </p>
              <div class="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Outcome</th>
                      <th>Requests</th>
                      <th>Characters</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={s().legacy}>
                      {(row) => (
                        <tr>
                          <td>{row.failure ?? "No failure recorded"}</td>
                          <td>{fmt(row.n)}</td>
                          <td>{fmt(row.chars)}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </Show>
    </main>
  );
}
