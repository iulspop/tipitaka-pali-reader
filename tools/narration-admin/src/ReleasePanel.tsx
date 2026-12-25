import { createSignal, For, Show, onMount, onCleanup } from "solid-js";

type Registry = {
  config: {
    completion?: { mode: string; editions: string[] };
    active: string;
    paused: boolean;
    previous: string | null;
    epoch: number;
    retired: string[];
    pilot: null | { version: string; editions: string[] };
  };
  processing: string;
  delivery: string;
  versions: { id: string; script: string; model: string; documents: number }[];
};
type BookReport = {
  afterReady: number;
  rate: number | null;
  counts: { state: string; n: number; characters: number }[];
  costs: {
    kind: string;
    state: string;
    credits: number | null;
    characters: number;
    attempts: number;
  }[];
  rows: {
    id: string;
    address: string;
    state: string;
    total: number;
    published: number;
    verified: number;
    remaining: number;
    reason: string | null;
    age: number;
    legacy: number;
  }[];
};
type Metrics = {
  listens: number;
  queue: { version: string; pending: number; failed: number; demand: number }[];
  running: number;
  spend: {
    version: string;
    state: string;
    credits: number | null;
    characters: number;
    attempts: number;
  }[];
};
type Row = {
  id: string;
  version: string;
  active: boolean;
  groups: number;
  seconds: number;
  refs: string[];
  review: boolean;
};
type Page = { etag: string; rows: Row[]; after: string | null };
export function ReleasePanel(props: {
  api: <T>(path: string, body?: unknown) => Promise<T>;
  refresh: () => Promise<void>;
}) {
  const [info, setInfo] = createSignal<Registry>(),
    [metrics, setMetrics] = createSignal<Metrics>(),
    [error, setError] = createSignal(""),
    [busy, setBusy] = createSignal(false),
    [report, setReport] = createSignal(""),
    [pilot, setPilot] = createSignal("");
  const [books, setBooks] = createSignal<BookReport>();
  async function retry(id: string) {
    if (!confirm("Retry this document? Existing billing holds still apply."))
      return;
    setBusy(true);
    try {
      if (!(await props.api<boolean>("books/retry", { id }))) throw Error();
      await load();
    } catch {
      setError("Could not retry. Refresh the queue and check the job state.");
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    const [data, stats, report] = await Promise.all([
      props.api<Registry>("releases"),
      props
        .api<Metrics>("upgrades")
        .then((m) =>
          Array.isArray(m?.queue) && Array.isArray(m?.spend) ? m : undefined,
        )
        .catch(() => undefined),
      props.api<BookReport>("books").catch(() => undefined),
    ]);
    setBooks(report?.rows ? report : undefined);
    setInfo(data);
    setMetrics(stats);
  }
  const refresh = () =>
    load().catch(() => setError("Release information unavailable."));
  onMount(() => {
    void refresh();
    const timer = setInterval(refresh, 30000);
    onCleanup(() => clearInterval(timer));
  });
  async function change(action: string, version?: string) {
    const epoch = info()?.config.epoch;
    const editions = pilot()
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (
      action === "completion" &&
      ["pilot", "live"].includes(version ?? "") &&
      !confirm(
        "New playback requests can spend credits on the entire document, even after listeners leave. Enable generation?",
      )
    )
      return;
    if (!confirm(`Apply ${action} ${version ?? ""} to the narration library?`))
      return;
    setBusy(true);
    setError("");
    try {
      await props.api("releases", { action, epoch, version, editions });
      setReport("");
      await Promise.all([load(), props.refresh()]);
    } catch {
      setError("Could not change release. Refresh and check the edition IDs.");
    } finally {
      setBusy(false);
    }
  }
  async function scan() {
    setBusy(true);
    setError("");
    try {
      const refs = new Map<string, number>(),
        rows: Row[] = [];
      let query = "";
      do {
        const page = await props.api<Page>("inventory" + query);
        for (const row of page.rows) {
          rows.push(row);
          for (const key of new Set(row.refs))
            refs.set(key, (refs.get(key) ?? 0) + 1);
        }
        query = page.after
          ? "?" + new URLSearchParams({ after: page.after, etag: page.etag })
          : "";
        setReport(`Checked ${rows.length} manifests…`);
      } while (query);
      const bytes: Record<string, number> = {};
      let cursor: string | null = null;
      do {
        const page: { bytes: Record<string, number>; cursor: string | null } =
          await props.api(
            "storage" + (cursor ? "?" + new URLSearchParams({ cursor }) : ""),
          );
        for (const [type, n] of Object.entries(page.bytes))
          bytes[type] = (bytes[type] ?? 0) + n;
        cursor = page.cursor;
      } while (cursor);
      const candidates = rows.filter(
        (row) => row.review && row.refs.every((key) => refs.get(key) === 1),
      );
      const summary = info()!.versions.map((v) => {
        const selected = rows.filter((row) => row.version === v.id);
        const seconds = selected.reduce((n, r) => n + r.seconds, 0);
        return `${v.id} · ${selected.reduce((n, r) => n + r.groups, 0)} groups · ${(seconds / 3600).toFixed(1)} h · ${((seconds * 48000) / 1e6).toFixed(1)} MB PCM`;
      });
      setReport(
        [
          ...Object.entries(bytes).map(
            ([type, n]) => type + " · " + (n / 1e6).toFixed(1) + " MB stored",
          ),
          "",
          ...summary,
          `Estimated preferred audio before deduplication. ${candidates.length} retired manifests for review after 90 days. No files deleted.`,
          ...candidates.map((r) => r.version + " " + r.id),
        ].join("\n"),
      );
    } catch {
      setReport("");
      setError(
        "Inventory changed or could not be verified. Run the report again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <div class="band">
        <h2 style={{ margin: "0" }}>Recording versions</h2>
        <button disabled={busy()} onClick={() => void refresh()}>
          Refresh versions
        </button>
      </div>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={info()}>
        {(r) => (
          <>
            <p>
              George Creative · {r().processing} · {r().delivery}
            </p>
            <div class="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Release</th>
                    <th>State</th>
                    <th>Documents</th>
                    <th>Queued / failed</th>
                    <th>Upgrade credits</th>
                    <th>Controls</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={r().versions}>
                    {(v) => {
                      const active = () => r().config.active === v.id;
                      const trial = () => r().config.pilot?.version === v.id;
                      const q = () =>
                        metrics()?.queue.find((row) => row.version === v.id);
                      const costs = () =>
                        metrics()?.spend.filter(
                          (row) => row.version === v.id,
                        ) ?? [];
                      return (
                        <tr>
                          <td>
                            {v.id} · {v.script} · {v.model}
                          </td>
                          <td>
                            {active()
                              ? "Active"
                              : trial()
                                ? "Pilot"
                                : r().config.retired.includes(v.id)
                                  ? "Retired"
                                  : "Legacy"}
                          </td>
                          <td>{v.documents}</td>
                          <td>
                            {(q()?.pending ?? 0) - (q()?.failed ?? 0)} /{" "}
                            {q()?.failed ?? 0}
                          </td>
                          <td>
                            {costs()
                              .reduce((sum, c) => sum + (c.credits ?? 0), 0)
                              .toLocaleString()}{" "}
                            {costs().some(
                              (c) => c.credits == null && c.state === "done",
                            )
                              ? "(partial)"
                              : ""}
                          </td>
                          <td>
                            <Show when={!active()}>
                              <button
                                disabled={busy()}
                                onClick={() => change("activate", v.id)}
                              >
                                Activate
                              </button>
                              <Show
                                when={
                                  !trial() &&
                                  r().config.previous !== v.id &&
                                  !r().config.retired.includes(v.id)
                                }
                              >
                                {" "}
                                <button
                                  disabled={busy()}
                                  onClick={() => change("retire", v.id)}
                                >
                                  Retire
                                </button>
                              </Show>{" "}
                              <button
                                disabled={
                                  busy() || (!trial() && !pilot().trim())
                                }
                                onClick={() =>
                                  change(trial() ? "endPilot" : "pilot", v.id)
                                }
                              >
                                {trial() ? "End pilot" : "Pilot"}
                              </button>
                            </Show>
                          </td>
                        </tr>
                      );
                    }}
                  </For>
                </tbody>
              </table>
            </div>
            <p>
              Only listening requests trigger upgrades. One background slot at
              most.{" "}
              <Show when={metrics()} fallback="Upgrade metrics unavailable.">
                {(m) => (
                  <>
                    {m().running} running. {m().listens} legacy requests in 24
                    hours.
                  </>
                )}
              </Show>
            </p>
            <Show when={r().config.pilot}>
              {(p) => (
                <p style={{ "overflow-wrap": "anywhere" }}>
                  Pilot {p().version} · {p().editions.join(", ")}
                </p>
              )}
            </Show>
            <label>
              Pilot edition IDs · up to 20, separated by commas
              <input
                style={{ width: "100%", "max-width": "100%" }}
                value={pilot()}
                onInput={(e) => setPilot(e.currentTarget.value)}
              />
            </label>
            <p>
              <button
                disabled={busy()}
                onClick={() => change(r().config.paused ? "resume" : "pause")}
              >
                {r().config.paused ? "Resume" : "Pause"} upgrades
              </button>{" "}
              <Show when={r().config.previous}>
                <button
                  disabled={busy()}
                  onClick={() => change("rollback", r().config.previous!)}
                >
                  Roll back to {r().config.previous}
                </button>{" "}
              </Show>
              <button disabled={busy()} onClick={scan}>
                Storage report · dry run
              </button>
            </p>
            <h3>
              Adaptive recording ·{" "}
              {r().config.completion?.mode ?? "passage upgrades only"}
            </h3>
            <p>
              Observe tracks demand without filling listening windows. Pilot
              uses the edition IDs above. Pause stops all background generation.
              Foreground requests can still spend credits.
            </p>
            <For each={["observe", "pilot", "live", "paused"]}>
              {(action) => (
                <button
                  disabled={busy() || (action === "pilot" && !pilot().trim())}
                  onClick={() => change("completion", action)}
                >
                  {
                    {
                      observe: "Observe",
                      pilot: "Pilot documents",
                      live: "Enable for all",
                      paused: "Pause background",
                    }[action]
                  }
                </button>
              )}
            </For>
            <Show when={r().config.completion?.mode === "pilot"}>
              <p style={{ "overflow-wrap": "anywhere" }}>
                Document pilot · {r().config.completion?.editions.join(", ")}
              </p>
            </Show>
            <Show when={books()} fallback={<p>Document queue unavailable.</p>}>
              {(b) => (
                <>
                  <p>
                    Requested documents ·{" "}
                    {b()
                      .counts.map((c) => c.n + " " + c.state)
                      .join(" · ") || "None yet"}
                  </p>
                  <p>
                    Unrecorded input across documents ·{" "}
                    {b()
                      .counts.filter(
                        (c) => !["superseded", "observed"].includes(c.state),
                      )
                      .reduce((n, c) => n + c.characters, 0)
                      .toLocaleString()}{" "}
                    characters. Observed demand ·{" "}
                    {b()
                      .counts.filter((c) => c.state === "observed")
                      .reduce((n, c) => n + c.characters, 0)
                      .toLocaleString()}{" "}
                    characters.
                  </p>
                  <p>
                    Completed synthesis calls after ready · {b().afterReady}
                  </p>
                  <Show when={b().rate}>
                    {(rate) => (
                      <p>
                        Credits if every document were completed ·{" "}
                        {Math.ceil(
                          b()
                            .counts.filter(
                              (c) =>
                                !["observed", "superseded"].includes(c.state),
                            )
                            .reduce((n, c) => n + c.characters, 0) * rate(),
                        ).toLocaleString()}{" "}
                        at the historical billed rate. Reuse and script
                        conversion may change the total.
                      </p>
                    )}
                  </Show>
                  <For each={b().costs}>
                    {(c) => (
                      <p>
                        {c.kind} · {c.state} · {c.attempts} attempts ·{" "}
                        {c.characters.toLocaleString()} characters ·{" "}
                        {c.credits == null
                          ? "cost pending"
                          : c.credits.toLocaleString() + " credits"}
                      </p>
                    )}
                  </For>
                  <Show when={b().rows.length}>
                    <p>Up to 50 documents, blocked jobs first</p>
                    <div class="scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Document</th>
                            <th>Age</th>
                            <th>Published</th>
                            <th>Verified</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          <For each={b().rows}>
                            {(job) => (
                              <tr>
                                <td title={job.id}>
                                  {job.address} ·{" "}
                                  {job.legacy ? "upgrade" : "buffer"}
                                </td>
                                <td>{Math.floor(job.age / 60000)}m</td>
                                <td>
                                  {job.published}/{job.total}
                                </td>
                                <td>
                                  {job.verified}/{job.total}
                                </td>
                                <td>
                                  {job.state} {job.reason}
                                  <Show
                                    when={["paused", "blocked"].includes(
                                      job.state,
                                    )}
                                  >
                                    <button
                                      disabled={busy()}
                                      onClick={() => retry(job.id)}
                                    >
                                      Retry
                                    </button>
                                  </Show>
                                </td>
                              </tr>
                            )}
                          </For>
                        </tbody>
                      </table>
                    </div>
                  </Show>
                </>
              )}
            </Show>
            <Show when={report()}>
              <p
                style={{
                  "white-space": "pre-wrap",
                  "overflow-wrap": "anywhere",
                }}
              >
                {report()}
              </p>
            </Show>
          </>
        )}
      </Show>
    </section>
  );
}
