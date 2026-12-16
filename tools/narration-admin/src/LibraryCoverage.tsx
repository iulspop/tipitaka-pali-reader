import { createMemo, createSignal, For, Show } from "solid-js";
import type { Coverage } from "./coverage";

function clock(seconds: number) {
  const rounded = Math.round(seconds);
  return Math.floor(rounded / 60) + ":" + String(rounded % 60).padStart(2, "0");
}

function groupRange(first: number, last: number) {
  return first === last ? "Group " + first : "Groups " + first + "–" + last;
}

function following(row: Coverage) {
  return row.runs.find((run) => run.first > (row.firstGap ?? row.total));
}

function characters(value?: number) {
  return value === undefined ? "Unknown" : value.toLocaleString("en");
}

type CoverageProps = {
  documents: Record<string, string>;
  refresh: () => Promise<void>;
  busy: boolean;
  review: (id: string, index?: number) => void;
};
export function LibraryCoverage(props: CoverageProps) {
  const [cache, setCache] = createSignal(new Map<string, Coverage>());
  const [loading, setLoading] = createSignal(false);
  const [checked, setChecked] = createSignal(false);
  const [more, setMore] = createSignal(false);
  const [error, setError] = createSignal("");
  const [search, setSearch] = createSignal("");
  const [filter, setFilter] = createSignal("all");
  const [order, setOrder] = createSignal("remaining");
  const ids = createMemo(() => Object.keys(props.documents).sort());
  // Drop changed revisions from counts as soon as the status poll reports them.
  const rows = createMemo(() =>
    ids()
      .flatMap((id) => {
        const row = cache().get(id);
        return row?.revision === props.documents[id] ? [row] : [];
      })
      .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true })),
  );
  const missing = createMemo(() =>
    ids().filter((id) => cache().get(id)?.revision !== props.documents[id]),
  );
  const unavailable = createMemo(() =>
    rows().filter((r) => r.firstGap !== null && !r.work),
  );
  async function inspect() {
    setLoading(true);
    setError("");
    try {
      if (checked()) await props.refresh();
      // Only changed editions need manifest reads. Limit a click to five pages.
      const pending = missing().length
        ? missing().slice(0, 100)
        : unavailable()
            .slice(0, 100)
            .map((row) => row.edition);
      setMore(missing().length > 100);
      const current = new Map(rows().map((r) => [r.edition, r]));
      while (pending.length) {
        const page = pending.splice(0, 20);
        const response = await fetch("/api/coverage?ids=" + page.join(","));
        if (response.status === 409)
          throw Error("The library changed. Refresh coverage.");
        if (!response.ok) throw Error("Could not load coverage. Try again.");
        const data = await response.json<{ rows: Coverage[] }>();
        if (
          data.rows.length !== page.length ||
          data.rows.some(
            (r, i) =>
              r.edition !== page[i] ||
              r.revision !== props.documents[r.edition],
          )
        )
          throw Error("The library changed. Refresh coverage.");
        for (const row of data.rows) current.set(row.edition, row);
        setCache(new Map(current));
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setChecked(true);
      setLoading(false);
    }
  }
  const total = (field: "available" | "total" | "seconds") =>
    rows().reduce((sum, r) => sum + r[field], 0);
  const fold = (s: string) =>
    s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, "");
  const shown = createMemo(() =>
    rows().filter(
      (r) =>
        (filter() === "all" ||
          (filter() === "complete"
            ? r.available === r.total
            : r.available < r.total)) &&
        fold(r.label + " " + r.document + " " + r.edition).includes(
          fold(search()),
        ),
    ),
  );
  const plans = createMemo(() =>
    shown()
      .filter((r) => r.firstGap !== null)
      .sort((a, b) => {
        if (order() === "connect")
          return (following(b)?.seconds ?? 0) - (following(a)?.seconds ?? 0);
        const key = order() === "first" ? "first" : "remaining";
        return (a.work?.[key] ?? Infinity) - (b.work?.[key] ?? Infinity);
      }),
  );
  return (
    <section>
      <div class="band">
        <h2 style={{ margin: "0" }}>Library coverage</h2>
        <button disabled={loading() || props.busy} onClick={inspect}>
          {loading()
            ? "Checking…"
            : !checked()
              ? "Check coverage"
              : more() && missing().length
                ? "Load next " + Math.min(100, missing().length)
                : "Refresh coverage"}
        </button>
      </div>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={checked() || loading()}>
        <Show when={missing().length}>
          <p role="status">
            Checked {rows().length} of {ids().length} published editions. Totals
            include only checked editions.
          </p>
        </Show>
        <Show when={unavailable().length && !missing().length}>
          <p role="status">
            Some text lengths are unavailable. Refresh coverage to retry.
          </p>
        </Show>
        <Show
          when={rows().length}
          fallback={
            <Show when={!ids().length}>No editions published yet.</Show>
          }
        >
          <p>
            {rows().filter((r) => r.available === r.total).length} of{" "}
            {rows().length} editions complete · {total("available")} of{" "}
            {total("total")} groups published ·{" "}
            {(total("seconds") / 60).toFixed(1)} bilingual minutes
          </p>
          <div class="coverage-tools">
            <input
              type="search"
              aria-label="Search recordings"
              placeholder="Title or reference"
              value={search()}
              onInput={(e) => setSearch(e.currentTarget.value)}
            />
            <select
              aria-label="Recording coverage"
              value={filter()}
              onChange={(e) => setFilter(e.currentTarget.value)}
            >
              <option value="all">All recordings</option>
              <option value="plan">Plan missing audio</option>
              <option value="partial">With gaps</option>
              <option value="complete">Complete</option>
            </select>
            <Show when={filter() === "plan"}>
              <select
                aria-label="Prioritize gaps"
                value={order()}
                onChange={(e) => setOrder(e.currentTarget.value)}
              >
                <option value="remaining">Least text to finish</option>
                <option value="first">Shortest first gap</option>
                <option value="connect">Most audio reconnected</option>
              </select>
            </Show>
            <span>{shown().length} shown</span>
          </div>
          <Show
            when={filter() === "plan"}
            fallback={
              <Availability
                rows={shown()}
                busy={props.busy}
                review={props.review}
              />
            }
          >
            <p>
              Filling the first gap would let listeners continue into the next
              recorded stretch. Counts include all missing text before reuse,
              excluding batch separators. Actual credit costs vary. Selecting a
              stretch opens it for review without generating audio.
            </p>
            <Show
              when={plans().length}
              fallback={<p>No matching recordings with gaps.</p>}
            >
              <div class="scroll coverage">
                <table>
                  <thead>
                    <tr>
                      <th>Edition</th>
                      <th>First gap</th>
                      <th>Gap characters</th>
                      <th>Audio reconnected</th>
                      <th>All missing characters</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={plans()}>
                      {(row) => {
                        const run = following(row);
                        return (
                          <tr>
                            <td>
                              <button
                                disabled={props.busy}
                                title={row.document}
                                onClick={() => props.review(row.edition)}
                              >
                                {row.label}
                              </button>
                            </td>
                            <td>
                              {groupRange(
                                row.firstGap!,
                                run ? run.first - 1 : row.total,
                              )}
                            </td>
                            <td>{characters(row.work?.first)}</td>
                            <td>
                              <Show when={run} fallback="End of text">
                                {(r) => (
                                  <button
                                    disabled={props.busy}
                                    onClick={() =>
                                      props.review(row.edition, r().first - 1)
                                    }
                                  >
                                    {clock(r().seconds)} ·{" "}
                                    {groupRange(r().first, r().last)}
                                  </button>
                                )}
                              </Show>
                            </td>
                            <td>{characters(row.work?.remaining)}</td>
                          </tr>
                        );
                      }}
                    </For>
                  </tbody>
                </table>
              </div>
            </Show>
          </Show>
        </Show>
      </Show>
    </section>
  );
}

function Availability(
  props: Pick<CoverageProps, "busy" | "review"> & { rows: Coverage[] },
) {
  return (
    <>
      <p>
        From start measures uninterrupted bilingual playback at normal speed.
        Total includes later groups. Expand a partial recording to review a
        published stretch.
      </p>
      <Show when={props.rows.length} fallback={<p>No matching recordings.</p>}>
        <div class="scroll coverage">
          <table>
            <thead>
              <tr>
                <th>Edition</th>
                <th>Published groups</th>
                <th>From start</th>
                <th>Total</th>
                <th>First gap</th>
              </tr>
            </thead>
            <tbody>
              <For each={props.rows}>
                {(row) => (
                  <tr>
                    <td>
                      <button
                        title={row.document}
                        disabled={props.busy}
                        onClick={() => props.review(row.edition)}
                      >
                        {row.label}
                      </button>
                      <Show when={row.firstGap !== null && row.runs.length}>
                        <details>
                          <summary>
                            Recorded stretches ({row.runs.length})
                          </summary>
                          <For each={row.runs}>
                            {(run, i) => {
                              const from = (row.runs[i() - 1]?.last ?? 0) + 1;
                              return (
                                <>
                                  <Show when={from < run.first}>
                                    <span>
                                      {groupRange(from, run.first - 1)} ·
                                      Missing
                                    </span>
                                  </Show>
                                  <button
                                    disabled={props.busy}
                                    onClick={() =>
                                      props.review(row.edition, run.first - 1)
                                    }
                                  >
                                    {groupRange(run.first, run.last)} ·{" "}
                                    {clock(run.seconds)}
                                  </button>
                                </>
                              );
                            }}
                          </For>
                          <Show when={(row.runs.at(-1)?.last ?? 0) < row.total}>
                            <span>
                              {groupRange(
                                (row.runs.at(-1)?.last ?? 0) + 1,
                                row.total,
                              )}{" "}
                              · Missing
                            </span>
                          </Show>
                        </details>
                      </Show>
                    </td>
                    <td>
                      <progress
                        value={row.available}
                        max={row.total}
                        aria-label={row.label}
                      />{" "}
                      {row.available} / {row.total}
                    </td>
                    <td>{clock(row.prefixSeconds)}</td>
                    <td>{clock(row.seconds)}</td>
                    <td>{row.firstGap ?? "Complete"}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
    </>
  );
}
