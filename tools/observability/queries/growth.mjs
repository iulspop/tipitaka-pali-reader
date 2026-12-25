import {clipDay,clipWeek} from "./clips.mjs";
import { identifyDocuments } from "./document-time.mjs";
// Only first-party session associations reach this job. Daily objects are
// private. The aggregate snapshot deliberately contains no browser/session IDs.
import { correctionStatus, incompleteDelivery } from "../ingest/receipts.mjs";
import { uniqueEvents } from "./analysis.mjs";
const DAY = 86400000;
const prefix = "growth/v1/day/";
const snapshot = "growth/v1/snapshot";
const dayOf = (ms) => Math.floor(ms / DAY);
const iso = (d) => new Date(d * DAY).toISOString().slice(0, 10);
const hex = /^[a-f0-9]{32}$/;
const get = async (env, key) => (await env.STATE.get(key))?.json() ?? null;
function union(intervals) {
  let until = 0,
    ms = 0;
  for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
    ms += Math.max(0, end - Math.max(start, until));
    until = Math.max(until, end);
  }
  return ms;
}
function privateFact(alias, firstDay) {
  return {
    alias,
    firstDay,
    active: false,
    sessions: new Map(),
    events: [],
    reading: [],
    listening: [],
    lookup: false,
    save: false,
    share: false,
    sharing: {
      intent: 0,
      copy: 0,
      handoff: 0,
      cancel: 0,
      landing: 0,
      activated: 0,
    },
  };
}
function consume(f, r, day, document) {
  const at = r.occurred_at_ms,
    session = r.session_id;
  if (!f.sessions.has(session)) f.sessions.set(session, { session, at });
  const s = f.sessions.get(session);
  s.last = at;
  const success = r.outcome === "success",
    visible = r.visibility === "visible";
  const interval = (target, ms) => {
    if (Number.isInteger(ms) && ms > 0 && ms <= 60000)
      target.push([Math.max(day * DAY, at - ms), at]);
  };
  if (r.name === "reader.active" && visible) interval(f.reading, r.active_ms);
  if (r.name === "narration.window") interval(f.listening, r.advanced_ms);
  if (
    visible &&
    ((r.name === "reader.start" && success) ||
      [
        "library.navigate",
        "workspace.action",
        "search.open_result",
        "selection.action",
        "search.execute",
        "document.open",
        "dictionary.lookup",
        "narration.start",
        "feedback.send",
        "share.landing",
      ].includes(r.name))
  )
    f.active = true;
  const open = success && r.name === "document.open";
  const lookup =
    success &&
    r.name === "dictionary.lookup" &&
    r.result_bucket !== "none" &&
    r.lookup_strategy !== "none";
  const play =
    (success &&
      r.name === "narration.start" &&
      r.delivered_voice === "george") ||
    (r.name === "narration.window" && r.advanced_ms > 0);
  if (open) s.open = true;
  if (lookup) s.lookup = f.lookup = true;
  if (play) s.play = true;
  if (open || lookup || play) {
    if (s.landed && !s.converted) {
      s.converted = true;
      f.sharing.activated++;
    }
  }
  if (r.name === "share.landing" && !s.landed) {
    s.landed = true;
    f.sharing.landing++;
  }
  if (r.name === "workspace.action" && r.action === "bookmark_create" && success)
    f.save = true;
  if (r.name === "selection.action") {
    if (r.action === "save" && success) f.save = true;
    if (["copy", "share"].includes(r.action)) {
      if (r.phase === "start") f.sharing.intent++;
      if (r.outcome === "cancel") f.sharing.cancel++;
      if (success) {
        f.sharing[r.action === "copy" ? "copy" : "handoff"]++;
        f.share = true;
      }
    }
  }
  // Keep only a bounded projection. Never materialize a copy of raw rows.
  if (
    (document || !["reader.active","narration.window","narration.hidden"].includes(r.name)) &&
    r.phase !== "start"
  ) {
    f.events.push({
      at,
      name: r.name,
      outcome: r.outcome,
      ...(document ? {document} : {}),
      duration_ms: r.active_ms ?? r.advanced_ms ?? r.duration_ms,
      trace_id: hex.test(r.trace_id) ? r.trace_id : undefined,
    });
    if (f.events.length > 30) f.events.shift();
  }
}
function finalize(f) {
  const reading_ms = union(f.reading),
    listening_ms = union(f.listening);
  const combined_ms = union([...f.reading, ...f.listening]);
  const { reading, listening, sessions, ...fields } = f;
  return {
    ...fields,
    sessions: [...sessions.values()],
    reading_ms,
    listening_ms,
    combined_ms,
    active: f.active || combined_ms > 0 || f.lookup || f.save || f.share,
  };
}
export async function updateGrowthDay(
  env,
  date,
  rows,
  associations,
  now = Date.now(),
  complete = true,
) {
  const day = dayOf(Date.parse(date + "T00:00:00Z"));
  const cutoff = (day + 1) * DAY + 3600000;
  if (
    !Number.isInteger(day) ||
    iso(day) !== date ||
    day < dayOf(now) - 2 ||
    now < cutoff
  )
    throw Error("growth cutoff");
  const key = prefix + date;
  const bindings = new Map(),
    facts = new Map(),
    sessions = new Set(),
    missing = new Set();
  for (const { session, alias, firstDay } of associations) {
    if (
      !hex.test(session) ||
      !hex.test(alias) ||
      !Number.isInteger(firstDay) ||
      firstDay < 0 ||
      firstDay > day
    )
      continue;
    const old = bindings.get(session);
    // Never blend two browser histories on an ambiguous session.
    if (old === null || (old && old.alias !== alias))
      bindings.set(session, null);
    else
      bindings.set(session, {
        alias,
        firstDay: Math.min(old?.firstDay ?? firstDay, firstDay),
      });
  }
  const events = uniqueEvents(
    rows.filter(
      (r) =>
        !r.name?.startsWith("clip.") && r.origin === "reader" &&
        r.producer === "reader" &&
        (!env.STAGE || r.environment === env.STAGE) &&
        hex.test(r.session_id) &&
        r.received_at_ms < cutoff &&
        dayOf(r.occurred_at_ms) === day,
    ),
  ).sort((a, b) => a.occurred_at_ms - b.occurred_at_ms);
  const index = await identifyDocuments(env.STATE,events);
  for (const r of events) {
    sessions.add(r.session_id);
    const link = bindings.get(r.session_id);
    if (!link) {
      missing.add(r.session_id);
      continue;
    }
    const { alias, firstDay } = link;
    if (!facts.has(alias)) facts.set(alias, privateFact(alias, firstDay));
    const fact = facts.get(alias);
    fact.firstDay = Math.min(fact.firstDay, firstDay);
    consume(fact, r, day, index.byEvent.get(r.event_id));
  }
  // A failed binding pipeline is a gap in identity coverage, not a day
  // of zero activity. Partial association still contributes measured counts.
  const record = {
    version: 1,
    day,
    updated: now,
    clips: clipDay(rows, bindings, env.STAGE, day * DAY, (day+1) * DAY, cutoff),
    cutoff,
    complete: !!complete && (!sessions.size || facts.size > 0),
    missing: [...missing],
    sessions: sessions.size,
    facts: [...facts.values()].map(finalize),
  };
  await env.STATE.put(key, JSON.stringify(record));
  return { sessions: sessions.size, associated: sessions.size - missing.size,
    browsers: facts.size, active: record.facts.filter(f => f.active).length,
    complete: record.complete };
}
const recentDays = async (env, now) => {
  const today = dayOf(now),
    days = new Map();
  // 34 complete UTC days + today's partial day stay within 35 days.
  for (let i = 1; i <= 34; i += 6) {
    await Promise.all(
      Array.from({ length: Math.min(6, 35 - i) }, async (_, j) => {
        const d = today - i - j;
        const obj = await get(env, prefix + iso(d));
        if (obj?.version !== 1 || obj.day !== d || !obj.complete) return;
        // A private write may have succeeded immediately before the daily
        // report failed. Accept only the matching publication for this day.
        if (env.RECEIPTS === "1") {
          const report = await get(env, "daily/v1/" + iso(d));
          const links = report?.delivery?.association;
          if (report?.date !== iso(d) || report.version !== 1 ||
              !Number.isSafeInteger(obj.updated) || obj.updated > now ||
              report.updated !== obj.updated || report.intakeLoss !== false ||
              incompleteDelivery(report.receipts, true) ||
              (d < today - 1 && correctionStatus(report, now) !== "corrected") ||
              !links?.complete || links.sessions !== obj.sessions ||
              links.associated !== obj.sessions - obj.missing.length ||
              links.browsers !== obj.facts.length ||
              links.active !== obj.facts.filter(f => f.active).length) return;
        }
        days.set(d, obj);
      }),
    );
  }
  return days;
};
export async function expireGrowth(env, now = Date.now()) {
  let cursor;
  const first = prefix + iso(dayOf(now) - 34);
  do {
    const list = await env.STATE.list({ prefix, cursor, limit: 100 });
    const keys = list.objects.map((o) => o.key).filter((k) => k < first);
    if (keys.length) await env.STATE.delete(keys);
    cursor = list.truncated ? list.cursor : null;
  } while (cursor);
}
const engaged = (f, seconds = 60) =>
  f.combined_ms >= seconds * 1000 || f.lookup || f.save || f.share;
function aggregate(days, end, now, firstDay) {
  const active = new Map(),
    cohorts = new Map();
  const sessions = new Set(),
    mapped = new Set();
  const engagement = {
    reading_ms: 0,
    listening_ms: 0,
    combined_ms: 0,
    engaged: 0,
    at30: 0,
    at120: 0,
    lookup: 0,
    save: 0,
    share: 0,
  };
  const sharing = {
    intent: 0,
    copy: 0,
    handoff: 0,
    cancel: 0,
    landing: 0,
    activated: 0,
  };
  const activation = { n: 0, activated: 0, open: 0, lookup: 0, play: 0 };
  const range = (start, n) => Array.from({ length: n }, (_, i) => start + i);
  const week = range(end - 6, 7),
    prior = range(end - 13, 7);
  const full = (ds) => ds.every((d) => days.has(d));
  for (const d of range(end - 33, 34)) {
    if (!days.has(d)) continue;
    const obj = days.get(d);
    const inWeek = d >= end - 6;
    active.set(d, new Set());
    if (inWeek) for (const id of obj.missing) sessions.add(id);
    for (const f of obj.facts) {
      if (f.active) active.get(d).add(f.alias);
      if (!cohorts.has(f.alias)) cohorts.set(f.alias, { first: f.firstDay });
      const cohort = cohorts.get(f.alias);
      if (d === cohort.first) cohort.observed = true;
      if (!inWeek) continue;
      for (const s of f.sessions) {
        sessions.add(s.session);
        mapped.add(s.session);
        if (d === cohort.first && (!cohort.initial || s.at < cohort.initial.at))
          cohort.initial = { ...s };
        if (cohort.initial?.session === s.session)
          for (const k of ["open", "lookup", "play"])
            if (s[k]) cohort.initial[k] = true;
      }
      for (const k in sharing) sharing[k] += f.sharing[k];
      for (const k of ["reading_ms", "listening_ms", "combined_ms"])
        engagement[k] += f[k];
      for (const k of ["lookup", "share", "save"]) if (f[k]) engagement[k]++;
      if (engaged(f)) engagement.engaged++;
      if (engaged(f, 30)) engagement.at30++;
      if (engaged(f, 120)) engagement.at120++;
    }
  }
  for (const { initial: s } of cohorts.values()) {
    if (!s) continue;
    activation.n++;
    if (s.open || s.lookup || s.play) activation.activated++;
    for (const k of ["open", "lookup", "play"]) if (s[k]) activation[k]++;
  }
  function retention(offset, length = 1) {
    let n = 0,
      returned = 0,
      incomplete = 0;
    for (const [alias, { first, observed }] of cohorts) {
      if (!observed || first + offset + length - 1 > end) continue;
      const target = range(first + offset, length);
      if (!full(target)) {
        incomplete++;
        continue;
      }
      n++;
      if (target.some((d) => active.get(d).has(alias))) returned++;
    }
    // A missing starting cohort has no browser rows to count. Track these
    // calendar gaps separately from known browsers missing a follow-up.
    const first = Math.max(firstDay, dayOf(now) - 34);
    const last = end - offset - length + 1;
    const missingDays = Number.isSafeInteger(first) && first <= last
      ? range(first, last - first + 1).filter(d => !days.has(d)).length : 0;
    return {
      n,
      returned,
      incomplete,
      ...(missingDays ? { missingCohortDays: missingDays } : {}),
      status: incomplete || missingDays ? "incomplete" : n ? "ready" : "pending",
    };
  }
  const unique = (ds) =>
    full(ds) ? new Set(ds.flatMap((d) => [...active.get(d)])) : null;
  function repeats(ds) {
    if (!full(ds)) return null;
    const seen = new Set(),
      repeat = new Set();
    for (const d of ds)
      for (const f of days.get(d).facts)
        if (engaged(f)) {
          if (seen.has(f.alias)) repeat.add(f.alias);
          seen.add(f.alias);
        }
    return repeat.size;
  }
  const current = unique(week),
    previous = unique(prior);
  const weekly = {
    previous: previous?.size ?? null,
    new: null,
    retained: null,
    reactivated: null,
  };
  if (current && previous) {
    weekly.new = weekly.retained = weekly.reactivated = 0;
    for (const alias of current) {
      if (previous.has(alias)) weekly.retained++;
      else if (cohorts.get(alias).first >= end - 6) weekly.new++;
      else weekly.reactivated++;
    }
  }
  return {
    version: 1,
    updated: now,
    through: iso(end),
    dau: active.get(end).size,
    wau: current?.size ?? null,
    mau: unique(range(end - 29, 30))?.size ?? null,
    returning: repeats(week),
    previousReturning: repeats(prior),
    weekly,
    activation,
    retention: {
      d1: retention(1),
      d7: retention(7),
      d30: retention(30),
      w2: retention(7, 7),
      w3: retention(14, 7),
      w4: retention(21, 7),
    },
    sharing,
    clips: clipWeek(week.map(d=>days.get(d)).filter(Boolean)),
    engagement,
    coverage: {
      sessions: sessions.size,
      mapped: mapped.size,
      days: week.filter((d) => days.has(d)).length,
    },
  };
}
export async function readGrowth(env) {
  return get(env, snapshot);
}
export async function publishGrowth(env, now = Date.now(), corrected = false) {
  await expireGrowth(env, now);
  const days = await recentDays(env, now);
  const end = dayOf(now) - 1;
  const archive = (d) => "daily/v1/growth/" + iso(d);
  // A late receipt can repair or invalidate yesterday's published result.
  // Rebuild its own window, without counting today's new cohort or activity.
  const first = corrected ? end - 1 : end;
  let latest;
  for (let d = first; d <= end; d++) {
    if (!days.has(d)) {
      if (await env.STATE.get(archive(d))) await env.STATE.delete([archive(d)]);
      continue;
    }
    latest = aggregate(days, d, now, dayOf(Number(env.GROWTH_START)));
    await env.STATE.put(archive(d), JSON.stringify(latest));
  }
  if (!latest) {
    const current = await readGrowth(env);
    if (!current || current.through < iso(first)) return current;
    // The last published day was invalidated. Recover a still-valid snapshot
    // without assigning it a misleading new timestamp.
    for (let d = first - 1; d >= end - 33; d--) {
      if (!days.has(d)) continue;
      latest = await get(env, archive(d));
      if (latest) break;
    }
    if (!latest) {
      await env.STATE.delete([snapshot]);
      return null;
    }
  }
  await env.STATE.put(snapshot, JSON.stringify(latest));
  return latest;
}
export async function browserTimeline(env, role, alias = "", now = Date.now()) {
  if (
    role !== "owner" ||
    typeof alias !== "string" ||
    (alias && !/^[0-9a-f]{12}$/.test(alias))
  )
    throw Error("forbidden");
  const days = await recentDays(env, now);
  const indexes = [...days.keys()].sort((a, b) => b - a);
  const recent = new Map();
  for (const d of indexes)
    for (const f of days.get(d).facts) {
      if (alias && !f.alias.startsWith(alias)) continue;
      if (!recent.has(f.alias))
        recent.set(f.alias, {
          alias: f.alias.slice(0, 12),
          activeDays: 0,
          sessions: new Set(),
          events: [],
          last: 0,
        });
      const item = recent.get(f.alias);
      if (f.active) item.activeDays++;
      for (const s of f.sessions) {
        item.sessions.add(s.session);
        item.last = Math.max(item.last, s.last ?? s.at);
      }
      item.events.push(
        ...f.events
          .slice()
          .reverse()
          .slice(0, 30 - item.events.length),
      );
    }
  if (alias && recent.size > 1) throw Error("ambiguous");
  const browsers = [...recent.values()]
    .sort((a, b) => b.last - a.last)
    .slice(0, 10)
    .map(({ sessions, last, ...rest }) => ({
      ...rest,
      sessions: sessions.size,
    }));
  return { through: indexes.length ? iso(indexes[0]) : null, browsers };
}
