import { Skeleton } from "./Skeleton";
import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
type Thread = { at: string; thread: string; resolved?: boolean };
type Message = {
  at: string;
  from: string;
  text: string;
  actions: string[];
  refs: string[];
  mapping?: string;
  attachment?: { id: string; type: string };
  diagnostics?: unknown;
  passage?: unknown;
};
function Attachment(props: { thread: string; id: string; type: string }) {
  const [url, setUrl] = createSignal("");
  const [loading, setLoading] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const controller = new AbortController();
  const kind = props.type.split("/")[0];
  const label =
    kind === "image" ? "image" : kind === "audio" ? "voice message" : "video";
  onCleanup(() => {
    controller.abort();
    if (url()) URL.revokeObjectURL(url());
  });
  async function load() {
    if (loading() || url()) return;
    setLoading(true);
    setFailed(false);
    try {
      const response = await fetch("/api/analytics/feedback", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "media",
          thread: props.thread,
          id: props.id,
        }),
      });
      if (!response.ok || response.headers.get("content-type") !== props.type)
        throw Error();
      const file = await response.blob();
      if (!controller.signal.aborted) setUrl(URL.createObjectURL(file));
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      setLoading(false);
    }
  }
  return (
    <div class="shared-media">
      <Show
        when={url()}
        fallback={
          <button disabled={loading()} onClick={load}>
            {loading()
              ? "Loading…"
              : failed()
                ? "Retry " + label
                : "Open " + label}
          </button>
        }
      >
        <Show when={kind === "image"}>
          <img src={url()} alt="Image shared by reader" />
        </Show>
        <Show when={kind === "audio"}>
          <audio controls src={url()} aria-label="Voice message" />
        </Show>
        <Show when={kind === "video"}>
          <video controls playsinline src={url()} aria-label="Reader video" />
        </Show>
      </Show>
      <Show when={failed()}>
        <small role="alert">Attachment unavailable.</small>
      </Show>
    </div>
  );
}

export function Reports(props: {
  investigate: (id: string, mapping?: string) => void;
  synthetic: boolean;
  manage: boolean;
}) {
  const [threads, setThreads] = createSignal<Thread[]>([]),
    [messages, setMessages] = createSignal<Message[]>([]),
    [cursor, setCursor] = createSignal<string>(),
    [before, setBefore] = createSignal<number>(),
    [revision, setRevision] = createSignal<string>(),
    [current, setCurrent] = createSignal(""),
    [resolved, setResolved] = createSignal(false),
    [busy, setBusy] = createSignal(false),
    [draft, setDraft] = createSignal(""),
    [notice, setNotice] = createSignal("");
  const trialThreads = [{ thread: "demo", at: "2026-12-22T12:00:00Z" }];
  const trialMessages: Message[] = [
    {
      at: trialThreads[0].at,
      from: "Reader",
      text: "The first line sounds different from how I learned it. Could you check it?",
      actions: [],
      refs: [],
      diagnostics: { browser: "Safari", os: "iOS", mode: "Interleaved" },
    },
  ];
  let sequence = 0;
  let pending: { thread: string; text: string; id: string } | undefined;
  async function request(path: string, body: object) {
    const response = await fetch("/api/analytics/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.status === 409) throw Error("conflict");
    if (!response.ok) throw Error();
    return response.json();
  }
  async function read(thread?: string) {
    const n = ++sequence;
    setNotice("Loading…");
    setCurrent(thread ?? "");
    setMessages([]);
    setBefore(undefined);
    setRevision(undefined);
    setDraft("");
    try {
      const data = (
        props.synthetic
          ? { threads: trialThreads, rows: trialMessages, resolved: false }
          : await request("support", { thread })
      ) as {
        threads: Thread[];
        rows: Message[];
        cursor?: string;
        before?: number;
        revision?: string;
        resolved?: boolean;
      };
      if (n !== sequence) return;
      if (thread) {
        setMessages(data.rows);
        setBefore(data.before);
        setRevision(data.revision);
        setResolved(!!data.resolved);
      } else {
        setThreads(data.threads);
        setCursor(data.cursor);
      }
      setNotice("");
    } catch {
      if (n === sequence) setNotice("Private messages are unavailable.");
    }
  }
  async function more(history: boolean) {
    if (busy() || props.synthetic) return;
    setBusy(true);
    setNotice("");
    try {
      if (history) {
        const data = await request("support", {
          thread: current(),
          before: before(),
        }) as { rows: Message[]; before?: number };
        setMessages((old) => [...data.rows, ...old]);
        setBefore(data.before);
      } else {
        const data = await request("support", { cursor: cursor() }) as { threads: Thread[]; cursor?: string };
        setThreads((old) =>
          [
            ...new Map(
              [...old, ...data.threads].map((t) => [t.thread, t]),
            ).values(),
          ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
        );
        setCursor(data.cursor);
      }
    } catch {
      setNotice("Couldn’t load more. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function send(action: "reply" | "resolve" | "reopen") {
    const thread = current(),
      text = draft().trim();
    if (
      busy() ||
      props.synthetic ||
      !props.manage ||
      !thread ||
      (action === "reply" && !text)
    )
      return;
    setBusy(true);
    setNotice("");
    try {
      if (
        action === "reply" &&
        (pending?.text !== text || pending.thread !== thread)
      )
        pending = { thread, text, id: crypto.randomUUID() };
      const data = (await request(
        "feedback",
        action === "reply"
          ? { action, ...pending }
          : { action, thread, revision: revision() },
      )) as { ok: boolean };
      if (!data.ok) throw Error();
      pending = undefined;
      setThreads((old) =>
        old.map((t) =>
          t.thread === thread ? { ...t, resolved: action === "resolve" } : t,
        ),
      );
      await read(thread);
    } catch (error) {
      if (
        action !== "reply" &&
        error instanceof Error &&
        error.message === "conflict"
      ) {
        await read(thread);
        setNotice(
          "The conversation changed. Review the latest messages before trying again.",
        );
      } else setNotice("Couldn’t confirm delivery. Try again.");
    } finally {
      setBusy(false);
    }
  }
  onMount(() => void read());
  return (
    <section class="inbox">
      <aside>
        <h2>Conversations</h2>
        <For each={threads()} fallback={notice() === "Loading…" ? <Skeleton label="Loading conversations" /> : <p>No conversations loaded.</p>}>
          {(t) => (
            <button
              class="attempt"
              disabled={busy() || !!draft()}
              aria-pressed={current() === t.thread}
              onClick={() => void read(t.thread)}
            >
              <span class="thread-date">Conversation · {new Date(t.at).toLocaleString()}</span>
              <span class="thread-state" classList={{resolved:t.resolved}}>{t.resolved ? "Resolved" : "Open"}</span>
            </button>
          )}
        </For>
        <Show when={cursor()}>
          <button disabled={busy()} onClick={() => void more(false)}>
            Load more conversations
          </button>
        </Show>
      </aside>
      <div>
        <Show when={notice() !== "Loading…"} fallback={<Skeleton label="Loading feedback" />}><p role="status">{notice()}</p></Show>
        <Show
          when={messages().length}
          fallback={notice() !== "Loading…" && <p>Select a conversation to review the shared context.</p>}
        >
          <Show when={before()}>
            <button disabled={busy()} onClick={() => void more(true)}>
              Earlier messages
            </button>
          </Show>
          <For each={messages()}>
            {(m) => (
              <article>
                <small>
                  {m.from} · {new Date(m.at).toLocaleString()}
                </small>
                <p
                  style={{
                    "white-space": "pre-wrap",
                    "overflow-wrap": "anywhere",
                  }}
                >
                  {m.text || (m.attachment ? "" : "Attachment")}
                </p>
                <Show when={props.manage && !props.synthetic && m.attachment}>
                  {(file) => (
                    <Attachment
                      thread={current()}
                      id={file().id}
                      type={file().type}
                    />
                  )}
                </Show>
                <For each={m.actions}>
                  {(a) => <small style={{ display: "block" }}>{a}</small>}
                </For>
                <Show when={!!(m.diagnostics || m.passage)}>
                  <details>
                    <summary>Shared diagnostics and passage</summary>
                    <pre>
                      {JSON.stringify(
                        { diagnostics: m.diagnostics, passage: m.passage },
                        null,
                        2,
                      )}
                    </pre>
                  </details>
                </Show>
                <For each={m.refs}>
                  {(id, i) => (
                    <button
                      onClick={() => props.investigate(id, m.mapping)}
                      disabled={!!draft() || busy()}
                    >
                      Trace {i() + 1}
                    </button>
                  )}
                </For>
              </article>
            )}
          </For>
          <Show
            when={props.manage && !props.synthetic}
            fallback={<p>Read only</p>}
          >
            <button
              disabled={busy() || !!draft()}
              onClick={() => void send(resolved() ? "reopen" : "resolve")}
            >
              {resolved() ? "Reopen" : "Mark resolved"}
            </button>
            <Show when={!resolved()}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void send("reply");
                }}
              >
                <textarea
                  aria-label="Reply"
                  placeholder="Write a reply…"
                  maxLength={3000}
                  rows={4}
                  disabled={busy()}
                  value={draft()}
                  onInput={(e) => setDraft(e.currentTarget.value)}
                />
                <button class="primary" disabled={busy() || !draft().trim()}>Send reply</button>
                <Show when={draft()}>
                  <button
                    type="button"
                    disabled={busy()}
                    onClick={() => setDraft("")}
                  >
                    Discard draft
                  </button>
                </Show>
              </form>
            </Show>
          </Show>
        </Show>
      </div>
    </section>
  );
}
