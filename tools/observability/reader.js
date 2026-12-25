// Inlined only in explicitly enabled web builds. All calls are manual.
(() => {
  const build = "__TPR_READER_BUILD__";
  // System speech exposes utterance lifecycle events, but no reliable media
  // position. Account for visible speech separately from George continuity.
  let device, deviceTimer, deviceWork, opened;
  function playbackTitlesEnabled() {
    try {
      return !playbackBlocked && localStorage.getItem(playbackKey) !== "false";
    } catch { return false; }
  }
  function deviceWindow(reason) {
    clearTimeout(deviceTimer);
    if (!device) return;
    const ms = Math.min(60000, Math.floor(performance.now() - device.start));
    const work = device.document;
    device = undefined;
    if (enabled && ms > 0) point("narration.window", {
      document:work, delivered_voice:"device", advanced_ms:ms,
      intended_ms:ms, stalled_ms:0, window_end:reason
    });
  }
  function startDevice(work) {
    if (!enabled || document.hidden || !work || !playbackTitlesEnabled()) return;
    device = {start:performance.now(), document:work};
    deviceTimer = setTimeout(() => {
      deviceWindow("interval");
      startDevice(work);
    }, 60000);
  }
  let playback,
    captureTimer,
    captureUntil = 0,
    capturing = false;
  function currentPlaybackSession(w) {
    const now = Date.now();
    return enabled && session === w.session && now - last < 1800000 &&
      now - issued < 14400000;
  }
  function linkedPlaybackPoint(w, name, attrs) {
    emit({ trace: w.token, span: id().slice(0, 16), name,
      attrs: { ...attrs, parent_span_id: w.parent } }, "point");
  }
  function windowSummary(reason) {
    const w = playback;
    if (!w?.total) return;
    // No clip ID or position leaves the browser. Keep windows linked to the
    // play gesture only while the consent session that began it is current.
    const attrs = {
      ...(w.document ? {document:w.document} : {}),
      intended_ms: w.total,
      stalled_ms: w.stalls,
      advanced_ms: w.advanced,
      interruption_count: w.count,
      window_end: reason,
      ...(w.language ? { language_mode: w.language } : {}),
    };
    if (currentPlaybackSession(w))
      linkedPlaybackPoint(w, "narration.window", attrs);
    else point("narration.window", attrs);
    w.total = w.stalls = w.advanced = w.count = 0;
  }
  // Record only observed hidden intervals, never infer audible time from them.
  // Drop incomplete intervals on consent reset, expiry or a killed tab.
  function endHidden() {
    const w = playback;
    if (w?.hiddenAt == null) return;
    const duration = Math.round(performance.now() - w.hiddenAt);
    w.hiddenAt = null;
    if (duration > 0 && duration < 1800000 && currentPlaybackSession(w))
      linkedPlaybackPoint(w, "narration.hidden", { duration_ms: duration });
  }
  function closeWindow(reason = "stop") {
    endHidden();
    windowSummary(reason);
    playback = null;
  }
  function suspend(reason) {
    if (!playback) return;
    if (reason === "interrupted" && playback.total && !playback.stalling) playback.count++;
    windowSummary(reason);
    playback.at = null;
    playback.stalling = false;
    playback.pending = 0;
  }
  function progress(token, { position, clip, rate, document: work }) {
    if (!token || !(rate > 0) || !Number.isFinite(position)) return;
    if (playback?.token !== token) {
      const op = active.get(token);
      if (op?.name !== "narration.start") return;
      closeWindow("change");
      playback = { token, session, parent: op.span, language: op.attrs.language_mode,
        total: 0, stalls: 0, count: 0, advanced: 0, pending: 0, at: null };
    }
    const w = playback;
    if (w.document !== work) {
      suspend("change");
      w.document = work;
    }
    if (document.hidden) {
      w.hiddenAt ??= performance.now();
      return;
    }
    endHidden();
    if (w.interrupted || w.frozen) return;
    const now = Math.round(performance.now());
    const elapsed = w.at == null ? 0 : Math.max(0, now - w.at);
    const same = clip === w.clip;
    const advance = Math.round((position - (same ? w.position : 0)) / rate);
    if (elapsed > 60000) suspend("gap");
    else if (elapsed && same && (advance < 0 || advance > elapsed + 500)) suspend("seek");
    else if (elapsed) {
      const moved = Math.min(elapsed, Math.max(0, advance));
      const deficit = elapsed - moved;
      // Accumulate consecutive slow ticks. Ordinary scheduling jitter must
      // not accumulate over an entire session. George reports each clip's
      // final position so a wait between clips is also measurable.
      const slow = deficit > 500 || moved * 2 <= elapsed;
      const stalled = slow && (w.stalling || w.pending + deficit > 500);
      if (stalled && !w.stalling && w.pending) {
        w.stalls += w.pending;
        w.count++;
      }
      if (w.total + elapsed > 60000) {
        // Carry unresolved time across the boundary exactly once.
        const carry = slow && !stalled ? w.pending : 0;
        w.total -= carry;
        windowSummary("interval");
        w.total = carry;
      }
      w.total += elapsed;
      w.advanced += moved;
      if (stalled && !w.stalling && !w.pending) w.count++;
      if (stalled) w.stalls += deficit;
      w.pending = slow && !stalled ? w.pending + deficit : 0;
      w.stalling = stalled;
      if (w.total === 60000 && !w.pending) windowSummary("interval");
    }
    Object.assign(w, { at: now, clip, position });
  }
  addEventListener("visibilitychange", () => {
    if (document.hidden) {
      reading();
      deviceWindow("hidden");
      if (playback) playback.hiddenAt ??= performance.now();
      suspend("hidden");
      startAssociation();
      void flush(true);
    } else { recheck(); if (!document.head?.hasAttribute("data-preview")) reportLanding(); endHidden(); if (!device) startDevice(deviceWork); }
  });
  document.addEventListener?.("freeze", () => {
    reading();
    deviceWindow("freeze");
    suspend("freeze");
    if (playback) playback.frozen = true;
    void flush(true);
  });
  document.addEventListener?.("resume", () => {
    recheck();
    if (playback) playback.frozen = false;
    if (!device) startDevice(deviceWork);
  });
  const defaultDiagnostics = "__TPR_DIAGNOSTICS_DEFAULT__" === "on";
  // A two-digit rollout bucket, never sent or used as an identity.
  function rolloutDefault() {
    if (!defaultDiagnostics) return false;
    const percent = Number("__TPR_ROLLOUT_PERCENT__");
    if (!Number.isFinite(percent) || percent >= 100) return true;
    if (percent <= 0) return false;
    try {
      const k = "tpr.experience.rollout.v1";
      let bucket = localStorage.getItem(k);
      if (bucket === null) {
        bucket = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100);
        localStorage.setItem(k, bucket);
      }
      return /^\d{1,2}$/.test(bucket) && Number(bucket) < percent;
    } catch { return false; }
  }
  const reportingDefault = rolloutDefault();
  function diagnosticsEnabled() {
    const preference = localStorage.getItem(key);
    return preference === "yes" || (preference === null && reportingDefault);
  }
  const key = "tpr.experience.v1",
    countryKey = "tpr.experience.country.v1",
    active = new Map(),
    searches = new Map(),
    queue = [],
    history = [];
  let enabled = false,
    countrySent = false,
    countryBlocked = false,
    countryController,
    session = "",
    issued = 0,
    last = 0,
    timer,
    busy = false,
    flushOnSettled = false,
    epoch = 0,
    controller,
    sessionTimer;
  const id = () => crypto.randomUUID().replaceAll("-", "");
  let browsing;
  const countAvailable = document.currentScript?.hasAttribute("data-country-counts") === true;
  function countryEnabled() {
    try { return !countryBlocked && localStorage.getItem(countryKey) !== "off"; }
    catch { return false; }
  }
  // Once per successfully opened reader, including reloads. No retries, event
  // payload, cookies, session ID, referrer or dependency on diagnostic consent.
  function countOpen() {
    if (!countAvailable || countrySent || !countryEnabled()) return;
    countrySent = true;
    countryController = new AbortController();
    const timeout = setTimeout(() => countryController.abort(), 4000);
    fetch("/api/telemetry?country", {
      method: "POST", headers: { "Content-Type": "application/json" },
      credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
      signal: countryController.signal,
    }).catch(() => {}).finally(() => clearTimeout(timeout));
  }
  // Store only on first-party origins with cross-tab locking. The optional
  // association must never hold up a telemetry batch or a reader operation.
  // Flutter preferences are cached separately in each tab. Recheck the
  // actual playback setting at send time. An opt-out invalidates the current
  // batch even if reporting is enabled again before it would have flushed.
  const playbackKey = "flutter.reader.playbackStats";
  let playbackEpoch = 0, playbackBlocked = false;
  const browserKey = "tpr.browser.v1";
  let mapToken, association, browser, associationTimer, pendingAssociation;
  let startupSettled = false;
  function startAssociation() {
    if (!pendingAssociation) return;
    const {generation, tabSession} = pendingAssociation;
    pendingAssociation = undefined;
    clearTimeout(associationTimer);
    void associate(generation, tabSession);
  }
  function forgetBrowser() {
    try { localStorage.removeItem(browserKey); } catch {}
  }
  function coordinatedIdentity(generation) {
    recheck();
    if (!enabled || generation !== epoch) return;
    const today = Math.floor(Date.now() / 86400000);
    let saved;
    try { saved = JSON.parse(localStorage.getItem(browserKey)); } catch {}
    if (!/^[a-f0-9]{32}$/.test(saved?.browser) || /^0+$/.test(saved.browser) ||
        !Number.isSafeInteger(saved.firstDay) || !Number.isSafeInteger(saved.lastDay) ||
        saved.firstDay < 0 || saved.firstDay > saved.lastDay ||
        today < saved.lastDay || today - saved.lastDay >= 90) {
      const random = crypto.getRandomValues(new Uint8Array(16));
      const value = Array.from(random, b => b.toString(16).padStart(2, "0")).join("");
      if (/^0+$/.test(value)) return;
      saved = { browser: value, firstDay: today };
    }
    const record = { browser: saved.browser, firstDay: saved.firstDay, lastDay: today };
    if (saved.lastDay !== today) localStorage.setItem(browserKey, JSON.stringify(record));
    if (JSON.parse(localStorage.getItem(browserKey))?.browser !== record.browser) return;
    browser = record.browser;
    return record;
  }
  async function associate(generation, tabSession) {
    if (!enabled || generation !== epoch) return;
    const pending = association = new AbortController();
    const timeout = setTimeout(() => pending.abort(), 5000);
    try {
      const record = await navigator.locks.request(browserKey, { signal: pending.signal },
        async () => {
          // A new renderer can acquire the lock before receiving the previous
          // tab's storage update. Give that update a turn before assigning a
          // new browser. Returning and background tabs need no startup timer.
          if (document.visibilityState === "visible" && localStorage.getItem(browserKey) === null)
            await new Promise(resolve => setTimeout(resolve, 16));
          if (pending.signal.aborted) return;
          return coordinatedIdentity(generation);
        });
      recheck();
      if (!record || !enabled || generation !== epoch || session !== tabSession) return;
      if (countAvailable && countryEnabled() && !mapToken && crypto.subtle) {
        void crypto.subtle.digest("SHA-256", new TextEncoder().encode("tpr/map/v1/" + record.browser))
          .then(bytes => {
            if (generation === epoch && enabled && countryEnabled())
              mapToken = Array.from(new Uint8Array(bytes,0,16), b=>b.toString(16).padStart(2,"0")).join("");
          }).catch(() => {});
      }
      await fetch("/api/telemetry?association", {
        method: "POST", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
        priority: "low", signal: pending.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ browser: record.browser, session: tabSession, firstDay: record.firstDay, build }),
      });
    } catch {
      // No lock, quota or connectivity means a coverage gap, never a fallback ID.
    } finally {
      clearTimeout(timeout);
      if (association === pending) association = undefined;
    }
  }
  function scheduleAssociation() {
    if (!/^[a-f0-9]{16}$/.test(build)) return;
    try { if (!navigator.locks?.request) return; } catch { return; }
    // Keep the optional identity lock and POST off the warm startup path.
    // Slow or failed launches still get a bounded opportunity to associate.
    pendingAssociation = {generation: epoch, tabSession: session};
    associationTimer = setTimeout(startAssociation, startupSettled ? 0 : 2500);
  }

  // Passage gestures come explicitly from Flutter. No document-wide pointer,
  // key or scroll listeners. Only count focused time for one minute after input.
  let readingSince, readingUntil, readingTimer, readingDocument, readingPane;
  function stopReading() {
    clearTimeout(readingTimer);
    readingSince = undefined;
  }
  function reading(interact = false, continuing = false) {
    recheck();
    const now = performance.now();
    if (readingSince !== undefined) {
      const end = Math.min(now, readingUntil);
      if (!interact || now >= readingUntil || end - readingSince >= 60000) {
        const duration = Math.min(60000, Math.floor(end - readingSince));
        stopReading();
        // A hide notification describes the visible interval that just ended.
        // Delayed timers must not move its end into the idle period.
        if (enabled && duration > 0) {
          const sample = {
          ...(readingDocument ? {document:readingDocument} : {}),
          active_ms: duration, visibility: "visible",
          occurred_at_ms: Date.now() - Math.round(now - end),
          };
          if (opened && opened.document === readingDocument && currentPlaybackSession(opened))
            linkedPlaybackPoint(opened, "reader.active", sample);
          else point("reader.active", sample);
        }
      }
    }
    if (!enabled || !interact || document.hidden || document.hasFocus?.() === false) return;
    readingSince ??= now;
    if (!continuing) readingUntil = now + 60000;
    clearTimeout(readingTimer);
    readingTimer = setTimeout(() => {
      reading(performance.now() < readingUntil, true);
    }, Math.min(readingUntil, readingSince + 60000) - now);
  }
  addEventListener("blur", () => reading());

  let landing, clipVisit;
  function shareLanding() {
    try {
      const url = new URL(location.href);
      const markers = url.searchParams.getAll("via");
      if (!markers.length) return;
      url.searchParams.delete("via");
      window.history.replaceState(window.history.state, "", url.href);
      if (!enabled || markers.length !== 1 || document.head?.hasAttribute("data-publication") && /^\/(c|q)\//.test(url.pathname)) return;
      if (markers[0] === "share") landing = "share.landing";
      if (markers[0] === "clip" && /^\/(web\/)?read\//.test(url.pathname)) landing = "clip.context";
      if (!document.head?.hasAttribute("data-preview")) reportLanding();
    } catch {}
  }
  document.addEventListener?.("prerenderingchange",()=>{recheck();reportLanding()});
  function reportLanding() {
    if (!landing || !enabled || document.hidden || document.prerendering) return;
    const name = landing;
    landing = null;
    point(name);
  }
  function clipPoint(name, attrs) {
    if (!enabled || document.hidden || document.prerendering) return;
    if (name === "clip.landing") {
      if (clipVisit) return;
      clipVisit = {trace:id(),span:id().slice(0,16), seen:new Set([name]), playable:playbackTitlesEnabled()};
      emit({...clipVisit, name,attrs:{}}, "point");
      if (clipVisit.playable) clipPoint("clip.eligible",{});
      return;
    }
    if (!clipVisit || clipVisit.seen.has(name)) return;
    if (["clip.eligible","clip.play","clip.started","clip.engaged","clip.complete","clip.error"].includes(name)
        && !(clipVisit.playable && playbackTitlesEnabled())) return;
    clipVisit.seen.add(name);
    emit({trace:clipVisit.trace, span:id().slice(0,16), name,
      attrs:{...attrs,parent_span_id:clipVisit.span}}, "point");
    // A context link may replace this page before pagehide can send its
    // keepalive request. Recheck permission at the end of the click turn.
    if (name === "clip.continue") {
      const visit = clipVisit;
      Promise.resolve().then(() => {
        if (clipVisit === visit) void flush(true);
      });
    }
  }
  function reset() {
    landing = clipVisit = null;
    clearTimeout(deviceTimer);
    opened = device = deviceWork = undefined;
    stopReading();
    clearTimeout(associationTimer);
    pendingAssociation = undefined;
    association?.abort();
    mapToken = undefined;
    browser = undefined;
    browsing = null;
    playback = null;
    clearTimeout(captureTimer);
    capturing = false;
    captureUntil = 0;
    epoch++;
    controller?.abort();
    flushOnSettled = false;
    clearTimeout(timer);
    clearTimeout(sessionTimer);
    for (const a of active.values()) clearTimeout(a.timeout);
    active.clear();
    searches.clear();
    history.length = queue.length = 0;
    session = "";

    window.dispatchEvent?.(new Event("tpr-activity-reset"));
  }
  function expire() {
    const now = Date.now();
    if (capturing && now >= captureUntil) reset();
    if (session && (now < last || now - issued >= 14400000 || now - last >= 1800000)) {
      reset();
    }
  }
  // A suspended tab can miss storage events. Never opt in on resume.
  function recheck() {
    if (enabled) {
      try {
        if (!diagnosticsEnabled() ||
            (browser && JSON.parse(localStorage.getItem(browserKey))?.browser !== browser)) {
          enabled = false;
          reset();
        }
      } catch {
        enabled = false;
        reset();
      }
    }
    expire();
  }
  function pruneHistory() {
    clearTimeout(sessionTimer);
    const now = Date.now();
    while (history.length && (now < history[0].at || now - history[0].at >= 300000))
      history.shift();
    if (history.length) sessionTimer = setTimeout(pruneHistory, history[0].at + 300000 - now);
  }
  function consent(on) {
    reset();
    enabled = false;
    // Never erase an existing opt-out if a write fails.
    if (!on) {
      forgetBrowser();
      try {
        localStorage.setItem(key, "no");
        return localStorage.getItem(key) === "no" ? "saved" : "failed";
      } catch {
        // With an opt-in default we can safely remove an old affirmative choice.
        try {
          if (!defaultDiagnostics && localStorage.getItem(key) === "yes")
            localStorage.removeItem(key);
        } catch {}
        return "failed";
      }
    }
    try {
      localStorage.setItem(key, "yes");
      enabled = localStorage.getItem(key) === "yes";
    } catch { /* Keep disabled if the choice cannot be stored. */ }
    return enabled ? "saved" : "failed";
  }
  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(() => flush(), delay);
  }
  async function flush(leaving = false) {
    recheck();
    if (!enabled || !queue.length) return;
    if (busy) {
      // Background tabs can suspend timers before the trailing batch runs.
      if (leaving) flushOnSettled = true;
      return;
    }
    const generation = epoch,
      batch = [];
    let bytes = 2;
    while (
      queue.length &&
      batch.length < 20 &&
      bytes + queue[0].length + 1 <= 24576
    ) {
      const item = queue.shift();
      batch.push(item);
      bytes += item.length + 1;
    }
    if (!batch.length) return;
    busy = true;
    try {
      for (let n = 0; n < 3 && generation === epoch; n++) {
        recheck();
        if (!enabled || generation !== epoch) break;
        controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const r = await fetch("/api/telemetry", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(mapToken && countryEnabled() ? {"X-TPR-Map":mapToken} : {}),
            },
            credentials: "omit",
            referrerPolicy: "no-referrer",
            priority: "low",
            keepalive: true,
            body: "[" + batch.join(",") + "]",
            signal: controller.signal,
          });
          if (r.status < 500) break;
        } catch {
        } finally {
          clearTimeout(timeout);
        }
        if (n < 2 && generation === epoch)
          await new Promise((resolve) =>
            setTimeout(resolve, 500 * 2 ** n + Math.random() * 200),
          );
      }
    } finally {
      busy = false;
      if (flushOnSettled) {
        flushOnSettled = false;
        void flush();
      } else if (queue.length) schedule(100);
    }
  }
  function emit(a, phase, extra = {}) {
    if (!enabled) {
      if (capturing && phase !== "start") {
        history.push({
          at: Date.now(),
          line: a.name + " · " + (extra.outcome || "recorded"),
        });
        if (history.length > 30) history.shift();
      }
      return;
    }
    const now = Date.now();
    if (!session || now - issued > 14400000 || now - last > 1800000) {
      searches.clear();
      session = id();
      issued = now;
      scheduleAssociation();
      history.length = 0;
    }
    last = now;
    const ua = navigator.userAgent;
    const browser = /Firefox|FxiOS/.test(ua)
      ? "firefox"
      : /Chrome|CriOS/.test(ua)
        ? "chrome"
        : /Safari/.test(ua)
          ? "safari"
          : "other";
    const major=Number(/(?:Firefox|FxiOS|Chrome|CriOS|Version)\/(\d+)/.exec(ua)?.[1])
    const row = {
      ...(major>0&&major<=999?{browser_major:major}:{}),
      schema_version: 1,
      ...(/^[a-f0-9]{16}$/.test(build) ? {reader_build:build} : {}),
      event_id: id(),
      session_id: session,
      trace_id: a.trace,
      span_id: a.span,
      interaction_id: a.trace,
      name: a.name,
      phase,
      occurred_at_ms: now,
      browser_family: browser,
      os_family: /iPhone|iPad/.test(ua)
        ? "ios"
        : /Android/.test(ua)
          ? "android"
          : "desktop",
      visibility: document.hidden ? "hidden" : "visible",
      ...a.attrs,
      ...extra,
    };
    if (row.document && row.name.startsWith("narration.") && !playbackTitlesEnabled())
      delete row.document;
    const encoded = JSON.stringify(row);
    if (encoded.length > 1400) return;
    if (queue.length >= 64) {
      const optional = queue.findIndex((s) => s.includes('"phase":"point"'));
      queue.splice(optional < 0 ? 0 : optional, 1);
    }
    queue.push(encoded);
    if (phase !== "start") {
      history.push({
        at: now,
        line: a.name + " · " + (row.outcome || "recorded") + " · " + a.trace,
      });
      if (history.length > 30) history.shift();
      pruneHistory();
    }
    // Bookmark creation contributes to activation. A reload can interrupt
    // the pagehide request before the normal point batch has left the tab.
    const saved = row.name === "workspace.action" && row.action === "bookmark_create" && row.outcome === "success";
    if (phase === "start" || saved || queue.length >= 20) schedule(0);
    else if (queue.length === 1) schedule(15000);
  }
  function closeQueue(a) {
    if (a.queuedAt == null) return;
    a.attrs.queue_ms = Math.min(3600000, (a.attrs.queue_ms || 0) +
      Math.max(0, Math.round(performance.now() - a.queuedAt)));
    delete a.queuedAt;
  }
  function annotate(token, { state, cache_layer, codec, decode_ms, freshness, script }) {
    const a = active.get(token);
    if (a?.name !== "narration.start") return;
    if (["pending", "queued", "ready"].includes(state)) {
      if (state === "queued") a.queuedAt ??= performance.now();
      else closeQueue(a);
      a.attrs.state = state;
    }
    if (["hit", "miss", "local"].includes(cache_layer)) a.attrs.cache_layer = cache_layer;
    if (Number.isInteger(decode_ms) && decode_ms >= 0 && decode_ms <= 3600000) a.attrs.decode_ms = decode_ms;
    if (state === "ready") {
      delete a.attrs.freshness;
      delete a.attrs.script;
      if (["current", "legacy"].includes(freshness)) a.attrs.freshness = freshness;
      if (["roman", "kannada"].includes(script)) a.attrs.script = script;
    }
    if (["opus", "pcm"].includes(codec)) a.attrs.codec = codec;
  }
  function finish(token, outcome = "success", attrs = {}) {
    expire();
    const a = active.get(token);
    if (!a) return;
    clearTimeout(a.timeout);
    closeQueue(a);
    active.delete(token);
    if (enabled && a.name === "document.open" && outcome === "success" && attrs.document)
      opened = {token, session, parent:a.span, document:attrs.document};
    emit(a, "finish", {
      duration_ms: Math.max(0, Math.round(performance.now() - a.start)),
      outcome,
      ...attrs,
    });
  }
  function begin(name, attrs = {}, start = performance.now()) {
    if (!enabled && !capturing) return "";
    if (name==="document.open") {
      opened = undefined;
      if (attrs.entry_point==="library") {
        const recent = browsing && start-browsing.last < 120000 && Date.now()-issued < 14400000;
        attrs = {...attrs, library_steps:1+(recent ? browsing.steps : 0),
          library_backtracks:recent ? browsing.back : 0};
      }
      browsing = null;
    }
    // Reshares belong to the current visible visit. A separate operation
    // token lets overlapping share sheets finish independently.
    const visit = name==="clip.share" && attrs.entry_point==="direct" && clipVisit;
    const token=id();
    if(visit) attrs={...attrs,parent_span_id:visit.span};
    const a = { trace: visit ? visit.trace : token, span: id().slice(0, 16), name, attrs, start };
    if(active.size>=64)finish(active.keys().next().value,"unknown")
    active.set(token, a);
    if(name==="narration.start" && attrs.entry_point==="selection"){
      emit({...a,name:"selection.action",span:id().slice(0,16),attrs:{
        action:"play",parent_span_id:a.span,
        ...(attrs.language_mode ? {language_mode:attrs.language_mode} : {}),
        ...(attrs.selection_kind ? {selection_kind:attrs.selection_kind} : {}),
        ...(attrs.input_kind ? {input_kind:attrs.input_kind} : {}),
      }},"point")
    }
    emit(a, "start");
    if (name === "search.execute") {
      if (searches.size >= 32) searches.delete(searches.keys().next().value);
      searches.set(a.trace, a);
    }
    a.timeout = setTimeout(
      () => finish(token, document.hidden||a.unconfirmed ? "unknown" : "timeout"),
      60000,
    );
    return token;
  }
  function searchAction(token, open, attrs) {
    const a = searches.get(token);
    searches.delete(token);
    const delay = a && Math.round(performance.now() - a.start);
    const rank = ["first", "top_five", "later"].includes(attrs.rank_bucket)
      ? attrs.rank_bucket : "unknown";
    const name = open ? "search.open_result" : "search.resubmit";
    if (!a || delay < 0 || delay > 120000 || Date.now() - issued > 14400000) {
      if (open && !token) point(name, { rank_bucket: rank });
      return;
    }
    emit({ trace: a.trace, span: id().slice(0,16), name, attrs: {
      parent_span_id: a.span, duration_ms: delay,
      ...(open ? { rank_bucket: rank } : {}),
    }}, "point");
  }
  function point(name, attrs = {}) {
    if (enabled && name==="library.navigate" && attrs.library_action!=="open") {
      const now=performance.now();
      if (!browsing || now-browsing.last>=120000 || Date.now()-issued>=14400000)
        browsing={steps:0,back:0};
      browsing.last=now;
      if (browsing.steps<99) {
        browsing.steps++;
        if (["back","collapse"].includes(attrs.library_action)) browsing.back++;
      }
    }
    if (enabled || capturing)
      emit({ trace: id(), span: id().slice(0, 16), name, attrs }, "point");
  }
  window.tprObserve = (cmd, name, data = "{}") => {
    try {
      if (cmd === "country") return countAvailable ? (countryEnabled() ? "1" : "0") : "";
      if (cmd === "setCountry" && countAvailable) {
        countryBlocked = true;
        if (name !== "1") countryController?.abort();
        try {
          const value = name === "1" ? "allow" : "off";
          localStorage.setItem(countryKey, value);
          if (localStorage.getItem(countryKey) !== value) return "failed";
          countryBlocked = name !== "1";
          return "saved";
        } catch { return "failed"; }
      }
      if (cmd === "ready") {
        startupSettled = true;
        if (pendingAssociation) {
          clearTimeout(associationTimer);
          associationTimer = setTimeout(startAssociation, 0);
        }
        if (name === "success") countOpen();
      }
      if (cmd === "header" || cmd === "history" || cmd === "enabled" || cmd === "clip" || name?.startsWith?.("clip.")) recheck();
      else expire();
      if (cmd === "landing") { recheck(); reportLanding(); return ""; }
      if (cmd === "clip") { clipPoint(name, JSON.parse(data)); return ""; }
      if (cmd === "setPlaybackPreference") {
        if (name !== "1") {
          playbackEpoch++;
          if (clipVisit) clipVisit.playable = false;
          for (let i=queue.length-1;i>=0;i--) if (/"name":"clip\.(eligible|play|started|engaged|complete|error)"/.test(queue[i])) queue.splice(i,1);
          clearTimeout(deviceTimer);
          device = deviceWork = undefined;
        }
        playbackBlocked = true;
        try {
          const value = name === "1" ? "true" : "false";
          localStorage.setItem(playbackKey, value);
          if (localStorage.getItem(playbackKey) !== value) return "failed";
          playbackBlocked = false;
          return "saved";
        } catch { return "failed"; }
      }
      if (cmd === "playbackEpoch") return String(playbackEpoch);
      if (cmd === "playbackPreference") {
        if (playbackBlocked) return "0";
        try {
          const stored = localStorage.getItem(playbackKey);
          if (stored === null) return "default";
          return stored === "true" ? "1" : "0";
        } catch { return "0"; }
      }
      if (cmd === "reportingDefault") return reportingDefault ? "1" : "0";
      if (cmd === "enabled") return enabled ? "1" : "0";
      if (cmd === "capturing") return capturing ? "1" : "0";
      if (cmd === "capture" && !enabled) {
        reset();
        if (name === "1") {
          capturing = true;
          captureUntil = Date.now() + 300000;
          captureTimer = setTimeout(reset, 300000);
        }
        return "";
      }
      if (cmd === "consent") {
        return consent(name === "1");
      }
      if (!enabled && !capturing) return "";
      if (cmd === "passage") {
        if (!enabled) return "";
        const {document: work, other} = JSON.parse(data);
        if (name === "move" && (readingSince == null || other !== readingPane ||
            work === readingDocument)) return "";
        const continuing = name === "move" && performance.now() < readingUntil;
        if (work !== readingDocument) reading();
        readingDocument = work;
        readingPane = other;
        reading(name === "interact" || continuing, continuing);
        return "";
      }
      if (cmd === "history")
        return history
          .filter((h) => Date.now() - h.at < 300000)
          .slice(-6)
          .map((h) => h.line)
          .join("\n");
      const attrs = JSON.parse(data);
      if (cmd==="unconfirmed" && active.get(name)?.name==="feedback.send")active.get(name).unconfirmed=true
      if (cmd === "openResult" || cmd === "resubmit")
        searchAction(name, cmd === "openResult", attrs);
      if (cmd === "annotate") annotate(name, attrs);
      if (cmd === "device") {
        deviceWindow(name === "start" ? "change" : name);
        deviceWork = name === "start" && enabled && playbackTitlesEnabled() ? attrs.document : undefined;
        if (deviceWork) startDevice(deviceWork);
      }
      if (cmd === "progress") progress(name, attrs);
      if (cmd === "media" && playback) {
        if (name === "interrupted") suspend("interrupted");
        playback.interrupted = name === "interrupted";
      }
      if (cmd === "stop" && name === playback?.token) {
        closeWindow(["stop", "pause", "end", "seek", "interrupted", "change"].includes(attrs.window_end)
          ? attrs.window_end : "stop");
      }
      if (cmd === "begin") return begin(name, attrs);
      if (cmd === "point") point(name, attrs);
      if (cmd === "end") {
        const { outcome, ...fields } = attrs;
        finish(name, outcome, fields);
      }
      if (enabled && cmd === "header") {
        const a = active.get(name);
        if (a) return "00-" + a.trace + "-" + a.span + "-01";
      }
      if (cmd === "activate" && boot === null) boot = begin("reader.start");
      if (cmd === "cancelActivation" && document.head?.hasAttribute("data-preview")) {
        finish(boot, "cancel");
        boot = null;
      }
      if (cmd === "ready") finish(boot, name);
    } catch {}
    return "";
  };
  addEventListener("pageshow", recheck);
  addEventListener("storage", (e) => {
    if (e.key === null || (e.key === playbackKey && e.newValue !== "true")) {
      playbackEpoch++;
          if (clipVisit) clipVisit.playable = false;
          for (let i=queue.length-1;i>=0;i--) if (/"name":"clip\.(eligible|play|started|engaged|complete|error)"/.test(queue[i])) queue.splice(i,1);
      clearTimeout(deviceTimer);
      device = deviceWork = undefined;
    }
    if (e.key === countryKey && e.newValue === "off") countryController?.abort();
    if ((e.key === key && e.newValue !== "yes") || e.key === null ||
        (e.key === browserKey && e.newValue === null)) {
      enabled = false;
      reset();
    }
  });
  addEventListener("pagehide", () => {
    reading();
    deviceWindow("hidden");
    suspend("hidden");
    startAssociation();
    void flush(true);
  });
  try {
    enabled = diagnosticsEnabled();
    if (!enabled && localStorage.getItem(key) === "no") forgetBrowser();
  } catch {}
  shareLanding();
  let boot = window.tprEarlyHome || document.head?.hasAttribute("data-preview") || document.head?.hasAttribute("data-publication")
    ? null
    : begin("reader.start", {}, 0);
})();
