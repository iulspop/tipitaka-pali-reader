import { dimensions, journeys, enums } from "../contracts/events.mjs";
// The same intent can meet different objectives. Re-evaluate cancellations
// against each deadline without changing the requested voice or entry point.
function gradeAttempt(start, finish, limit) {
  if (
    start.entry_point === "resume" ||
    (start.name === "narration.start" && start.requested_voice !== "george")
  )
    return "excluded";
  if (!finish || finish.outcome === "unknown") return "unknown";
  if (finish.outcome === "cancel" && finish.duration_ms < limit)
    return "excluded";
  return finish.outcome === "success" &&
    finish.duration_ms <= limit &&
    (!start.requested_voice || finish.delivered_voice === start.requested_voice)
    ? "good"
    : "bad";
}

export function uniqueEvents(rows) {
  const seen = new Set();
  const unique = [];
  for (const r of [...rows].sort(
    (a, b) =>
      a.received_at_ms - b.received_at_ms ||
      a.occurred_at_ms - b.occurred_at_ms,
  )) {
    const key = [r.environment, r.origin, r.producer].join("/");
    const uid = key + "/" + r.event_id;
    if (seen.has(uid)) continue;
    seen.add(uid);
    unique.push(r);
  }
  return unique;
}
// Attribute only explicit, same-session links emitted by the original search
// surface. A later click can arrive in the look-ahead past the report cutoff.
function discovery(attempts, events, from, to, now, release) {
  const actions = new Map(),
    groups = new Map();
  let pending = 0;
  const key = (r, span) =>
    [r.environment, r.session_id, r.trace_id, span].join("/");
  for (const r of events) {
    if (
      r.origin !== "reader" ||
      r.producer !== "reader" ||
      r.phase !== "point" ||
      !["search.open_result", "search.resubmit"].includes(r.name) ||
      !r.parent_span_id ||
      !r.session_id ||
      !Number.isInteger(r.duration_ms) ||
      r.duration_ms < 0 ||
      r.duration_ms > 120000
    )
      continue;
    const id = key(r, r.parent_span_id);
    if (!actions.has(id) || r.duration_ms < actions.get(id).duration_ms)
      actions.set(id, r);
  }
  for (const { start, finish } of attempts.values()) {
    if (
      start?.name !== "search.execute" ||
      start.origin !== "reader" ||
      start.producer !== "reader" ||
      start.received_at_ms < from ||
      start.received_at_ms >= to ||
      (release && start.release !== release)
    )
      continue;
    if (now - start.received_at_ms < 120000 + 900000) {
      pending++;
      continue;
    }
    const mode = finish?.search_mode ?? start.search_mode ?? "unknown";
    const group = groups.get(mode) ?? {
      mode,
      submitted: 0,
      opened: 0,
      resubmitted: 0,
      empty: 0,
      known: 0,
      first: 0,
    };
    group.submitted++;
    if (finish?.outcome === "success" && finish.result_bucket) {
      group.known++;
      if (finish.result_bucket === "none") group.empty++;
    }
    const action = actions.get(key(start, start.span_id));
    if (action?.name === "search.open_result") {
      group.opened++;
      if (action.rank_bucket === "first") group.first++;
    } else if (action) group.resubmitted++;
    groups.set(mode, group);
  }
  return {
    pending,
    groups: [...groups.values()].sort((a, b) => a.mode.localeCompare(b.mode)),
  };
}

export function attemptKey(r) {
  return [r.environment, r.origin, r.producer, r.session_id, r.trace_id, r.span_id, r.interaction_id, r.name].join("/");
}

export function reconcile(rows, now = Date.now(), from = 0, to = now, release) {
  const attempts = new Map(),
    points = [];
  let conflicts = 0,
    orphans = 0,
    pending = 0;
  const unique = uniqueEvents(rows);
  const inReport = r => r.received_at_ms >= from && r.received_at_ms < to &&
    r.origin !== "synthetic" && (!release || r.release === release);
  const duplicates = rows.filter(inReport).length - unique.filter(inReport).length;
  for (const r of unique) {
    if (r.origin === "synthetic") continue;
    if (r.phase === "point") {
      if (
        r.received_at_ms >= from &&
        r.received_at_ms < to &&
        (!release || r.release === release)
      )
        points.push(r);
      continue;
    }
    // A terminal must belong to the originating span and browser session.
    // Older pairs with no session on either side still match.
    const k = attemptKey(r);
    const a = attempts.get(k) || {};
    if (a[r.phase]) {
      if (inReport(r)) conflicts++;
    } else a[r.phase] = r;
    attempts.set(k, a);
  }
  const results = [];
  for (const { start, finish } of attempts.values()) {
    if (!start) {
      if (
        finish &&
        finish.received_at_ms >= from &&
        finish.received_at_ms < to &&
        (!release || finish.release === release)
      )
        orphans++;
      continue;
    }
    if (release && release !== start.release) continue;
    if (start.received_at_ms < from || start.received_at_ms >= to) continue;
    const limit = journeys[start.name] || 30000;
    const grade = gradeAttempt(start, finish, limit);
    if (
      !finish &&
      grade !== "excluded" &&
      now - start.received_at_ms < limit + 900000
    ) {
      pending++;
      continue;
    }
    results.push({
      ...start,
      ...finish,
      release: start.release,
      measurement_version:
        finish && finish.measurement_version !== start.measurement_version
          ? null
          : start.measurement_version,
      entry_point: start.entry_point,
      requested_voice: start.requested_voice,
      started: start.received_at_ms,
      grade,
      outcome: finish?.outcome || "unknown",
    });
  }
  return {
    results,
    points,
    duplicates,
    conflicts,
    orphans,
    pending,
    searches: discovery(attempts, unique, from, to, now, release),
  };
}
export function score(rows, target = 0.95) {
  const counts = { good: 0, bad: 0, unknown: 0, excluded: 0 };
  for (const r of rows) counts[r.grade]++;
  const known = counts.good + counts.bad,
    n = known + counts.unknown;
  // Keep exact decimal target boundaries (e.g. 15/50 at 95% = 6x).
  const allowed = (n * (10000 - Math.round(target * 10000))) / 10000;
  return {
    ...counts,
    allowed,
    n,
    target,
    observed: known ? counts.good / known : null,
    coverage: n ? known / n : null,
    conservative: n ? counts.good / n : null,
    burn: allowed ? counts.bad / allowed : null,
    upper: allowed ? (counts.bad + counts.unknown) / allowed : null,
  };
}
export const cachedStart = {limitMs: 2000, layers: ["r2", "local", "hit"]};
export const trialTarget = (name) =>
  ["reader.start", "narration.start"].includes(name) ? 0.95 : 0.99;

export function burnWindows(rows, target, end, from = 0) {
  return [1, 6, 24].map((hours) => {
    const start = end - hours * 3600000;
    if (from > start) return null;
    const { n, bad, coverage, burn } = score(
      rows.filter((r) => r.started >= start && r.started < end),
      target,
    );
    return { hours, n, bad, coverage, burn };
  });
}
function paired(windows, fresh) {
  const meets = (w, threshold) =>
    w && w.n >= 50 && w.bad >= 3 && w.coverage >= 0.98 && w.burn >= threshold;
  return !!(
    fresh &&
    ((meets(windows[0], 6) && meets(windows[1], 6)) ||
      (meets(windows[1], 3) && meets(windows[2], 3)))
  );
}
export function burnNotice(rows, target, now, fresh, from = 0) {
  return paired(burnWindows(rows, target, now, from), fresh);
}
export function compare(rows, select, excluded = []) {
  const a = rows.filter(select),
    b = rows.filter((r) => !select(r)),
    values = [];
  const sparse = Math.min(a.length, b.length) < 5;
  for (const k of dimensions) {
    if (
      [
        "phase",
        "outcome",
        "error_code",
        "delivered_voice",
        "status_class",
        ...excluded,
      ].includes(k)
    )
      continue;
    const counts = new Map();
    for (const [i, set] of [a, b].entries())
      for (const r of set) {
        const key = r[k] ?? "unknown",
          pair = counts.get(key) || [0, 0];
        pair[i]++;
        counts.set(key, pair);
      }
    for (const [value, [x, y]] of counts) {
      if (x + y < 3 || counts.size < 2) continue;
      values.push({
        field: k,
        value,
        x,
        y,
        selectedShare: a.length ? x / a.length : null,
        baselineShare: b.length ? y / b.length : null,
        delta: sparse ? null : x / a.length - y / b.length,
      });
    }
  }
  if (!sparse) values.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  return {
    selected: a.length,
    baseline: b.length,
    sparse,
    values: values.slice(0, 24),
  };
}
// Dashboard triage only. Compare complete, settled days within the report.
// A novel family is relative to the preceding day, never a first-ever claim.
export function reviewSignals(rows, from, end, fresh) {
  const day = 86400000;
  if (!fresh) return [];
  const previous = new Set(),
    groups = new Map();
  let misses = 0,
    priorKnown = false;
  for (const r of rows) {
    if (r.started < Math.max(from, end - 2 * day) || r.started >= end) continue;
    if (r.started < end - day && ["good", "bad"].includes(r.grade))
      priorKnown = true;
    if (r.grade !== "bad") continue;
    const family = enums.error_code.includes(r.error_code)
      ? r.error_code
      : r.outcome === "success"
        ? "late or wrong voice"
        : r.outcome === "cancel"
          ? "late cancellation"
          : r.outcome === "fallback"
            ? "fallback"
            : r.outcome === "timeout"
              ? "timeout"
              : "failure";
    if (r.started < end - day) {
      previous.add(family);
      continue;
    }
    misses++;
    const release = r.release || "unknown";
    const key = JSON.stringify([release, family]);
    const entry = groups.get(key) || { release, family, count: 0 };
    entry.count++;
    groups.set(key, entry);
  }
  return [...groups.values()]
    .map((g) => ({
      ...g,
      newFamily: priorKnown && from <= end - 2 * day && !previous.has(g.family),
    }))
    .filter((g) => misses >= 3 || g.newFamily)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
}

export function summarize(rows, now, from, to, fresh = false, release) {
  const { results, points, searches, ...health } = reconcile(
    rows,
    now,
    from,
    to,
    release,
  );
  const cached = results
    .filter(
      (r) =>
        r.name === "narration.start" &&
        cachedStart.layers.includes(r.cache_layer),
    )
    .map((r) => ({ ...r, grade: gradeAttempt(r, r, cachedStart.limitMs) }));
  const indicators = Object.entries({
    ...journeys,
    "narration.cached": cachedStart.limitMs,
  }).map(([name, ms]) => {
    const set =
      name === "narration.cached"
        ? cached
        : results.filter((r) => r.name === name);
    const target = trialTarget(name);
    const end = Math.min(to, now - ms - 900000);
    const windows = burnWindows(set, target, end, from);
    return {
      name,
      ms,
      ...score(set, target),
      cancelled: set.filter((r) => r.outcome === "cancel").length,
      reviews: reviewSignals(set, from, Math.min(to, end), fresh),
      windows,
      notice: paired(windows, fresh && to >= now - ms - 900000),
    };
  });
  const library = new Map();
  for (const r of results) {
    if (
      r.name !== "document.open" ||
      r.entry_point !== "library" ||
      !r.library_steps
    )
      continue;
    const platform = r.os_family ?? "other";
    const group = library.get(platform) ?? {
      platform,
      attempts: 0,
      opened: 0,
      unknown: 0,
      steps: 0,
      backtracks: 0,
    };
    group.attempts++;
    if (r.outcome === "success") group.opened++;
    if (r.outcome === "unknown") group.unknown++;
    group.steps += r.library_steps;
    group.backtracks += r.library_backtracks;
    library.set(platform, group);
  }
  // Device speech has no media clock and cannot establish stall-free playback.
  const windows = points.filter((r) => r.name === "narration.window" && r.delivered_voice !== "device");
  const sum = (k) => windows.reduce((s, r) => s + r[k], 0);
  const intended = sum("intended_ms");
  const stalled = sum("stalled_ms");
  return {
    indicators,
    searches,
    library: [...library.values()],
    listening: {
      intended,
      stalled,
      interruptions: windows.every((r) => Number.isInteger(r.interruption_count))
        ? sum("interruption_count")
        : null,
      windows: windows.length,
      hidden: points.reduce(
        (total, r) =>
          r.name === "narration.hidden" ? total + r.duration_ms : total,
        0,
      ),
    },
    health,
    continuity: intended > 0 ? 1 - stalled / intended : null,
    // Playback is measured in milliseconds. Counting stalled windows would
    // weight a one-second sample as heavily as a full minute of listening.
    continuityWindows: [1, 6, 24].map((hours) => {
      const start = to - hours * 3600000;
      if (start < from) return null;
      let intended = 0, stalled = 0;
      for (const r of windows) {
        if (r.received_at_ms < start) continue;
        intended += r.intended_ms;
        stalled += r.stalled_ms;
      }
      return { hours, intended, stalled, burn: intended ? 100 * stalled / intended : null };
    }),
    results,
    cached,
    points,
  };
}

// Fixed allowance for the selected period. The final point agrees with score().
export function balances(indicators, results, cached, from, to, points = []) {
  const bins = 28;
  const series = {};
  for (const { name, allowed } of indicators) {
    if (!allowed) continue;
    const counts = Array.from({ length: bins }, () => ({ bad: 0, unknown: 0 }));
    for (const r of name === "narration.cached" ? cached : results) {
      if (name !== "narration.cached" && name !== r.name) continue;
      if (r.grade !== "bad" && r.grade !== "unknown") continue;
      const slot = Math.floor(((r.started - from) * bins) / (to - from));
      if (counts[slot]) counts[slot][r.grade]++;
    }
    let bad = 0,
      unknown = 0;
    series[name] = counts.map((c) => {
      bad += c.bad;
      unknown += c.unknown;
      return {
        allowed,
        remaining: (allowed - bad) / allowed,
        lower: (allowed - bad - unknown) / allowed,
      };
    });
  }
  const stalls = new Array(bins).fill(0);
  let intended = 0;
  for (const r of points) {
    if (r.name !== "narration.window" || r.delivered_voice === "device") continue;
    const slot = Math.floor(((r.received_at_ms - from) * bins) / (to - from));
    if (slot < 0 || slot >= bins) continue;
    intended += r.intended_ms;
    stalls[slot] += r.stalled_ms;
  }
  if (intended) {
    const allowed = intended / 100;
    let spent = 0;
    series.continuity = stalls.map((ms) => {
      spent += ms;
      const remaining = (allowed - spent) / allowed;
      return { allowed, remaining, lower: remaining };
    });
  }
  return series;
}

// Input is already deduplicated by event ID and scoped to the selected window.
// A job can legitimately be regenerated. Preserve repeated reports for review.
export function generationSummary(points) {
  const jobs = new Map();
  let unlinked = 0;
  for (const row of points) {
    if (row.producer !== "audio" || row.origin !== "service") continue;
    if (!["generation.attempt", "generation.settled"].includes(row.name)) continue;
    if (!row.job_ref) {
      unlinked++;
      continue;
    }
    const job = jobs.get(row.job_ref) ?? {
      attempts: 0, settled: 0, reported: 0, retried: false, uncertain: false,
    };
    jobs.set(row.job_ref, job);
    if (row.name === "generation.attempt") job.attempts++;
    else {
      job.retried ||= row.retry_count > 0;
      if (row.charge_state === "reported") job.reported++;
      if (["reported", "unmeasured", "rejected", "uncertain"].includes(row.charge_state))
        job.settled++;
      if (!row.charge_state || ["unmeasured", "uncertain"].includes(row.charge_state))
        job.uncertain = true;
    }
  }
  if (!jobs.size && !unlinked) return;
  const values = [...jobs.values()];
  return {
    jobs: jobs.size,
    reported: values.filter(j => j.reported > 0).length,
    repeated: values.filter(j => j.reported > 1).length,
    retried: values.filter(j => j.retried).length,
    unresolved: values.filter(j => j.uncertain || j.attempts !== j.settled).length,
    unlinked,
  };
}
