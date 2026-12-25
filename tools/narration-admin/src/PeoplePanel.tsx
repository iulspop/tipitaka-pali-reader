import { Skeleton } from "./Skeleton";
import { createSignal, For, Show, onMount } from "solid-js";
type Person = {
  email: string;
  id: string;
  role: "viewer" | "support";
  accepted: number | null;
  sent: number;
};
type List = {
  owner: string;
  members: Person[];
  support: boolean;
  sending: boolean;
  expiresBefore: number;
};
export function People() {
  const [list, setList] = createSignal<List>(),
    [busy, setBusy] = createSignal(false),
    [email, setEmail] = createSignal(""),
    [role, setRole] = createSignal("viewer"),
    [notice, setNotice] = createSignal(""),
    [removing, setRemoving] = createSignal("");
  async function refresh() {
    const response = await fetch("/api/people", { cache: "no-store" });
    if (!response.ok) throw Error();
    setList(await response.json());
  }
  async function change(action: string, data: object, success: string) {
    if (busy()) return;
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch("/api/people/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const result = (await r.json()) as { ok?: boolean; error?: string };
      if (!r.ok || !result.ok) {
        setNotice(result.error ?? "Couldn't save changes.");
        return;
      }
      if (action === "invite") {
        setEmail("");
        setRole("viewer");
      }
      setRemoving("");
      setNotice(success);
      await refresh();
    } catch {
      setNotice(
        "Couldn’t confirm the current list. Refresh before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }
  onMount(() => {
    void refresh().catch(() => setNotice("Couldn’t load people."));
  });
  return (
    <section class="people">
      <h2>People</h2>
      <Show when={list()} fallback={!notice() && <Skeleton label="Loading people" />}>
        {(data) => (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void change(
                  "invite",
                  { email: email(), role: role() },
                  "Invitation sent. It expires in seven days.",
                );
              }}
            >
              <input
                aria-label="Email address"
                type="email"
                placeholder="Email address"
                autocomplete="off"
                required
                value={email()}
                onInput={(e) => setEmail(e.currentTarget.value)}
                disabled={busy()}
              />
              <select
                aria-label="Invitation role"
                value={role()}
                disabled={busy()}
                onChange={(e) => setRole(e.currentTarget.value)}
              >
                <option value="viewer">Viewer</option>
                <Show when={data().support}>
                  <option value="support">Support</option>
                </Show>
              </select>
              <button class="primary" type="submit" disabled={busy() || !data().sending}>
                Send invitation
              </button>
            </form>
            <p>
              {!data().sending
                ? "Email sending is disabled."
                : role() === "viewer"
                  ? "Viewers can see usage, reading and audio analytics."
                  : "Support can also read private feedback and shared diagnostics."}
            </p>
            <div class="person">
              <strong>{data().owner}</strong>
              <span>Owner</span>
            </div>
            <For each={data().members}>
              {(p) => {
                const expired = !p.accepted && p.sent <= data().expiresBefore;
                return (
                  <div class="person">
                    <div>
                      <strong>{p.email}</strong>
                      <div>
                        {p.accepted
                          ? "Active"
                          : expired
                            ? "Expired"
                            : "Invited"}{" "}
                        · {p.role === "viewer" ? "Viewer" : "Support"}
                      </div>
                    </div>
                    <Show
                      when={removing() === p.id}
                      fallback={
                        <>
                          <Show when={expired}>
                            <button
                              disabled={busy()}
                              onClick={() =>
                                change(
                                  "invite",
                                  { email: p.email, role: p.role },
                                  "Invitation sent.",
                                )
                              }
                            >
                              Invite again
                            </button>
                          </Show>
                          <Show when={p.accepted && data().support}>
                            <button
                              disabled={busy()}
                              onClick={() => {
                                if (
                                  p.role === "support" ||
                                  confirm(
                                    "Allow " +
                                      p.email +
                                      " to read private feedback and shared diagnostics?",
                                  )
                                )
                                  void change(
                                    "role",
                                    {
                                      id: p.id,
                                      role:
                                        p.role === "viewer"
                                          ? "support"
                                          : "viewer",
                                    },
                                    "Role updated.",
                                  );
                              }}
                            >
                              {p.role === "viewer"
                                ? "Grant support"
                                : "Make viewer"}
                            </button>
                          </Show>
                          <button
                            disabled={busy()}
                            onClick={() => setRemoving(p.id)}
                          >
                            {p.accepted ? "Remove" : "Cancel invite"}
                          </button>
                        </>
                      }
                    >
                      <button
                        disabled={busy()}
                        onClick={() =>
                          change("remove", { id: p.id }, "Access removed.")
                        }
                      >
                        Confirm removal
                      </button>
                      <button disabled={busy()} onClick={() => setRemoving("")}>
                        Keep
                      </button>
                    </Show>
                  </div>
                );
              }}
            </For>
          </>
        )}
      </Show>
      <div role="status">{notice()}</div>
    </section>
  );
}
