(() => {
  "use strict";
  function observe(cmd, name, attrs = {}) {
    try {
      return window.tprObserve?.(cmd, name, JSON.stringify(attrs));
    } catch {
      return "";
    }
  }
  function operation(name, attrs) {
    const token = observe("begin", name, attrs);
    let closed = false;
    const end = (outcome, code) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      if (token)
        observe(
          "end",
          token,
          code ? { outcome, error_code: code } : { outcome },
        );
    };
    const timer = setTimeout(() => end("timeout"), 60000);
    return end;
  }
  function el(parent, tag, text, cls) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    parent.append(node);
    return node;
  }
  function button(parent, text, run, cls) {
    const b = el(parent, "button", text, cls);
    b.type = "button";
    b.onclick = run;
    return b;
  }
  function toggle(parent, text, checked, onchange) {
    const label = el(parent, "label"),
      box = el(label, "input");
    box.type = "checkbox";
    box.checked = checked;
    label.append(text);
    box.onchange = () => onchange(box.checked);
    return box;
  }
  // Keep the label in layout, including at large font sizes. A second tap
  // restarts the feedback window without moving or replacing the button.
  function copyControl(nav, label, run) {
    const control = button(nav, "", run, "copy-control");
    el(control, "span", label, "copy-label");
    const result = el(control, "span", "", "copy-result");
    result.setAttribute("aria-live", "polite");
    let timer;
    return (success) => {
      clearTimeout(timer);
      control.classList.toggle("copied", success);
      result.textContent = success ? "Copied" : "";
      if (success)
        timer = setTimeout(() => {
          control.classList.remove("copied");
          result.textContent = "";
        }, 1600);
    };
  }
  function actions(nav, status, url, creator = false) {
    let fallback = false;
    const act = async (copy) => {
      if (!creator) observe("clip", "clip.reshare");
      const wasFallback = copy && fallback;
      fallback = false;
      const finish = wasFallback
        ? (outcome) => observe("point", "clip.fallback", { outcome })
        : operation("clip.share", {
            action: copy ? "copy" : "share",
            media_kind: "none",
            entry_point: creator ? "selection" : "direct",
          });
      try {
        if (copy) await navigator.clipboard.writeText(url);
        else await navigator.share({ url });
        finish("success");
        status.textContent = "";
        if (copy) feedback(true);
      } catch (e) {
        if (copy) feedback(false);
        const cancel = !copy && e.name === "AbortError";
        finish(cancel ? "cancel" : "failure");
        fallback = !copy && !cancel;
        status.textContent = cancel
          ? ""
          : copy
            ? "Copy this link manually. " + url
            : creator
              ? "Use Copy link instead."
              : "Use your browser’s Share menu.";
      }
    };
    if (navigator.share) {
      const b = button(nav, "Share clip", () => act(false), "primary");
      glyph(b, "M12 15V2m-5 5 5-5 5 5M6 10H4V21H20V10H18");
    }
    const feedback =
      creator || !navigator.share
        ? copyControl(nav, creator ? "Copy link" : "Share clip", () =>
            act(true),
          )
        : null;
    if (!creator && !navigator.share) {
      nav.lastChild.classList.add("primary");
      nav.lastChild.title = "Copy this clip’s link for sharing";
    }
  }
  // Same seek, replay and word controls as narration, without creating
  // an audio stream or running a timer when the reader is paused.
  function readingClock(label) {
    const duration = JSON.parse(label.dataset.cues).at(-1)[2];
    let position = 0,
      started,
      frame;
    const source = new EventTarget();
    const emit = (name) => source.dispatchEvent(new Event(name));
    const now = () =>
      started == null
        ? position
        : Math.min(duration, position + (performance.now() - started) / 1000);
    function tick() {
      if (started == null) return;
      if (!label.isConnected) {
        source.pause();
        return;
      }
      emit("timeupdate");
      if (now() >= duration) {
        source.pause();
        emit("ended");
      } else frame = requestAnimationFrame(tick);
    }
    return Object.defineProperties(source, {
      dataset: { value: label.dataset },
      reading: { value: true },
      duration: { value: duration },
      playbackRate: { value: 1 },
      currentTime: {
        get: now,
        set: (t) => {
          position = Math.min(duration, Math.max(0, t));
          if (started != null) started = performance.now();
          emit("seeked");
          emit("timeupdate");
        },
      },
      ended: { get: () => now() >= duration },
      paused: { get: () => started == null },
      play: {
        value: () => {
          if (started != null) return;
          if (position >= duration) position = 0;
          started = performance.now();
          emit("play");
          emit("playing");
          tick();
        },
      },
      pause: {
        value: () => {
          if (started == null) return;
          position = now();
          started = null;
          cancelAnimationFrame(frame);
          emit("pause");
        },
      },
    });
  }
  // The portrait uses the recording's own text map and sample clock. The
  // native controls and complete text work before enhancement and without JS.
  function pagesFor(ids, cues) {
    // Keep print-only headings and marks with a spoken neighbour.
    const voiced = new Set(cues.map(([i]) => ids[i]));
    let next = ids.findLast((id) => voiced.has(id));
    const pages = [...ids];
    for (let i = ids.length - 1; i >= 0; i--) {
      if (voiced.has(ids[i])) next = ids[i];
      pages[i] = next;
    }
    return pages;
  }
  function portrait(card, audio, status, onPlayRequest) {
    if (!card) return;
    const heading = card.querySelector("h1,h3");
    const [ref, ...title] = heading.textContent.trim().split(/ {2,}/);
    if (title.length) {
      heading.textContent = title.join(" ");
      const code = el(heading, "span", ref, "reference");
      heading.prepend(code);
    }
    const rule = el(card, "div", null, "leaf-rule");
    rule.setAttribute("aria-hidden", "true");
    rule.innerHTML =
      '<svg viewBox="0 0 16 19" width="17" height="21"><path fill="currentColor" d="M8 19C7 11 0 10 0 4.6C0 .6 4 -.8 7.6 2.2L8 0L8.4 2.2C12 -.8 16 .6 16 4.6C16 10 9 11 8 19Z"/></svg>';
    heading.after(rule);
    if (!audio) return;
    const cues = JSON.parse(audio.dataset.cues);
    if (!cues.length) return;
    const rows = [...card.querySelectorAll("article p")];
    // Let long text scroll without pushing the hosted playback controls
    // below the viewport. Unenhanced HTML keeps the entire transcript.
    let viewport,
      lastPage,
      inspecting = false;
    if (card.closest(".tpr-publication.story")) {
      viewport = el(card, "div", null, "story-text");
      viewport.tabIndex = 0;
      viewport.setAttribute("role", "region");
      viewport.setAttribute("aria-label", "Passage");
      card.prepend(viewport);
      viewport.append(
        heading,
        rule,
        card.querySelector("article"),
        card.querySelector(".signature"),
      );
      for (const event of ["wheel", "touchmove", "keydown"])
        viewport.addEventListener(event, () => {
          inspecting = true;
        });
      for (const event of ["seeking", "seeked", "play"])
        audio.addEventListener(event, () => {
          inspecting = false;
        });
    }
    const words = [];
    for (const [row, start, end, points = []] of cues) {
      const p = rows[row],
        text = p.textContent;
      if (!points.length) continue;
      const content = document.createDocumentFragment();
      let at = 0;
      for (const [time, lo, hi] of points) {
        content.append(text.slice(at, lo));
        const node = el(content, "span", text.slice(lo, hi));
        words.push({ node, time, end });
        at = hi;
      }
      content.append(text.slice(at));
      p.replaceChildren(content);
    }
    const time = (t) =>
      Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
    const duration = cues.at(-1)[2];
    const groupIds = pagesFor(
      rows.map((p) => p.dataset.passage),
      cues,
    );
    const segments = [...new Set(groupIds)];
    const pages = [];
    const paged =
      segments.length > 1 &&
      segments.every((id) =>
        cues.some(([i]) => rows[i].dataset.passage === id),
      );
    if (paged) {
      const article = card.querySelector("article");
      article.classList.add("paged");
      for (const id of segments) {
        const group = el(article, "div");
        group.dataset.passage = id;
        group.append(...rows.filter((_, i) => groupIds[i] === id));
      }
      const selector = el(card, "div", null, "lines");

      segments.forEach((id, i) => {
        const cue = cues.find(([idx]) => rows[idx].dataset.passage === id);
        const jump = button(selector, "", () => {
          audio.currentTime = cue[1];
          paint();
        });
        jump.setAttribute("aria-label", "Show line " + (i + 1));
        jump.disabled = !cue;
        pages.push(jump);
      });
    }
    const groups = paged ? [...card.querySelector("article").children] : [];
    const bar = el(card, "div", null, "playbar");
    const play = button(
      bar,
      "",
      async () => {
        if (!audio.paused) {
          audio.pause();
          return;
        }
        onPlayRequest?.();
        try {
          await audio.play();
        } catch (e) {
          if (e.name !== "AbortError")
            status.textContent =
              "Playback unavailable. You can still read the passage.";
        }
      },
      "play-toggle",
    );
    const clock = el(bar, "span", "0:00", "clock");
    const scrub = el(bar, "input");
    scrub.type = "range";
    scrub.min = 0;
    scrub.max = duration;
    scrub.step = 0.05;
    scrub.value = 0;
    scrub.setAttribute("aria-label", "Seek in passage");
    el(bar, "span", time(duration), "clock");
    scrub.addEventListener("input", () => {
      audio.currentTime = Number(scrub.value);
      paint();
    });
    function state() {
      const label = audio.ended ? "Replay" : audio.paused ? "Play" : "Pause";
      play.setAttribute("aria-label", label);
      play.title = label;
      const path =
        label === "Play"
          ? "M6 3L21 12L6 21Z"
          : label === "Pause"
            ? "M5 4h5v16H5zm9 0h5v16h-5z"
            : "M12 4a8 8 0 1 1-7.96 9H1.5a10.5 10.5 0 1 0 3-8.5L1 1v9h9L6.3 6.3A8 8 0 0 1 12 4";
      play.innerHTML =
        '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="' +
        path +
        '"/></svg>';
    }
    let word,
      current,
      frame,
      failed = false;
    function paint() {
      if (failed) return;
      const t = audio.currentTime;
      const row = cues.find(([, s, e]) => t >= s && t < e)?.[0];
      const next = audio.ended || t === 0 ? undefined : rows[row];
      const changedRow = current !== next;
      if (changedRow) {
        current?.classList.remove("current");
        next?.classList.add("current");
        current = next;
      }
      const visible = rows[cues.findLast(([, s]) => t >= s)?.[0]] ?? rows[0];
      const changedPage = viewport && lastPage !== visible.dataset.passage;
      if (changedPage) {
        viewport.scrollTop = 0;
        lastPage = visible.dataset.passage;
        inspecting = false;
      }
      for (const group of groups) {
        const hide = group.dataset.passage !== visible.dataset.passage;
        if (group.inert !== hide) group.inert = hide;
      }
      pages.forEach((b, i) => {
        const val = String(segments[i] === visible.dataset.passage);
        if (b.getAttribute("aria-pressed") !== val)
          b.setAttribute("aria-pressed", val);
      });
      const active =
        next && words.findLast((w) => w.time <= t && w.end > t)?.node;
      if (
        viewport &&
        !inspecting &&
        (changedPage || (next && (active !== word || changedRow)))
      ) {
        const frame = viewport.getBoundingClientRect();
        const rect = (active || next || visible).getBoundingClientRect();
        if (rect.top < frame.top || rect.bottom > frame.bottom)
          viewport.scrollTop +=
            rect.top -
            frame.top -
            Math.max(0, (frame.height - rect.height) / 2);
      }
      if (active !== word) {
        word?.classList.remove("spoken");
        active?.classList.add("spoken");
        word = active;
      }
      const value = time(t);
      if (clock.textContent !== value) clock.textContent = value;
      scrub.value = t;
      scrub.style.setProperty(
        "--played",
        Math.min(100, (100 * t) / duration) + "%",
      );
      scrub.setAttribute("aria-valuetext", value + " of " + time(duration));
    }
    function animate() {
      if (!card.isConnected) return;
      paint();
      if (!audio.reading && !audio.paused && !audio.ended)
        frame = requestAnimationFrame(animate);
    }
    for (const name of [
      "play",
      "playing",
      "pause",
      "ended",
      "loadedmetadata",
      "error",
    ])
      audio.addEventListener(name, () => {
        state();
        cancelAnimationFrame(frame);
        animate();
      });
    for (const name of ["seeking", "seeked", "timeupdate"])
      audio.addEventListener(name, paint);
    audio.addEventListener("error", () => {
      failed = true;
      for (const group of groups) group.inert = false;
      card.querySelector("article").classList.remove("paged");
      card.querySelector(".lines")?.remove();
      word?.classList.remove("spoken");
      bar.hidden = true;
    });
    function ready() {
      play.disabled = !audio.reading && !audio.getAttribute("src");
      scrub.disabled = play.disabled;
    }
    audio.addEventListener("seeked", state);
    audio.addEventListener("loadstart", ready);
    audio.addEventListener("loadedmetadata", ready);
    state();
    ready();
    paint();
    audio.hidden = true;
    card.classList.add("enhanced");
  }
  function monitor(audio, root) {
    const seen = new Set(),
      spans = [];
    let prev,
      playing = false;
    const report = (name, attrs) => {
      if (!seen.has(name)) {
        seen.add(name);
        observe("clip", name, attrs);
      }
    };
    const reset = () => {
      prev = null;
    };
    function tick() {
      const t = audio.currentTime,
        now = performance.now();
      if (
        !playing ||
        document.hidden ||
        audio.seeking ||
        !Number.isFinite(audio.duration) ||
        audio.duration <= 0
      )
        return reset();
      if (
        prev &&
        t > prev.t &&
        t - prev.t <= ((now - prev.now) / 1000) * audio.playbackRate + 0.12
      ) {
        report("clip.started", {
          entry_point: seen.has("clip.play") ? "play" : "direct",
        });
        let from = prev.t,
          to = t;
        for (let i = spans.length - 1; i >= 0; i--) {
          const [a, b] = spans[i];
          if (b < from || a > to) continue;
          from = Math.min(a, from);
          to = Math.max(b, to);
          spans.splice(i, 1);
        }
        spans.push([from, to]);
        const ratio =
          spans.reduce((s, [a, b]) => s + b - a, 0) / audio.duration;
        if (ratio >= 0.5) report("clip.engaged");
        if (ratio >= 0.9) report("clip.complete");
      }
      prev = { t, now };
    }
    audio.addEventListener("playing", () => {
      playing = true;
      reset();
      tick();
    });
    for (const name of ["waiting", "pause", "ended"])
      audio.addEventListener(name, () => {
        tick();
        playing = false;
        reset();
      });
    for (const name of ["seeking", "seeked", "ratechange"])
      audio.addEventListener(name, () => {
        reset();
        tick();
      });
    document.addEventListener("visibilitychange", () => {
      reset();
      tick();
    });
    audio.addEventListener("timeupdate", tick);
    audio.addEventListener("error", () => {
      observe("clip", "clip.error", { error_code: "other" });
      root.querySelector('[role="status"]').textContent =
        "Audio unavailable. You can still read and share the text.";
    });
    // A media play event can be automatic. Count only the first explicit
    // start request, including a failed one, and never a resume or replay.
    return () => {
      if (!seen.has("clip.started"))
        report("clip.play", { entry_point: "play" });
    };
  }
  function storyPlayer(root, player) {
    const card = root.querySelector(".folio"),
      controls = root.querySelector("nav");
    let timer,
      started = false;
    function overlay(show) {
      clearTimeout(timer);
      root.classList.toggle("show-tools", show);
      if (show && !player.paused)
        timer = setTimeout(() => {
          if (
            !root.matches(":focus-within") ||
            !root.querySelector(":focus-visible")
          )
            overlay(false);
        }, 4200);
    }
    function launch() {
      if (started || document.hidden || document.prerendering) return;
      started = true;
      Promise.resolve(player.play()).catch(() => {
        root.classList.add("tap-to-play");
        overlay(true);
      });
    }
    let down;
    root.addEventListener("pointerdown", (e) => {
      down = e;
    });
    root.addEventListener("click", (e) => {
      if (
        e
          .composedPath()
          .some((n) => n.matches?.("a,button,input,nav,.playbar")) ||
        (down &&
          Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 10)
      )
        return;
      overlay(!root.classList.contains("show-tools"));
    });
    root.addEventListener("focusin", (e) => {
      if (e.target.matches(":focus-visible")) overlay(true);
    });
    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape") overlay(false);
    });
    // A freshly opened clip has focus on the document, outside <main>.
    // Let focused buttons (including Play) handle Space natively.
    const toggle = card.querySelector(".play-toggle");
    if (toggle) {
      toggle.setAttribute("aria-keyshortcuts", "Space");
      document.addEventListener("keydown", (e) => {
        if (
          e.key !== " " || e.defaultPrevented || e.isComposing ||
          e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
          e.target.isContentEditable ||
          e.target.closest?.('button,a,input:not([type="range"]),select,textarea') ||
          toggle.disabled || toggle.closest("[hidden]")
        )
          return;
        e.preventDefault();
        if (!e.repeat) toggle.click();
      });
    }
    player.addEventListener("play", () => {
      root.classList.remove("tap-to-play");
      overlay(false);
    });
    for (const event of ["pause", "error", "ended"])
      player.addEventListener(event, () => overlay(true));
    controls.setAttribute("aria-label", "Clip actions");
    card.classList.add("story-canvas");
    root.classList.add("story-ready");
    document.addEventListener("visibilitychange", launch);
    document.addEventListener("prerenderingchange", launch);
    launch();
  }
  const main = document.querySelector(".tpr-publication main");
  if (main) {
    const clip = main.dataset.kind === "clip",
      nav = main.querySelector("nav"),
      status = main.querySelector('[role="status"]');
    const label = main.querySelector(".reading-mode");
    const player = label ? readingClock(label) : main.querySelector("audio");
    const onPlayRequest = clip ? monitor(player, main) : undefined;
    portrait(main.querySelector(".folio"), player, status, onPlayRequest);
    let landed = false;
    function land() {
      if (landed || document.hidden || document.prerendering) return;
      landed = true;
      observe("ready", "publication");
      if (clip) observe("clip", "clip.landing");
      else observe("point", "share.landing");
    }
    document.addEventListener("visibilitychange", land);
    document.addEventListener("prerenderingchange", land);
    land();
    const url = "https://palireader.org" + location.pathname;
    if (clip) {
      actions(nav, status, url);
      main
        .querySelector("#context")
        .addEventListener("click", () => observe("clip", "clip.continue"));
      storyPlayer(main, player);
    } else {
      const feedback = copyControl(nav, "Copy quote link", async () => {
        try {
          await navigator.clipboard.writeText(url);
          status.textContent = "";
          feedback(true);
        } catch {
          feedback(false);
          status.textContent = url;
        }
      });
    }
    return;
  }
  // Share the same group scheduler and receipt format as reader playback.
  // Never send quote text, never replay an ambiguous admission.
  const inflight = new Map();
  async function waitForGeorge({ plan, groups, jobs }, signal) {
    if (jobs) {
      for (const job of jobs) await waitForGeorge(job, signal);
      return;
    }
    const host = "https://tpr-audio.polyanova.workers.dev";
    for (const group of groups) {
      signal.throwIfAborted();
      const path = host + "/v1/" + plan + "/" + group;
      if (!inflight.has(path)) {
        const job = (async () => {
          let ticket;
          for (let i = 0; i < 90; i++) {
            signal.throwIfAborted();
            const res = await fetch(ticket ? host + "/v2/wait" : path, {
              method: "POST",
              body: ticket,
              signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
              credentials: "omit",
              referrerPolicy: "no-referrer",
            });
            if (res.status === 200 || res.status === 204) {
              await res.body?.cancel();
              return;
            }
            const info = await res.json();
            if (info.reason === "credits") throw Error("credits");
            if (res.status !== 202 || !(info.receipt || ticket))
              throw Error("paused");
            ticket = info.receipt || ticket;
            await new Promise((resolve) => setTimeout(resolve, 1800));
          }
          throw Error("timeout");
        })().finally(() => inflight.delete(path));
        inflight.set(path, job);
      }
      await inflight.get(path);
    }
  }
  function glyph(b, path) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [attr, value] of Object.entries({
      viewBox: "0 0 24 24",
      width: 19,
      height: 19,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    }))
      svg.setAttribute(attr, value);
    const line = document.createElementNS(svg.namespaceURI, "path");
    line.setAttribute("d", path);
    svg.append(line);
    b.prepend(svg);
  }
  // Render locally. Frame time follows the same sample clock as playback.
  function movieFrames(canvas, c) {
    const ctx = canvas.getContext("2d", { alpha: false });
    const colors = matchMedia("(prefers-color-scheme: dark)").matches
      ? [
          "#171311",
          "#302117",
          "#ffcb81",
          "#fff2dd",
          "#e5c9af",
          "#614b35",
          "#53351c",
        ]
      : [
          "#fbf3e6",
          "#ffe8c9",
          "#93401b",
          "#302018",
          "#674330",
          "#cdb497",
          "#ffdea8",
        ];
    const [paper, glow, accent, ink, muted, line, wash] = colors;
    const bg = ctx.createRadialGradient(360, 0, 0, 360, 0, 1040);
    bg.addColorStop(0, glow);
    bg.addColorStop(1, paper);
    const [ref, ...titles] = c.title.trim().split(/ {2,}/);
    const title = titles.length ? titles.join(" ") : ref;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    const lines = (text, font) => {
      ctx.font = font;
      let start = 0,
        end = 0;
      const result = [];
      function push() {
        if (end > start)
          result.push({ text: text.slice(start, end).trimEnd(), start, font });
        start = end;
      }
      for (const { segment, index } of new Intl.Segmenter(undefined, {
        granularity: "word",
      }).segment(text)) {
        if (segment.includes("\n")) {
          push();
          start = end = index + segment.length;
          continue;
        }
        if (
          ctx.measureText(text.slice(start, index + segment.length)).width > 594
        )
          push();
        if (start === index && !segment.trim()) start += segment.length;
        end = index + segment.length;
      }
      push();
      return result;
    };
    function fit(fn, size, height) {
      while (size >= 20) {
        const list = fn(size);
        const h = list.reduce((n, l) => n + l.h, 0);
        if (h <= height) return { list, h };
        size -= 2;
      }
      throw Error("length");
    }
    const heading = fit(
      (size) =>
        lines(title, "italic " + size + "px ClipGentium, serif").map((l) => ({
          ...l,
          h: size * 1.18,
        })),
      54,
      158,
    );
    const pages = new Map();
    const groupIds = pagesFor(
      c.rows.map((r) => r.id),
      c.cues,
    );
    for (const id of new Set(groupIds)) {
      pages.set(
        id,
        fit(
          (size) =>
            c.rows.flatMap((r, row) => {
              if (groupIds[row] !== id) return [];
              const pi = r.lang === "pi",
                s = pi ? size : size * 0.9;
              return lines(
                r.text,
                (pi ? "" : "italic ") +
                  s +
                  "px " +
                  (pi ? "ClipGentium" : "ClipTranslation") +
                  ",serif",
              ).map((l, i) => ({
                ...l,
                row,
                h: s * 1.35 + (i ? 0 : 23),
                gap: i ? 0 : 23,
                pi,
                s,
              }));
            }),
          48,
          680,
        ),
      );
    }
    return (t) => {
      const [active, , , points = []] =
        c.cues.findLast(([, a]) => a <= t) ?? c.cues[0];
      const word = points.findLast(([a]) => a <= t);
      const page = pages.get(c.rows[active].id);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 720, 1280);
      ctx.strokeStyle = line;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(24, 24, 672, 1232, 27);
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.font = "500 26px system-ui";
      if (titles.length) ctx.fillText(ref.toUpperCase(), 360, 104, 560);
      let y = (titles.length ? 217 : 180) - heading.h / 2;
      for (const l of heading.list) {
        ctx.font = l.font;
        ctx.fillText(l.text, 360, y + l.h / 2, 600);
        y += l.h;
      }
      ctx.fillStyle = line;
      ctx.fillRect(86, 327, 230, 2);
      ctx.fillRect(404, 327, 230, 2);
      ctx.save();
      ctx.translate(343, 310);
      ctx.scale(2.1, 2.1);
      ctx.fillStyle = accent;
      ctx.fill(
        new Path2D(
          "M8 19C7 11 0 10 0 4.6C0 .6 4 -.8 7.6 2.2L8 0L8.4 2.2C12 -.8 16 .6 16 4.6C16 10 9 11 8 19Z",
        ),
      );
      ctx.restore();
      y = 692 - page.h / 2;
      for (const l of page.list) {
        ctx.font = l.font;
        const mid = y + (l.h + l.gap) / 2;
        if (
          l.row === active &&
          word &&
          word[1] >= l.start &&
          word[1] < l.start + l.text.length
        ) {
          const left = word[1] - l.start;
          const w = ctx.measureText(l.text).width;
          const x = 360 - w / 2 + ctx.measureText(l.text.slice(0, left)).width;
          const highlight = ctx.measureText(
            l.text.slice(left, word[2] - l.start),
          ).width;
          if (w <= 600) {
            ctx.fillStyle = wash;
            ctx.beginPath();
            ctx.roundRect(
              x - 6,
              mid - l.s * 0.55,
              highlight + 12,
              l.s * 1.18,
              9,
            );
            ctx.fill();
          }
        }
        ctx.fillStyle = l.row === active ? ink : l.pi ? ink : muted;
        ctx.fillText(l.text, 360, mid, 600);
        y += l.h;
      }
      ctx.fillStyle = line;
      ctx.fillRect(86, 1080, 548, 3);
      ctx.fillStyle = accent;
      ctx.fillRect(86, 1080, 548 * Math.min(1, t / c.seconds), 4);
      ctx.font = "italic 36px ClipGentium, serif";
      ctx.fillText("Tipiṭaka Pāḷi Reader", 360, 1150);
      ctx.fillStyle = muted;
      ctx.font = "23px system-ui";
      ctx.fillText("palireader.org", 360, 1200);
    };
  }
  function movieFormat(audio) {
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream)
      return;
    return [
      "video/mp4;codecs=avc1.42E01F" + (audio ? ",mp4a.40.2" : ""),
      "video/mp4",
      "video/webm;codecs=vp9" + (audio ? ",opus" : ""),
      "video/webm",
    ].find((type) => MediaRecorder.isTypeSupported(type));
  }
  async function movie(c, audio, format, signal, progress) {
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 1280;
    const sound = audio.reading ? null : new AudioContext();
    let stream, recorder;
    try {
      await sound?.resume();
      const decoded = sound
        ? await sound.decodeAudioData(
            await (await fetch(audio.src, { signal })).arrayBuffer(),
          )
        : null;
      await document.fonts.ready;
      signal.throwIfAborted();
      const frame = movieFrames(canvas, c);
      frame(0);
      stream = canvas.captureStream(24);
      let src;
      if (sound) {
        src = sound.createBufferSource();
        src.buffer = decoded;
        const dest = sound.createMediaStreamDestination();
        src.connect(dest);
        stream.addTrack(dest.stream.getAudioTracks()[0]);
      }
      recorder = new MediaRecorder(stream, {
        mimeType: format,
        videoBitsPerSecond: 2200000,
        audioBitsPerSecond: 128000,
      });
      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      const clock = () =>
        sound ? sound.currentTime : performance.now() / 1000;
      await new Promise((resolve, reject) => {
        let tick, start;
        const stop = (error) => {
          clearInterval(tick);
          signal.removeEventListener("abort", cancel);
          document.removeEventListener("visibilitychange", hidden);
          if (error) reject(error);
          if (recorder.state !== "inactive") recorder.stop();
        };
        const cancel = () => stop(signal.reason);
        const hidden = () => {
          if (document.hidden) stop(Error("hidden"));
        };
        signal.addEventListener("abort", cancel, { once: true });
        document.addEventListener("visibilitychange", hidden);
        recorder.onstop = () => {
          stop();
          resolve();
        };
        recorder.onerror = () => stop(Error("encode"));
        recorder.start(1000);
        start = clock();
        src?.start();
        tick = setInterval(() => {
          const t = clock() - start;
          try {
            frame(t);
            progress(Math.min(100, Math.round((100 * t) / c.seconds)));
            if (t >= (decoded?.duration ?? c.seconds) + 0.12) stop();
          } catch (e) {
            stop(e);
          }
        }, 1000 / 24);
      });
      signal.throwIfAborted();
      if (!chunks.length) throw Error("empty");
      const mp4 = format.startsWith("video/mp4");
      return new File(
        chunks,
        [c.request.work.replaceAll("/", "-"), c.rows[0].id].join("-") +
          (mp4 ? ".mp4" : ".webm"),
        { type: mp4 ? "video/mp4" : "video/webm" },
      );
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      await sound?.close();
    }
  }
  function videoButtons(panel, c, audio, signal) {
    const section = el(panel, "div", null, "export-section");
    const row = el(section, "div", null, "video-actions");
    const download = button(row, "Download video", () => run(false));
    glyph(download, "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4");
    const share = button(row, "Share video", () => run(true));
    glyph(share, "M12 15V2m-5 5 5-5 5 5M6 10H4V21H20V10H18");
    const msg = el(section, "small", null, "render-message");
    msg.setAttribute("role", "status");
    const format = movieFormat(!audio.reading);
    let file, render, locked;
    const cancel = button(
      section,
      "Cancel export",
      () => render?.abort(),
      "quiet",
    );
    function update(disabled) {
      locked = disabled;
      download.disabled = share.disabled = locked || !!render || !format;
      cancel.hidden = !render;
    }
    if (!format)
      msg.textContent =
        "This browser can’t save video. You can still share a link.";
    async function run(send) {
      if (render || locked || !format) return;
      if (send && (!navigator.share || !navigator.canShare)) {
        msg.textContent = "Download the video to share it from this browser.";
        return;
      }
      if (!file) {
        audio.pause();
        render = new AbortController();
        update(locked);
        const stop = () => render?.abort();
        signal.addEventListener("abort", stop, { once: true });
        msg.textContent = "Preparing video…";
        try {
          file = await movie(c, audio, format, render.signal, (n) => {
            const label = "Making video · " + n + "%";
            if (msg.textContent !== label) msg.textContent = label;
          });
        } catch (e) {
          msg.textContent =
            e.name === "AbortError"
              ? ""
              : e.message === "length"
                ? "Choose a shorter passage so the text fits."
                : e.message === "hidden"
                  ? "Keep the editor open while making the video."
                  : "Video unavailable. Try again or share a link.";
          return;
        } finally {
          signal.removeEventListener("abort", stop);
          render = null;
          update(locked);
        }
        if (signal.aborted || locked) return;
        if (send && navigator.canShare({ files: [file] })) {
          msg.textContent = "Video ready. Tap Share video to send it.";
          share.focus();
          return;
        }
      }
      if (send) {
        if (!navigator.canShare({ files: [file] })) {
          msg.textContent = "Download the video to share this format.";
          return;
        }
        const finish = operation("clip.share", {
          action: "share",
          media_kind: "video",
          entry_point: "selection",
        });
        try {
          await navigator.share({ files: [file] });
          msg.textContent = "";
          finish("success");
        } catch (e) {
          finish(e.name === "AbortError" ? "cancel" : "failure");
          msg.textContent =
            e.name === "AbortError"
              ? ""
              : "Couldn’t share. Try downloading the video.";
        }
      } else {
        const a = el(section, "a");
        a.href = URL.createObjectURL(file);
        a.download = file.name;
        a.hidden = true;
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        msg.textContent = "Video ready.";
      }
    }
    return { update };
  }
  // Match lib/reader/pali_quotes.dart. Only compare this rendering of the
  // source against the selection. Keep unmodified rows for audio and links.
  function printedRow({ lang, text }) {
    if (lang !== "pi") return text;
    return text
      .replaceAll("‘‘ ", "“")
      .replaceAll(" ’’", "”")
      .replaceAll("‘ ", "‘")
      .replaceAll(" ’", "’")
      .replaceAll("’ ", "’");
  }

  // Public responses never supply display text or telemetry values.
  function publicationFailure(status) {
    switch (status) {
      case 403:
      case 410:
        return ["denied", "This clip is unavailable for publication.", true];
      case 409:
        return [
          "invalid",
          "This preview is out of date. Reopen Clip to review the current passage.",
          true,
        ];
      case 413:
      case 422:
        return [
          "invalid",
          "Choose a shorter passage or share the exact quote.",
          true,
        ];
      case 429:
        return ["capacity", "Too many requests. Wait a moment and try again."];
      case 404:
        return ["missing", "Couldn’t find the link. Retry to check it again."];
      case 503:
        return [
          "unavailable",
          "Publishing is temporarily unavailable. Retry to check the same link.",
        ];
      default:
        return [
          status ? "other" : "network",
          "Couldn’t confirm publication. Retry to check the same link.",
        ];
    }
  }
  const published = new Map();
  window.tprPublishedQuote = (href) => published.get(href) || href;
  const post = (path, body, key) =>
    fetch("/api/v1/" + path, {
      method: "POST",
      signal: AbortSignal.timeout(45000),
      headers: {
        "Content-Type": "application/json",
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: JSON.stringify(body),
    });
  window.tprOpenClip = async function (
    href,
    text,
    entry,
    citation = text,
    saved = null,
  ) {
    if (document.querySelector(".tpr-composer")) return;
    const url = new URL(href),
      parts = url.pathname.split("/").slice(2).map(decodeURIComponent),
      work = parts
        .splice(0, ["chanting", "vol"].includes(parts[0]) ? 2 : 1)
        .join("/"),
      q = url.searchParams;
    let languages = saved?.languages ?? [
      ...new Set(
        q
          .get("sel")
          ?.split(",")
          .map((s) => s.split(":")[1]) ??
          (parts.length
            ? parts
            : ["pi", q.get("primary") || "en", q.get("secondary")].filter(
                Boolean,
              )),
      ),
    ];
    const ids = saved?.ids ?? [
      ...new Set(
        q
          .get("sel")
          ?.split(",")
          .map((s) => s.split(":")[0]) || [q.get("from") || url.hash.slice(1)],
      ),
    ];
    const origin = document.activeElement;
    const dlg = el(document.body, "dialog", null, "tpr-composer");
    dlg.setAttribute("aria-label", "Create a clip");
    const close = button(dlg, "", () => dlg.close(), "dismiss");
    close.setAttribute("aria-label", "Close");
    glyph(close, "M6 6L18 18M18 6L6 18");
    el(dlg, "h2", "Create a clip");
    const body = el(dlg, "section", null, "choices"),
      status = el(dlg, "p", "Preparing your clip…");
    status.setAttribute("role", "status");
    const nav = el(dlg, "nav");
    button(
      nav,
      navigator.share ? "Share exact quote" : "Copy exact quote",
      async () => {
        const done = operation("selection.action", {
          action: navigator.share ? "share" : "copy",
        });
        try {
          const exactURL = window.tprPublishedQuote(href);
          if (navigator.share)
            await navigator.share({ text: citation, url: exactURL });
          else {
            await navigator.clipboard.writeText(citation + "\n" + exactURL);
            status.textContent = "Quote copied.";
          }
          done("success");
        } catch (e) {
          done(e.name === "AbortError" ? "cancel" : "failure");
          if (e.name !== "AbortError")
            status.textContent = "Use the reader’s Copy option.";
        }
      },
    );
    let life,
      blob,
      audio,
      serial = 0;
    function cleanup() {
      life?.abort();
      serial++;
      audio?.pause();
      if (blob) URL.revokeObjectURL(blob);
      blob = audio = null;
    }
    const closed = new Promise(
      (resolve) =>
        (dlg.onclose = () => {
          cleanup();
          dlg.remove();
          origin?.focus({ preventScroll: true });
          resolve();
        }),
    );
    dlg.querySelector("h2").tabIndex = -1;
    dlg.querySelector("h2").autofocus = true;
    dlg.showModal();
    observe("point", "clip.editor", { entry_point: entry });
    try {
      async function load(list, requested = languages) {
        const res = await post("share-preview", {
          work,
          ids: list.slice(0, 32),
          languages: requested,
        });
        if (!res.ok) throw Error();
        return (await res.json()).choices;
      }
      let choices = await load(ids);
      if (!dlg.open) return closed;
      const keys = (c) => [...new Set(c.rows.map((r) => r.id))];
      const match = (c, list) => keys(c).join() === list.join();
      const selected =
        choices.find(
          (c) =>
            match(c, ids) &&
            c.seconds &&
            [...new Set(c.rows.map((r) => r.lang))].join() === languages.join(),
        ) ||
        choices.find((c) => match(c, ids) && c.seconds) ||
        choices.find((c) => match(c, ids)) ||
        choices
          .filter(
            (c) =>
              keys(c)[0] === ids[0] && keys(c).every((id, i) => ids[i] === id),
          )
          .sort((a, b) => keys(b).length - keys(a).length)[0] ||
        choices.find((c) => keys(c)[0] === ids[0]);
      if (!selected) throw Error();
      const tokens = new Map();
      function draw(c, focus = false) {
        cleanup();
        life = new AbortController();
        body.replaceChildren();
        status.textContent = "";
        const lines = keys(c),
          clip = c.request.kind === "clip";
        dlg.classList.add("has-card");
        const card = el(body, "section", null, "folio");
        const h = el(card, "h3", c.title);
        h.tabIndex = -1;

        const panel = el(body, "div", null, "settings");
        const needsDecision =
          c.request.reading && !c.request.spoken.length && !c.silentAccepted;
        const range = el(panel, "div", null, "clip-range");
        const rangeHead = el(range, "div", null, "range-head");
        el(rangeHead, "strong", "Passage");
        el(
          rangeHead,
          "span",
          lines.length +
            (lines.length === 1 ? " line" : " lines") +
            (clip ? " · " + Math.floor(c.seconds) + " sec" : ""),
        );
        const adjust = el(range, "div", null, "ends");
        const start = el(adjust, "div"),
          endLine = el(adjust, "div");
        const field = el(panel, "div", null, "sound");
        el(field, "strong", "Narration");
        const options = choices
          .filter((x) => match(x, lines))
          .filter(
            (o, i, all) => o.seconds || i === all.findIndex((x) => !x.seconds),
          );
        if (options.length > 1 && !c.pending) {
          const select = el(field, "select");
          select.setAttribute("aria-label", "Spoken languages");
          options.forEach((o, i) => {
            const opt = el(
              select,
              "option",
              o.request.spoken.length
                ? o.spokenLabel
                : o.seconds
                  ? "Silent"
                  : "Text only",
            );
            opt.value = i;
            opt.selected =
              o === c || (c.silentAccepted && o.revision === c.revision);
          });
          select.onchange = () => {
            const option = options[select.value];
            draw(
              option.request.reading && !option.request.spoken.length
                ? { ...option, silentAccepted: true }
                : option,
              true,
            );
          };
        } else
          el(
            field,
            "span",
            c.request.spoken.length
              ? c.spokenLabel
              : c.pending
                ? "Preparing audio…"
                : needsDecision
                  ? "Not ready"
                  : "Silent",
            "sound-state",
          );
        const transcript = el(card, "article");
        c.rows.forEach((r, i) => {
          const p = el(
            transcript,
            "p",
            r.text,
            r.id === c.rows[i - 1]?.id ? "paired" : "",
          );
          p.dataset.passage = r.id;
          p.dataset.row = i;
          p.lang = r.lang;
          p.dir = "auto";
        });
        el(card, "div", "Tipiṭaka Pāḷi Reader", "signature");
        const related = choices.filter(
          (o) =>
            o.request.kind === c.request.kind &&
            o.request.spoken.join() === c.request.spoken.join() &&
            o.rows
              .filter((r) => lines.includes(r.id))
              .every((r) =>
                c.rows.some(
                  (s) =>
                    s.id === r.id &&
                    s.lang === r.lang &&
                    s.revision === r.revision &&
                    s.text === r.text,
                ),
              ),
        );
        for (const [label, condition] of [
          [
            "Add previous line",
            (x) =>
              x.length === lines.length + 1 &&
              x.slice(1).join() === lines.join(),
          ],
          [
            "Add next line",
            (x) =>
              x.length === lines.length + 1 &&
              x.slice(0, -1).join() === lines.join(),
          ],
          ["Remove first line", (x) => x.join() === lines.slice(1).join()],
          ["Remove last line", (x) => x.join() === lines.slice(0, -1).join()],
        ]) {
          const target = related.find((o) => condition(keys(o)));
          const first =
            label === "Add previous line" || label === "Remove first line";
          const add = label.startsWith("Add");
          const edge = first ? start : endLine;
          const step = button(edge, "", null);
          step.title = label;
          step.setAttribute("aria-label", label);
          step.disabled = true;
          glyph(step, add ? "M5 12H19M12 5V19" : "M5 12H19");
          if (!add) edge.prepend(step);
          const enable = (fn) => {
            step.disabled = false;
            step.onclick = fn;
          };
          if (target) enable(() => draw(target, true));
          else if (c.request.reading) {
            const list =
              label === "Add previous line"
                ? c.previous && [c.previous, ...lines]
                : label === "Add next line"
                  ? c.next && [...lines, c.next]
                  : label === "Remove first line"
                    ? lines.slice(1)
                    : lines.slice(0, -1);
            if (list?.length)
              enable(async () => {
                const attempt = serial;
                adjusting = true;
                audio?.pause();
                const controls = body.querySelectorAll(
                  "button:not(:disabled), select:not(:disabled),input:not(:disabled)",
                );
                controls.forEach((b) => (b.disabled = true));
                status.textContent = "Updating clip…";
                try {
                  const batch = await load(list);
                  if (attempt !== serial) return;
                  const found =
                    batch.find(
                      (o) =>
                        o.request.reading &&
                        match(o, list) &&
                        !!o.request.spoken.length === !c.silentAccepted,
                    ) || batch.find((o) => o.request.reading && match(o, list));
                  if (!found) throw Error();
                  choices = batch;
                  draw(found, true);
                } catch {
                  if (attempt !== serial) return;
                  adjusting = false;
                  controls.forEach((b) => (b.disabled = false));
                  update();
                  status.textContent =
                    "Couldn’t adjust this passage. Try a shorter selection.";
                }
              });
          }
        }
        start.firstChild.after(el(start, "span", "Start"));
        endLine.firstChild.after(el(endLine, "span", "End"));
        const message = el(panel, "small", "", "audio-progress");
        message.setAttribute("role", "status");
        if (needsDecision) {
          button(
            field,
            "Use silent clip",
            () => draw({ ...c, pending: null, silentAccepted: true }, true),
            "quiet",
          );
          const otherLanguage = !c.rows.some((r) =>
            ["pi", "en"].includes(r.lang),
          );
          if (!c.pending) {
            message.textContent = otherLanguage
              ? "George can narrate Pāḷi or English. Keep your translation alongside the Pāḷi."
              : c.noSpeech
                ? "This selection has no spoken words. Add a line to include narration."
                : c.mismatch
                  ? "The recording doesn’t match this wording. Adjust the passage to include narration."
                  : "Narration couldn’t be loaded. Try again or adjust the passage.";
            if (otherLanguage || (!c.noSpeech && !c.tooLong)) {
              const retry = button(
                field,
                otherLanguage ? "Add Pāḷi" : "Retry audio",
                async () => {
                  const attempt = serial;
                  const requested = otherLanguage
                    ? ["pi", ...languages.filter((l) => l !== "pi")]
                    : languages;
                  retry.disabled = true;
                  try {
                    const batch = await load(lines, requested);
                    if (attempt !== serial || !dlg.open) return;
                    const choice =
                      batch.find(
                        (o) => match(o, lines) && o.request.spoken.length,
                      ) ||
                      batch.find((o) => match(o, lines) && o.request.reading);
                    if (!choice) throw Error();
                    choices = batch;
                    languages = requested;
                    draw(choice, true);
                  } catch {
                    retry.disabled = false;
                    message.textContent =
                      "Couldn’t load narration. Try again or shorten the selection.";
                  }
                },
                "quiet",
              );
            }
          }
        }
        if (needsDecision && c.tooLong)
          message.textContent =
            "This recording is too large to assemble in one clip. Remove a line and try again.";
        if (c.pending) {
          const pendingSerial = serial,
            signal = life.signal;

          message.textContent =
            "George is preparing this passage. You can close this window and come back.";
          (async () => {
            try {
              await waitForGeorge(c.pending, signal);
              for (const delay of [500, 1500, 3000, 6000, 10000, 15000]) {
                await new Promise((r) => setTimeout(r, delay));
                if (pendingSerial !== serial || !dlg.open) return;
                const batch = await load(lines);
                if (pendingSerial !== serial || !dlg.open) return;
                if (adjusting) continue;
                const found = batch.find(
                  (o) => match(o, lines) && o.request.spoken.length,
                );
                if (found) {
                  choices = batch;
                  draw(found, false);
                  return;
                }
                if (batch.some((o) => o.tooLong)) throw Error("length");
              }
              throw Error("publishing");
            } catch (e) {
              if (serial !== pendingSerial || !dlg.open) return;
              message.textContent =
                e.message === "credits"
                  ? "Narration paused. George is out of generation credits."
                  : e.message === "length"
                    ? "This recording is too large to assemble in one clip. Remove a line and try again."
                    : "Audio isn’t ready yet. Try again later or use a silent clip.";
              field.querySelector(".sound-state")?.remove();
              card.querySelector(".reading-mode").textContent =
                "Silent preview";
            }
          })();
        }
        let adjusting = false,
          playable = !clip,
          confirmed = false,
          publishing = false,
          blocked = false,
          retryLater = false;
        const update = () => {
          const locked =
            publishing ||
            blocked ||
            adjusting ||
            !confirmed ||
            !playable ||
            !!needsDecision;
          make.disabled = locked || retryLater;
          exportsUI?.update(locked);
        };
        if (c.request.reading && !c.request.spoken.length) {
          const label = el(
            card,
            "small",
            c.pending
              ? "Preparing narration…"
              : needsDecision
                ? "Text preview"
                : c.spokenLabel,
            "reading-mode",
          );
          label.dataset.cues = JSON.stringify(c.cues);
          audio = readingClock(label);
          playable = true;
        } else if (clip) {
          const attempt = serial;
          audio = el(card, "audio");
          audio.dataset.cues = JSON.stringify(c.cues ?? []);
          audio.controls = true;
          audio.setAttribute("aria-label", "Private audio preview");
          audio.preload = "metadata";
          audio.onloadedmetadata = () => {
            if (serial !== attempt) return;
            if (
              !Number.isFinite(audio.duration) ||
              Math.abs(audio.duration - c.seconds) > 0.25
            )
              return audio.onerror();
            playable = true;
            update();
          };
          audio.onerror = () => {
            if (serial !== attempt) return;
            playable = false;
            update();
            if (!publishing)
              status.textContent =
                "Preview unavailable. Choose Text only or share the exact quote.";
          };
          (c.wav
            ? Promise.resolve(
                new Response(
                  Uint8Array.from(atob(c.wav), (s) => s.charCodeAt(0)),
                  { headers: { "content-type": "audio/wav" } },
                ),
              )
            : post("share-preview", { work, listen: c.revision })
          )
            .then(async (response) => {
              if (!response.ok) throw Error();
              const data = await response.blob();
              if (serial !== attempt) return;
              blob = URL.createObjectURL(data);
              audio.src = blob;
            })
            .catch(() => {
              if (serial === attempt) audio.onerror();
            });
        } else el(panel, "small", "This link will contain text only.");
        portrait(card, audio, status);
        if (focus) {
          h.focus({ preventScroll: true });
          dlg.scrollTop = 0;
        }
        // Compare what the reader selected to the whole preview, including
        // off-screen pages. Keep this comparison local to the private editor.
        const plain = (value) =>
          value
            .trim()
            .replace(/(?:\r?\n)+/g, "\n")
            .normalize();
        const selectedText = plain(text);
        const previewText = plain(c.rows.map((r) => r.text).join("\n"));
        const different =
          !match(c, ids) ||
          (previewText !== selectedText &&
            plain(c.rows.map(printedRow).join("\n")) !== selectedText);
        const controls = el(panel, "nav", null, "link-actions");
        const make = button(
          controls,
          "Create public link",
          async () => {
            publishing = true;
            update();
            audio?.pause();
            const end = operation("clip.publish", {});
            const suspended = body.querySelectorAll(
              ":is(select,button,input):not(.folio *):not(:disabled)",
            );
            suspended.forEach((b) => (b.disabled = true));
            status.textContent = "Preparing your link…";
            if (!tokens.has(c)) tokens.set(c, crypto.randomUUID());
            const key = tokens.get(c);
            try {
              let result = await post(
                "shares",
                { ...c.request, template: c.revision },
                key,
              );
              const until = Date.now() + 45000;
              while (result.status === 202 && Date.now() < until) {
                const { handle } = await result.json();
                await new Promise((resolve) => setTimeout(resolve, 2000));
                if (!dlg.open) {
                  end("cancel");
                  return;
                }
                result = await fetch("/api/v1/share-jobs/" + handle, {
                  headers: { Authorization: "Bearer " + key },
                  signal: AbortSignal.timeout(8000),
                });
              }
              if (result.status === 202)
                throw new DOMException("Timeout", "TimeoutError");
              if (!result.ok) throw result;
              const { url, quote } = await result.json();
              end("success");
              if (!different && quote && (q.has("sel") || q.has("mark"))) {
                if (published.size >= 32)
                  published.delete(published.keys().next().value);
                published.set(href, "https://palireader.org/q/" + quote);
              }
              if (!dlg.open) return;
              controls.replaceChildren();
              panel.replaceChildren(
                controls,
                ...panel.querySelectorAll(".export-section"),
              );
              status.textContent = "Public link ready.";
              actions(controls, status, url, true);
              exportsUI?.update(false);
              if (!clip && navigator.share)
                controls.querySelector("button").textContent = "Share quote";
              controls.querySelector("button").focus();
            } catch (e) {
              const [code, message, stop] = publicationFailure(
                e instanceof Response ? e.status : 0,
              );
              if (e.name === "TimeoutError") end("timeout");
              else end("failure", code);
              suspended.forEach((b) => (b.disabled = false));
              publishing = false;
              blocked = !!stop;
              const delay =
                e instanceof Response && Number(e.headers.get("Retry-After"));
              if (!blocked && delay > 0 && Number.isFinite(delay) && dlg.open) {
                retryLater = true;
                const timer = setTimeout(() => {
                  retryLater = false;
                  update();
                  if (status.textContent === message)
                    status.textContent = "You can retry now.";
                }, delay * 1000);
                life.signal.addEventListener(
                  "abort",
                  () => clearTimeout(timer),
                  { once: true },
                );
              }
              update();
              status.textContent = message;
            }
          },
          "primary",
        );
        glyph(
          make,
          "M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l1-1",
        );
        el(
          panel,
          "small",
          "Private until you create a public link.",
          "privacy",
        );
        const exportsUI = clip
          ? videoButtons(panel, c, audio, life.signal)
          : null;
        const extras = el(panel, "div", null, "clip-extras");
        nav.querySelector("button").disabled = false;
        extras.append(nav);
        el(extras, "small", c.disclosure);
        confirmed = !different;
        update();
        if (different) {
          const omitted = ids.some((id) => !lines.includes(id));
          const expanded =
            !omitted &&
            selectedText &&
            previewText !== selectedText &&
            previewText.includes(selectedText);
          const shortened =
            lines.every((id) => ids.includes(id)) &&
            (omitted ||
              (previewText !== selectedText &&
                selectedText.includes(previewText)));
          if (omitted) {
            const included = ids.filter((id) => lines.includes(id)).length;
            panel.prepend(
              el(
                panel,
                "small",
                included
                  ? "This clip includes " +
                      included +
                      " of your " +
                      ids.length +
                      " selected lines."
                  : "This clip no longer includes your original selection.",
              ),
            );
          }
          const comparison = el(panel, "details", null, "clip-compare");
          el(comparison, "summary", "Compare with my selection");
          for (const [title, value] of [
            ["My selection", selectedText],
            ["In the clip", previewText],
          ]) {
            el(comparison, "strong", title);
            const passage = el(comparison, "p", value);
            passage.dir = "auto";
          }
          panel.insertBefore(comparison, controls);
          const confirmation = toggle(
            panel,
            expanded
              ? "Include the extra text in this clip"
              : shortened
                ? "Use only the part shown in this clip"
                : "Use the passage shown in the preview",
            false,
            (on) => {
              confirmed = on;
              update();
            },
          );
          panel.insertBefore(confirmation.parentElement, controls);
        }
      }
      draw(selected);
    } catch {
      status.textContent =
        "Couldn’t load this passage. Try selecting a shorter passage or share the exact quote.";
    }
    return closed;
  };
})();
