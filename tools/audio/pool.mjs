import { initializeWindows, retireWindows, updateWindow, windowReport, demand } from "./adaptive.mjs";
import { operation } from "../observability/ingest/manual.mjs";
import {
  initializeBooks,
  requestBook,
  scheduleBook,
  finishBook,
  bookReport,
} from "./completion-queue.mjs";
import { splitPreview, opusResponse } from "./opus-preview-wire.mjs";
import { trialRoot, trialDemand } from "./trials.mjs";
import { reviewDemand } from "./candidate.mjs";
import { accountCeiling } from "./account.mjs";
// One SQLite-backed object per provider account. No public route to this class.
// A queue message is a revocable offer. Only claim() can start a paid attempt.
const reserved =
  "state NOT IN ('rejected','cached','confirmed_unbilled','not_submitted')";
// Receipts live for 30 s across disconnects. Launch only on recent demand:
// 8 s maximum client interval + 2 s write coalescing + 2 s network slack.
// Private operator jobs have no listener heartbeat.
const freshDemand = 12000;
// A waiting alarm fires every two seconds. Allow an extra second for jitter.
const busyDemand = 3000;
const canStart =
  "(expires >= ? OR owner='admin' OR NOT EXISTS (SELECT 1 FROM polls WHERE polls.job=jobs.job))";
// Fingerprints contain no coordinates or listener information. A waiting
// job is blocked only by actual offers, running work and pending releases.
const overlappingJobs = `SELECT job FROM job_passages WHERE fp IN (
  SELECT fp FROM job_passages WHERE job IN (
    SELECT job FROM jobs WHERE state IN ('offered','running')
    OR (state='done' AND token IN (SELECT token FROM releases))
  )
)`;
// An uncertain submission remains held until billing evidence releases
// its job. Changing the surrounding text must not bypass that hold.
// A delayed publication also prevents repurchase, but only until its
// acknowledgement. Keep it distinct from attempts needing billing review.
const heldPassages = `SELECT fp,state FROM job_passages JOIN jobs USING(job)
  WHERE state='uncertain' OR (state='done' AND reason='publishing')`;
// Private benchmarks have different lengths and delivery methods. They
// consume real credits but must not set playback priorities or wait times.
const recentRecordings = `SELECT chars, duration, ended-started ms FROM ledger
  WHERE state='done' AND chars>0 AND ended>started AND started>=?
  AND job NOT GLOB 'private/*' ORDER BY started DESC LIMIT 30`;
const priorities = ["stall", "start", "prefetch"];
const heartbeat = 30000,
  lease = 660000,
  day = 86400000;
export const scheduler = (env) =>
  env.POOL.get(env.POOL.idFromName("elevenlabs:primary"));
export function pool(env) {
  const stub = scheduler(env);
  return async (method, body = {}) => {
    const response = await stub.fetch("https://internal/" + method, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error("Scheduler unavailable");
    return response.json();
  };
}
// Resume only with a new timing table and a digest of the full packet.
// All listeners share the same snapshot and digest, including late joins.
export async function previewResponse(entry, skip) {
  const { bytes, prefix } = entry;
  const header = 4 + new DataView(bytes).getUint32(0);
  if (
    Number.isInteger(skip) &&
    skip > 32 &&
    skip % 2 === 0 &&
    header + skip < bytes.byteLength
  ) {
    if (!entry.digest)
      entry.digest = await crypto.subtle.digest("SHA-256", bytes);
    return new Response(
      new Blob([
        entry.digest,
        new Uint8Array(bytes, 0, header),
        new Uint8Array(bytes, header + skip),
      ]),
      {
        headers: {
          "Content-Type": prefix
            ? "application/x-tpr-prefix-delta"
            : "application/x-tpr-group-delta",
        },
      },
    );
  }
  return new Response(bytes, {
    headers: {
      "Content-Type": prefix
        ? "application/x-tpr-prefix"
        : "application/octet-stream",
    },
  });
}

// The single-edition switch remains compatible with earlier pilots.
export function streamLimit(env) {
  const limit = Number(
    env?.STREAM_MAX_CHARS ?? (env?.STREAM_EDITION ? 4500 : 0),
  );
  return Number.isInteger(limit) && limit > 0 && limit <= 4500 ? limit : 0;
}
export function streamEnabled(env, id, chars) {
  return (
    chars > 0 &&
    chars <= streamLimit(env) &&
    (!env.STREAM_EDITION || env.STREAM_EDITION === id)
  );
}

export class CapacityPool {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.bookChanged = (id, state) => {
      this.notifyRecordings();
      const outcome =
        state === "blocked"
          ? "failure"
          : state === "superseded"
            ? "cancel"
            : "success";
      operation(
        env,
        ctx,
        "audio",
        "document.completion",
        null,
        id,
      )(outcome, { state:state==="idle"?"partial":state });
    };
    this.q = (sql, ...args) => ctx.storage.sql.exec(sql, ...args).toArray();
    initializeBooks(this.q);
    initializeWindows(this.q);
    this.q(
      "CREATE TABLE IF NOT EXISTS legacy_requests(hour INTEGER PRIMARY KEY,n INTEGER)",
    );
    this.q(`CREATE TABLE IF NOT EXISTS upgrades(
      id TEXT PRIMARY KEY, doc TEXT, version TEXT, position INTEGER, hits INTEGER,
      touched INTEGER, due INTEGER, token TEXT, failures INTEGER DEFAULT 0)`);
    this.q("CREATE INDEX IF NOT EXISTS upgrade_due ON upgrades(due)");
    this.q(
      "CREATE TABLE IF NOT EXISTS upgrade_cost(token TEXT PRIMARY KEY,version TEXT)",
    );
    this.q(`CREATE TABLE IF NOT EXISTS jobs(
     job TEXT PRIMARY KEY, state TEXT, created INTEGER, expires INTEGER, ready INTEGER,
     priority INTEGER, token TEXT, deadline INTEGER, tries INTEGER DEFAULT 0,
     owner TEXT, chars INTEGER, doc TEXT, idx INTEGER, reason TEXT)`);
    this.q("CREATE INDEX IF NOT EXISTS waiting ON jobs(state,created)");
    this.q("CREATE INDEX IF NOT EXISTS owner_demand ON jobs(owner,state)");
    this.q(`CREATE TABLE IF NOT EXISTS ledger(
     token TEXT PRIMARY KEY, job TEXT, started INTEGER, ended INTEGER, state TEXT,
     chars INTEGER, actual INTEGER, duration REAL, request_id TEXT, failure TEXT)`);
    // Keep the short-lived document association separate from billing history.
    this.q(`CREATE TABLE IF NOT EXISTS recording_activity(
      token TEXT PRIMARY KEY, doc TEXT, version TEXT, started INTEGER)`);
    this.q("CREATE INDEX IF NOT EXISTS activity_started ON recording_activity(started)");
    this.q("CREATE INDEX IF NOT EXISTS ledger_state ON ledger(state,started)");
    this.q("CREATE INDEX IF NOT EXISTS accounting ON ledger(started)");
    this.q(
      "CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, capacity INTEGER, observed INTEGER, budget INTEGER, enabled INTEGER, resume INTEGER)",
    );
    this.q(`CREATE TABLE IF NOT EXISTS playback(
      minute INTEGER PRIMARY KEY, played INTEGER, reused INTEGER, starts INTEGER,
      latency INTEGER, transitions INTEGER, stalls INTEGER, stalled INTEGER, fallback INTEGER)`);
    // Minute counts only. Negative buckets are terminal outcomes before
    // first claim. Nonnegative buckets round the first wait up to seconds.
    this.q(`CREATE TABLE IF NOT EXISTS admissions(
      minute INTEGER, priority INTEGER, bucket INTEGER, n INTEGER,
      PRIMARY KEY(minute,priority,bucket))`);
    this.q("CREATE INDEX IF NOT EXISTS demand_expiry ON jobs(state,expires)");
    this.q(`CREATE TABLE IF NOT EXISTS releases(
      token TEXT PRIMARY KEY, job TEXT, doc TEXT, idx TEXT, due INTEGER, tries INTEGER DEFAULT 0)`);
    this.q(
      "CREATE INDEX IF NOT EXISTS release_due ON releases(due) WHERE tries<3",
    );
    this.q(
      "CREATE TABLE IF NOT EXISTS polls(job TEXT PRIMARY KEY, receipt TEXT UNIQUE)",
    );
    this.q(
      "CREATE TRIGGER IF NOT EXISTS clear_poll AFTER DELETE ON jobs BEGIN DELETE FROM polls WHERE job=old.job; END",
    );
    // A job owns its passages only while offered, running or awaiting
    // publication. The job lifetime bounds cleanup even if publication fails.
    this.q(
      "CREATE TABLE IF NOT EXISTS job_passages(job TEXT NOT NULL, fp TEXT NOT NULL, PRIMARY KEY(job,fp))",
    );
    // A partially recorded group must remain a batch boundary across editions.
    this.q("CREATE TABLE IF NOT EXISTS split_groups(fp TEXT PRIMARY KEY)");
    this.q("CREATE INDEX IF NOT EXISTS by_passage ON job_passages(fp,job)");
    this.q(
      "CREATE TRIGGER IF NOT EXISTS clear_passages AFTER DELETE ON jobs BEGIN DELETE FROM job_passages WHERE job=old.job; END",
    );
    // Preserve every occurrence, even when one group repeats in a batch.
    this.q(
      "CREATE TABLE IF NOT EXISTS stream_parts(job TEXT NOT NULL, part TEXT NOT NULL, fp TEXT NOT NULL, PRIMARY KEY(job,part))",
    );
    this.q(
      "CREATE TRIGGER IF NOT EXISTS clear_stream_parts AFTER DELETE ON jobs BEGIN DELETE FROM stream_parts WHERE job=old.job; END",
    );
    // A shared receipt has no listener identity. Track only the last live
    // deadline per foreground intent. Prefetch needs just the job deadline.
    this.q(`CREATE TABLE IF NOT EXISTS foreground(
      job TEXT, intent INTEGER, until_ms INTEGER, PRIMARY KEY(job,intent))`);
    this.q(
      "CREATE INDEX IF NOT EXISTS foreground_expiry ON foreground(until_ms)",
    );
    this.q(
      "CREATE TRIGGER IF NOT EXISTS clear_foreground AFTER DELETE ON jobs BEGIN DELETE FROM foreground WHERE job=old.job; END",
    );
    // Carry active reservations across the first upgrade. On restart never
    // extend an existing deadline with another listener's background poll.
    this.q(`INSERT OR IGNORE INTO foreground(job,intent,until_ms)
      SELECT job,priority,expires FROM jobs
      WHERE state IN ('waiting','offered','running') AND priority<2`);
    // Keep settings compatible with earlier Workers during a rollback.
    this.q(
      "CREATE TABLE IF NOT EXISTS provider_hold(id INTEGER PRIMARY KEY, cause TEXT, until_ms INTEGER)",
    );
    // A previous version could leave overlapping offers in the queue.
    this.clearHeld(Date.now());
    if (env?.ADAPTIVE === "1") retireWindows(this.q,Date.now());
    else this.q("UPDATE books SET state='superseded',due=NULL,token=NULL WHERE state='idle'");
    this.networks = new Map();
    this.q("INSERT OR IGNORE INTO settings VALUES(1,1,NULL,NULL,1,0)");
  }
  // Retain only minute totals. Network buckets stay in memory for one minute.
  measure({ network, values }, now) {
    const minute = Math.floor(now / 60000);
    if (
      !Array.isArray(values) ||
      values.length !== 8 ||
      !values.every(
        (v, i) =>
          Number.isSafeInteger(v) &&
          v >= 0 &&
          v <= [720000, 720000, 1, 600000, 256, 256, 600000, 1][i],
      ) ||
      values[1] > values[0] ||
      values[5] > values[4] ||
      (!values[2] && values[3]) ||
      (!values[5] && values[6])
    )
      return { accepted: false };
    if (this.minute !== minute) {
      this.networks.clear();
      this.minute = minute;
      this.q("DELETE FROM playback WHERE minute<=?", minute - 1440);
    }
    const count = this.networks.get(network) ?? 0;
    if (count >= 120 || (!count && this.networks.size >= 10000))
      return { accepted: false };
    this.networks.set(network, count + 1);
    this.q(
      `INSERT INTO playback VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(minute) DO UPDATE SET played=played+excluded.played,reused=reused+excluded.reused,
      starts=starts+excluded.starts,latency=latency+excluded.latency,transitions=transitions+excluded.transitions,
      stalls=stalls+excluded.stalls,stalled=stalled+excluded.stalled,fallback=fallback+excluded.fallback`,
      minute,
      ...values,
    );
    return { accepted: true };
  }
  totals(now, minutes) {
    return this.q(
      `SELECT sum(played) played,sum(reused) reused,sum(starts) starts,sum(latency) latency,
      sum(transitions) transitions,sum(stalls) stalls,sum(stalled) stalled,sum(fallback) fallback
      FROM playback WHERE minute>?`,
      Math.floor(now / 60000) - minutes,
    )[0];
  }
  pressure(now, slots, includeOffers = false) {
    const stats = this.totals(now, 5);
    const rate = this.q(
      `SELECT sum(duration)*1000.0/nullif(sum(ms),0) speed,
       avg(ms) ms,count(*) samples FROM (${recentRecordings}) WHERE duration>0`,
      now - day,
    )[0];
    const backlog = this.q(
      `SELECT count(*) n,min(created) oldest FROM jobs WHERE priority<3 AND ${includeOffers ? "state IN ('waiting','offered')" : "state='waiting'"} AND expires>?`,
      now,
    )[0];
    const speed = rate.samples >= 3 ? rate.speed : null;
    const demand = (stats.played - stats.reused) / 300000;
    const reasons = [];
    if (backlog.n >= slots) {
      if (now - backlog.oldest > 15000) reasons.push("age");
      if (speed > 0 && demand >= speed * slots * 0.8) reasons.push("demand");
      if (stats.transitions >= 20 && stats.stalls / stats.transitions > 0.05)
        reasons.push("stalls");
    }
    return {
      stressed: reasons.length > 0,
      reasons,
      speed,
      samples: rate.samples,
      ms: rate.samples >= 3 ? rate.ms : null,
      demand,
    };
  }
  get config() {
    return this.q(
      "SELECT settings.*, cause AS hold, until_ms AS retryAt FROM settings LEFT JOIN provider_hold USING(id)",
    )[0];
  }
  limits(now, recheck = false) {
    const c = this.config;
    const slots = Math.min(
      // After a long provider outage, one fresh request tests recovery.
      // A timer never initiates a paid probe.
      c.hold ? 1 : accountCeiling,
      c.observed ?? c.capacity,
      c.capacity,
    );
    // Polls and new arrivals share one UTC-day total between ledger changes.
    // A paid claim always reads SQLite again, even after a process restart
    // or rollback. A lease expiry keeps the same reservation as running.
    const since = now - (now % day);
    if (c.budget != null && (recheck || this.reservations?.since !== since)) {
      const { n } = this.q(
        `SELECT coalesce(sum(chars),0) n FROM ledger WHERE started>=? AND ${reserved}`,
        since,
      )[0];
      this.reservations = { since, spent: n };
    }
    return {
      slots,
      enabled: !!c.enabled && now >= c.resume,
      paused: !c.enabled,
      remaining:
        c.budget == null ? Infinity : c.budget - this.reservations.spent,
    };
  }
  clearHeld(now) {
    this.forecast = null;
    this.clearUnclaimed(
      now,
      false,
      ` AND job IN (SELECT job FROM job_passages WHERE fp IN (SELECT fp FROM (${heldPassages})))`,
    );
  }
  clearUnclaimed(now, expired, scope = "", ...bindings) {
    const minute = Math.floor(now / 60000);
    const filter =
      "state IN ('waiting','offered')" +
      (expired ? " AND expires<=?" : "") +
      scope;
    const args = expired ? [now, ...bindings] : bindings;
    this.q(
      `INSERT INTO admissions(minute,priority,bucket,n)
       SELECT ?,priority,?,count(*) FROM jobs
       WHERE ${filter} AND owner!='admin' AND tries=0 GROUP BY priority
       ON CONFLICT(minute,priority,bucket) DO UPDATE SET n=n+excluded.n`,
      minute,
      expired ? -1 : -2,
      ...args,
    );
    this.q("DELETE FROM jobs WHERE " + filter, ...args);
  }
  // Outstanding public demand is invisible in percentiles of completed waits.
  // Count offers until claim and omit expired, retried and private work.
  backlog(now) {
    const rows = this.q(
      `SELECT priority,count(*) pending,min(created) oldest,
         count(CASE WHEN created<? THEN 1 END) overTen
       FROM jobs WHERE state IN ('waiting','offered') AND expires>?
       AND owner!='admin' AND tries=0 GROUP BY priority`,
      now - 600000,
      now,
    );
    return priorities.map((intent, priority) => {
      const row = rows.find((r) => r.priority === priority);
      return {
        intent,
        pending: row?.pending ?? 0,
        oldestSeconds: row
          ? Math.max(0, Math.floor((now - row.oldest) / 1000))
          : null,
        overTen: row?.overTen ?? 0,
      };
    });
  }
  admissions(now) {
    const rows = this.q(
      `SELECT priority,bucket,sum(n) n FROM admissions
       WHERE minute>? GROUP BY priority,bucket ORDER BY bucket`,
      Math.floor(now / 60000) - 1440,
    );
    return priorities.map((intent, priority) => {
      let admitted = 0,
        overTen = 0,
        legacyOverflow = false,
        expired = 0,
        cleared = 0;
      for (const row of rows) {
        if (row.priority !== priority) continue;
        if (row.bucket === -1) expired += row.n;
        else if (row.bucket === -2) cleared += row.n;
        else {
          admitted += row.n;
          if (row.bucket > 600) overTen += row.n;
          if (row.bucket === 601) legacyOverflow = true;
        }
      }
      let rank = Math.ceil(admitted * 0.95);
      let p95 = null;
      for (const row of rows) {
        if (row.priority !== priority || row.bucket < 0) continue;
        rank -= row.n;
        if (rank <= 0) {
          // Older workers stored all long waits as 601. Avoid implying
          // minute precision until those unknown durations age out.
          p95 = legacyOverflow && row.bucket > 600 ? 601 : row.bucket;
          break;
        }
      }
      return { intent, admitted, expired, cleared, p95, overTen };
    });
  }
  expire(now) {
    if (this.env?.ADAPTIVE === "1") retireWindows(this.q,now);
    const minute = Math.floor(now / 60000);
    if (this.admissionMinute !== minute) {
      this.q("DELETE FROM admissions WHERE minute<=?", minute - 1440);
      this.q("DELETE FROM generated_groups WHERE started<?",now-30*day);
      this.admissionMinute = minute;
    }
    // A worker may have died after being charged. Never infer failure from silence.
    this.q(
      "UPDATE ledger SET state='uncertain',failure='lease_expired',ended=? WHERE state='running' AND started<=?",
      now,
      now - lease,
    );
    const lost = this.q(
      "UPDATE jobs SET owner=NULL,state='uncertain',reason='lease_expired' WHERE state='running' AND deadline<=? RETURNING job",
      now,
    );
    if (lost.length) this.clearHeld(now);
    this.q(
      "UPDATE jobs SET state='waiting',token=NULL WHERE state='offered' AND deadline<=?",
      now,
    );
    // Drop stale boosts before ranking or claiming an offer, retaining
    // the original queue age, receipt, and any live lower-priority demand.
    if (
      this.q("SELECT 1 FROM foreground WHERE until_ms<=? LIMIT 1", now).length
    ) {
      this.q(
        `UPDATE jobs SET priority=coalesce(
        (SELECT min(intent) FROM foreground WHERE job=jobs.job AND until_ms>?),2)
        WHERE job IN (SELECT job FROM foreground WHERE until_ms<=?)
        AND ((state IN ('waiting','offered') AND expires>?) OR state='running')`,
        now,
        now,
        now,
      );
      this.q("DELETE FROM foreground WHERE until_ms<=?", now);
      this.forecast = null;
    }
    this.clearUnclaimed(now, true);
    // After the ordinary completion window, stop keeping listeners in
    // the queue. Protect only complete groups until their release is
    // acknowledged. A split piece cannot supply the entire parent group.
    const delayed = this.q(
      `UPDATE jobs SET reason='publishing'
       WHERE state='done' AND expires<=? AND reason IS NULL
       AND token IN (SELECT token FROM releases)
       AND EXISTS (SELECT 1 FROM job_passages p WHERE p.job=jobs.job)
       AND CASE WHEN json_valid(idx) THEN coalesce(json_extract(idx,'$[2]'),0)=0 ELSE 0 END
       RETURNING job`,
      now,
    );
    if (delayed.length) this.clearHeld(now);
    this.q(
      `DELETE FROM jobs WHERE state IN ('failed','done') AND expires<=?
       AND (reason IS NOT 'publishing' OR token NOT IN (SELECT token FROM releases))`,
      now,
    );
  }
  enter({ job, owner, chars, doc, idx, priority, passages, parts }, now) {
    const existing = this.q(
      `SELECT jobs.job,state,reason,priority,expires,until_ms FROM jobs
       LEFT JOIN foreground ON foreground.job=jobs.job AND intent=? WHERE jobs.job=?`,
      priority,
      job,
    )[0];
    if (existing?.state === "done")
      return {
        state: existing.reason === "publishing" ? "publishing" : "running",
      };
    if (existing?.state === "running")
      this.refreshDemand(existing, priority, now, 10000);
    if (existing?.state === "failed" && existing.reason?.includes("quota_exceeded"))
      return this.pauseStatus(now);
    if (["uncertain", "failed", "running"].includes(existing?.state))
      return { state: existing.state, reason: existing.reason };
    const { enabled, paused, remaining } = this.limits(now);
    if ((!enabled && (!existing || paused)) || remaining < chars)
      return this.pauseStatus(now);
    if (!existing) {
      if (passages?.length) {
        const held = this.q(
          `SELECT key,max(state='uncertain') billing FROM json_each(?)
           JOIN (${heldPassages}) ON value=fp GROUP BY key ORDER BY key`,
          JSON.stringify(passages),
        );
        const isolated =
          passages.length > 1
            ? this.q(
                "SELECT key FROM json_each(?) JOIN split_groups ON value=fp ORDER BY key",
                JSON.stringify(passages),
              ).map((row) => row.key)
            : [];
        if (held.length || isolated.length)
          return {
            ...(isolated.length ? { isolated } : {}),
            state: !held.length
              ? "split"
              : held.some((row) => row.billing)
                ? "uncertain"
                : "publishing",
            blocked: held.map((row) => row.key),
          };
      }
      // Limit outstanding distinct requests per rotating anonymous network key.
      if (
        this.q(
          "SELECT count(*) n FROM jobs WHERE state IN ('waiting','offered') AND owner=?",
          owner,
        )[0].n >= 4
      )
        return { state: "busy" };
      this.q(
        "INSERT INTO jobs(job,state,created,expires,ready,priority,owner,chars,doc,idx) VALUES(?,'waiting',?,?,?,?,?,?,?,?)",
        job,
        now,
        now + (priority === 3 ? day : heartbeat),
        now,
        priority,
        owner,
        chars,
        doc,
        idx,
      );
      if (passages?.length)
        this.q(
          "INSERT OR IGNORE INTO job_passages(job,fp) SELECT ?,value FROM json_each(?)",
          job,
          JSON.stringify(passages),
        );
      if (parts?.length && parts.length === passages?.length)
        this.q(
          "INSERT INTO stream_parts(job,part,fp) SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)",
          job,
          JSON.stringify(parts.map((part, i) => [part, passages[i]])),
        );
      this.foreground(job, priority, now);
    } else {
      this.refreshDemand(existing, priority, now, 0);
    }
    return { state: "waiting" };
  }
  // Forecast all active receipts. When congested, offer starts and prefetches
  // near a poll so abandoned work rarely wins the next free slot. Preserve
  // stalled playback and restore ordinary eligibility after two typical calls
  // (bounded to 60–120 s) so slower polling cannot starve a waiting listener.
  ranked(now, slots, remaining, limit, mode = "forecast") {
    const includeOffers = mode === "claim";
    const { stressed, ms } = this.pressure(now, slots, includeOffers);
    const confirm = mode !== "forecast" && stressed;
    const protectAfter = Math.min(120000, Math.max(60000, 2 * (ms ?? 60000)));
    const boost = stressed ? 30000 : 5000;
    const deferAfter = slots > 1 ? now - (stressed ? 30000 : 10000) : now;
    return this.q(
      `SELECT job,chars,priority,state,(priority=2 AND created>?) deferred FROM jobs
       WHERE ${includeOffers ? "state IN ('waiting','offered')" : "state='waiting'"} AND ready<=? AND expires>? AND chars<=? AND ${canStart}
       ${confirm ? `AND (state='offered' OR priority=0 OR created <= ? OR ${canStart})` : ""}
       AND (state='offered' OR job NOT IN (
          ${overlappingJobs}
       ))
       ORDER BY (priority=3), deferred, created+CASE priority WHEN 0 THEN 0 WHEN 1 THEN ? ELSE ? END, rowid LIMIT ?`,
      deferAfter,
      now,
      now,
      Number.isFinite(remaining) ? remaining : 10000,
      now + heartbeat - freshDemand,
      ...(confirm ? [now - protectAfter, now + heartbeat - busyDemand] : []),
      boost,
      boost + 5000,
      limit,
    );
  }
  // This is time to admission, excluding synthesis of the listener's own audio.
  // Don't extrapolate a deep queue, a missed deadline, or an unknown service rate.
  estimate(job, now, limits = this.limits(now)) {
    if (!limits.enabled) return null;
    // Approximate display only. One bounded snapshot per second serves a
    // burst of polls. New arrivals can wait a tick for their first estimate.
    const second = Math.floor(now / 1000);
    if (this.forecast?.second !== second) {
      const waits = new Map();
      this.projectWaits(now, limits, waits);
      this.forecast = { second, waits };
    }
    return this.forecast.waits.get(job) ?? null;
  }
  projectWaits(now, { slots, remaining }, waits) {
    const recent = this.q(
      `SELECT count(*) n,sum(ms)*1.0/sum(chars) cost FROM
      (${recentRecordings})`,
      now - day,
    )[0];
    if (recent.n < 3) return;
    const active = this.q(
      `SELECT jobs.chars,ledger.started FROM jobs LEFT JOIN ledger ON ledger.token=jobs.token WHERE jobs.state IN ('running','offered')`,
    );
    const lanes = active.map(
      (row) =>
        row.chars * recent.cost - (row.started == null ? 0 : now - row.started),
    );
    if (lanes.length > slots || lanes.some((ms) => ms <= 0)) return;
    while (lanes.length < slots) lanes.push(0);
    let budget =
      remaining -
      active.reduce((n, row) => n + (row.started == null ? row.chars : 0), 0);
    for (const row of this.ranked(now, slots, remaining, 128)) {
      if (row.deferred || row.chars > budget) return;
      const wait = Math.min(...lanes);
      if (wait > 0) waits.set(row.job, Math.ceil(wait / 1000));
      lanes[lanes.indexOf(wait)] += recent.cost * row.chars;
      budget -= row.chars;
    }
  }
  // One anonymous status handle per shared job, separate from paid claim tokens.
  // It can renew live demand but cannot create a job or resurrect a finished one.
  progress(job, now) {
    const row = this.q("SELECT state FROM jobs WHERE job=?", job)[0];
    if (!row || !["running", "offered", "waiting"].includes(row.state))
      return { state: "refresh" };
    let receipt = this.q("SELECT receipt FROM polls WHERE job=?", job)[0]
      ?.receipt;
    if (!receipt) {
      receipt = crypto.randomUUID();
      this.q("INSERT INTO polls VALUES(?,?)", job, receipt);
    }
    return {
      state: row.state,
      receipt,
      seconds: row.state === "waiting" ? this.estimate(job, now) : null,
    };
  }
  // Once a receipt exists, a burst joining the same fresh demand needs no
  // maintenance pass. Use the same two-second window as waiting polls. New
  // priorities, stale heartbeats and expired offers take the full path.
  recentJoin({ job, priority }, now) {
    const row = this.q(
      `SELECT state,receipt,chars FROM jobs JOIN polls USING(job)
       LEFT JOIN foreground ON foreground.job=jobs.job AND intent=?
       WHERE jobs.job=? AND priority<=? AND expires>=?
       AND (?=2 OR until_ms>=?)
       AND (state='waiting' OR (state IN ('running','offered') AND deadline>?))`,
      priority,
      job,
      priority,
      now + heartbeat - 2000,
      priority,
      now + heartbeat - 2000,
      now,
    )[0];
    if (!row) return null;
    const { state, receipt } = row;
    if (state === "running") return { state, receipt, seconds: null };
    const limits = this.limits(now);
    if (limits.paused || limits.remaining < row.chars)
      return this.pauseStatus(now);
    return {
      state,
      receipt,
      seconds: state === "waiting" ? this.estimate(job, now, limits) : null,
    };
  }
  pauseStatus(now) {
    const c = this.config;
    return c.hold === "credits" && now < c.retryAt
      ? { state: "paused", reason: "credits" }
      : { state: "paused" };
  }
  renew({ receipt, priority }, now) {
    const row = this.q(
      `SELECT jobs.job,state,chars,expires,priority,deadline,until_ms FROM polls JOIN jobs USING(job)
       LEFT JOIN foreground ON foreground.job=jobs.job AND intent=? WHERE receipt=?`,
      priority,
      receipt,
    )[0];
    if (!row || row.state === "failed") {
      const c = this.config;
      if (c.hold && now < c.retryAt) return this.pauseStatus(now);
    }
    if (!row || !["running", "offered", "waiting"].includes(row.state))
      return { state: "refresh" };
    // A slow rejection may return after the original heartbeat. Preserve
    // demand and priority for a bounded retry without extending the paid
    // attempt's lease. Shared listeners write at most once per ten seconds
    // unless playback reaches the passage and promotes it.
    if (row.state === "running") {
      if (row.deadline <= now) return { state: "refresh" };
      this.refreshDemand(row, priority, now, 10000);
      return { state: "running", receipt, seconds: null };
    }
    // A late heartbeat cannot revive an expired waiting or offered ticket.
    if (row.expires <= now) return { state: "refresh" };
    const limits = this.limits(now);
    if (limits.paused || limits.remaining < row.chars)
      return this.pauseStatus(now);
    this.refreshDemand(row, priority, now, 2000);
    return {
      state: row.state,
      receipt,
      seconds:
        row.state === "waiting" ? this.estimate(row.job, now, limits) : null,
    };
  }
  foreground(job, priority, now) {
    if (priority < 2)
      this.q(
        "INSERT OR REPLACE INTO foreground VALUES(?,?,?)",
        job,
        priority,
        now + heartbeat,
      );
  }
  refreshDemand(row, priority, now, interval) {
    const refreshIntent =
      priority < 2 &&
      (row.until_ms == null || row.until_ms - now < heartbeat - interval);
    if (refreshIntent) this.foreground(row.job, priority, now);
    if (row.priority > priority) this.forecast = null;
    if (
      refreshIntent ||
      row.priority > priority ||
      row.expires - now < heartbeat - interval
    ) {
      this.q(
        "UPDATE jobs SET expires=?,priority=min(priority,?) WHERE job=?",
        now + heartbeat,
        priority,
        row.job,
      );
    }
  }
  // Never displace an interactive request. A submitted provider call keeps
  // its lease. Recheck at claim because the queue can delay an offer.
  backgroundBlocked(job = "") {
    const config = this.config;
    const slots = Math.min(
      accountCeiling,
      config.capacity,
      config.observed ?? config.capacity,
    );
    // Reserve two seats for new starts at our five-call allocation. Smaller
    // accounts always retain at least one usable background seat while idle.
    const active = this.q(
      "SELECT count(*) n FROM jobs WHERE job!=? AND state IN ('running','offered')",
      job,
    )[0].n;
    return (
      config.hold ||
      active >= Math.max(1, slots - 2) ||
      this.q(
        `SELECT 1 FROM jobs WHERE job!=? AND
      ((priority<3 AND state='waiting') OR (priority=3 AND state IN ('running','offered'))) LIMIT 1`,
        job,
      ).length > 0
    );
  }
  offer(now) {
    const { enabled, slots, remaining } = this.limits(now);
    if (!enabled) return [];
    let free =
      slots -
      this.q(
        "SELECT count(*) n FROM jobs WHERE state IN ('running','offered')",
      )[0].n;
    if (free <= 0) return [];
    const offers = [];
    // Each offer can make overlapping batches ineligible in this very pump.
    while (free > 0) {
      const [row] = this.ranked(now, slots, remaining, 1, "offer");
      if (!row) break;
      if (row.priority === 3 && this.backgroundBlocked()) break;
      if(this.env?.ADAPTIVE==="1" && slots>=3 && row.priority===2 &&
         this.q("SELECT count(*) n FROM jobs WHERE priority>=2 AND state IN ('offered','running')")[0].n>=slots-2) break;
      if (row.priority === 2 && free === 1) {
        // Keep the final seat for a foreground job that would normally win
        // but is between polls. Ageing still lets an older prefetch proceed.
        if (
          row.deferred ||
          this.ranked(now, slots, remaining, 1)[0]?.priority < 2
        )
          break;
      }
      const token = crypto.randomUUID();
      this.q(
        "UPDATE jobs SET token=?,state='offered',deadline=? WHERE job=?",
        token,
        now + heartbeat,
        row.job,
      );
      offers.push({ token, job: row.job });
      free--;
    }
    if (offers.length) this.forecast = null;
    return offers;
  }
  displaced(row, now, slots, remaining, seats) {
    const top = this.ranked(now, slots, remaining, seats, "claim");
    return (
      !top.some((candidate) => candidate.job === row.job) &&
      top.some(
        (candidate) =>
          candidate.state === "waiting" && candidate.priority < row.priority,
      )
    );
  }
  claim({ job, token }, now) {
    const row = this.q(
      `SELECT *,${canStart} fresh FROM jobs WHERE job=? AND token=? AND state='offered' AND expires>? AND deadline>?`,
      now + heartbeat - freshDemand,
      job,
      token,
      now,
      now,
    )[0];
    if (!row) return null;
    const { enabled, slots, remaining } = this.limits(now, true);
    this.forecast = null;
    if (
      job.startsWith(trialRoot) &&
      this.q("SELECT 1 FROM ledger WHERE job=?", job).length
    )
      return null;
    // Queue delivery can lag behind new arrivals or a listener reaching
    // their prefetch. Recheck the still-unpaid seats in the same SQLite
    // turn as the claim. Keep the displaced job's age, receipt and retries.
    const seats =
      slots - this.q("SELECT count(*) n FROM jobs WHERE state='running'")[0].n;
    if (
      !enabled ||
      !row.fresh ||
      (row.priority === 3 && this.backgroundBlocked(job)) ||
      row.chars > remaining ||
      seats <= 0 ||
      (row.priority > 0 && this.displaced(row, now, slots, remaining, seats))
    ) {
      this.q("UPDATE jobs SET state='waiting',token=NULL WHERE job=?", job);
      return null;
    }
    this.q(
      "UPDATE jobs SET state='running',deadline=?,tries=tries+1 WHERE job=?",
      now + lease,
      job,
    );
    this.reservations = null;
    this.q(
      "INSERT INTO ledger(token,job,started,state,chars) VALUES(?,?,?,'running',?)",
      token,
      job,
      now,
      row.chars,
    );
    if (
      typeof row.idx === "string" &&
      row.idx.startsWith("[") &&
      row.owner !== "admin" &&
      !job.startsWith(trialRoot)
    ) {
      const generation = JSON.parse(row.idx)?.[6];
      if (generation === "v1" || generation === "v2") {
        this.q("DELETE FROM recording_activity WHERE started<?", now - 3600000 - lease);
        this.q("INSERT INTO recording_activity VALUES(?,?,?,?)", token, row.doc, generation, now);
        if(this.env?.ADAPTIVE==="1"){
          const info=JSON.parse(row.idx);
          const [first,last]=info[9]??info[4]??[info[0],info[0]+1];
          this.q("INSERT INTO generated_groups VALUES(?,?,?,?,NULL,?)",token,generation+"/"+row.doc,first,last,now);
        }
      }
      if (generation)
        this.q(
          "INSERT INTO ready_claims SELECT ? FROM books WHERE id=? AND state='ready'",
          token,
          generation + "/" + row.doc,
        );
    }
    if (row.priority === 3) {
      const purpose = JSON.parse(row.idx)[8];
      this.q(
        "INSERT INTO book_cost VALUES(?,?)",
        token,
        purpose === "completion" ? "completion" : "upgrade",
      );
    }
    if (row.priority === 3 && JSON.parse(row.idx)[8] !== "completion")
      this.q(
        "INSERT INTO upgrade_cost VALUES(?,?)",
        token,
        JSON.parse(row.idx)[6],
      );
    if (row.tries === 0 && row.owner !== "admin") {
      const seconds = Math.max(0, Math.ceil((now - row.created) / 1000));
      this.q(
        `INSERT INTO admissions VALUES(?,?,?,1)
         ON CONFLICT(minute,priority,bucket) DO UPDATE SET n=n+1`,
        Math.floor(now / 60000),
        row.priority,
        seconds <= 600 ? seconds : 60 * Math.ceil(seconds / 60),
      );
    }
    const passages = this.q("SELECT fp FROM job_passages WHERE job=?", job).map(
      (r) => r.fp,
    );
    if (passages.length && JSON.parse(row.idx)?.[2] > 0) {
      // An overlapping batch could have joined while this piece waited.
      // Retire its unpaid offer so it must replan around the split group.
      const added = this.q(
        "INSERT OR IGNORE INTO split_groups SELECT fp FROM job_passages WHERE job=? RETURNING fp",
        job,
      );
      if (added.length)
        this.clearUnclaimed(
          now,
          false,
          " AND job IN (SELECT job FROM job_passages WHERE fp IN (SELECT fp FROM job_passages WHERE job=?))",
          job,
        );
    }
    return {
      doc: row.doc,
      idx: row.idx,
      ...(passages.length ? { passages } : {}),
    };
  }
  finish(
    {
      job,
      token,
      failure = null,
      actual = null,
      maximum = null,
      requestId = null,
      duration = null,
      cached = false,
      replan = false,
      notSubmitted = false,
      retryAfter = 0,
    },
    now,
  ) {
    const row = this.q(
      "SELECT * FROM jobs WHERE job=? AND token=? AND state='running'",
      job,
      token,
    )[0];
    if (!row) return false;
    // Only the owner of a live claim can settle its reservation. A duplicate
    // queue delivery never generates a second settlement event.
    const settled = (outcome, charge_state) => {
      operation(
        this.env,
        this.ctx,
        "audio",
        "generation.settled",
        null,
        job,
      )(outcome, {
        retry_count: Math.min(100, Math.max(0, row.tries - 1)),
        charge_state,
      });
    };
    this.forecast = null;
    if (notSubmitted && failure) {
      // The consumer failed before entering the provider. Apply the normal
      // failure cooldown, without charging a reservation or retrying.
      this.reservations = null;
      this.q(
        "UPDATE ledger SET ended=?,state='not_submitted',failure=? WHERE token=?",
        now,
        failure,
        token,
      );
      this.q(
        "UPDATE jobs SET owner=NULL,state='failed',reason=?,expires=? WHERE job=?",
        failure,
        now + 300000,
        job,
      );
      settled("failure", "not_submitted");
      return true;
    }
    if (replan) {
      // The original request never reached the provider and produced no
      // master to publish. Release all shared polls for fresh resolution.
      this.reservations = null;
      this.q(
        "UPDATE ledger SET ended=?,state='cached' WHERE token=?",
        now,
        token,
      );
      this.q("DELETE FROM jobs WHERE job=?", job);
      settled("cancel", "cached");
      return true;
    }
    if (Number.isInteger(maximum) && maximum > 0)
      this.q("UPDATE settings SET observed=?", maximum);
    // A positive cost contradicts an ordinary unbilled rejection. Preserve
    // the reservation and require reconciliation even on a retryable 429.
    const rejected = !(actual > 0) && /^provider_4(?!08)\d\d_/.test(failure);
    const rate = failure?.startsWith("provider_429_");
    const exhausted = failure?.includes("quota_exceeded");
    const delay = Math.max(2000 * 2 ** (row.tries - 1), retryAfter * 1000);
    const credentials =
      failure?.startsWith("provider_401_") ||
      failure?.startsWith("provider_403_");
    const hold = exhausted
      ? "credits"
      : credentials
        ? "access"
        : rate && delay >= heartbeat
          ? "rate"
          : null;
    if (hold || rate) {
      const until =
        now + Math.max(exhausted ? 300000 : credentials ? 60000 : 0, delay);
      this.q("UPDATE settings SET resume=max(resume,?)", until);
      if (hold) {
        this.q(
          `INSERT INTO provider_hold VALUES(1,?,?) ON CONFLICT(id) DO UPDATE
          SET cause=excluded.cause,until_ms=excluded.until_ms WHERE excluded.until_ms>=provider_hold.until_ms`,
          hold,
          until,
        );
        // Waiters switch to device speech. Neither queued tickets nor old
        // heartbeats may spend credits when the account becomes usable again.
        this.clearUnclaimed(now, false);
      }
    }
    if (!failure && !cached) {
      // A successful response from before the outage cannot clear a newer hold.
      this.q(
        "DELETE FROM provider_hold WHERE until_ms<=(SELECT started FROM ledger WHERE token=?)",
        token,
      );
    }
    const outcome = cached
      ? "cached"
      : !failure
        ? "done"
        : rejected
          ? "rejected"
          : "uncertain";
    const canceledRetry =
      rate && row.reason === "admin_paused" && row.tries < 3;
    const state =
      rejected &&
      rate &&
      !canceledRetry &&
      !job.startsWith(trialRoot) &&
      !hold &&
      row.tries < 3 &&
      !(this.config.retryAt > now)
        ? "waiting"
        : rejected
          ? "failed"
          : outcome === "cached"
            ? "done"
            : outcome;
    this.reservations = null;
    this.q(
      "UPDATE ledger SET ended=?,state=?,failure=?,actual=?,duration=?,request_id=? WHERE token=?",
      now,
      outcome,
      failure,
      actual,
      duration,
      requestId,
      token,
    );
    this.q(
      "UPDATE jobs SET owner=CASE WHEN ?='waiting' THEN owner END,state=?,reason=?,ready=?,expires=? WHERE job=?",
      state,
      state,
      failure,
      now + delay,
      state === "waiting"
        ? row.expires
        : hold || canceledRetry
          ? this.config.resume
          : now + (state === "failed" ? 300000 : 30000),
      job,
    );
    // Drop intersecting unpaid work before pumping. Existing receipts
    // will refresh and can resolve a narrower unaffected run.
    if (state === "uncertain") this.clearHeld(now);
    // Same synchronous SQLite transaction as the successful completion.
    if (state === "done" && !job.startsWith(trialRoot))
      this.q(
        "INSERT INTO releases(token,job,doc,idx,due) VALUES(?,?,?,?,?)",
        token,
        job,
        row.doc,
        row.idx,
        now,
      );
    settled(
      outcome === "uncertain" ? "unknown" : rejected ? "failure" : "success",
      outcome === "done"
        ? actual == null
          ? "unmeasured"
          : "reported"
        : outcome,
    );
    return true;
  }
  configure({ capacity, budget, enabled }, now = Date.now()) {
    if (
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > accountCeiling ||
      !(budget === null || (Number.isSafeInteger(budget) && budget >= 0)) ||
      typeof enabled !== "boolean"
    )
      return { error: "Invalid controls" };
    this.q(
      "UPDATE settings SET capacity=?,budget=?,enabled=?",
      capacity,
      budget,
      Number(enabled),
    );
    this.forecast = null;
    if (!enabled) {
      this.clearUnclaimed(now, false);
      // A submitted call may still succeed and publish, but a delayed 429
      // must not restore pre-pause work when the switch is turned back on.
      this.q("UPDATE jobs SET reason='admin_paused' WHERE state='running'");
    }
    return this.config;
  }
  reconcile({ token, decision }) {
    if (!["confirmed_unbilled", "confirmed_billed"].includes(decision))
      return { error: "Missing billing evidence" };
    const row = this.q(
      "SELECT job FROM ledger WHERE token=? AND state='uncertain'",
      token,
    )[0];
    if (!row) return { error: "No open attempt" };
    this.forecast = null;
    this.reservations = null;
    this.q("UPDATE ledger SET state=? WHERE token=?", decision, token);
    if (decision === "confirmed_unbilled")
      this.q("DELETE FROM jobs WHERE token=? AND state='uncertain'", token);
    return { ok: true };
  }
  // A repair can only redeliver an existing expired publication. Never call
  // offer(), claim(), or pump() here, including while paid work is paused.
  async republish({ token, due }, now) {
    if (typeof token !== "string" || !Number.isSafeInteger(due) || due > now)
      return { error: "Invalid publication" };
    const row = this.q(
      `UPDATE releases SET due=?,tries=tries+1
      WHERE token=? AND due=? AND tries>=3
      RETURNING token,job,doc,idx`,
      now + 900000,
      token,
      due,
    )[0];
    if (!row) return { error: "Refresh publication status" };
    try {
      await this.env.JOBS.send({ kind: "release", ...row });
    } catch {
      this.q(
        "UPDATE releases SET due=?,tries=tries-1 WHERE token=? AND due=?",
        due,
        token,
        now + 900000,
      );
      return { error: "Queue unavailable" };
    }
    return { ok: true };
  }
  usage(now) {
    // Use the full rolling ledger, including attempts outside the recent
    // table. The admission budget has a distinct UTC-midnight boundary.
    const [row] = this.q(
      `SELECT sum(chars) submitted,sum(actual) reported,
       count(*) attempts,count(actual) measured,sum(duration) seconds,
       coalesce(sum(chars) FILTER (WHERE started>=? AND ${reserved}),0) reservedToday,
       count(*) FILTER (WHERE state='done' AND actual>0) samples,
       sum(actual) FILTER (WHERE state='done' AND actual>0) sampleCredits,
       sum(chars) FILTER (WHERE state='done' AND actual>0) sampleChars,
       coalesce(sum(chars) FILTER (WHERE actual IS NULL AND state IN ('done','confirmed_billed')),0) unpriced,
       coalesce(sum(chars) FILTER (WHERE actual IS NULL AND state IN ('running','uncertain')),0) pendingChars
       FROM ledger WHERE started>=? AND state NOT IN ('cached','not_submitted')`,
      now - (now % day),
      now - day,
    );
    const { sampleCredits, sampleChars, ...usage } = row;
    // Never feed a derived price back into the ledger or admission controls.
    return {
      ...usage,
      estimatedExtra:
        row.samples >= 3 && sampleChars > 0 && row.unpriced > 0
          ? Math.round((sampleCredits * row.unpriced) / sampleChars)
          : null,
    };
  }
  status(now = Date.now()) {
    return {
      overduePublications: this.q(
        "SELECT token,doc,idx,due FROM releases WHERE tries>=3 AND due<=? ORDER BY due LIMIT 25",
        now,
      ).map(({ token, doc, idx, due }) => {
        const [group, , , edit] = JSON.parse(idx);
        return { token, doc, group, due, draft: !!edit };
      }),
      releases: this.q(
        "SELECT count(*) pending,count(CASE WHEN tries>=3 AND due<=? THEN 1 END) overdue FROM releases",
        now,
      )[0],
      // Verify the active object revision separately from edge deployment.
      streaming: {
        protocol: 3,
        sharedGroups: streamLimit(this.env) > 0,
        edition: this.env?.STREAM_EDITION ?? null,
        maxChars: streamLimit(this.env),
        comparisonChars: trialDemand("discourse-stream")?.chars ?? null,
      },
      admissions: this.admissions(now),
      backlog: this.backlog(now),
      overlapWaits: this.q(
        `SELECT count(*) n FROM jobs WHERE state='waiting' AND expires>? AND tries=0
         AND owner!='admin' AND job IN (${overlappingJobs})`,
        now,
      )[0].n,
      playback: this.totals(now, 1440),
      pressure: this.pressure(now, this.limits(now).slots),
      usage: this.usage(now),
      config: {
        ...this.config,
        accountCeiling,
        freshDemandMs: freshDemand,
        busyDemandMs: busyDemand,
        effective: this.limits(now).slots,
      },
      counts: this.q(
        "SELECT state,count(*) n,min(created) oldest FROM jobs GROUP BY state",
      ),
      // Confirmed billed jobs remain protected, but no longer need review.
      // Keep this queue independent of the recent capacity sample.
      billing: {
        open: this.q("SELECT count(*) n FROM ledger WHERE state='uncertain'")[0]
          .n,
        oldest: this.q(
          "SELECT * FROM ledger WHERE state='uncertain' ORDER BY started LIMIT 50",
        ),
      },
      attempts: this.q("SELECT * FROM ledger ORDER BY started DESC LIMIT 100"),
    };
  }
  recordingActivity(now) {
    return this.q(
      `SELECT a.doc, a.version, a.started, l.ended
       FROM recording_activity a JOIN ledger l USING(token)
       WHERE (l.state='running' AND a.started>?) OR (l.state='done' AND l.ended>?)
       ORDER BY l.ended IS NULL DESC, l.ended DESC LIMIT 500`,
      now - lease, now - 3600000,
    );
  }
  async pump(now) {
    const offers = this.offer(now);
    // Retry lost sends and missed acknowledgements independently of billing.
    for (const row of this.q(
      "SELECT token,job,doc,idx FROM releases WHERE tries<3 AND due<=? ORDER BY due LIMIT 5",
      now,
    )) {
      this.q(
        "UPDATE releases SET tries=tries+1,due=? WHERE token=?",
        now + 900000,
        row.token,
      );
      offers.push({ kind: "release", ...row });
    }
    // Plan one window at a time. A queue redelivery uses the same durable
    // job key and cannot create another provider claim.
    let upgradeDue = this.q(
      "SELECT min(due) due FROM upgrades WHERE failures<4",
    )[0].due;
    if (upgradeDue != null && upgradeDue <= now) {
      const limits = this.limits(now);
      if (
        !limits.enabled ||
        this.config.hold ||
        this.backgroundBlocked() ||
        this.q(
          "SELECT 1 FROM jobs WHERE priority=3 AND state='waiting' LIMIT 1",
        ).length
      )
        upgradeDue = now + 30000;
      else {
        const [task] = this.q(
          "SELECT * FROM upgrades WHERE due<=? AND failures<4 ORDER BY hits DESC,touched DESC LIMIT 1",
          now,
        );
        const token = crypto.randomUUID();
        this.q(
          "UPDATE upgrades SET token=?,due=? WHERE id=?",
          token,
          now + 120000,
          task.id,
        );
        offers.push({
          kind: "upgradePlan",
          doc: task.doc,
          id: task.id,
          version: task.version,
          position: task.position,
          token,
        });
        upgradeDue = Math.max(
          now + 1500,
          this.q("SELECT min(due) due FROM upgrades WHERE failures<4")[0].due,
        );
      }
    }
    const bookDue = scheduleBook(
      this.q,
      now,
      !offers.length &&
        this.limits(now).enabled &&
        !this.backgroundBlocked() &&
        !this.q(
          "SELECT 1 FROM jobs WHERE priority=3 AND state='waiting' LIMIT 1",
        ).length,
      offers,
      this.env?.ADAPTIVE==="1",
    );
    const releaseDue = this.q(
      "SELECT min(due) due FROM releases WHERE tries<3",
    )[0].due;
    const next = this.q(
      // A queue ticket may outlive its listeners. Only an already claimed
      // attempt runs to the provider deadline independently of demand.
      `SELECT min(at_ms) due FROM (
         SELECT min(min(expires),?) at_ms FROM jobs WHERE state='waiting'
         UNION ALL SELECT min(min(expires,deadline)) FROM jobs WHERE state='offered'
         UNION ALL SELECT min(deadline) FROM jobs WHERE state='running'
       )`,
      now + 2000,
    )[0].due;
    const due = Math.min(
      next ?? Infinity,
      releaseDue ?? Infinity,
      upgradeDue ?? Infinity,
      bookDue ?? Infinity,
      this.env?.ADAPTIVE==="1" ? (this.q("SELECT min(expires) d FROM listening_windows WHERE expires>?",now)[0].d??Infinity) : Infinity,
    );
    if (Number.isFinite(due)) {
      // Keep an earlier wakeup even across eviction. Replacing it on each
      // arrival postpones maintenance for as long as the burst continues.
      const at = Math.max(now + 100, due);
      const scheduled = await this.ctx.storage.getAlarm();
      if (scheduled == null || scheduled <= now || scheduled > at)
        await this.ctx.storage.setAlarm(at);
    }
    if (offers.length)
      await this.env.JOBS.sendBatch(offers.map((body) => ({ body })));
  }
  async alarm() {
    const now = Date.now();
    this.expire(now);
    await this.pump(now);
  }
  // Best effort only. Eviction or restart just restores normal receipt polling.
  previews = new Map();

  // Only the admin Worker upgrades this internal route. Never put document,
  // provider or account details on the socket. Reads still require fresh auth.
  notifyRecordings() {
    try {
      for (const socket of this.ctx.getWebSockets?.("recordings") ?? []) {
        try {
          if (Date.now() >= socket.deserializeAttachment().until)
            socket.close(1000, "Renew");
          else socket.send("change");
        } catch { /* Disconnected listener. */ }
      }
    } catch { /* Monitoring must never interrupt paid work. */ }
  }

  webSocketMessage(socket, message) {
    if (message !== "ping" || Date.now() >= socket.deserializeAttachment().until)
      socket.close(1000, "Renew");
    else socket.send("pong");
  }

  webSocketClose(socket) { socket.close(1000); }
  webSocketError(socket) { socket.close(1011); }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/recordingStream" && request.method === "GET" &&
        request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server, ["recordings"]);
      server.serializeAttachment({ until: Date.now() + 300000 });
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === "/preview") {
      const buffer = await request.arrayBuffer();
      const token = request.headers.get("X-Attempt");
      const part = url.searchParams.get("part");
      const now = Date.now();
      const row = this.q(
        `SELECT deadline,fp FROM jobs LEFT JOIN stream_parts USING(job)
          WHERE token=? AND state='running' AND deadline>? AND (part=? OR part IS NULL)`,
        token,
        now,
        part,
      )[0];
      if (row) {
        let total = buffer.byteLength;
        for (const [key, entry] of this.previews) {
          if (entry.deadline <= now || key === token + "/" + part)
            this.previews.delete(key);
          else total += entry.size;
        }
        if (total <= 20 * 1024 * 1024)
          this.previews.set(token + "/" + part, {
            ...splitPreview(buffer, request.headers.get("X-PCM-Length")),
            size: buffer.byteLength,
            fp: row.fp,
            prefix: request.headers.get("X-Prefix") === "1",
            deadline: row.deadline,
          });
      }
      return new Response(null, { status: 204 });
    }
    const body = await request.json();
    const now = Date.now();
    const op = new URL(request.url).pathname;
    if (op === "/poll") {
      const status = this.renew(body, now);
      if (body.part && status.state === "running" && this.previews.size) {
        const row = this.q(
          "SELECT token FROM jobs JOIN polls USING(job) WHERE receipt=?",
          body.receipt,
        )[0];
        const entry = this.previews.get(row?.token + "/" + body.part);
        if (
          entry &&
          entry.deadline > now &&
          (!entry.prefix ||
            (Number.isInteger(body.after) &&
              body.after < entry.bytes.byteLength))
        ) {
          const packed = opusResponse(entry, body.opus, body.cursor);
          if (packed) return packed;
          if (body.opus && entry.packets && entry.prefix)
            return Response.json(status);
          return previewResponse(entry, body.skip);
        }
      }
      // Never transfer a partial performance or splice another take onto
      // audio already received. The waiting receipt keeps its own offsets.
      if (
        body.part &&
        status.state === "waiting" &&
        this.previews.size &&
        !body.skip &&
        !body.after
      ) {
        const match = this.q(
          "SELECT fp FROM polls JOIN stream_parts USING(job) WHERE receipt=? AND part=?",
          body.receipt,
          body.part,
        )[0];
        if (match)
          for (const entry of this.previews.values()) {
            if (entry.fp === match.fp && !entry.prefix && entry.deadline > now)
              return previewResponse(entry, 0);
          }
      }
      return Response.json(status);
    }
    if (op === "/enter") {
      const shared = this.recentJoin(body, now);
      if (shared) return Response.json(shared);
    }
    if (op === "/recordingActivity")
      return Response.json({ rows: this.recordingActivity(now), now,
        adaptive:this.env?.ADAPTIVE==="1"?{...windowReport(this.q,now),capacity:this.limits(now).slots}:undefined });
    if (op === "/measure") return Response.json(this.measure(body, now));
    this.expire(now);
    let result;
    switch (op) {
      case "/window": {
        const stressed=this.pressure(now,this.limits(now).slots).stressed;
        result=updateWindow(this.q,body,now,stressed);
        if(result) {
          retireWindows(this.q,now);
          this.clearUnclaimed(now,true);
          this.notifyRecordings();
        }
        break;
      }
      case "/bookRequest":
        result = requestBook(this.q, body, now, this.bookChanged);
        // Only an internal, explicit completion request may outlive playback.
        // No field in a public window or legacy request can set this flag.
        if (body.full === true && result.id && !body.observe) {
          this.q("INSERT OR IGNORE INTO full_requests VALUES(?)",result.id);
          this.q("UPDATE books SET state='queued',due=? WHERE id=? AND state='idle'",now,result.id);
        }
        break;
      case "/bookStatus": {
        const book = this.q("SELECT * FROM books WHERE id=?", body.id)[0];
        return Response.json(
          book
            ? {
                ...book,
                window:this.env?.ADAPTIVE==="1"?demand(this.q,body.id,now,this.pressure(now,this.limits(now).slots).stressed):undefined,
                unavailable: !!this.config.hold || !this.limits(now).enabled,
              }
            : null,
        );
      }
      case "/bookReport":
        return Response.json(bookReport(this.q, now));
      case "/bookFinish":
        result = finishBook(this.q, body, now, this.bookChanged);
        if (result && ["ready","superseded"].includes(body.state))
          this.q("DELETE FROM full_requests WHERE id=?",body.id);
        break;
      case "/bookRetry":
        result =
          this.q(
            "UPDATE books SET due=?,state='queued',failures=0,reason=NULL WHERE id=? AND state IN ('blocked','paused') RETURNING id",
            now,
            body.id,
          ).length === 1;
        if (result) this.bookChanged(body.id, "queued");
        break;
      case "/demand": {
        const { doc, version, position } = body;
        const hour = Math.floor(now / 3600000);
        this.q(
          "INSERT INTO legacy_requests VALUES(?,1) ON CONFLICT(hour) DO UPDATE SET n=n+1",
          hour,
        );
        this.q("DELETE FROM legacy_requests WHERE hour<=?", hour - 24);
        this.q(
          `INSERT INTO upgrades(id,doc,version,position,hits,touched,due)
        VALUES(?,?,?,?,1,?,?) ON CONFLICT(id) DO UPDATE SET
        hits=hits+1,touched=excluded.touched,
        failures=CASE WHEN failures>=4 AND due<=excluded.touched THEN 0 ELSE failures END`,
          version + "/" + doc + "/" + position,
          doc,
          version,
          position,
          now,
          now + 1500,
        );
        result = true;
        break;
      }
      case "/planned": {
        if (body.done)
          this.q(
            "DELETE FROM upgrades WHERE id=? AND token=?",
            body.id,
            body.token,
          );
        else
          this.q(
            `UPDATE upgrades SET token=NULL,due=?+CASE WHEN ? THEN min(86400000,300000*(1<<failures)) ELSE 30000 END,
          failures=CASE WHEN ? THEN failures+1 ELSE 0 END WHERE id=? AND token=?`,
            now,
            Number(!!body.failed),
            Number(!!body.failed),
            body.id,
            body.token,
          );
        result = true;
        break;
      }
      case "/upgrades":
        return Response.json({
          listens: this.q(
            "SELECT coalesce(sum(n),0) n FROM legacy_requests WHERE hour>?",
            Math.floor(now / 3600000) - 24,
          )[0].n,
          queue: this.q(
            "SELECT version,count(*) pending,sum(failures>=4) failed,sum(hits) demand FROM upgrades GROUP BY version",
          ),
          spend: this.q(
            "SELECT version,state,count(*) attempts,sum(actual) credits,sum(chars) characters FROM upgrade_cost JOIN ledger USING(token) GROUP BY version,state",
          ),
          running: this.q(
            "SELECT count(*) n FROM jobs WHERE priority=3 AND state='running'",
          )[0].n,
        });
      case "/trial": {
        const demand = trialDemand(body.name);
        if (!demand || body.confirm !== demand.job)
          return Response.json({ error: "Unknown comparison" });
        const prior = this.q(
          "SELECT state,chars,actual,duration,failure FROM ledger WHERE job=?",
          demand.job,
        )[0];
        if (prior) return Response.json(prior);
        result = this.enter(demand, now);
        break;
      }
      case "/candidate": {
        let demand;
        try {
          demand = await reviewDemand(this.env, body);
        } catch {
          return Response.json({
            error:
              "Reopen the edition, check word spelling and select a recorded group of at most 4500 characters.",
          });
        }
        if (body.confirm !== demand.job)
          return Response.json({ estimate: demand.chars, confirm: demand.job });
        result = this.enter(demand, Date.now());
        break;
      }
      case "/enter":
        result = this.enter(body, now);
        break;
      case "/claim":
        result = this.claim(body, now);
        break;
      case "/republish":
        return Response.json(await this.republish(body, now));
      case "/published":
        this.notifyRecordings();
        this.q("DELETE FROM releases WHERE token=?", body.token);
        this.q(
          "DELETE FROM jobs WHERE state='done' AND reason='publishing' AND token=?",
          body.token,
        );
        return Response.json(true);
      case "/finish":
        for (const key of this.previews.keys())
          if (key.startsWith(body.token + "/")) this.previews.delete(key);
        result = this.finish(body, now);
        break;
      case "/configure":
        result = this.configure(body, now);
        break;
      case "/reconcile":
        result = this.reconcile(body);
        break;
      case "/status":
        return Response.json(this.status());
      default:
        return new Response(null, { status: 404 });
    }
    if (["/claim", "/finish", "/bookFinish", "/configure", "/reconcile"].includes(op))
      this.notifyRecordings();
    await this.pump(now);
    if (op === "/enter" && ["waiting", "running"].includes(result.state)) {
      const status = this.progress(body.job, Date.now());
      // A completed master may have landed during the catalog lookup.
      result = status.state === "refresh" ? { state: "running" } : status;
    }
    return Response.json(result);
  }
}
