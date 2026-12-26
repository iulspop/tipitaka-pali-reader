import inScope from "./webmcp_scope.cjs";
import { client, failure, readerURL, specifications } from "./webmcp.mjs";

// A grant is scoped to one tab, one reader position and one retrieval.
// Preview the canonical spans before making the temporary tool discoverable.
function selectionBridge(context, call, session) {
  let grant;
  function revoke() {
    grant?.abort();
    grant = null;
  }
  async function offer(link) {
    revoke();
    if (
      !link ||
      session.aborted ||
      document.hidden ||
      !/^\/(?:web\/)?read\//.test(location.pathname)
    )
      return;
    const controller = (grant = new AbortController());
    const signal = controller.signal;
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", "Share selection with assistant");
    dialog.style.cssText =
      "color-scheme:light dark;color:light-dark(#392a1b,#fff2dc);background:light-dark(#fffaf0,#221d18);border:1px solid #93724e;border-radius:18px;padding:20px;width:min(390px,78vw);font:16px/1.45 system-ui";
    const title = document.createElement("strong");
    title.textContent = "Share with assistant";
    const help = document.createElement("p");
    help.setAttribute("role", "status");
    help.textContent = "Checking the selected passage…";
    const quote = document.createElement("blockquote");
    quote.style.cssText =
      "margin:12px 0;font:18px/1.45 Georgia,serif;max-height:35dvh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere";
    const cancel = document.createElement("button");
    const allow = document.createElement("button");
    for (const b of [cancel, allow])
      b.style.cssText =
        "padding:10px 16px;border-radius:24px;margin:4px;border:1px solid #93724e;color:inherit;background:transparent;font:inherit;cursor:pointer";
    allow.style.background = "#ffcb80";
    allow.style.color = "#291908";
    allow.textContent = "Share once";
    allow.hidden = true;
    cancel.textContent = "Cancel";
    cancel.onclick = revoke;
    dialog.oncancel = revoke;
    dialog.append(title, quote, help, cancel, allow);
    document.body.append(dialog);
    let timer = setTimeout(revoke, 60000);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        dialog.remove();
      },
      { once: true },
    );
    try {
      dialog.showModal();
      const url = readerURL(link);
      if (!url.searchParams.has("sel") && !url.searchParams.has("mark"))
        throw Error();
      const result = await call("evidence", { url: url.href }, signal, true);
      if (signal.aborted) return;
      const selected = result.selection;
      if (selected?.status !== "exact" || !selected.spans.length) throw Error();
      quote.textContent = selected.spans.map((s) => s.text).join("\n");
      help.textContent =
        "A compatible assistant in this tab can retrieve these words and their public passage link once within 60 seconds.";
      allow.hidden = false;
      allow.onclick = async (event) => {
        if (!event.isTrusted || signal.aborted || allow.hidden) return;
        allow.hidden = true;
        clearTimeout(timer);
        timer = setTimeout(revoke, 60000);
        dialog.close();
        dialog.show();
        quote.remove();
        title.remove();
        dialog.style.cssText +=
          ";position:fixed;inset:auto 0 8px;z-index:2147483647;padding:10px 14px;text-align:center";
        cancel.textContent = "Stop sharing";
        cancel.focus();
        help.textContent =
          "Selection available to your assistant for 60 seconds.";
        const expires = Date.now() + 60000;
        let used = false;
        try {
          await context.registerTool(
            {
              name: "tpr_web_selection",
              description:
                "Retrieve the passage explicitly shared in this tab once. Contains only public selected spans and their citation.",
              inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
              },
              annotations: { readOnlyHint: true },
              execute: (args) => {
                if (
                  used ||
                  signal.aborted ||
                  document.hidden ||
                  Date.now() >= expires ||
                  !args ||
                  Object.keys(args).length
                )
                  return failure("unavailable");
                used = true;
                // Allow the browser to serialize the result before unregistering.
                setTimeout(() => {
                  if (grant === controller) revoke();
                }, 0);
                return { toolVersion: 1, selection: selected };
              },
            },
            { signal },
          );
        } catch {
          if (!signal.aborted) {
            revoke();
            console.warn("[TPR WebMCP] Selection tool registration failed");
          }
        }
      };
    } catch {
      help.textContent =
        "This selection couldn’t be verified. Select a shorter passage or reopen the text.";
      cancel.textContent = "Close";
    }
  }
  const hidden = () => {
    if (document.hidden) revoke();
  };
  document.addEventListener("visibilitychange", hidden, { signal: session });
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") revoke();
    },
    { signal: session },
  );
  window.tprAssistantSelection = offer;
  session.addEventListener(
    "abort",
    () => {
      revoke();
      if (window.tprAssistantSelection === offer)
        delete window.tprAssistantSelection;
    },
    { once: true },
  );
  return revoke;
}

export function start(mode, sharing) {
  const context = document.modelContext;
  if (!context?.registerTool || window.top !== window || !isSecureContext)
    return;
  const call = client();
  let active, pending, revoke, previous;
  const eligible = () => inScope(mode, location.pathname);
  function stop() {
    active?.abort();
    active = pending = revoke = null;
  }
  function update() {
    if (previous !== location.href) revoke?.();
    previous = location.href;
    if (!eligible()) {
      stop();
      return;
    }
    if (active) return pending;
    const controller = (active = new AbortController());
    const { signal } = controller;
    pending = (async () => {
      let registering;
      try {
        for (const spec of specifications) {
          if (signal.aborted) return;
          registering = spec.name;
          const op = spec.name.slice("tpr_web_".length);
          await context.registerTool(
            {
              ...spec,
              execute: (args, invocation) => {
                if (signal.aborted || !eligible())
                  return failure("unavailable");
                const cancellation = invocation?.signal;
                return call(
                  op,
                  args,
                  cancellation instanceof AbortSignal
                    ? AbortSignal.any([signal, cancellation])
                    : signal,
                );
              },
            },
            { signal },
          );
        }
        if (sharing && !signal.aborted)
          revoke = selectionBridge(context, call, signal);
      } catch {
        if (active === controller) {
          stop();
          console.warn("[TPR WebMCP] Registration failed", registering);
        }
      }
    })();
    return pending;
  }
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", update);
  window.addEventListener("popstate", update, true);
  window.addEventListener("hashchange", update);
  window.navigation?.addEventListener("currententrychange", update);
  return update();
}
