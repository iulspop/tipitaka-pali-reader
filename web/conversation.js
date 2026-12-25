// Browser-native controls keep recording permissions, media previews and the
// mobile keyboard in the browser. Flutter owns every entry point and theme.
(() => {
  const paths = {
    leaf: "M12 22C12 14 4 13 4 7.6C4 3.6 8 2.2 11.6 5.2L12 3L12.4 5.2C16 2.2 20 3.6 20 7.6C20 13 12 14 12 22Z",
    play: "M7 4l13 8-13 8z",
    pause: "M6 5h3v14H6zM15 5h3v14h-3z",
    trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
    close: "M6 6l12 12M6 18L18 6",
    stop: "M5 5h14v14H5Z",
    image: "M3 4H21V20H3Z M3 16L9 10L15 16L18 13L21 16 M16 8h.1",
    video: "M2 6h13v12H2Z M15 10l6-4v12l-6-4",
    edit: "M4 20l1-5L17 3l4 4L9 19Z M14 6l4 4",
    back: "M15 5l-7 7 7 7",
    mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0M12 18v4",
    camera: "M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
    plus: "M5 12h14M12 5v14",
    up: "M12 20V4m-7 7 7-7 7 7",
    info: "M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18M12 11v5m0-9v.5",
    check: "M4 12l5 5 11-11",
    record: "M3 5h18v14H3z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3",
    sound: "M3 10v4m4-8v12m5-15v18m5-14v4",
    note: "M5 3h14v18H5z M9 8h6m-6 4h6m-6 4h3",
  };
  function el(tag, text = "", className = "") {
    const n = document.createElement(tag);
    n.textContent = text;
    n.className = className;
    return n;
  }
  function icon(name) {
    const n = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
      p = document.createElementNS(n.namespaceURI, "path");
    for (const [k, v] of Object.entries({
      width: 21,
      height: 21,
      viewBox: "0 0 24 24",
      stroke: "currentColor",
      "stroke-width": 1.7,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      fill: "none",
      "aria-hidden": true,
    }))
      n.setAttribute(k, v);
    p.setAttribute("d", paths[name]);
    n.append(p);
    return n;
  }
  function button(name, fn, symbol, style = "") {
    const b = el("button", symbol ? "" : name, style);
    b.type = "button";
    b.title = name;
    b.setAttribute("aria-label", name);
    if (symbol) b.append(icon(symbol));
    b.onclick = fn;
    return b;
  }
  const api = "/api/feedback",
    storage = "tpr.messages.v1",
    limit = 5 * 1024 * 1024;
  const dialog = el("dialog"),
    head = el("header"),
    main = el("main"),
    foot = el("footer"),
    tray = el("div", "", "tray"),
    attachments = el("div", "", "attachments"),
    mediaSlot = el("div", "", "media-slot"),
    chips = el("div", "", "chips"),
    composer = el("div", "", "composer"),
    row = el("div", "", "row"),
    input = el("textarea"),
    status = el("div", "", "status");
  dialog.id = "tpr-chat";
  dialog.autofocus = true;
  dialog.setAttribute("aria-label", "Message Iuliu");
  status.setAttribute("role", "status");
  let context = {},
    audio = null,
    view = "thread",
    messages = [],
    draft = {},
    busy = false,
    recording = null,
    notify = () => {},
    lastRead = 0,
    readVersion = 0;
  let key = null;
  try {
    key = localStorage.getItem(storage);
  } catch {}
  function identity() {
    if (!key) {
      const value = localStorage.getItem(storage) || crypto.randomUUID();
      localStorage.setItem(storage, value);
      key = value;
    }
    return key;
  }
  // Local observation only. No text, context, identifiers or network transport.
  let openedAt = 0;
  function metric(action) {
    dialog.dispatchEvent(
      new CustomEvent("tpr-feedback", {
        bubbles: true,
        detail: { action, elapsedMs: Math.round(performance.now() - openedAt) },
      }),
    );
  }
  // Restore typed text after a refresh in this tab. Never serialize attachments.
  const draftKey = storage + ".draft";
  try {
    input.value = (sessionStorage.getItem(draftKey) || "").slice(0, 3000);
  } catch {}
  function saveText() {
    try {
      if (input.value) sessionStorage.setItem(draftKey, input.value);
      else sessionStorage.removeItem(draftKey);
    } catch {} // Storage may be disabled in private browsing.
  }
  const urls = [];
  function clearHistoryMedia() {
    previews.disconnect();
    main.querySelectorAll("audio,video").forEach((m) => m.pause());
    while (urls.length) URL.revokeObjectURL(urls.pop());
  }
  function url(blob) {
    const s = URL.createObjectURL(blob);
    urls.push(s);
    return s;
  }
  function notice(text) {
    status.textContent = text;
  }
  async function request(body) {
    const r = await fetch(api, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, key: identity() }),
      signal: AbortSignal.timeout(35000),
      cache: "no-store",
    });
    if (!r.ok)
      throw Error(
        r.status === 429
          ? "Please wait a minute before trying again."
          : r.status === 413
            ? "This message is too large."
            : "Unable to connect. Please try again.",
      );
    return r.json();
  }
  function mark() {
    const latest = messages.filter((m) => m.from === "Iuliu").at(-1)?.id;
    if (!latest) {
      notify(false);
      return;
    }
    try {
      if (dialog.open && !document.hidden) {
        const seen = localStorage.getItem(storage + ".seen");
        if (seen !== latest) {
          const start = seen ? messages.findIndex((m) => m.id === seen) : -1;
          firstUnread = messages
            .slice(start + 1)
            .find((m) => m.from === "Iuliu")?.id;
        }
        localStorage.setItem(storage + ".seen", latest);
      }
      notify(localStorage.getItem(storage + ".seen") !== latest);
    } catch {}
  }
  async function read() {
    if (!key || busy || recording || document.hidden) return;
    const version = ++readVersion;
    try {
      const { messages: next } = await request({ action: "read" });
      if (version !== readVersion || busy || recording) return;
      const changed = messages.at(-1)?.id !== next.at(-1)?.id;
      messages = next;
      lastRead = Date.now();
      if (status.textContent.startsWith("Couldn’t refresh")) notice("");
      mark();
      if (changed && dialog.open) renderHistory(true);
    } catch {
      if (dialog.open && !busy)
        notice("Couldn’t refresh replies. Your draft is still here.");
    }
  }
  const dataOf = (blob) =>
    new Promise((ok, err) => {
      const f = new FileReader();
      // MediaRecorder can include commas in the codec list (vp9,opus).
      // Only the last comma separates metadata from the base64 payload.
      f.onload = () => ok(f.result.slice(f.result.lastIndexOf(",") + 1));
      f.onerror = err;
      f.readAsDataURL(blob);
    });
  // A missing or incompatible diagnostics bridge must never change delivery.
  function observe(command, name, data) {
    try {
      const result = window.tprObserve?.(command, name, data);
      if (typeof result === "string") return result;
    } catch {}
    return command === "consent" || command === "setCountry" ? "failed" : "";
  }
  function invalidateDraft() {
    // Editing after a lost acknowledgment starts a new request. The previous
    // message may already have reached the inbox.
    if (draft.id && draft.observation)
      observe("end", draft.observation, JSON.stringify({
        outcome: "unknown", retry_count: draft.retries,
      }));
    draft.id = null;
    draft.observation = null;
  }
  async function send() {
    if (busy || sendBtn.disabled) return;
    mediaSlot.querySelectorAll("audio,video").forEach((m) => m.pause());
    busy = true;
    readVersion++;
    if (!window.isSecureContext) {
      busy = false;
      notice("Open the reader over HTTPS to send a private message.");
      return;
    }

    let included = contextPayload();
    if (!draft.id) {
      draft.id = crypto.randomUUID();
      const kind=draft.blob?.type?.split("/")[0];
      draft.observation=observe("begin","feedback.send",JSON.stringify({
        media_kind:["image","audio","video"].includes(kind)?kind:"none"
      }));
      draft.retries=0;
    } else {
      draft.retries=Math.min(100,(draft.retries||0)+1);
    }
    const attempt=draft.observation, retries=draft.retries;
    metric("send_attempt");
    notice("Sending…");
    update();
    try {
      const media = draft.blob
        ? {
            type: draft.blob.type.split(";")[0],
            data: await dataOf(draft.blob),
          }
        : null;
      included = contextPayload();
      const data = await request({
        action: "send",
        id: draft.id,
        text: input.value,
        ...included,
        traceParent: attempt ? observe("header", attempt) || undefined : undefined,
        media,
      });
      if (!data.messages?.some((m) => m.id === draft.id))
        throw Error("No confirmation.");
      messages = data.messages;
      if (draft.blob) cacheMedia(draft.id, draft.blob);
      draft = {};
      firstUnread = null;
      input.value = "";
      saveText();
      input.style.height = "";
      view = "thread";
      notice("");
      if(attempt)observe("end",attempt,JSON.stringify({outcome:"success",retry_count:retries}));
      recent="";
      observe("capture","0");
      metric("sent");
      render(true);
    } catch (e) {
      if(attempt)observe("unconfirmed",attempt);
      metric("send_failed");
      notice(
        e.message?.startsWith("Please wait")
          ? e.message
          : "Couldn’t confirm delivery.",
      );
      status.append(
        button("Retry", send),
        button("Edit", () => {
          notice("");
          input.focus({ preventScroll: true });
        }),
      );
    } finally {
      if (JSON.stringify(included) !== JSON.stringify(contextPayload()))
        invalidateDraft();
      busy = false;
      update();
    }
  }
  function update() {
    const deleting = !!mediaSlot.querySelector(".audio-confirm:not([hidden])");
    input.disabled = busy || !!recording;
    for (const b of [
      ...row.children,
      ...main.querySelectorAll("button"),
      ...foot.querySelectorAll("button"),
    ])
      b.disabled = busy || (deleting && !b.closest(".audio-confirm"));
    sendBtn.disabled =
      busy ||
      deleting ||
      !!recording ||
      view !== "thread" ||
      (!input.value.trim() && !draft.blob);
    for (const box of chips.querySelectorAll("input"))
      box.disabled = busy || deleting || !!recording;
    for (const b of row.children)
      if (b !== sendBtn) b.disabled = busy || deleting || !!recording;
    addBtn.setAttribute("aria-expanded", String(view !== "thread"));
    addBtn.title = view === "thread" ? "Add context" : "Close options";
    addBtn.setAttribute("aria-label", addBtn.title);
    micBtn.hidden = !!draft.blob;
    dialog.toggleAttribute("data-attached", !!draft.blob);
    dialog.toggleAttribute("data-recording", !!recording);
    input.placeholder = draft.blob ? "Add a message…" : "Write a message…";
  }
  function change(field, value) {
    if (busy || recording) return;
    invalidateDraft();
    draft[field] = value;
    if (field === "blob") showAttachment();
    go("thread");
    metric(value ? "attached" : "removed");
  }
  function choice(k, title, sub, fn) {
    const b = button(title, fn, k, "choice"),
      t = el("span", title);
    if (sub) b.title = sub;
    b.append(t);
    tray.append(b);
  }
  // Keep the plain slider when waveform decoding is unavailable.
  const voiceNotes = new WeakSet();
  async function waveform(blob, track) {
    try {
      const decoder = new OfflineAudioContext(1, 1, 16000);
      const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
      if (!track.isConnected) return;
      const samples = decoded.getChannelData(0);
      const canvas = el("canvas");
      canvas.width = 240;
      canvas.height = 32;
      const ctx = canvas.getContext("2d");
      const peaks = new Float32Array(48);
      for (let i = 0; i < samples.length; i++) {
        const bucket = Math.floor((i * peaks.length) / samples.length);
        peaks[bucket] = Math.max(peaks[bucket], Math.abs(samples[i]));
      }
      const max = Math.max(0.01, ...peaks);
      peaks.forEach((peak, i) => {
        const h = 3 + 27 * Math.sqrt(peak / max);
        ctx.fillRect(i * 5 + 1, (32 - h) / 2, 3, h);
      });
      track.parentElement.style.setProperty(
        "--wave",
        "url(" + canvas.toDataURL() + ")",
      );
      track.parentElement.classList.add("wave");
    } catch {
      // The media element may support codecs that Web Audio cannot decode.
    }
  }
  function audioPlayer(media, editable, blob) {
    media.hidden = true;
    const player = el("div", "", "audio-player");
    const controls = el("div", "", "row");
    const timeline = el("div", "", "stretch");
    const track = el("input");
    track.type = "range";
    track.min = 0;
    track.step = "any";
    track.setAttribute("aria-label", "Seek audio");
    const times = el("div", "", "audio-times");
    const elapsed = el("span"),
      total = el("span");
    times.append(elapsed, total);
    const scrubber = el("div", "", "scrubber");
    scrubber.append(track);
    timeline.append(scrubber, times);
    if (voiceNotes.has(blob)) waveform(blob, track);
    else if (blob.size <= 2 * 1024 * 1024) {
      // Wait for a finite duration before decoding a previously saved recording.
      const checkDuration = () => {
        if (!Number.isFinite(media.duration) || media.duration <= 0) return;
        media.removeEventListener("durationchange", checkDuration);
        if (media.duration <= 32) waveform(blob, track);
      };
      media.addEventListener("durationchange", checkDuration);
    }
    const toggle = button(
      "Play audio",
      async () => {
        if (!media.paused) return media.pause();
        dialog.querySelectorAll("audio,video").forEach((m) => {
          if (m !== media) m.pause();
        });
        try {
          await media.play();
        } catch (error) {
          if (error.name !== "AbortError") failed();
        }
      },
      "play",
      "primary",
    );
    function playback() {
      const label = media.paused ? "Play audio" : "Pause audio";
      toggle.title = label;
      toggle.setAttribute("aria-label", label);
      toggle.replaceChildren(icon(media.paused ? "play" : "pause"));
    }
    function stamp(seconds) {
      return (
        Math.floor(seconds / 60) +
        ":" +
        String(Math.floor(seconds % 60)).padStart(2, "0")
      );
    }
    function sync() {
      const duration = Number.isFinite(media.duration) ? media.duration : 0;
      const at = duration ? Math.min(media.currentTime, duration) : 0;
      track.disabled = !duration;
      track.max = duration || 1;
      track.value = at;
      scrubber.style.setProperty("--played", (at / track.max) * 100 + "%");
      elapsed.textContent = stamp(at);
      total.textContent = duration ? stamp(duration) : "–:––";
      times.classList.toggle("progressed", at > 0 && at < duration);
      track.setAttribute(
        "aria-valuetext",
        elapsed.textContent + " of " + total.textContent,
      );
    }
    function failed() {
      timeline.textContent = "Can’t play this audio";
      toggle.hidden = true;
    }
    track.oninput = () => {
      media.currentTime = track.valueAsNumber;
      sync();
    };
    media.onplay = playback;
    media.onpause = playback;
    media.onerror = failed;
    media.ontimeupdate = media.ondurationchange = sync;
    media.onloadedmetadata = () => {
      // Chrome MediaRecorder WebM can omit duration until the first seek.
      if (media.duration === Infinity) {
        media.addEventListener(
          "seeked",
          () => {
            media.currentTime = 0;
          },
          { once: true },
        );
        media.currentTime = 1e9;
      }
      sync();
    };
    sync();
    controls.append(toggle, timeline);
    player.append(media, controls);
    if (editable) {
      const confirm = el("div", "", "row audio-confirm");
      confirm.hidden = true;
      const remove = button(
        "Delete audio attachment",
        () => {
          media.pause();
          controls.hidden = true;
          confirm.hidden = false;
          update();
          keep.focus();
        },
        "trash",
      );
      const keep = button("Keep", () => {
        confirm.hidden = true;
        controls.hidden = false;
        update();
        remove.focus();
      });
      confirm.append(
        el("span", "Delete audio?", "stretch"),
        keep,
        button(
          "Delete",
          () => {
            draft.excerpt = null;
            change("blob", null);
          },
          null,
          "primary",
        ),
      );
      controls.append(remove);
      player.append(confirm);
    }
    return player;
  }
  function mediaPreview(container, blob) {
    const type = blob.type.split("/")[0],
      m = el(type === "image" ? "img" : type);
    if (type === "audio") {
      container.append(audioPlayer(m, container === mediaSlot, blob));
      m.src = container === mediaSlot ? draftUrl : url(blob);
      return;
    }
    if (type === "image") {
      m.alt = "Screenshot";
      m.tabIndex = 0;
      m.setAttribute("role", "button");
      m.setAttribute("aria-label", "Enlarge image");
      m.onclick = () => {
        const viewer = el("dialog", "", "image-viewer");
        const img = el("img");
        img.src = m.src;
        img.alt = m.alt;
        viewer.append(
          img,
          button("Close image", () => viewer.close(), "close"),
        );
        viewer.onclick = (e) => {
          if (e.target === viewer) viewer.close();
        };
        viewer.onclose = () => viewer.remove();
        dialog.append(viewer);
        viewer.showModal();
      };
      m.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          m.click();
        }
      };
    } else {
      m.controls = true;
      m.playsInline = true;
    }
    m.src = container === mediaSlot ? draftUrl : url(blob);
    container.append(m);
  }
  const promptText = "What could make TPR better for you?";
  let firstUnread;
  // Reuse recent blobs only in memory. Bound downloads on long threads and
  // leave older attachments available on demand within the Worker rate limit.
  const mediaCache = new Map(),
    loading = new Map();
  let cacheBytes = 0;
  function cacheMedia(id, blob) {
    if (mediaCache.has(id)) return blob;
    mediaCache.set(id, blob);
    cacheBytes += blob.size;
    while (cacheBytes > 12 * 1024 * 1024 || mediaCache.size > 16) {
      const oldest = mediaCache.keys().next().value;
      cacheBytes -= mediaCache.get(oldest).size;
      mediaCache.delete(oldest);
    }
    return blob;
  }
  function fetchMedia(m) {
    if (!loading.has(m.id)) {
      loading.set(
        m.id,
        request({ action: "media", id: m.id })
          .then(({ data }) => {
            const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            return cacheMedia(m.id, new Blob([bytes], { type: m.media }));
          })
          .finally(() => loading.delete(m.id)),
      );
    }
    return loading.get(m.id);
  }
  let autoLoads = [];
  const previews = new IntersectionObserver(
    (entries) => {
      if (!dialog.open) return;
      for (const entry of entries.reverse()) {
        if (!entry.isIntersecting) continue;
        const target = entry.target;
        previews.unobserve(target);
        autoLoads = autoLoads.filter((t) => Date.now() - t < 60000);
        if (target.isConnected && autoLoads.length < 3) {
          autoLoads.push(Date.now());
          target.click();
        }
      }
    },
    { root: main },
  );
  function historyMedia(bubble, m) {
    const type = m.media.split("/")[0];
    const saved = mediaCache.get(m.id);
    if (saved) {
      mediaPreview(bubble, saved);
      return;
    }
    const show = button(
      "Load " + type,
      async () => {
        if (show.dataset.pending) return;
        previews.unobserve(show);
        show.dataset.pending = "true";
        show.textContent = "Loading…";
        try {
          const blob = await fetchMedia(m);
          if (!dialog.open || !show.isConnected) return;
          const atEnd =
            main.scrollHeight - main.scrollTop - main.clientHeight < 32;
          show.remove();
          mediaPreview(bubble, blob);
          if (atEnd) main.scrollTop = main.scrollHeight;
        } catch {
          delete show.dataset.pending;
          show.textContent = "Retry " + type;
        }
      },
      type === "audio" ? "sound" : type,
      "load-media",
    );
    show.append(
      el(
        "span",
        type === "audio" ? "Voice note" : type === "image" ? "Image" : "Video",
      ),
    );
    bubble.append(show);
    previews.observe(show);
  }
  function welcome() {
    const intro = el("div", "", "welcome");
    intro.append(
      el("h2", "How can I help?"),
      el(
        "p",
        "I’m Iuliu, the web developer behind TPR. Tell me what happened or share an idea.",
      ),
    );
    const shortcut = (label, symbol, fn) => {
      const b = button(label, fn, symbol);
      b.append(el("span", label));
      intro.append(b);
    };
    shortcut("Attach a screenshot or recording", "plus", () => go("options"));
    shortcut("Leave a voice message", "mic", () => micBtn.click());
    main.append(
      intro,
      el("small", "Come back in this browser to see my reply.", "return-note"),
    );
  }
  const dateLabel = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const timeLabel = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  function history() {
    const visible = messages.filter((m) => m.text?.trim() || m.media);
    dialog.toggleAttribute("data-empty", !visible.length);
    if (!visible.length) return welcome();
    const today = new Date().toDateString();
    let previousDay;
    visible.forEach((m, i) => {
      const mine = m.from === "reader",
        date = new Date(m.at),
        day = date.toDateString();
      if (day !== previousDay) {
        main.append(
          el(
            "div",
            day === today ? "Today" : dateLabel.format(date),
            "divider",
          ),
        );
        previousDay = day;
      }
      if (m.id === firstUnread && i > 0)
        main.append(el("div", "New reply", "divider unread"));
      const bubble = el("article", m.text || "", mine ? "mine" : "reply");
      bubble.setAttribute("aria-label", mine ? "You" : "Iuliu");
      if (m.media) historyMedia(bubble, m);
      main.append(bubble);
      const next = visible[i + 1];
      if (
        next &&
        next.from === m.from &&
        next.id !== firstUnread &&
        new Date(next.at).toDateString() === day &&
        new Date(next.at) - date < 300000
      )
        return;
      const time = el(
        "time",
        (mine ? "" : "Iuliu · ") + timeLabel.format(date),
        mine ? "right" : "",
      );
      time.dateTime = date.toISOString();
      time.title = date.toLocaleString();
      if (mine) time.append(icon("check"));
      main.append(time);
    });
  }
  let draftUrl = null;
  function clearAttachment() {
    mediaSlot.querySelectorAll("audio,video").forEach((m) => m.pause());
    mediaSlot.replaceChildren();
    if (draftUrl) URL.revokeObjectURL(draftUrl);
    draftUrl = null;
  }
  function showAttachment() {
    clearAttachment();
    if (!draft.blob) return;
    draftUrl = URL.createObjectURL(draft.blob);
    if (draft.excerpt) mediaSlot.append(el("small", draft.excerpt));
    mediaPreview(mediaSlot, draft.blob);
    if (!draft.blob.type.startsWith("audio/")) {
      const actions = el("div", "", "media-actions");
      if (draft.blob.type.startsWith("image/"))
        actions.append(button("Mark screenshot", annotate, "edit"));
      actions.append(
        button("Remove attachment", () => change("blob", null), "close"),
      );
      mediaSlot.append(actions);
    }
  }
  function options() {
    if (draft.blob) return;
    choice(
      "image",
      "Choose an image",
      "PNG, JPEG or WebP · You can also paste",
      () => choose("image/png,image/jpeg,image/webp"),
    );
    choice("video", "Choose a video", "MP4 or WebM · Up to 5 MB", () =>
      choose("video/mp4,video/webm"),
    );
    if (
      navigator.mediaDevices?.getDisplayMedia &&
      navigator.mediaDevices?.getUserMedia &&
      window.MediaRecorder
    )
      choice(
        "record",
        "Record screen with microphone",
        "Up to 30 seconds",
        () => go("video"),
      );
    if (audio)
      choice("sound", "Recent playback", context.title, () => attach(audio));
  }
  let recent = "";
  window.addEventListener("tpr-activity-reset", () => {
    recent = "";
    if (view === "options" && dialog.open) queueMicrotask(() => {
      if (view === "options" && dialog.open && !busy) drawTray();
    });
  });
  const sharing = { passage: true, diagnostics: true };
  const preference = (k) => storage + ".include." + k;
  // Honor an opt-out from another tab without opting an open draft back in.
  window.addEventListener("storage", (event) => {
    if (event.newValue !== "off") return;
    for (const k of Object.keys(sharing)) {
      if (event.key !== preference(k) || !sharing[k]) continue;
      sharing[k] = false;
      const box = chips.querySelector('[name="' + k + '"]');
      if (box) box.checked = false;
      if (!busy) invalidateDraft();
    }
  });
  function contextPayload() {
    const result = {};
    for (const k of Object.keys(sharing))
      if (sharing[k] && context[k]) result[k] = context[k];
    if(recent && observe("history","").includes(recent)){
      if(observe("capturing","")==="1")result.privateActivity=recent.split("\n");
      else
      result.activity = recent.split("\n").map(line=>line.split(" · ").at(-1));
    }
    return result;
  }
  function loadContext(json) {
    const next = JSON.parse(json);
    const previous = JSON.stringify(contextPayload());
    for (const k of Object.keys(sharing)) {
      try {
        sharing[k] = localStorage.getItem(preference(k)) !== "off";
      } catch {}
    }
    context = {
      ...next,
      passage: next.passage
        ? [next.title, next.location, next.passage]
            .filter(Boolean)
            .join("\n")
            .slice(0, 1600)
        : "",
      diagnostics: [
        next.details,
        "Screen · " + innerWidth + " × " + innerHeight,
        "Browser · " + navigator.userAgent,
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 800),
    };
    if (!busy && previous !== JSON.stringify(contextPayload())) invalidateDraft();
  }
  function sharingOptions() {
    chips.replaceChildren(el("span", "Include with messages"));
    for (const k of Object.keys(sharing)) {
      if (!context[k]) {
        if (k === "passage")
          chips.append(el("span", "No passage on this page", "unavailable"));
        continue;
      }
      const name = k === "passage" ? "Passage" : "Diagnostics";
      const label = el("label");
      const box = el("input");
      box.type = "checkbox";
      box.name = k;
      box.checked = sharing[k];
      box.onchange = () => {
        sharing[k] = box.checked;
        invalidateDraft();
        try {
          localStorage.setItem(preference(k), box.checked ? "on" : "off");
        } catch {}
      };
      label.append(box, name);
      const item = el("div", "", "sharing-item");
      item.append(
        label,
        button("Preview " + k, () => go(k), "info"),
      );
      chips.append(item);
    }
    if(observe("enabled","")==="0"){
      const recordingActions=observe("capturing","")==="1";
      chips.append(button(recordingActions?"Discard local activity":"Capture 5 minutes locally",()=>{
        recent="";
        observe("capture",recordingActions?"0":"1");
        sharingOptions();
      }),el("span","Reproduce the issue, then return here to review and attach actions. Nothing uploads automatically."));
    }
    const activity=observe("history","");
    if(activity){
      const label=el("label");
      const box=el("input");
      box.type="checkbox";
      box.checked=!!recent && activity.includes(recent);
      box.onchange=()=>{recent=box.checked?activity:"";invalidateDraft()};
      label.append(box,"Include recent activity");
      const details=el("details");
      details.append(el("summary","Review activity"),el("pre",activity));
      chips.append(label,el("span","Only the reviewed activity is attached. Support can access it for up to 30 days."),details);
    }
    tray.append(chips);
  }
  function preview(k) {
    tray.append(
      el("h2", k === "passage" ? "Current passage" : "Diagnostics"),
      el("section", context[k]),
      button("Done", () => go("options"), null, "primary"),
    );
  }
  function go(next) {
    if (busy || recording) return;
    view = next;
    notice("");
    drawTray();
  }
  function drawTray() {
    tray.replaceChildren();
    tray.scrollTop = 0;
    if (view === "options") {
      options();
      sharingOptions();
    }
    if (view === "passage" || view === "diagnostics") preview(view);
    if (view === "video") captureView();
    // Keep the transcript and draft mounted while choosing context.
    tray.dataset.panel = view;
    if (view !== "thread" && document.activeElement === input) input.blur();
    main.inert = view !== "thread" || !!recording;
    if (view !== "thread")
      mediaSlot.querySelectorAll("audio,video").forEach((m) => m.pause());
    update();
  }
  function renderHistory(scroll) {
    const nearEnd = main.scrollHeight - main.clientHeight - main.scrollTop < 28;
    clearHistoryMedia();

    main.replaceChildren();
    history();
    if (scroll && nearEnd) main.scrollTop = main.scrollHeight;
    update();
  }
  function render(scroll = false) {
    dialog.dataset.view = "thread";
    const heading = el("div", "Message Iuliu", "name");
    heading.append(el("small", promptText, "invitation"));
    head.replaceChildren(
      icon("leaf"),
      heading,
      button("Close conversation", () => dialog.close(), "close"),
    );
    showAttachment();
    drawTray();
    renderHistory(scroll);
    main.scrollTop = messages.length ? main.scrollHeight : 0;
    mark();
  }
  function attach(blob) {
    if (!blob || busy || recording) return;
    if (!blob.size || blob.size > limit)
      return notice("Choose a file up to 5 MB.");
    if (
      !/^(image\/(png|jpeg|webp)|audio\/(mp4|webm|ogg|wav|mpeg)|video\/(webm|mp4))$/.test(
        blob.type.split(";")[0],
      )
    )
      return notice("Choose a PNG, JPEG, WebP, MP4, WebM or audio file.");
    draft.excerpt =
      blob === audio ? context.title + " · Recent playback" : null;
    change("blob", blob);
  }
  function choose(accept) {
    const picker = el("input");
    picker.type = "file";
    picker.accept = accept;
    picker.onchange = () => attach(picker.files[0]);
    picker.click();
  }
  dialog.addEventListener("paste", (event) => {
    const image = Array.from(event.clipboardData?.files || []).find((file) =>
      file.type.startsWith("image/"),
    );
    if (!image) return; // Let the textarea handle ordinary text.
    event.preventDefault();
    event.stopPropagation();
    if (busy || recording) return;
    if (draft.blob)
      return notice(
        "Remove the current attachment before pasting another image.",
      );
    attach(image);
  });
  function captureView() {
    tray.append(
      el("h2", "Record screen with microphone"),
      el(
        "p",
        "Share just the reader tab to keep other windows private. You can review the recording before sending.",
      ),
    );
    choice(
      "record",
      "Start recording",
      "Screen and microphone · Up to 30 seconds",
      () => record(true),
    );
  }
  async function annotate() {
    const img = mediaSlot.querySelector("img");
    if (!img?.naturalWidth) return;
    const canvas = el("canvas"),
      scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = img.naturalWidth * scale;
    canvas.height = img.naturalHeight * scale;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#d63620";
    ctx.lineWidth = Math.max(3, canvas.width / 110);
    ctx.lineCap = "round";
    function point(e) {
      const b = canvas.getBoundingClientRect();
      return [
        ((e.clientX - b.left) * canvas.width) / b.width,
        ((e.clientY - b.top) * canvas.height) / b.height,
      ];
    }
    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      ctx.beginPath();
      ctx.moveTo(...point(e));
    };
    canvas.onpointermove = (e) => {
      if (canvas.hasPointerCapture(e.pointerId)) {
        ctx.lineTo(...point(e));
        ctx.stroke();
      }
    };
    go("mark");
    tray.replaceChildren(
      el("h2", "Mark a detail"),
      canvas,
      button(
        "Keep marks",
        () => canvas.toBlob(attach, "image/png"),
        null,
        "primary",
      ),
      button("Discard marks", () => go("thread")),
    );
  }
  async function record(screen) {
    if (recording || busy || draft.blob) return;
    let stream, microphone, stopBar, timer, clock;
    const session = {};
    dialog.querySelectorAll("audio,video").forEach((m) => m.pause());
    recording = session;
    const finish = () => {
      clearTimeout(timer);
      clearInterval(clock);
      stopBar?.remove();
      session.meter?.close().catch(() => {});
      stream?.getTracks().forEach((t) => t.stop());
      microphone?.getTracks().forEach((t) => t.stop());
      if (recording === session) {
        recording = null;
        composer.hidden = false;
        main.inert = false;
        if (session.filming && !dialog.open) dialog.showModal();
        go("thread");
      }
    };
    session.cancel = () => {
      session.discard = true;
      finish();
      notice("");
    };
    composer.hidden = true;
    main.inert = true;
    notice("");
    stopBar = el("div", "", "voice-capture row");
    const pending = el(
      "span",
      screen ? "Choose a screen…" : "Waiting for microphone…",
      "stretch",
    );
    stopBar.append(pending, button("Cancel", session.cancel));
    foot.append(stopBar);
    update();
    const active = () => dialog.open && recording === session;
    let requestingMic = !screen;
    try {
      if (screen) {
        // getDisplayMedia needs the original click. Never request system or tab audio.
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 15, max: 24 } },
          audio: false,
        });
        if (!active()) return finish();
        const video = stream.getVideoTracks()[0];
        if (!video || video.readyState === "ended") return finish();
        video.onended = session.cancel;
        pending.textContent = "Waiting for microphone…";
        requestingMic = true;
      }
      microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active()) return finish();
      const mic = microphone.getAudioTracks()[0];
      if (!mic || mic.readyState === "ended") throw Error("Missing microphone");
      if (screen) {
        if (stream.getVideoTracks()[0].readyState === "ended") return finish();
        stream.addTrack(mic);
      } else stream = microphone;
      requestingMic = false;
      const chunks = [];
      const recorder = new MediaRecorder(stream, {
        audioBitsPerSecond: 48000,
        ...(screen ? { videoBitsPerSecond: 850000 } : {}),
      });
      const stop = () => {
        if (recorder.state !== "inactive") recorder.stop();
      };
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onerror = () => {
        if (session.discard) return;
        session.discard = true;
        finish();
        notice("Recording stopped unexpectedly. Please try again.");
      };
      recorder.onstop = () => {
        if (session.discard) return;
        finish();
        if (!chunks.length) {
          notice("Nothing was recorded. Please try again.");
          return;
        }
        const clip = new Blob(chunks, {
          type: chunks[0]?.type || recorder.mimeType,
        });
        if (!screen) voiceNotes.add(clip);
        attach(clip);
      };
      for (const track of stream.getTracks()) track.onended = stop;
      recorder.start();
      timer = setTimeout(stop, 30000);
      if (!screen) {
        const started = performance.now();
        const elapsed = el("span", "0:00", "record-time");
        const done = button("Stop voice message", stop, "stop", "primary");
        const levels = el("div", "", "levels");
        const bars = Array.from({ length: 34 }, () => el("i"));
        levels.append(...bars);
        stopBar.replaceChildren(
          button("Cancel", session.cancel, "trash"),
          elapsed,
          levels,
          done,
        );
        let analyser, samples;
        try {
          session.meter = new AudioContext();
          analyser = session.meter.createAnalyser();
          analyser.fftSize = 512;
          samples = new Uint8Array(analyser.fftSize);
          session.meter.createMediaStreamSource(microphone).connect(analyser);
        } catch {
          levels.textContent = "Recording";
        }
        clock = setInterval(() => {
          const sec = Math.min(
            30,
            Math.floor((performance.now() - started) / 1000),
          );
          elapsed.textContent = "0:" + String(sec).padStart(2, "0");
          if (!samples) return;
          analyser.getByteTimeDomainData(samples);
          const peak = Math.max(...samples) - 128;
          const bar = levels.firstChild;
          bar.style.height = Math.max(3, Math.min(28, peak * 0.6)) + "px";
          levels.append(bar);
        }, 85);
        done.focus();
        return;
      }
      stopBar.remove();
      session.filming = true;
      stopBar = button("Stop screen recording", stop);
      stopBar.id = "tpr-stop-capture";
      stopBar.setAttribute("aria-description", "Microphone on");
      const label = el("span", "Stop");
      label.append(
        el("span", " recording", "full-label"),
        el("span", "Mic on", "mic-state"),
      );
      stopBar.replaceChildren(label);
      document.body.append(stopBar);
      dialog.close();
    } catch (error) {
      if (session.discard) return;
      finish();
      if (requestingMic) {
        notice(
          error.name === "NotAllowedError"
            ? "Allow microphone access for this site and check your device’s microphone permissions for this browser."
            : "Couldn’t start the microphone. Check your audio input and try again.",
        );
        return;
      }
      notice("Screen recording couldn’t start. You can attach a video with +.");
    }
  }
  const addBtn = button(
    "Add context",
    (event) => {
      go(view === "thread" ? "options" : "thread");
      if (view === "options" && event.detail === 0)
        tray.querySelector("button:enabled")?.focus();
    },
    "plus",
  );
  const micBtn = button(
    "Voice message",
    () => {
      go("thread");
      record(false);
    },
    "mic",
  );
  const sendBtn = button("Send message", send, "up", "primary send");
  row.classList.add("actions");
  row.append(addBtn, input, micBtn, sendBtn);
  input.setAttribute("aria-label", "Message");
  input.rows = 1;
  input.maxLength = 3000;
  input.autocomplete = "off";
  function sizeInput() {
    input.style.height = "0px";
    input.style.height = input.scrollHeight + "px";
  }
  input.oninput = () => {
    saveText();
    sizeInput();
    invalidateDraft();
    if (status.querySelector("button")) notice("");
    update();
  };
  input.onkeydown = (e) => {
    // Let input methods commit the current word without sending the draft.
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.shiftKey)
      return;
    if (
      e.ctrlKey ||
      e.metaKey ||
      (!e.altKey && matchMedia("(hover: hover) and (pointer: fine)").matches)
    ) {
      e.preventDefault();
      if (!e.repeat) send();
    }
  };
  attachments.append(mediaSlot);
  composer.append(attachments, row);
  foot.append(composer);
  dialog.append(head, main, status, foot, tray);
  tray.id = "feedback-options";
  addBtn.setAttribute("aria-controls", tray.id);
  tray.setAttribute("aria-label", "Message options");
  tray.setAttribute("role", "group");
  const measure = () =>
    dialog.style.setProperty("--foot", foot.offsetHeight + "px");
  new ResizeObserver(measure).observe(foot);
  input.onfocus = () => {
    if (view !== "thread") go("thread");
  };
  dialog.addEventListener("pointerdown", (e) => {
    if (
      view !== "thread" &&
      !tray.contains(e.target) &&
      !addBtn.contains(e.target) &&
      !head.contains(e.target)
    ) {
      go("thread");
    }
  });
  dialog.addEventListener("cancel", (e) => {
    if (mediaSlot.querySelector(".audio-confirm:not([hidden])")) {
      e.preventDefault();
      mediaSlot.querySelector(".audio-confirm button").click();
    } else if (recording?.cancel) {
      e.preventDefault();
      recording.cancel();
    } else if (view !== "thread") {
      e.preventDefault();
      go(view === "passage" || view === "diagnostics" ? "options" : "thread");
      if (view === "thread") addBtn.focus();
    }
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return; // A new conversation may already be open.
    if (recording?.filming) return; // Temporarily hidden during screen capture.
    recent="";
    recording?.cancel?.();
    if (!recording) metric("closed");
    firstUnread = null;
    clearHistoryMedia();
    clearAttachment();
    if (!recording) audio = null;
  });
  dialog.addEventListener("click", (e) => {
    // On phones a tap can land on the backdrop while Safari pans to the
    // focused field. Only floating desktop panels have an outside to dismiss.
    if (e.target === dialog && !matchMedia("(max-width: 599px)").matches) {
      const r = dialog.getBoundingClientRect();
      if (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      )
        dialog.close();
    }
  });
  for (const k of ["keydown", "keyup", "keypress"])
    dialog.addEventListener(k, (e) => e.stopPropagation());
  // Focus during the tap, before Safari tries to center the field by
  // scrolling the whole page. Leave text selection and scrolling native.
  const phoneScreen = matchMedia("(max-width: 599px)");
  let tapStart;
  input.addEventListener(
    "touchstart",
    (event) => {
      tapStart =
        event.touches.length === 1 && document.activeElement !== input
          ? event.touches[0]
          : null;
    },
    { passive: true },
  );
  input.addEventListener(
    "touchend",
    (event) => {
      const start = tapStart;
      tapStart = null;
      const end = event.changedTouches[0];
      if (
        !phoneScreen.matches ||
        !start ||
        !end ||
        event.touches.length ||
        document.activeElement === input ||
        input.disabled ||
        Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) >
          10
      )
        return;
      input.focus({ preventScroll: true });
      // An empty field has no caret to position. Suppress a second tap at
      // the old screen coordinates once the keyboard starts moving.
      if (!input.value && document.activeElement === input && event.cancelable)
        event.preventDefault();
    },
    { passive: false },
  );

  let lastHeight, lastTop;
  function resize() {
    const v = window.visualViewport;
    if (!v) return;
    const height = v.height,
      top = Math.max(0, v.offsetTop);
    if (height <= 0 || (height === lastHeight && top === lastTop)) return;
    const followEnd =
      height !== lastHeight &&
      messages.length &&
      main.scrollHeight - main.scrollTop - main.clientHeight < 28;
    lastHeight = height;
    lastTop = top;
    dialog.classList.toggle("compact", height < 460);
    dialog.style.setProperty("--viewport", height + "px");
    dialog.style.setProperty("--visible-top", top + "px");
    if (followEnd) main.scrollTop = main.scrollHeight;
  }
  // Safari can pan before delivering its viewport events. Sample only
  // during keyboard transitions and skip layout when geometry is stable.
  let viewportFrame,
    trackUntil = 0;
  function syncViewport() {
    if (!dialog.open || viewportFrame) return;
    viewportFrame = requestAnimationFrame((now) => {
      viewportFrame = null;
      if (!dialog.open) return;
      resize();
      if (now < trackUntil) syncViewport();
    });
  }
  function trackKeyboard() {
    if (phoneScreen.matches) trackUntil = performance.now() + 600;
    syncViewport();
  }
  window.visualViewport?.addEventListener("resize", syncViewport);
  window.visualViewport?.addEventListener("scroll", syncViewport);
  window.addEventListener("resize", syncViewport);
  input.addEventListener("focus", trackKeyboard);
  input.addEventListener("blur", trackKeyboard);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      mark();
      if (Date.now() - lastRead > 20000) read();
    }
  });
  setInterval(() => {
    if (key && Date.now() - lastRead > (dialog.open ? 18000 : 110000)) read();
  }, 20000);
  window.tprMessages = {
    listen(fn) {
      notify = fn;
      read();
    },
    open(json, clip) {
      if (recording || dialog.open) return;
      loadContext(json);
      if (context.creditReport) {
        const report = "TPR ran out of narration credits and stopped generating audio. Please restore narration.";
        if (!input.value.includes(report)) {
          const draft = input.value ? report + "\n\n" + input.value : report;
          if (draft.length <= 3000) {
            input.value = draft;
            saveText();
          }
        }
      }
      audio = clip ? new Blob([clip], { type: "audio/wav" }) : null;
      dialog.dataset.theme = context.theme;
      if (!dialog.isConnected) document.body.append(dialog);
      view = "thread";
      resize();
      render();
      dialog.showModal();
      measure();
      openedAt = performance.now();
      metric("opened");
      sizeInput();
      if (messages.length) main.scrollTop = main.scrollHeight;
      mark();
      read();
      if (innerWidth >= 1100) input.focus();
    },
  };
})();
