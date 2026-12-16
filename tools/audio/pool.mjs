// One SQLite-backed object per provider account. No public route to this class.
// A queue message is a revocable offer. Only claim() can start a paid attempt.
const heartbeat = 30000,
  lease = 660000,
  day = 86400000;
export function pool(env) {
  const stub = env.POOL.get(env.POOL.idFromName("elevenlabs:primary"));
  return async (method, body = {}) => {
    const response = await stub.fetch("https://internal/" + method, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error("Scheduler unavailable");
    return response.json();
  };
}
export class CapacityPool {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.q = (sql, ...args) => ctx.storage.sql.exec(sql, ...args).toArray();
    this.q(`CREATE TABLE IF NOT EXISTS jobs(
     job TEXT PRIMARY KEY, state TEXT, created INTEGER, expires INTEGER, ready INTEGER,
     priority INTEGER, token TEXT, deadline INTEGER, tries INTEGER DEFAULT 0,
     owner TEXT, chars INTEGER, doc TEXT, idx INTEGER, reason TEXT)`);
    this.q("CREATE INDEX IF NOT EXISTS waiting ON jobs(state,created)");
    this.q(`CREATE TABLE IF NOT EXISTS ledger(
     token TEXT PRIMARY KEY, job TEXT, started INTEGER, ended INTEGER, state TEXT,
     chars INTEGER, actual INTEGER, duration REAL, request_id TEXT, failure TEXT)`);
    this.q("CREATE INDEX IF NOT EXISTS ledger_state ON ledger(state,started)");
    this.q("CREATE INDEX IF NOT EXISTS accounting ON ledger(started)");
    this.q(
      "CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, capacity INTEGER, observed INTEGER, budget INTEGER, enabled INTEGER, resume INTEGER)",
    );
    this.q("INSERT OR IGNORE INTO settings VALUES(1,1,NULL,NULL,1,0)");
  }
  get config() {
    return this.q("SELECT * FROM settings")[0];
  }
  limits(now) {
    const c = this.config;
    const slots = Math.min(c.observed ?? c.capacity, c.capacity);
    const spent =
      c.budget == null
        ? 0
        : this.q(
            "SELECT coalesce(sum(chars),0) n FROM ledger WHERE started>=? AND state NOT IN ('rejected','cached','confirmed_unbilled')",
            now - (now % day),
          )[0].n;
    return {
      slots,
      enabled: !!c.enabled && now >= c.resume,
      remaining: c.budget == null ? Infinity : c.budget - spent,
    };
  }
  expire(now) {
    // A worker may have died after being charged. Never infer failure from silence.
    this.q(
      "UPDATE ledger SET state='uncertain',failure='lease_expired',ended=? WHERE state='running' AND started<=?",
      now,
      now - lease,
    );
    this.q(
      "UPDATE jobs SET owner=NULL,state='uncertain',reason='lease_expired' WHERE state='running' AND deadline<=?",
      now,
    );
    this.q(
      "UPDATE jobs SET state='waiting',token=NULL WHERE state='offered' AND deadline<=?",
      now,
    );
    this.q(
      "DELETE FROM jobs WHERE state IN ('waiting','failed','done') AND expires<=?",
      now,
    );
  }
  enter({ job, owner, chars, doc, idx, priority }, now) {
    const existing = this.q(
      "SELECT state,reason FROM jobs WHERE job=?",
      job,
    )[0];
    if (existing?.state === "done") return { state: "running" };
    if (existing?.state === "uncertain" || existing?.state === "failed")
      return existing;
    const { enabled, remaining } = this.limits(now);
    if (existing?.state === "running") return existing;
    if ((!enabled && (!existing || !this.config.enabled)) || remaining < chars)
      return { state: "paused" };
    if (!existing) {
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
        now + heartbeat,
        now,
        priority,
        owner,
        chars,
        doc,
        idx,
      );
    } else {
      this.q(
        "UPDATE jobs SET expires=?,priority=min(priority,?) WHERE job=?",
        now + heartbeat,
        priority,
        job,
      );
    }
    return { state: "waiting" };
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
    // Aging prevents repeated new starts starving an older request.
    for (const row of this.q(
      `SELECT job,priority,created FROM jobs WHERE state='waiting' AND ready<=? AND expires>? AND chars<=?
     ORDER BY created+priority*5000, rowid LIMIT ?`,
      now,
      now,
      Number.isFinite(remaining) ? remaining : 10000,
      free,
    )) {
      if (
        row.priority === 2 &&
        slots > 1 &&
        free === 1 &&
        now - row.created < 10000
      )
        continue;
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
    return offers;
  }
  claim({ job, token }, now) {
    const row = this.q(
      "SELECT * FROM jobs WHERE job=? AND token=? AND state='offered' AND expires>?",
      job,
      token,
      now,
    )[0];
    const { enabled, slots, remaining } = this.limits(now);
    if (!row) return null;
    if (
      !enabled ||
      row.chars > remaining ||
      this.q("SELECT count(*) n FROM jobs WHERE state='running'")[0].n >= slots
    ) {
      this.q("UPDATE jobs SET state='waiting',token=NULL WHERE job=?", job);
      return null;
    }
    this.q(
      "UPDATE jobs SET state='running',deadline=?,tries=tries+1 WHERE job=?",
      now + lease,
      job,
    );
    this.q(
      "INSERT INTO ledger(token,job,started,state,chars) VALUES(?,?,?,'running',?)",
      token,
      job,
      now,
      row.chars,
    );
    return { doc: row.doc, idx: row.idx };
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
    if (Number.isInteger(maximum) && maximum > 0)
      this.q("UPDATE settings SET observed=?", maximum);
    const rejected = /^provider_4(?!08)\d\d_/.test(failure);
    const rate = failure?.startsWith("provider_429_");
    const exhausted = failure?.includes("quota_exceeded");
    const delay = Math.max(2000 * 2 ** (row.tries - 1), retryAfter * 1000);
    if (rate || exhausted || failure?.startsWith("provider_401_"))
      this.q(
        "UPDATE settings SET resume=max(resume,?)",
        now + (exhausted ? 300000 : rate ? delay : 60000),
      );
    const outcome = cached
      ? "cached"
      : !failure
        ? "done"
        : rejected
          ? "rejected"
          : "uncertain";
    const state =
      rate && !exhausted && row.tries < 3
        ? "waiting"
        : rejected
          ? "failed"
          : outcome === "cached"
            ? "done"
            : outcome;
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
        : now + (state === "failed" ? 300000 : 30000),
      job,
    );
    return true;
  }
  configure({ capacity, budget, enabled }) {
    if (
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > 10 ||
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
    if (!enabled)
      this.q("DELETE FROM jobs WHERE state IN ('offered','waiting')");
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
    this.q("UPDATE ledger SET state=? WHERE token=?", decision, token);
    if (decision === "confirmed_unbilled")
      this.q("DELETE FROM jobs WHERE token=? AND state='uncertain'", token);
    return { ok: true };
  }
  status() {
    return {
      config: this.config,
      counts: this.q(
        "SELECT state,count(*) n,min(created) oldest FROM jobs GROUP BY state",
      ),
      attempts: this.q("SELECT * FROM ledger ORDER BY started DESC LIMIT 100"),
    };
  }
  async pump(now) {
    const offers = this.offer(now);
    const next = this.q(
      "SELECT min(CASE WHEN state='waiting' THEN min(expires,?) ELSE deadline END) due FROM jobs WHERE state IN ('running','waiting','offered')",
      now + 2000,
    )[0].due;
    if (next != null)
      await this.ctx.storage.setAlarm(Math.max(now + 100, next));
    if (offers.length)
      await this.env.JOBS.sendBatch(offers.map((body) => ({ body })));
  }
  async alarm() {
    const now = Date.now();
    this.expire(now);
    await this.pump(now);
  }
  async fetch(request) {
    const body = await request.json();
    const now = Date.now();
    this.expire(now);
    const op = new URL(request.url).pathname;
    let result;
    switch (op) {
      case "/enter":
        result = this.enter(body, now);
        break;
      case "/claim":
        result = this.claim(body, now);
        break;
      case "/finish":
        result = this.finish(body, now);
        break;
      case "/configure":
        result = this.configure(body);
        break;
      case "/reconcile":
        result = this.reconcile(body);
        break;
      case "/status":
        return Response.json(this.status());
      default:
        return new Response(null, { status: 404 });
    }
    await this.pump(now);
    if (op === "/enter" && result.state === "waiting") {
      const row = this.q(
        "SELECT state,created FROM jobs WHERE job=?",
        body.job,
      )[0];
      const ahead = this.q(
        "SELECT count(*) n FROM jobs WHERE state IN ('waiting','offered','running') AND created<?",
        row?.created ?? now,
      )[0].n;
      const avg = this.q(
        "SELECT avg(ms) ms FROM (SELECT ended-started ms FROM ledger WHERE state='done' ORDER BY started DESC LIMIT 30)",
      )[0].ms;
      result = {
        state: row?.state ?? "waiting",
        ahead,
        seconds: avg
          ? Math.ceil((ahead * avg) / 1000 / this.limits(now).slots)
          : null,
      };
    }
    return Response.json(result);
  }
}
