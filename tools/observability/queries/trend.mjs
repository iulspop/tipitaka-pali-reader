import { incompleteDelivery, correctionStatus } from "../ingest/receipts.mjs";
import { journeys } from "../contracts/events.mjs";
import { trialTarget } from "./analysis.mjs";
const day = 86400000;
const metrics = ["good", "bad", "unknown", "excluded"];
// Older snapshots lack playback. Keep those gaps distinct from quiet days.
function listeningTotals(rows) {
  if (rows === undefined) return undefined;
  if (!Array.isArray(rows)) throw Error("daily playback");
  const seen = new Set();
  const totals = { intended: 0, stalled: 0, hidden: 0, windows: 0 };
  for (const row of rows) {
    if (
      typeof row?.release !== "string" ||
      seen.has(row.release) ||
      row.stalled > row.intended ||
      (row.intended && !row.windows)
    )
      throw Error("daily playback");
    seen.add(row.release);
    for (const key of Object.keys(totals)) {
      if (
        !Number.isSafeInteger(row[key]) ||
        row[key] < 0 ||
        !Number.isSafeInteger(totals[key] + row[key])
      )
        throw Error("daily playback");
      totals[key] += row[key];
    }
  }
  return totals;
}

// Closed UTC days only. Recalculate ratios from counts across releases.
// A missing or invalid summary is never a zero-event day.
export async function trend(state, now, requireReceipts = false) {
  const end = Math.floor(now / day) * day;
  const names = [...Object.keys(journeys), "narration.cached"];
  const days = [];
  for (let i = 29; i > 0; i--) {
    const to = end - (i - 1) * day;
    const date = new Date(to - day).toISOString().slice(0, 10);
    const file = await state.get("daily/v1/" + date);
    if (!file) {
      days.push({ date, status: "missing" });
      continue;
    }
    const data = await file.json();
    if (data.date !== date || data.version !== 1 || !Array.isArray(data.groups))
      throw Error("daily schema");
    const counts = Object.fromEntries(
      names.map((name) => [name, { good: 0, bad: 0, unknown: 0, excluded: 0 }]),
    );
    const seen = new Set();
    for (const row of data.groups) {
      const key = row.name + "/" + row.release;
      if (
        !names.includes(row.name) ||
        seen.has(key) ||
        typeof row.release !== "string" ||
        !metrics.every((m) => Number.isSafeInteger(row[m]) && row[m] >= 0) ||
        row.n !== row.good + row.bad + row.unknown
      )
        throw Error("daily counts");
      seen.add(key);
      for (const m of metrics) counts[row.name][m] += row[m];
    }
    const status = correctionStatus(data, now);
    days.push({
      date,
      status:
        data.intakeLoss || incompleteDelivery(data.receipts, requireReceipts)
          ? "incomplete"
          : status,
      counts,
      listening: listeningTotals(data.playback),
    });
  }
  // Yesterday cannot yet be corrected. Keep it in the daily view only.
  const review = shadowReview(days.slice(0, 28));
  days.shift();
  // Retrospective fixed allowance from the entire window's actual volume.
  // Never bridge missing dates, extrapolate traffic or clip negative balances.
  const complete = days.every((d) => d.counts && d.status !== "incomplete");
  if (complete) {
    for (const name of names) {
      const n = days.reduce((sum, d) => {
        const c = d.counts[name];
        return sum + c.good + c.bad + c.unknown;
      }, 0);
      if (!n) continue;
      const allowed =
        (n * (10000 - Math.round(trialTarget(name) * 10000))) / 10000;
      let missed = 0,
        unresolved = 0;
      for (const d of days) {
        missed += d.counts[name].bad;
        unresolved += d.counts[name].unknown;
        d.budget ??= {};
        d.budget[name] = {
          allowed,
          remaining: (allowed - missed) / allowed,
          lower: (allowed - missed - unresolved) / allowed,
        };
      }
    }
  }
  if (complete && days.every((d) => d.listening)) {
    const intended = days.reduce((sum, d) => sum + d.listening.intended, 0);
    const allowed = intended / 100;
    let stalled = 0;
    if (allowed > 0) {
      for (const d of days) {
        stalled += d.listening.stalled;
        const remaining = (allowed - stalled) / allowed;
        d.budget ??= {};
        d.budget.continuity = { allowed, remaining, lower: remaining };
      }
    }
  }
  return { version: 1, from: end - 28 * day, to: end, days, review };
}

// Fixed seven-day blocks ending the day before yesterday. No raw reads.
// Never infer a passing week from only the subset that was delivered.
function shadowReview(days) {
  return [0, 7, 14, 21, 28].map((offset) => {
    const rows = offset === 28 ? days : days.slice(offset, offset + 7);
    const period = { start: rows[0].date, end: rows.at(-1).date };
    if (rows.some((d) => d.status !== "corrected")) return period;
    const objectives = {};
    for (const name of [
      ...Object.keys(journeys),
      "narration.cached",
      "continuity",
    ]) {
      const audio = name === "continuity";
      if (audio && rows.some((d) => !d.listening)) continue;
      const sum = (key) => {
        const value = rows.reduce(
          (n, d) => n + (audio ? d.listening : d.counts[name])[key],
          0,
        );
        if (!Number.isSafeInteger(value)) throw Error("weekly totals");
        return value;
      };
      const bad = sum(audio ? "stalled" : "bad");
      const unknown = audio ? 0 : sum("unknown");
      const eligible = audio ? sum("intended") : sum("good") + bad + unknown;
      const excluded = sum(audio ? "hidden" : "excluded");
      if (!Number.isSafeInteger(eligible + excluded))
        throw Error("weekly volume");
      const target = trialTarget(name);
      const allowed = (eligible * (100 - Math.round(target * 100))) / 100;
      objectives[name] = {
        target,
        eligible,
        bad,
        unknown,
        excluded,
        coverage: audio
          ? null
          : eligible
            ? (eligible - unknown) / eligible
            : null,
        sparse: audio ? !eligible : allowed < 1,
        burn: allowed ? bad / allowed : null,
        worstBurn: allowed ? (bad + unknown) / allowed : null,
      };
    }
    return { ...period, objectives };
  });
}
