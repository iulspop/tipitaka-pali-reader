import type { Coverage } from "./coverage";
import { createSignal, For, Show, onCleanup } from "solid-js";
type Take = { asset: string; seconds: number };
type Entry = { document: string; entries: Take[][] };
type Report = { asset: string; seconds: number; note: string; at: number };
function clock(seconds: number) {
  if (!Number.isFinite(seconds)) return "—";
  const rounded = Math.round(seconds);
  return Math.floor(rounded / 60) + ":" + String(rounded % 60).padStart(2, "0");
}
function wav(data: ArrayBuffer) {
  const header = new DataView(data).getUint32(0) + 4;
  const pcm = new Uint8Array(data, header);
  if (!pcm.length || pcm.length % 2) throw Error("Invalid recording");
  const h = new DataView(new ArrayBuffer(44));
  h.setUint32(0, 0x52494646);
  h.setUint32(4, 36 + pcm.length, true);
  h.setUint32(8, 0x57415645);
  h.setUint32(12, 0x666d7420);
  h.setUint32(16, 16, true);
  h.setUint16(20, 1, true);
  h.setUint16(22, 1, true);
  h.setUint32(24, 24000, true);
  h.setUint32(28, 48000, true);
  h.setUint16(32, 2, true);
  h.setUint16(34, 16, true);
  h.setUint32(36, 0x64617461);
  h.setUint32(40, pcm.length, true);
  return URL.createObjectURL(new Blob([h.buffer, pcm], { type: "audio/wav" }));
}
export function ReviewPanel(props: {
  documents: Record<string, string>;
  refresh: () => Promise<void>;
}) {
  const [edition, setEdition] = createSignal(""),
    [manifest, setManifest] = createSignal<Entry>(),
    [group, setGroup] = createSignal(0),
    [asset, setAsset] = createSignal(""),
    [error, setError] = createSignal(""),
    [busy, setBusy] = createSignal(false),
    [reports, setReports] = createSignal<Report[]>([]);
  const [drafts, setDrafts] = createSignal<
    { entry: Take; edit: { from?: string; to?: string } }[]
  >([]);
  const [message, setMessage] = createSignal("");
  const [rows, setRows] = createSignal<Coverage[]>([]);
  const [next, setNext] = createSignal<string | null>(null);
  async function inspect(after = "") {
    const response = await fetch(
      "/api/coverage" + (after ? "?after=" + after : ""),
    );
    if (!response.ok) throw Error("Coverage unavailable. Try again.");
    const data = await response.json<{
      rows: Coverage[];
      next: string | null;
    }>();
    setRows(data.rows);
    setNext(data.next);
  }
  const total = (field: "available" | "total" | "seconds") =>
    rows().reduce((sum, r) => sum + r[field], 0);
  let picker!: HTMLSelectElement;
  let original!: HTMLInputElement, spoken!: HTMLInputElement;
  async function loadDrafts() {
    const d = await (await call("proposals")).json<ReturnType<typeof drafts>>();
    setDrafts(d);
    setMessage(d.length ? "" : "No pending takes for this group.");
  }
  async function requestTake() {
    const data = {
      edition: edition(),
      revision,
      group: group(),
      from: original.value.trim(),
      to: spoken.value.trim(),
    };
    async function send(confirm?: string) {
      const res = await fetch("/api/candidate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, confirm }),
      });
      const result = await res.json<{
        error?: string;
        state: string;
        confirm?: string;
        estimate?: number;
      }>();
      if (!res.ok || result.error)
        throw Error(result.error ?? "Could not request this take.");
      return result;
    }
    const estimate = await send();
    if (
      !estimate.confirm ||
      !estimate.estimate ||
      !confirm(
        "Spend ElevenLabs credits to record " +
          estimate.estimate +
          " characters for group " +
          (group() + 1) +
          "? This creates a private draft.",
      )
    )
      return;
    const result = await send(estimate.confirm);
    setMessage(
      ["waiting", "running", "offered"].includes(result.state)
        ? "Request accepted. Check private takes after generation. Waiting requests expire after 30 seconds."
        : "Request status · " + result.state,
    );
  }
  let revision = "",
    player!: HTMLAudioElement,
    note!: HTMLInputElement,
    url = "";
  function reset(keepDrafts = false) {
    if (!keepDrafts) {
      setDrafts([]);
      setMessage("");
      if (original) original.value = "";
      if (spoken) spoken.value = "";
    }
    player.pause();
    player.removeAttribute("src");
    player.load();
    URL.revokeObjectURL(url);
    url = "";
    setAsset("");
    note.value = "";
    setReports([]);
  }
  onCleanup(() => URL.revokeObjectURL(url));
  async function call(action: string, extra = {}) {
    const r = await fetch("/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        revision,
        edition: edition(),
        group: group(),
        asset: asset(),
        ...extra,
      }),
    });
    if (!r.ok) throw Error("Review failed. Reopen the edition and try again.");
    return r;
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function open(id: string) {
    reset();
    setEdition(id);
    picker.value = id;
    setManifest(undefined);
    if (!id) return;
    revision = props.documents[id];
    const m: Entry = await (await call("open")).json();
    setManifest(m);
    setGroup(m.entries.findIndex((x) => x.length > 0));
  }
  const takes = () => manifest()?.entries[group()] ?? [];
  async function listen(t: Take) {
    reset(true);
    url = wav(await (await call("listen", { asset: t.asset })).arrayBuffer());
    player.src = url;
    setAsset(t.asset);
    setReports(await (await call("notes")).json());
    await player.play();
  }
  async function prefer() {
    if (
      !confirm(
        "Publish this take for everyone? You can restore the previous take from this group.",
      )
    )
      return;
    const n = group();
    await call("prefer");
    await props.refresh();
    await open(edition());
    setGroup(n);
  }
  return (
    <section>
      <div class="band">
        <h2 style={{ margin: "0" }}>Library coverage</h2>
        <button disabled={busy()} onClick={() => run(() => inspect())}>
          {rows().length ? "Refresh coverage" : "Check coverage"}
        </button>
      </div>
      <Show when={rows().length}>
        <p>
          On this page · {rows().filter((r) => r.total === r.available).length}{" "}
          of {rows().length} editions complete · {total("available")} of{" "}
          {total("total")} groups published ·{" "}
          {(total("seconds") / 60).toFixed(1)} bilingual minutes
        </p>
        <p>
          From start shows bilingual playback until the first unpublished group.
          Total includes later passages and repeats. Both use preferred takes at
          normal speed (minutes and seconds). Select a title to review
          recordings.
        </p>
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
              <For each={rows()}>
                {(row) => (
                  <tr>
                    <td>
                      <button
                        title={row.document}
                        disabled={
                          busy() ||
                          props.documents[row.edition] !== row.revision
                        }
                        onClick={() =>
                          run(async () => {
                            await open(row.edition);
                            picker.scrollIntoView({ block: "center" });
                            picker.focus({ preventScroll: true });
                          })
                        }
                      >
                        {row.label}
                      </button>
                      <Show
                        when={props.documents[row.edition] !== row.revision}
                      >
                        {" "}
                        · Refresh coverage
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
        <Show when={next()}>
          {(cursor) => (
            <button
              disabled={busy()}
              onClick={() => run(() => inspect(cursor()))}
            >
              Next editions
            </button>
          )}
        </Show>
      </Show>
      <h2 style={{ "margin-top": "24px" }}>Recording review</h2>
      <fieldset disabled={busy()}>
        <label>
          Edition{" "}
          <select
            ref={picker}
            value={edition()}
            onChange={(e) => {
              const id = e.currentTarget.value;
              void run(() => open(id));
            }}
          >
            <option value="">Choose a recording</option>
            <For each={Object.keys(props.documents)}>
              {(id) => <option value={id}>{id.slice(0, 12)}</option>}
            </For>
          </select>
        </label>
        <Show when={manifest()}>
          {(m) => (
            <>
              <p>
                {m().document} · {m().entries.filter((x) => x.length).length} of{" "}
                {m().entries.length} groups available
              </p>
              <label>
                Group{" "}
                <select
                  onChange={(e) => {
                    reset();
                    setGroup(Number(e.currentTarget.value));
                  }}
                >
                  <For each={m().entries}>
                    {(row, i) => (
                      <Show when={row.length}>
                        <option selected={group() === i()} value={i()}>
                          {i() + 1} · {row.length}{" "}
                          {row.length === 1 ? "take" : "takes"}
                        </option>
                      </Show>
                    )}
                  </For>
                </select>
              </label>
              <For each={takes()}>
                {(t, i) => (
                  <button
                    aria-pressed={asset() === t.asset}
                    onClick={() => run(() => listen(t))}
                  >
                    {i() ? "Alternative " + i() : "Preferred"} ·{" "}
                    {t.seconds.toFixed(1)} s
                  </button>
                )}
              </For>
            </>
          )}
        </Show>
        <Show when={takes().length}>
          <details>
            <summary>Regenerate a group or adjust pronunciation</summary>
            <p>
              Leave both fields empty for a fresh take. A spelling change
              applies to every exact occurrence of one word in this group.
              Printed text stays unchanged.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(requestTake);
              }}
            >
              <label>
                Written word
                <input ref={original} maxlength={64} />
              </label>
              <label>
                Spoken spelling
                <input ref={spoken} maxlength={64} />
              </label>
              <button>Estimate paid take</button>
            </form>
            <button onClick={() => run(loadDrafts)}>Check private takes</button>
            <For each={drafts()}>
              {(d) => (
                <button
                  aria-pressed={asset() === d.entry.asset}
                  onClick={() => run(() => listen(d.entry))}
                >
                  {d.edit.from ? d.edit.from + " → " + d.edit.to : "New take"} ·{" "}
                  {d.entry.seconds.toFixed(1)} s
                </button>
              )}
            </For>
            <Show when={message()}>
              <p role="status">{message()}</p>
            </Show>
          </details>
        </Show>
        <audio controls hidden={!asset()} ref={player} />
        <button
          hidden={!asset() || takes()[0]?.asset === asset()}
          onClick={() => run(prefer)}
        >
          Approve and publish
        </button>
        <form
          hidden={!asset()}
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await call("report", {
                seconds: player.currentTime,
                note: note.value,
              });
              note.value = "";
              setReports(await (await call("notes")).json());
            });
          }}
        >
          <label>
            Quality note
            <input required maxlength={500} ref={note} />
          </label>
          <button>Save at playhead</button>
        </form>
        <For each={reports().filter((x) => x.asset === asset())}>
          {(r) => (
            <p>
              <button onClick={() => (player.currentTime = r.seconds)}>
                {r.seconds.toFixed(1)} s
              </button>{" "}
              {r.note}
            </p>
          )}
        </For>
      </fieldset>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
    </section>
  );
}
