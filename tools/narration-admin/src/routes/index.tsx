import { ReviewPanel } from "../ReviewPanel";
import { createFileRoute } from "@tanstack/solid-router";
import { createSignal, For, onMount, onCleanup, Show } from "solid-js";
export const Route = createFileRoute("/")({ component: Studio });
type Config = {
  capacity: number;
  enabled: number;
  observed: number | null;
  budget: number | null;
  resume: number;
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
type Status = {
  config: Config;
  counts: { state: string; n: number; oldest: number }[];
  attempts: Attempt[];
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
function Studio() {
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
  async function change(path: string, body: unknown) {
    setBusy(true);
    setNote("");
    try {
      await api(path, body);
      await refresh();
      setNote("Saved");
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
    <main>
      <header>
        <div>
          <small>TIPIṬAKA · OPERATIONS</small>
          <h1>Narration studio</h1>
        </div>
        <button onClick={refresh}>Refresh</button>
      </header>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={status()} fallback={<p>Connecting to the audio library…</p>}>
        {(s) => (
          <>
            <div class="band">
              <span>
                <b>
                  {s().config.enabled
                    ? "Generation enabled"
                    : "Generation paused"}
                </b>{" "}
                · George Creative
              </span>
              <button class="action" disabled={busy()} onClick={toggle}>
                {s().config.enabled ? "Pause paid work" : "Resume paid work"}
              </button>
            </div>
            <Show when={jobs("uncertain") || s().config.resume > Date.now()}>
              <p role="alert">
                {jobs("uncertain")} unresolved charges.{" "}
                {s().config.resume > Date.now()
                  ? "Provider cooldown until " +
                    new Date(s().config.resume).toLocaleTimeString()
                  : ""}
              </p>
            </Show>
            <div class="metrics">
              <For
                each={[
                  ["Waiting", jobs("waiting") + jobs("offered")],
                  ["Generating", jobs("running")],
                  ["On hold", jobs("uncertain")],
                  ["V2 documents", Object.keys(s().documents).length],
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
            <section>
              <h2>Capacity</h2>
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
                    max="10"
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
                Provider ceiling {s().config.observed ?? "unknown"}. Cached
                audio stays available when generation is paused.
              </p>
            </section>
            <section>
              <ReviewPanel documents={s().documents} refresh={refresh} />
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
                            <td>{fmt(a.chars)}</td>
                            <td>{a.actual ?? "—"}</td>
                            <td>{a.duration?.toFixed(1) ?? "—"} s</td>
                            <td>
                              {a.ended
                                ? ((a.ended - a.started) / 1000).toFixed(1) +
                                  " s"
                                : "—"}
                            </td>
                            <td>
                              {a.state} {a.failure}
                              <Show when={a.state === "uncertain"}>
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
                                        if (
                                          confirm(
                                            "Have you verified " +
                                              decision.replace("_", " ") +
                                              " with the provider? An unbilled job can be requested again.",
                                          )
                                        )
                                          void change("reconcile", {
                                            token: a.token,
                                            decision,
                                          });
                                      }}
                                    >
                                      {decision.replace("_", " ")}
                                    </button>
                                  )}
                                </For>
                              </Show>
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
