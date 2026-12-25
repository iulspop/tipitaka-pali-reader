import { watchRecordings } from "./recordingStream";
import { collections } from "./collections";
import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import type { Cell } from "./recordingLibrary";
import type { Snapshot } from "./recordingApi";
import { Skeleton } from "./Skeleton";

const names = [
  "Long discourses",
  "Middle-length discourses",
  "Connected discourses",
  "Numbered discourses",
  "Minor collection",
  ...collections.slice(1),
];
const suttanta = names.length;
const allDocuments = suttanta + 1;
const colors = ["#50463d", "#f8c885", "#b4875c", "#77c8b9"];
const labels = ["without audio", "ready", "partial", "in progress"];
const fmt = (n: number) => n.toLocaleString("en-US");
const percentage = (c: Cell) =>
  c.take?.total
    ? Math.floor((c.take.available * 100) / c.take.total) + "%"
    : "";
function stage(c: Cell) {
  const phase = c.take?.phase;
  if (c.state === 3 && phase !== "verifying" && phase !== "encoding")
    return "Generating";
  return phase
    ? phase[0].toUpperCase() + phase.slice(1)
    : ["Pending", "Ready", "Partial", "Generating"][c.state];
}
const groupOf = (c: Cell, n: number) =>
  n === allDocuments || (n === suttanta && c.group < 5) || c.group === n;
const size = 152;

async function load(signal: AbortSignal, previous?: Snapshot) {
  const known =
    previous &&
    !previous.incomplete &&
    !previous.rows.some((r) => r.spans.length || r.phase)
      ? previous.revision
      : undefined;
  let data: Snapshot | undefined;
  do {
    const res = await fetch(
      "/api/recordings?after=" +
        encodeURIComponent(data?.next ?? "") +
        (!data && known ? "&known=" + encodeURIComponent(known) : ""),
      { signal, cache: "no-store" },
    );
    if (res.status === 204 && previous)
      return { ...previous, now: Date.now(), offline: false };
    if (!res.ok) throw Error();
    const part = (await res.json()) as Snapshot;
    if (!data) data = part;
    else {
      if (data.revision !== part.revision) data.revision = undefined;
      data.rows.push(...part.rows);
      data.next = part.next;
      data.incomplete ||= part.incomplete;
    }
  } while (data.next);
  return data;
}

export function AudioMap(props: { sample: boolean }) {
  const [library, setLibrary] =
    createSignal<typeof import("./recordingLibrary")>();
  const [data, setData] = createSignal<Snapshot>();
  const [failed, setFailed] = createSignal(false);
  const [version, choose] = createSignal("");
  const [group, setGroup] = createSignal(allDocuments);
  const [offset, setOffset] = createSignal(0);
  const [selection, select] = createSignal("");
  const [connected, setConnected] = createSignal(false);
  onMount(() => {
    async function update(signal: AbortSignal) {
      try {
        const lib = await import("./recordingLibrary");
        if (signal.aborted) return;
        setLibrary(lib);
        const snapshot = props.sample
          ? lib.sampleRecordings()
          : await load(signal, data());
        if (signal.aborted) return;
        setData(snapshot);
        setFailed(false);
      } catch {
        if (!signal.aborted || signal.reason === "timeout") setFailed(true);
      }
    }
    if (!props.sample) return onCleanup(watchRecordings(update, setConnected));
    const ctrl = new AbortController();
    void update(ctrl.signal);
    onCleanup(() => ctrl.abort());
  });
  const model = createMemo(
    () => data() && library()?.project(data()!, version()),
  );
  const cells = createMemo(
    () => model()?.cells.filter((c) => groupOf(c, group())) ?? [],
  );
  const counts = createMemo(() =>
    labels.map((_, i) => cells().filter((c) => c.state === i).length),
  );
  const page = createMemo(() => cells().slice(offset(), offset() + size));
  const selected = createMemo(
    () =>
      page().find((c) => c.id === selection()) ??
      page().find((c) => c.state === 3) ??
      page()[0],
  );
  function open(n: number, id = "") {
    const index = id
      ? model()!
          .cells.filter((c) => c.group === n)
          .findIndex((c) => c.id === id)
      : 0;
    setOffset(Math.max(0, Math.floor(index / size) * size));
    select(id);
    setGroup(n);
  }
  return (
    <section class="rec" aria-label="Library recordings">
      <div class="doc-head">
        <div>
          <h2>Recording coverage</h2>
          <Show when={cells().length}>
            <p>
              <strong>
                {fmt(counts()[1])} of {fmt(cells().length)} documents ready
              </strong>
              　·　{((counts()[1] * 100) / cells().length).toFixed(1)}% coverage
            </p>
          </Show>
        </div>
        <div class="doc-modes" role="group" aria-label="Recording version">
          <For each={["", "v2", "v1"]}>
            {(v) => (
              <button aria-pressed={version() === v} onClick={() => choose(v)}>
                {v
                  ? v === "v2"
                    ? "v2 · Kannada"
                    : "v1 · Roman"
                  : "All versions"}
              </button>
            )}
          </For>
        </div>
      </div>
      <Show when={failed()}>
        <p aria-live="polite">
          {data()
            ? "Showing the last available recording snapshot."
            : "Recording coverage is unavailable."}
        </p>
      </Show>
      <Show
        when={model()}
        fallback={
          !failed() && <Skeleton hero label="Loading recording coverage" />
        }
      >
        <div class="rec-layout">
          <div>
            <div class="rec-path">
              <button
                onClick={() => open(allDocuments)}
                disabled={group() === allDocuments}
              >
                All documents
              </button>
              <Show when={group() === suttanta || group() < 5}>
                ›{" "}
                <button
                  disabled={group() === suttanta}
                  onClick={() => open(suttanta)}
                >
                  Suttanta
                </button>
              </Show>
              <Show when={group() < suttanta}>
                › <span>{names[group()]}</span>
              </Show>
              <Show when={group() >= suttanta}>
                <small>One square per document</small>
              </Show>
            </div>
            <Show
              when={group() >= suttanta}
              fallback={
                <>
                  <div class="rec-pager">
                    <button
                      aria-label="Previous documents"
                      disabled={!offset()}
                      onClick={() => setOffset(offset() - size)}
                    >
                      ‹
                    </button>
                    {fmt(offset() + 1)} – {fmt(offset() + page().length)} of{" "}
                    {fmt(cells().length)}
                    <button
                      aria-label="Next documents"
                      disabled={offset() + size >= cells().length}
                      onClick={() => setOffset(offset() + size)}
                    >
                      ›
                    </button>
                  </div>
                  <div class="rec-grid">
                    <For each={page()}>
                      {(cell) => (
                        <button
                          style={{ background: colors[cell.state] }}
                          aria-pressed={selected()?.id === cell.id}
                          title={cell.code + " · " + cell.title}
                          aria-label={
                            cell.code +
                            " · " +
                            cell.title +
                            " · " +
                            labels[cell.state]
                          }
                          onFocus={() => select(cell.id)}
                          onClick={() => select(cell.id)}
                          onMouseEnter={() => select(cell.id)}
                        />
                      )}
                    </For>
                  </div>
                  <Show when={selected()}>
                    {(c) => (
                      <div class="rec-detail">
                        <strong>{c().code}</strong>
                        <span>{c().title}</span>
                        <small
                          style={{ color: c().state === 3 ? colors[3] : "" }}
                        >
                          {stage(c())} · {c().take?.version}{" "}
                          {c().take?.total
                            ? c().take!.available +
                              " / " +
                              c().take!.total +
                              " groups"
                            : labels[c().state]}
                        </small>
                        <div>
                          <i
                            style={{
                              width: percentage(c()) || "0",
                              background: colors[c().state],
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </Show>
                </>
              }
            >
              <div class="rec-baskets">
                <For
                  each={
                    group() === allDocuments
                      ? [suttanta, 5, 6, 7, 8, 9, 10]
                      : [0, 1, 2, 3, 4]
                  }
                >
                  {(n) => (
                    <Basket
                      group={n}
                      cells={cells().filter((c) => groupOf(c, n))}
                      open={() => open(n)}
                    />
                  )}
                </For>
              </div>
            </Show>
            <div class="rec-key">
              <For each={[1, 3, 2, 0]}>
                {(i) => (
                  <span>
                    <i style={{ background: colors[i] }} />
                    {fmt(counts()[i])} {labels[i]}
                  </span>
                )}
              </For>
            </div>
            <Show when={data()?.incomplete || model()?.missing}>
              <small>
                Some recordings could not be matched to the library.
              </small>
            </Show>
          </div>
          <div class="rec-monitor">
            <Activity
              status={
                props.sample || failed() || data()?.offline
                  ? ""
                  : connected()
                    ? "Live"
                    : "Auto-refresh"
              }
              rows={model()!.activity}
              now={data()!.now}
              offline={data()!.offline}
              open={(c) => open(c.group, c.id)}
            />
            <Show when={data()?.adaptive}>
              {(stats) => (
                <section class="rec-demand" aria-label="Adaptive generation">
                  <h3>Listening windows</h3>
                  <For
                    each={stats().windows.filter(
                      (w) => !version() || w.version === version(),
                    )}
                    fallback={<small>No active listening windows</small>}
                  >
                    {(w) => {
                      const doc = library()?.resolve(w.address);
                      return (
                        <button
                          disabled={!doc}
                          onClick={() => doc && open(doc.group, doc.id)}
                        >
                          <span>{doc?.title ?? w.address}</span>
                          <small>
                            {w.listeners} listening · Group {w.position + 1} ·{" "}
                            {w.version}
                          </small>
                          <strong>{w.seconds / 60} min target</strong>
                          <i style={{ width: w.seconds / 3 + "%" }} />
                        </button>
                      );
                    }}
                  </For>
                  <details>
                    <summary>
                      Provider · {stats().active} / {stats().capacity} slots
                      in use
                    </summary>
                    <p>
                      {stats().active - stats().background} playback or prefetch
                      · {stats().background} background
                    </p>
                    <p>
                      Waiting ·{" "}
                      {stats()
                        .pending.map(
                          (p) =>
                            p.n +
                            " " +
                            ["stalled", "starting", "prefetch", "background"][
                              p.priority
                            ],
                        )
                        .join(" · ") || "None"}
                    </p>
                    <p>
                      Last 30 days · {stats().heard} of {stats().generated}{" "}
                      generated batches matched to playback
                    </p>
                    <small>
                      {fmt(stats().unheardCredits)} credits without a playback
                      match · {stats().unreported} costs pending. A match means
                      at least one group played. Offline and unconfirmed
                      playback may be missing.
                    </small>
                  </details>
                </section>
              )}
            </Show>
          </div>
        </div>
      </Show>
    </section>
  );
}
function Basket(p: { cells: Cell[]; group: number; open: () => void }) {
  const half = [5, 6, 9, 10].includes(p.group);
  const cols = half ? 65 : 135;
  const paths = createMemo(() => {
    const lines = ["", "", "", ""];
    p.cells.forEach(
      (c, i) =>
        (lines[c.state] +=
          "M" +
          ((i % cols) * 10 + 1) +
          " " +
          (Math.floor(i / cols) * 10 + 1) +
          "h8v8h-8Z"),
    );
    return lines;
  });
  return (
    <button class="rec-basket" classList={{ half }} onClick={p.open}>
      <span>
        {p.group === suttanta ? collections[0] : names[p.group]}　›{" "}
        <small>
          {fmt(p.cells.filter((c) => c.state === 1).length)} /{" "}
          {fmt(p.cells.length)}
        </small>
      </span>
      <svg
        aria-hidden="true"
        viewBox={
          "0 0 " + cols * 10 + " " + Math.ceil(p.cells.length / cols) * 10
        }
      >
        <For each={paths()}>{(d, i) => <path d={d} fill={colors[i()]} />}</For>
        <For each={p.cells.flatMap((c, i) => (c.state === 3 ? [i] : []))}>
          {(i) => (
            <circle
              cx={(i % cols) * 10 + 5}
              cy={Math.floor(i / cols) * 10 + 5}
              r="10"
              stroke={colors[3]}
              stroke-width="2"
              fill="none"
            />
          )}
        </For>
      </svg>
    </button>
  );
}
function Activity(p: {
  status: string;
  rows: Cell[];
  now: number;
  offline: boolean;
  open: (c: Cell) => void;
}) {
  const pos = (t: number) =>
    Math.max(0, Math.min(100, 100 - (p.now - t) / 36000));
  const time = (t: number) =>
    new Date(t).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    });
  const live = () => p.rows.filter((c) => c.state === 3).length;
  return (
    <aside class="rec-feed">
      <h3>
        Generation activity{" "}
        <Show when={p.status}>
          <span
            class="rec-status"
            classList={{ connected: p.status === "Live" }}
          >
            {p.status}
          </span>
        </Show>
      </h3>
      <small>Document status　·　Activity over the last hour</small>
      <div class="rec-axis">
        <For each={[60, 45, 30, 15, 0]}>
          {(m) => <span>{time(p.now - m * 60000)}</span>}
        </For>
      </div>
      <div class="rec-scroll">
        <Show
          when={p.rows.length}
          fallback={
            <div class="rec-quiet">
              {p.offline
                ? "Activity unavailable"
                : "No generation in the last hour"}
            </div>
          }
        >
          <For each={p.rows}>
            {(c) => {
              const t = c.take!,
                active = c.state === 3;
              const spans = t.spans.length
                ? t.spans
                : t.updated > p.now - 3600000
                  ? [[t.updated, t.updated]]
                  : [];
              return (
                <button
                  class="rec-row"
                  title={c.title}
                  onClick={() => p.open(c)}
                >
                  <span>{c.code === "Chants" ? c.title : c.code}</span>
                  <small>{t.version}</small>
                  <span class="rec-track">
                    <For each={spans}>
                      {([a, b]) => (
                        <i
                          style={{
                            left: pos(a!) + "%",
                            width: pos(b ?? p.now) - pos(a!) + "%",
                            background: b === null ? colors[3] : colors[1],
                          }}
                        />
                      )}
                    </For>
                  </span>
                  <span style={{ color: active ? colors[3] : "" }}>
                    {stage(c)}
                    <Show when={active && t.total}>
                      <small>
                        {t.available} / {t.total}
                      </small>
                    </Show>
                  </span>
                </button>
              );
            }}
          </For>
        </Show>
      </div>
      <div class="rec-key">
        <span>
          <i style={{ background: colors[1] }} />
          {p.rows.length - live()} recent
        </span>
        <span>
          <i style={{ background: colors[3] }} />
          {p.offline ? "Live status unavailable" : live() + " in progress"}
        </span>
      </div>
    </aside>
  );
}
