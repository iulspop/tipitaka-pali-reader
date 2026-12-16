import { createMemo, createSignal, For, Show } from "solid-js";
import type { Coverage } from "./coverage";

function clock(seconds: number) {
  const rounded = Math.round(seconds);
  return Math.floor(rounded / 60) + ":" + String(rounded % 60).padStart(2, "0");
}

function groupRange(first: number, last: number) {
  return first === last ? "Group " + first : "Groups " + first + "–" + last;
}

export function LibraryCoverage(props: {
  documents: Record<string, string>;
  refresh: () => Promise<void>;
  busy: boolean;
  review: (id: string, index?: number) => void;
}) {
  const [cache, setCache] = createSignal(new Map<string, Coverage>());
  const [loading, setLoading] = createSignal(false);
  const [checked, setChecked] = createSignal(false);
  const [more, setMore] = createSignal(false);
  const [error, setError] = createSignal("");
  const [search, setSearch] = createSignal("");
  const [filter, setFilter] = createSignal("all");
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
  async function inspect() {
    setLoading(true);
    setError("");
    try {
      if (checked()) await props.refresh();
      // Only changed editions need manifest reads. Limit a click to five pages.
      const pending = missing().slice(0, 100);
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
              <option value="partial">With gaps</option>
              <option value="complete">Complete</option>
            </select>
            <span>{shown().length} shown</span>
          </div>
          <p>
            From start measures uninterrupted bilingual playback at normal
            speed. Total includes later groups. Expand a partial recording to
            review a published stretch.
          </p>
          <Show when={shown().length} fallback={<p>No matching recordings.</p>}>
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
                  <For each={shown()}>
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
                                  const from =
                                    (row.runs[i() - 1]?.last ?? 0) + 1;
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
                                          props.review(
                                            row.edition,
                                            run.first - 1,
                                          )
                                        }
                                      >
                                        {groupRange(run.first, run.last)} ·{" "}
                                        {clock(run.seconds)}
                                      </button>
                                    </>
                                  );
                                }}
                              </For>
                              <Show
                                when={(row.runs.at(-1)?.last ?? 0) < row.total}
                              >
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
        </Show>
      </Show>
    </section>
  );
}
