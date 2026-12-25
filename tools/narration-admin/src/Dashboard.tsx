import { DocumentActivity } from "./DocumentActivity";
import { Skeleton } from "./Skeleton";
import { type JSX, createResource, createSignal, For, Show, onMount, onCleanup, createUniqueId } from "solid-js";
import type { Report, Indicator } from "./Experience";
import land from "./land.svg";
import { coordinates } from "./countries";
export const pages = {
  overview: "Overview",
  reading: "Reading experience",
  audio: "Audio experience",
  agents: "Agents experience",
  feedback: "Feedback",
  admin: "Admin",
};
export type Page = keyof typeof pages;
const labels: Record<string, string> = {
  "reader.start": "Reader usable",
  "document.open": "Document opens",
  "search.execute": "Search",
  "narration.start": "George starts",
  "narration.cached": "Cached starts",
  "feedback.send": "Feedback",
};
const goal: Record<string, string> = {
  "reader.start": "Interactive",
  "document.open": "Visible",
  "search.execute": "Results or empty",
  "narration.start": "Advances without fallback",
  "narration.cached": "Advances",
  "feedback.send": "Confirmed",
};
const pct = (v: number | null) =>
  v == null ? "—" : Number((v * 100).toFixed(2)) + "%";
const count = (n: number | undefined) =>
  n == null ? "—" : n.toLocaleString("en");
const area = (key: string): Page =>
  key.startsWith("narration")
    ? "audio"
    : key === "feedback.send"
      ? "feedback"
      : "reading";
function InfoPopup(props: { label: string; children: JSX.Element }) {
  const id = createUniqueId();
  const [visible, show] = createSignal(false);
  let root!: HTMLDivElement;
  let pinned = false;
  function close() {
    pinned = false;
    show(false);
  }
  onMount(() => {
    const outside = (event: Event) => {
      if (!root.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    onCleanup(() => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    });
  });
  return (
    <div class="info-popup" ref={root}
      onPointerEnter={e => { if (e.pointerType === "mouse") show(true); }}
      onPointerLeave={() => { if (!pinned) show(false); }}>
      <button type="button" aria-label={props.label}
        aria-expanded={visible()} aria-controls={id} aria-describedby={visible() ? id : undefined}
        onFocus={e => { if (e.currentTarget.matches(":focus-visible")) show(true); }}
        onBlur={close}
        onClick={() => { pinned = !pinned; show(pinned); }}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <circle cx="10" cy="10" r="8"/><path d="M10 9v5m0-8v.2" stroke-linecap="round"/>
        </svg>
      </button>
      <div id={id} role="tooltip" hidden={!visible()}>
        <b>{props.label}</b>
        {props.children}
      </div>
    </div>
  );
}

export function CountryMap(props: { geography: Report["geography"]; pending?: boolean }) {
  const [focus, setFocus] = createSignal("");
  const countries = () => props.geography?.countries ?? [];
  const selected = () =>
    countries().find((c) => c.code === focus()) ?? countries()[0];
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const country = (code: string) =>
    /^[A-Z]{2}$/.test(code) ? (names.of(code) ?? code) : code;
  const maximum = () => Math.max(...countries().map((c) => c.active), 1);
  return (
    <>
      <div class="atlas">
        <div class="earth">
          <svg
            role="img"
            aria-label="Active readers by country. Counts listed alongside."
            viewBox="0 0 720 290"
          >
            <For each={Array.from({ length: 11 }, (_, i) => 60 + i * 60)}>
              {(x) => <path d={"M" + x + " 0v290"} stroke="#342b23" />}
            </For>
            <For each={[50, 110, 170, 230]}>
              {(y) => <path d={"M0 " + y + "h720"} stroke="#342b23" />}
            </For>
            <image href={land} width="720" height="290" />
            <For each={countries()}>
              {(c) => (
                <Show when={coordinates[c.code]}>
                  {(point) => {
                    const size = () =>
                      Math.max(3, 9 * Math.sqrt(c.active / maximum()));
                    return (
                      <g
                        transform={`translate(${(point()[0] + 180) * 2} ${(85 - point()[1]) * 2})`}
                        onPointerEnter={() => setFocus(c.code)}
                      >
                        <circle
                          r={size() * 2}
                          fill="#ffc87b"
                          opacity={selected() === c ? 0.35 : 0.15}
                        />
                        <circle
                          r={size()}
                          fill="#ffbf62"
                          stroke={selected() === c ? "#fff8e4" : "none"}
                        />
                        <circle r={size() / 2} fill="#fff1d1" />
                        <title>
                          {country(c.code)} · {c.active}
                        </title>
                      </g>
                    );
                  }}
                </Show>
              )}
            </For>
          </svg>
        </div>
        <div class="ranking">
          <div class="info-heading">
            <h3>Active readers</h3>
            <InfoPopup label="How active readers are counted">
              Each browser counts once per period, in its most recent country. Reading, listening and reader actions count. Reloading alone doesn’t.
              <small>Both reporting options must be enabled.</small>
            </InfoPopup>
          </div>
          <Show when={props.geography}>
            <strong>
              {count(props.geography?.active)}
            </strong>
          </Show>
          <Show
            when={countries().length}
            fallback={
              <p>
                {props.geography
                  ? "No active readers recorded for this period."
                  : props.pending ? "Loading country counts…" : "Country counts are unavailable."}
              </p>
            }
          >
            <p>{countries().length} {countries().length === 1 ? "country" : "countries"} shown</p>
            <div class="country-list">
              <For each={countries()}>
                {(c) => (
                  <button
                    aria-pressed={selected() === c}
                    onFocus={() => setFocus(c.code)}
                    onClick={() => setFocus(c.code)}
                    onPointerEnter={() => setFocus(c.code)}
                  >
                    <span>{country(c.code)}</span>
                    <span class="meter">
                      <span
                        style={{ width: (c.active / maximum()) * 100 + "%" }}
                      />
                    </span>
                    {count(c.active)}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </div>
    </>
  );
}
function Globe(props: { report: Report }) {
  return (
    <>
      <CountryMap geography={props.report.geography} />
      <DocumentActivity data={props.report.documents} />
    </>
  );
}
export function Objectives(props: {
  canSeeFeedback: boolean;
  report: Report;
  page: Page;
  open: (page: Page, name?: string) => void;
  focus: string;
  select: (name: string) => void;
}) {
  const all = () => props.page === "overview",
    items = () =>
      props.report.indicators.filter(
        (s) => all() || area(s.name) === props.page,
      );
  const listening = () => props.report.listening;
  const result = (value: number | null, target: number) =>
    value == null ? "" : value >= target ? "pass" : "miss";
  return (
    <>
      <Show when={all()}>
        <Globe report={props.report} />
      </Show>
      <div class="info-heading objectives-heading">
        <h2>Service objectives</h2>
        <InfoPopup label="How targets are measured">
          Green meets the target. Red falls short.
          <span>Success rate counts confirmed successes across all attempts, including those with unknown outcomes.</span>
          <span>Listening continuity is the share of playback time without stalls.</span>
          <span>Only confirmed misses use the error budget. A negative balance means the limit was exceeded.</span>
        </InfoPopup>
      </div>
      <div class="scroll">
        <table class="objectives measured" aria-label="Service objectives">
          <thead>
            <tr>
              <For
                each={[
                  "Indicator",
                  "Success rate",
                  "Target",
                  "Error budget left",
                  "Good outcome",
                  "Good",
                  "Misses",
                  "Unknown",
                ]}
              >
                {(v) => <th>{v}</th>}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={items()}>
              {(s) => (
                <tr classList={{ highlight: !all() && props.focus === s.name }}>
                  <td>
                    <Show
                      when={s.name !== "feedback.send" || props.canSeeFeedback}
                      fallback={labels[s.name]}
                    >
                      <button
                        onClick={() =>
                          all()
                            ? props.open(area(s.name), s.name)
                            : props.select(s.name)
                        }
                      >
                        {labels[s.name] ?? s.name}
                      </button>
                    </Show>
                  </td>
                  <td class={result(s.conservative, s.target)}>
                    {pct(s.conservative)}
                  </td>
                  <td>{pct(s.target)}</td>
                  <td
                    classList={{
                      miss: (s.burn ?? 0) > 1,
                    }}
                  >
                    {pct(s.burn == null ? null : 1 - s.burn)}
                  </td>
                  <td>
                    {goal[s.name]} ≤ {s.ms / 1000} s
                  </td>
                  <td>{count(s.good)}</td>
                  <td>{count(s.bad)}</td>
                  <td>{count(s.unknown)}</td>
                </tr>
              )}
            </For>
            <Show when={all() || props.page === "audio"}>
              <tr>
                <td>
                  {all() ? (
                    <button onClick={() => props.open("audio")}>
                      Listening continuity
                    </button>
                  ) : (
                    "Listening continuity"
                  )}
                </td>
                <td class={result(props.report.continuity, 0.99)}>{pct(props.report.continuity)}</td>
                <td>99%</td>
                <td classList={{miss: listening().intended > 0 && 100 * listening().stalled > listening().intended}}>
                  {pct(
                    listening().intended
                      ? 1 - (100 * listening().stalled) / listening().intended
                      : null,
                  )}
                </td>
                <td>Unstalled intended time</td>
                <td>
                  {count(
                    Math.round(
                      (listening().intended - listening().stalled) / 1000,
                    ),
                  )}{" "}
                  s
                </td>
                <td>{count(Math.round(listening().stalled / 1000))} s</td>
                <td>—</td>
              </tr>
            </Show>
          </tbody>
        </table>
      </div>
    </>
  );
}
export function Burn(props: { indicator: Indicator; fresh: boolean }) {
  const windows = () => props.indicator.windows ?? [];
  function pair(i: number, t: number) {
    const w = [windows()[i], windows()[i + 1]];
    if (
      !props.fresh ||
      w.some(
        (x) => !x || x.burn == null || x.n < 50 || (x.coverage ?? 0) < 0.98,
      )
    )
      return "Insufficient evidence";
    return w.every((x) => x!.burn! >= t && x!.bad >= 3)
      ? "Threshold met"
      : "Below";
  }
  return (
    <article>
      <h3>Paired burn thresholds</h3>
      <table>
        <thead>
          <tr>
            <th>Window</th>
            <th>Misses / eligible</th>
            <th>Burn</th>
            <th>Coverage</th>
          </tr>
        </thead>
        <tbody>
          <For each={[1, 6, 24]}>
            {(h, i) => {
              const w = () => windows()[i()];
              return (
                <tr>
                  <td>{h} h</td>
                  <td>{w() ? w()!.bad + " / " + w()!.n : "—"}</td>
                  <td>
                    {w()?.burn == null ? "—" : w()!.burn!.toFixed(2) + "×"}
                  </td>
                  <td>{pct(w()?.coverage ?? null)}</td>
                </tr>
              );
            }}
          </For>
        </tbody>
      </table>
      <p>
        1 h + 6 h ≥ 6× · {pair(0, 6)}
        <br />6 h + 24 h ≥ 3× · {pair(1, 3)}
      </p>
      <p>
        Both windows need 50 attempts, 3 misses, 98% coverage and healthy
        probes. Shadow only · no paging.
      </p>
    </article>
  );
}
export function Audit() {
  type Entry = {
    time: number;
    role: string;
    action: string;
    decision: string;
    method: string;
  };
  const [rows, setRows] = createSignal<Entry[]>([]),
    [message, setMessage] = createSignal("Loading…");
  onMount(async () => {
    try {
      const r = await fetch("/api/analytics/audit", { cache: "no-store" });
      if (!r.ok) throw Error();
      const data = (await r.json()) as { rows: Entry[] };
      setRows(data.rows);
      setMessage(data.rows.length ? "" : "No recent decisions.");
    } catch {
      setMessage("Access audit unavailable.");
    }
  });
  return (
    <>
      <h2>Access audit</h2>
      <p>{message()}</p>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>Action</th>
              <th>Role</th>
              <th>Decision</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {(r) => (
                <tr>
                  <td>
                    {r.method} {r.action}
                  </td>
                  <td>{r.role}</td>
                  <td classList={{ miss: r.decision === "deny" }}>
                    {r.decision}
                  </td>
                  <td>{new Date(r.time).toLocaleString()}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </>
  );
}

export type Target = { name: string; ms: number; target: number };
type Playback = Record<"played" | "reused" | "starts" | "latency" | "stalls" | "fallback", number | null>;

async function aggregate<T>(path: string): Promise<T | undefined> {
  try {
    const response = await fetch(path, { cache: "no-store" });
    if (response.ok) return await response.json() as T;
  } catch {
    // Each panel has its own unavailable state.
  }
}

export function LiveSummary(props: { page: Page; targets: Target[]; period?:string; fallback?:boolean }) {
  const overview = () => props.page === "overview";
  const audio = () => overview() || props.page === "audio";
  const period = () => props.period ?? "28d";
  const [map, refreshMap] = createResource(() => overview() && period(), window =>
    aggregate<Report["geography"]>("/api/analytics/geography" + (window === "28d" ? "" : "?window=" + window)));
  const [playback, refreshAudio] = createResource(audio, () =>
    aggregate<Playback>("/api/playback-summary"));
  const cards = () => {
    const p = playback();
    return [
      ["First audio groups ready", count(p?.starts ?? undefined)],
      ["Listening time", p?.played == null ? "—" : (p.played / 60000).toFixed(1) + " min"],
      ["From cache", pct(p?.played && p.reused != null ? p.reused / p.played : null)],
      ["Stalls", count(p?.stalls ?? undefined)],
      ["Fallbacks", count(p?.fallback ?? undefined)],
    ];
  };
  return <section class="experience">
    <Show when={props.fallback}><p>Diagnostic results are unavailable. Showing independent reports.</p></Show>
    <Show when={audio()}>
      <div class="summary-period">
        <span>Live · {overview() ? "Active readers · " + period() : "Last 24 hours"}</span>
        <button disabled={map.loading || playback.loading} onClick={() => {
          if (overview()) void refreshMap.refetch();
          void refreshAudio.refetch();
        }}>Refresh</button>
      </div>
      <Show when={overview()}>
        <Show when={!map.loading || map()} fallback={<Skeleton hero label="Loading active readers" />}><CountryMap geography={map()} /></Show>
      </Show>
      <h2>Playback · Last 24 hours</h2>
      <Show when={!props.fallback || playback()}><div class="usage-grid">
        <For each={cards()}>{item => <div>{item[0]}<strong>{item[1]}</strong></div>}</For>
      </div></Show>
      <p>{playback.loading ? "Loading playback reports…" : !playback() ? "Playback reports are unavailable." :
        playback()?.starts == null ? "No playback reports received in the last 24 hours." :
        "These reports count audio when it becomes ready. The browser can still block playback. Compare these counts with narration traces separately."}</p>
    </Show>
    <Show when={!props.fallback && (overview() || props.page === "reading" || props.page === "audio")}>
      <h2>Service objectives</h2>
      <p>Detailed diagnostics are paused. These are targets. Success rates and error budgets need live measurements.</p>
      <div class="scroll">
        <table class="objectives" aria-label="Service objectives">
          <thead><tr><th>Journey</th><th>Success criteria</th><th>Target</th></tr></thead>
          <tbody><For each={props.targets.filter(t => overview() || area(t.name) === props.page)}>
            {t => <tr><td>{labels[t.name] ?? t.name}</td><td>{goal[t.name]} within {t.ms / 1000} s</td><td>{pct(t.target)}</td></tr>}
          </For></tbody>
        </table>
      </div>
    </Show>
    <Show when={props.page === "admin"}><p>Detailed diagnostics are paused. Country counts and playback reports are independent.</p></Show>
  </section>;
}
