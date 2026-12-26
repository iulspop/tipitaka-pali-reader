import {
  For,
  Show,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  type JSX,
} from "solid-js";
import { periods, preferredPeriod } from "./period";
import { arrange } from "./DocumentActivity";
import {
  type AgentReport,
  type Source,
  type Row,
  operators,
  purposes,
  colours,
  total,
  fmt,
  stamp,
  synthetic,
  series,
  checks,
  webmcpChecks,
  expected,
} from "./agentData";
export type { AgentReport };
function Data(props: {
  source?: Source;
  empty?: string;
  children: (rows: Row[]) => JSX.Element;
}) {
  const status = () => props.source?.state;
  return (
    <>
      <Show
        when={
          ["complete", "partial", "lastRun"].includes(status() || "") &&
          props.source?.rows?.length
        }
        fallback={
          <p role="status">
            {status() === "delayed"
              ? "Delayed · last complete " +
                stamp(props.source!.through!) +
                " UTC"
              : status() === "empty" || status() === "partial"
                ? props.empty || "No observations during recorded intervals."
                : status() === "missing"
                  ? "Waiting for a recorded five-minute interval."
                  : "This source is unavailable."}
          </p>
        }
      >
        {props.children(props.source!.rows!)}
      </Show>
    </>
  );
}
function Activity(props: { rows: Row[] }) {
  const points = createMemo(() => series(props.rows)),
    [at, pick] = createSignal(0);
  const rows = () =>
    at() && points().some((p) => p.at === at())
      ? props.rows.filter((r) => r.at === at())
      : props.rows;
  const max = createMemo(() =>
    Math.max(1, ...points().map((p) => p.values.reduce((a, b) => a + b, 0))));
  const top = (i: number, k: number) =>
    180 -
    (170 *
      points()
        [i].values.slice(0, k)
        .reduce((a, b) => a + b, 0)) /
      max();
  return (
    <div class="agSplit">
      <div>
        <p>
          {fmt(total(rows()))} recorded requests ·{" "}
          {at() ? stamp(at()) + " UTC" : Array.from(new Set(props.rows.map(r=>r.host))).join(" · ")}
        </p>
        <Show when={points().length > 1} fallback={
          <For each={operators}>
            {operator=><div class="agRow">
              <span>{operator}</span>
              <strong>{fmt(total(rows().filter(r=>r.operator===operator)))}</strong>
            </div>}
          </For>
        }>
        <svg
          class="agChart"
          viewBox="0 0 600 182"
          role="img"
          aria-label="Requests by purpose. Exact counts in the time selector and legend."
        >
          <For each={[10, 52, 95, 137, 180]}>
            {(y) => <path d={"M0 " + y + "H600"} stroke="var(--edge)" />}
          </For>
          <For each={purposes}>
            {(_, k) => (
              <For each={points()}>
                {(_, i) => (
                  <rect x={i()*600/points().length+1} y={top(i(),k()+1)}
                    width={Math.max(1,600/points().length-2)}
                    height={Math.max(0,top(i(),k())-top(i(),k()+1))}
                    fill={colours[k()]} opacity=".8"/>
                )}
              </For>
            )}
          </For>
          <For each={points()}>
            {(p, i) => (
              <rect
                x={i()*600/points().length}
                width={600 / points().length}
                height="180"
                fill={at() === p.at ? "#fff2" : "transparent"}
                onClick={() => pick(at() === p.at ? 0 : p.at)}
              >
                <title>{stamp(p.at)} UTC</title>
              </rect>
            )}
          </For>
        </svg>
        <div class="agRow">
          <select
            aria-label="Time interval"
            onChange={(e) => pick(+e.currentTarget.value)}
            value={at()}
          >
            <option value="0">Whole period</option>
            <For each={points()}>
              {(p) => (
                <option value={p.at}>
                  {stamp(p.at)} · {fmt(p.values.reduce((a, b) => a + b, 0))}
                </option>
              )}
            </For>
          </select>
          <span>Peak {fmt(max())}</span>
        </div>
        </Show>
      </div>
      <div>
        <h2>Declared purpose</h2>
        <For each={purposes}>
          {(p, i) => (
            <div class="agRow">
              <span>
                <b style={{ color: colours[i()] }}>●</b> {p}
              </span>
              <strong>
                {fmt(total(rows().filter((r) => r.purpose === p)))}
              </strong>
            </div>
          )}
        </For>
        <p>
          {fmt(total(rows().filter((r) => r.trust === "verified")))} verified ·{" "}
          {fmt(total(rows().filter((r) => r.trust === "claimed")))} claimed
        </p>
      </div>
    </div>
  );
}
function Library(props: { sample: boolean; review: () => void }) {
  const [format, filter] = createSignal("All formats"),
    [sort, reverse] = createSignal(false),
    [key, choose] = createSignal("Dhp");
  const docs = [
    "Dhp",
    "MN 10",
    "DN 22",
    "SN 43",
    "AN 5",
    "SN 1",
    "DN 1",
    "MN 1",
    "Vin 1",
    "Vin 2",
    "Dhs",
    "Dhp-a",
    "Ps",
    "Sp",
    "Visṃ",
  ].map((code, i) => ({
    key: code,
    code,
    title: code,
    group: [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 3, 3, 3, 5][i],
    reading: [
      2160, 900, 410, 780, 510, 440, 700, 800, 520, 300, 230, 1000, 340, 220,
      380,
    ][i],
    listening: Math.round(1440 / (1 + (i % 6))),
  }));
  const list = createMemo(() =>
    docs
      .map((d) => ({
        ...d,
        reading: format() === "Markdown & JSON" ? 0 : d.reading,
        listening: format() === "HTML" ? 0 : d.listening,
      }))
      .sort((a, b) => b.reading + b.listening - a.reading - a.listening),
  );
  const map = createMemo(() => arrange(list(), "Both")),
    active = () => list().find((d) => d.key === key())!;
  return (
    <>
      <Show when={props.sample}>
        <section>
          <div class="agRow">
            <h2>What agents retrieve</h2>
            <select
              aria-label="Format"
              onChange={(e) => filter(e.currentTarget.value)}
            >
              <option>All formats</option>
              <option>HTML</option>
              <option>Markdown &amp; JSON</option>
            </select>
          </div>
          <p>
            Area shows requests per document. Gold shows HTML and teal shows
            Markdown and JSON.
          </p>
          <div class="agSplit">
            <svg
              viewBox={"0 0 " + map().width + " " + map().height}
              aria-label="Synthetic request totals by document"
              role="img"
            >
              <For each={map().groups}>
                {(g) => (
                  <g transform={"translate(" + g.x + " " + g.y + ")"}>
                    <circle r={g.r} fill="var(--raised)" stroke="var(--line)" />
                    <text
                      text-anchor="middle"
                      y={-g.r + 24}
                      fill="var(--ink)"
                      font-size="17"
                    >
                      {g.label}
                    </text>
                    <For each={g.nodes}>
                      {(n) => (
                        <g
                          transform={"translate(" + n.x + " " + n.y + ")"}
                          style={{ cursor: "pointer" }}
                          onClick={() => choose(n.d.key)}
                        >
                          <circle
                            r={n.r}
                            fill="var(--gold)"
                            stroke={key() === n.d.key ? "var(--ink)" : "none"}
                            stroke-width="5"
                          />
                          <circle
                            r={n.r / 2}
                            transform="rotate(-90)"
                            fill="none"
                            stroke="#75c8be"
                            stroke-width={n.r}
                            stroke-dasharray={
                              (Math.PI * n.r * n.d.listening) /
                                (n.d.reading + n.d.listening) +
                              " " +
                              Math.PI * n.r
                            }
                          />
                          <text
                            y="5"
                            text-anchor="middle"
                            font-weight="600"
                            font-size="16"
                          >
                            {n.d.code}
                          </text>
                        </g>
                      )}
                    </For>
                  </g>
                )}
              </For>
            </svg>
            <div>
              <h2>{key()}</h2>
              <strong>
                {fmt(active().reading + active().listening)} requests
              </strong>
              <p>HTML · {fmt(active().reading)}</p>
              <p>Markdown &amp; JSON · {fmt(active().listening)}</p>
            </div>
          </div>
          <details>
            <summary>Open table · {list().length} documents</summary>
            <button onClick={() => reverse(!sort())}>
              Sort by requests {sort() ? "↑" : "↓"}
            </button>
            <For each={sort() ? [...list()].reverse() : list()}>
              {(d) => (
                <button class="agRow" onClick={() => choose(d.key)}>
                  <span>{d.code}</span>
                  <span>
                    {d.reading} HTML · {d.listening} MD &amp; JSON
                  </span>
                </button>
              )}
            </For>
          </details>
        </section>
      </Show>
      <section>
        <h2>Dhammapada commentary links</h2>
        <p>
          Source audit · 293 of 423 verses have direct links. 130 have none.
          Each link still needs editorial review.
        </p>
        <progress
          aria-label="Verses with direct source links"
          max={423}
          value={293}
        />
        <Show when={props.sample}>
          <button onClick={props.review}>Review Dhp 183 →</button>
        </Show>
      </section>
    </>
  );
}
function Checks(props: { rows: Row[]; release: string }) {
  const [id, pick] = createSignal("gloss-183"),
    [compare, toggle] = createSignal(false);
  const current = () => props.rows.find((r) => r.id === id()) || props.rows[0];
  let heading!: HTMLHeadingElement;
  const src =
    "https://tipitakapalireader.org/read/vol/dhp-a-4468702d61~1?from=";
  return (
    <div class="agGrid checks">
      <section>
        <h2>Research checks</h2>
        <small>v1 · {props.release}</small>
        <For each={props.rows}>
          {(r) => (
            <button
              class="agRow"
              aria-pressed={r === current()}
              onClick={() => {
                pick(r.id);
                toggle(false);
                heading.focus();
              }}
            >
              {checks[r.id]} <span class={r.result}>{r.result}</span>
            </button>
          )}
        </For>
      </section>
      <section>
        <h2 tabIndex={-1} ref={heading}>
          {checks[current().id]}
        </h2>
        <Show
          when={current().id === "gloss-183"}
          fallback={
            <>
              <p>Expected · {expected[current().id]}</p>
              <p>Result · {current().result}</p>
            </>
          }
        >
          <h3>Which passage explains this verse?</h3>
          <p>
            Returned ·{" "}
            {current().evidence === "repetition"
              ? "Dhp-a 2905–2906 repeats the verse. It omits all four explanations."
              : current().evidence === "gloss"
                ? "Dhp-a 2916:1–4"
                : current().evidence}
          </p>
          <div class="agRow">
            <strong>Expected · Dhp-a 2916:1–4</strong>
            <a
              href={src + "p2916-1&to=p2916-4#p2916-1"}
              target="_blank"
              rel="noreferrer"
            >
              Open source ↗
            </a>
          </div>
          <For
            each={[
              ["Sabbapāpassa", "All unwholesome actions"],
              ["Upasampadā", "Developing the good"],
              [
                "Sacittapariyodapanaṃ",
                "Purifying the mind of the five hindrances",
              ],
              ["Etaṃ buddhāna sāsanaṃ", "The instruction of all Buddhas"],
            ]}
          >
            {(pair) => (
              <div class="agRow">
                <em>{pair[0]}</em>
                <span>{pair[1]}</span>
              </div>
            )}
          </For>
          <button aria-expanded={compare()} onClick={() => toggle(!compare())}>
            Compare passages
          </button>
          <Show when={compare()}>
            <p>
              The closing phrase also occurs in verse 185.{" "}
              <a
                href={src + "p2918-9#p2918-9"}
                target="_blank"
                rel="noreferrer"
              >
                Dhp-a 2918:9
              </a>{" "}
              explains that verse.{" "}
              <a
                href={src + "p2905-1&to=p2906-1#p2905-1"}
                target="_blank"
                rel="noreferrer"
              >
                Dhp-a 2905–2906
              </a>{" "}
              quotes verse 183.
            </p>
          </Show>
        </Show>
      </section>
    </div>
  );
}
function Delivery(props: { rows: Row[] }) {
  const [chosen, choose] = createSignal<Row>();
  const active = () => chosen() || props.rows[0];
  const text = () =>
    props.rows.filter((r) => r.operation === "text" && r.method === "GET");
  return (
    <div class="agGrid">
      <section>
        <h2>Handler requests</h2>
        <p>{fmt(total(props.rows))} requests across all clients</p>
        <p>
          {fmt(total(text().filter((r) => r.outcome === "body")))} bodies served
          across {fmt(total(text()))} text GETs
        </p>
        <For each={props.rows.slice(-100).sort((a, b) => b.at - a.at)}>
          {(r) => (
            <button
              class="agRow"
              onClick={() => choose(r)}
              aria-pressed={r === active()}
            >
              <span>
                {stamp(r.at)} UTC · {r.operation} · {r.format}
              </span>
              <span>
                {r.outcome} · {r.n}
              </span>
            </button>
          )}
        </For>
      </section>
      <section>
        <h2>
          {fmt(active().n)} · {active().outcome}
        </h2>
        <p>
          {active().method} · {active().operation} · {active().format} ·{" "}
          {stamp(active().at)} UTC
        </p>
        <p>
          These counts cover requests reaching the handler. Check edge security
          actions separately for earlier blocks.
        </p>
      </section>
    </div>
  );
}
export function Agents(props: {
  sample: boolean;
  period?: string;
  initial?: AgentReport;
  change: (period: string) => void;
}) {
  const [tab, set] = createSignal("Activity"),
    [period, range] = createSignal(preferredPeriod("", props.period)),
    [operator, filter] = createSignal("All operators");
  const [live, update] = createSignal(props.initial),
    [message, tell] = createSignal("");
  let generation = 0;
  async function load() {
    if (props.sample) return;
    const n = ++generation;
    try {
      const res = await fetch("/api/analytics/agents?window=" + period(), {
        cache: "no-store",
      });
      if (n !== generation) return;
      if (!res.ok)
        throw Error(
          res.status === 403 ? "Access denied." : "Report unavailable.",
        );
      const data = (await res.json()) as AgentReport;
      if (n === generation && data.period === period() && data.schema === 1) {
        update(data);
        tell("");
      }
    } catch (e) {
      if (n === generation) {
        update(undefined);
        tell((e as Error).message);
      }
    }
  }
  onMount(() => {
    void load();
    const timer = setInterval(load, 300000);
    onCleanup(() => {
      generation++;
      clearInterval(timer);
    });
  });
  const data = createMemo(() =>
    props.sample
      ? synthetic(period())
      : live()?.period === period()
        ? live()
        : undefined,
  );
  const source = () => data()?.sources;
  const filtered = (rows: Row[]) =>
    operator() === "All operators"
      ? rows
      : rows.filter((r) => r.operator === operator());
  return (
    <div class="agents">
      <div class="agRow agNav">
        <nav aria-label="Agent reports">
          <For each={["Activity", "Library", "Checks", "Delivery"]}>
            {(t) => (
              <button aria-pressed={tab() === t} onClick={() => set(t)}>
                {t}
              </button>
            )}
          </For>
        </nav>
        <div>
          <Show when={tab() === "Activity" || tab() === "Delivery"}>
            <select
              aria-label="Operator"
              onChange={(e) => filter(e.currentTarget.value)}
              value={operator()}
            >
              <option>All operators</option>
              <For each={operators}>{(op) => <option>{op}</option>}</For>
            </select>
          </Show>
          <select
            aria-label="Report period"
            value={period()}
            onChange={(e) => {
              const v = preferredPeriod("", e.currentTarget.value);
              range(v);
              if (!props.sample) props.change(v);
              void load();
            }}
          >
            <For each={periods}>{(p) => <option value={p}>{p}</option>}</For>
          </select>
        </div>
      </div>
      <Show when={message()}>
        <p role="alert">{message()}</p>
      </Show>
      <Show when={!props.sample && (tab()==="Activity" || tab()==="Delivery") && source()?.delivery?.through}>
        <p class="agCoverage">
          {source()?.delivery?.state==="partial" ? "Partial coverage · " : ""}
          Through {stamp(source()!.delivery!.through!)} UTC
          <Show when={source()?.delivery?.gaps}> · Collection limit reached during {source()?.delivery?.gaps} five-minute {source()?.delivery?.gaps===1 ? "interval" : "intervals"}</Show>
        </p>
      </Show>
      <Show when={tab() === "Activity"}>
        <section>
          <h2>Automated requests</h2>
          <Show when={!props.sample}>
            <p>We sample about 1 in 2,048 bulk crawler requests and count interactive retrievals and AI referrals until the daily limit. Totals show recorded requests only.</p>
          </Show>
          <Data source={source()?.edge} empty="0 recognized automated requests during recorded intervals.">
            {(rows) => (
              <Show
                when={filtered(rows).some((r) => r.trust !== "unknown")}
                fallback={<p>No classified requests in this scope.</p>}
              >
                <Activity
                  rows={filtered(rows).filter((r) => r.trust !== "unknown")}
                />
              </Show>
            )}
          </Data>
        </section>
        <div class="agGrid">
          <section>
            <h2>Research checks</h2>
            <Show when={!props.sample && source()?.checks?.through}>
              <small>Latest run · {stamp(source()!.checks!.through!)} UTC</small>
            </Show>
            <Data source={source()?.checks}>
              {(rows) => (
                <>
                  <div class="agBlocks">
                    <For each={rows}>{(r) => <i class={r.result} />}</For>
                  </div>
                  <p>
                    {rows.filter((r) => r.result === "pass").length} passed ·{" "}
                    {rows.filter((r) => r.result === "fail").length} failed ·{" "}
                    {rows.filter((r) => r.result === "pending").length} pending
                  </p>
                  <button onClick={() => set("Checks")}>View checks →</button>
                </>
              )}
            </Data>
          </section>
          <section>
            <h2>Referrals from AI tools</h2>
            <Data source={source()?.referrals} empty="0 recognized AI referrals during recorded intervals.">
              {(rows) => (
                <For each={filtered(rows)} fallback={<p>No referrals for this operator.</p>}>
                  {(r) => (
                    <div class="agRow">
                      {r.operator}
                      <progress
                        aria-label={r.operator}
                        max={Math.max(1, ...rows.map((t) => t.n))}
                        value={r.n}
                      />
                      {r.n}
                    </div>
                  )}
                </For>
              )}
            </Data>
            <p>
              Reader arrivals with a recognized referrer. Citations are measured
              separately.
            </p>
          </section>
        </div>
      </Show>
      <Show when={tab() === "Library"}>
        <Library sample={props.sample} review={() => set("Checks")} />
      </Show>
      <Show when={tab() === "Checks"}>
        <section>
          <h2>WebMCP</h2>
          <Show when={!props.sample}>
            <h3>Live site</h3>
            <small>Every 30 minutes{source()?.readiness?.through ? " · "+stamp(source()!.readiness!.through!)+" UTC" : ""}</small>
            <Data source={source()?.readiness}>
              {(rows) => <For each={rows}>{r=><div class="agRow">{webmcpChecks[r.id]} <span class={r.result}>{r.result}</span></div>}</For>}
            </Data>
            <h3>Browser checks at release</h3>
          </Show>
          <small>Controlled checks · No reader activity included{!props.sample && source()?.webmcp?.through ? " · "+stamp(source()!.webmcp!.through!)+" UTC" : ""}</small>
          <Data source={source()?.webmcp?.state==="delayed" && source()?.webmcp?.rows?.length
            ? {...source()!.webmcp!,state:"lastRun"} : source()?.webmcp}>
            {(rows) => (
              <For each={rows}>
                {(r) => <div class="agRow">
                  {webmcpChecks[r.id]} <span class={r.result}>{r.result}</span>
                </div>}
              </For>
            )}
          </Data>
        </section>
        <Data source={source()?.checks}>
          {(rows) => <Checks rows={rows} release={data()!.release} />}
        </Data>
      </Show>
      <Show when={tab() === "Delivery"}>
        <section>
          <h2>Automated requests at the reader</h2>
          <Data source={source()?.edge} empty="0 recognized automated requests during recorded intervals.">
            {(rows) => (
              <For each={Array.from(new Set(filtered(rows).map(r=>r.host)))} fallback={<p>No requests for this operator.</p>}>
                {(host) => (
                  <div class="agRow">
                    <strong>{host}</strong>
                    <For each={["2xx", "3xx", "403", "Other 4xx", "5xx"]}>
                      {(status) => (
                        <span>
                          {status} ·{" "}
                          {fmt(
                            total(
                              filtered(rows).filter(
                                (r) => r.host === host && r.status === status,
                              ),
                            ),
                          )}
                        </span>
                      )}
                    </For>
                  </div>
                )}
              </For>
            )}
          </Data>
          <h3>Security actions</h3>
          <Show when={source()?.security} fallback={<p>Firewall events are separate. Requests blocked before reaching the reader are excluded.</p>}>
          <Data source={source()?.security}>
            {(rows) => (
              <p>
                {fmt(total(rows))} actions across both domains. A request can
                trigger multiple actions.
              </p>
            )}
          </Data>
          </Show>
        </section>
        <Data source={source()?.delivery}>
          {(rows) => <Delivery rows={rows} />}
        </Data>
      </Show>
    </div>
  );
}
