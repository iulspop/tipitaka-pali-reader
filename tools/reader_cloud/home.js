(() => {
  const config = __TITLE_INDEX__;
  function launch() {
    for (const el of document.getElementById("reader-loader").content
      .children) {
      if (el.tagName === "LINK") {
        document.head.append(el.cloneNode());
        continue;
      }
      const script = document.createElement("script");
      script.src = el.src;
      script.async = false;
      if (window.tprEarlyHome && el.src.includes("flutter_bootstrap.js"))
        script.onerror = () => fail("network");
      document.body.append(script);
    }
  }
  if (!window.tprEarlyHome) {
    launch();
    return;
  }

  const home = document
    .getElementById("home-layout")
    .content.querySelector("main");
  const find = (selector) => home.querySelector(selector);
  const input = find("input"),
    form = find("form"),
    popup = find(".suggestions");
  const list = find("[role=listbox]"),
    status = find("[role=status]");
  const submit = find("[type=submit]"),
    notice = find(".notice");
  document.body.append(document.getElementById("home-layout").content);

  let idle, watchdog, pressed, composing, leaving, started, ready, failed;
  let titles,
    selected = -1,
    version = 0,
    pending = false,
    sent = false,
    queued = false;
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  function point(name, detail = {}) {
    performance.mark(name);
    window.tprObserve?.(
      "point",
      name,
      JSON.stringify({ duration_ms: Math.round(performance.now()), ...detail }),
    );
  }
  const observer = new MutationObserver(() => {
    const view = document.querySelector("flutter-view");
    if (view && !sent) {
      view.inert = true;
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  function release() {
    observer.disconnect();
    const view = document.querySelector("flutter-view");
    if (view) view.inert = false;
  }
  function retire() {
    clearTimeout(idle);
    clearTimeout(watchdog);
    listeners.abort();
    release();
    home.remove();
    delete window.tprEarlyHome;
  }
  function fail(error_code) {
    if (failed || !home.isConnected) return;
    failed = true;
    point("home.fallback", { error_code });
    window.tprObserve?.("ready", "failure");
    notice.hidden = false;
    pending = false;
    input.readOnly = false;
    submit.textContent = "Search online";
    submit.disabled = false;
    render();
  }
  function begin() {
    if (started || leaving || !home.isConnected) return;
    started = true;
    window.tprObserve?.("activate", "");
    dispatchEvent(new Event("tpr-start-reader"));
    watchdog = setTimeout(() => fail("timeout"), 90000);
    launch();
  }
  function reconcile() {
    clearTimeout(idle);
    if (
      failed ||
      sent ||
      leaving ||
      document.hidden ||
      composing ||
      pressed ||
      !home.isConnected
    )
      return;
    if (pending) {
      begin();
      if (!ready) return;
      sent = true;
      home.dataset.submit = "v1." + ++version;
      home.inert = true;
      release();
      home.dispatchEvent(new Event("tpr-home-submit"));
      return;
    }
    if (
      input.value ||
      home.contains(document.activeElement) ||
      !getSelection()?.isCollapsed
    )
      return;
    if (ready) retire();
    else if (!started) idle = setTimeout(begin, 1500);
  }
  function requestSearch() {
    if (sent || composing) return;
    queued = false;
    if (failed) {
      const url = new URL("/search", location.origin);
      if (input.value.trim()) url.searchParams.set("q", input.value.trim());
      location.assign(url);
      return;
    }
    pending = !pending;
    input.readOnly = pending;
    submit.textContent = pending ? "Cancel full search" : "Search all passages";
    if (!pending) input.focus();
    render();
    reconcile();
  }
  home.addEventListener("tpr-home-ready", () => {
    if (failed) return;
    ready = true;
    clearTimeout(watchdog);
    reconcile();
  });
  home.addEventListener("tpr-home-error", () => fail("unavailable"));
  home.addEventListener("tpr-home-ack", () => {
    if (sent) {
      point("home.action");
      retire();
    }
  });
  find(".notice button").onclick = () => location.reload();
  for (const event of [
    "focusin",
    "focusout",
    "selectionchange",
    "visibilitychange",
  ])
    document.addEventListener(event, () => queueMicrotask(reconcile), options);
  window.addEventListener(
    "pointerdown",
    () => {
      pressed = true;
      clearTimeout(idle);
    },
    options,
  );
  for (const event of ["pointerup", "pointercancel"])
    window.addEventListener(
      event,
      () => {
        pressed = false;
        setTimeout(reconcile, 0);
      },
      options,
    );
  window.addEventListener(
    "pagehide",
    () => {
      leaving = true;
      queued = false;
      clearTimeout(idle);
      if (pending && !sent) requestSearch();
    },
    options,
  );
  window.addEventListener(
    "pageshow",
    () => {
      leaving = pressed = false;
      reconcile();
    },
    options,
  );

  const normalize = (text) =>
    text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f\s]/g, "")
      .replace(/[–—]/g, "-");
  function select(i) {
    const previous = list.children[selected];
    if (previous) previous.setAttribute("aria-selected", "false");
    selected = i;
    const next = list.children[i];
    if (next) {
      next.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", next.id);
      next.scrollIntoView({ block: "nearest" });
    } else input.removeAttribute("aria-activedescendant");
  }
  let matched = false;
  function render() {
    const q = normalize(input.value).replace(/(\d):(?=\d|$)/g, "$1.");
    popup.hidden = !q && !pending;
    input.setAttribute("aria-expanded", String(!popup.hidden));
    select(-1);
    list.replaceChildren();
    if (popup.hidden) return;
    status.textContent = pending
      ? "Opening full search…"
      : titles
        ? ""
        : titles === null
          ? "Use full search to find this text."
          : "Loading titles…";
    if (!titles || pending) return;
    const exact = [],
      prefix = [],
      other = [];
    const dhp=config.dhp && /^dhp[1-9]\d{0,2}$/.test(q) ? +q.slice(3) : 0;
    const group=/^(sn|an)\d+$/.test(q);
    for (const [id, ref, title, code, name] of titles) {
      if (code === q || id === q) exact.push([id, ref, title]);
      else if (dhp && config.dhp[dhp] && id.startsWith("dhp") && id.includes("-")){
        const [lo,hi]=id.slice(3).split("-").map(Number);
        if(lo<=dhp&&dhp<=hi){
          const at="p"+config.dhp[dhp]+"-1";
          exact.push([id+"?from="+at+"#"+at,"DHP "+dhp,title]);
        }
      }
      else if (prefix.length < 8 && code.startsWith(group?q+".":q))
        prefix.push([id, ref, title]);
      else if (other.length < 8 && name.includes(q))
        other.push([id, ref, title]);
    }
    for (const [id, ref, title] of exact.concat(prefix, other).slice(0, 8)) {
      const a = document.createElement("a");
      a.href = "/read/" + id;
      a.id = "match-" + list.childElementCount;
      a.setAttribute("role", "option");
      if (ref) {
        const label = document.createElement("span");
        label.textContent = ref;
        a.append(label);
      }
      a.append(title);
      list.append(a);
    }
    if (!list.childElementCount) status.textContent = "No matching Pāḷi titles";
    else if (!matched) {
      matched = true;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (home.isConnected && list.childElementCount) point("home.matches");
        }),
      );
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    requestSearch();
  };
  input.oncompositionstart = () => {
    composing = true;
    clearTimeout(idle);
  };
  input.oncompositionend = () => {
    composing = false;
    render();
    reconcile();
  };
  input.oninput = () => {
    queued = false;
    if (!composing) render();
    reconcile();
  };
  window.addEventListener(
    "keydown",
    (e) => {
      if (sent) return;
      e.stopImmediatePropagation();
      if (composing || e.isComposing || e.keyCode === 229) return;
      const count = list.childElementCount;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
        e.preventDefault();
        input.focus();
        input.select();
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (pending) requestSearch();
        else {
          queued = false;
          input.value = "";
          render();
          document.activeElement?.blur();
          reconcile();
        }
      } else if (
        e.target === input &&
        ["ArrowDown", "ArrowUp"].includes(e.key) &&
        count
      ) {
        e.preventDefault();
        select(
          e.key === "ArrowDown"
            ? (selected + 1) % count
            : (selected < 1 ? count : selected) - 1,
        );
      } else if (e.target === input && e.key === "Enter") {
        e.preventDefault();
        if (count) list.children[Math.max(0, selected)].click();
        else if (!pending && input.value.trim()) {
          if (titles === undefined && !failed) queued = true;
          else requestSearch();
        }
      }
    },
    { ...options, capture: true },
  );
  list.addEventListener("click", () => clearTimeout(idle));
  reconcile();
  async function load() {
    let timeout;
    const bytes = await Promise.race([
      window.tprEarlyHome,
      new Promise((resolve) => {
        timeout = setTimeout(() => resolve(null), 5000);
      }),
    ]);
    clearTimeout(timeout);
    if (!home.isConnected) return;
    window.tprEarlyHome = true;
    if (!bytes) throw Error("network");
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    if (bytes.byteLength !== config.size || digest !== config.hash)
      throw Error("invalid");
    const [schema, revision, rows] = JSON.parse(
      new TextDecoder().decode(bytes),
    );
    if (schema !== 1 || revision !== config.revision) throw Error("invalid");
    titles = rows.map(([id, ref, title]) => [
      id,
      ref,
      title,
      normalize(ref || id),
      normalize(title),
    ]);
    render();
    point("home.search_ready");
    if (queued && !leaving && !composing && document.activeElement === input) {
      if (list.firstElementChild) list.firstElementChild.click();
      else requestSearch();
    }
  }
  load().catch((error) => {
    titles = null;
    point("home.fallback", {
      error_code: error.message === "network" ? "network" : "invalid",
    });
    render();
    begin();
  });
})();
