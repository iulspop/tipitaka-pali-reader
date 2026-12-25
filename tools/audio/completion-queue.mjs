// One account-level queue, independent of listener receipts and provider leases.
export function initializeBooks(q) {
  q(`CREATE TABLE IF NOT EXISTS books(
 id TEXT PRIMARY KEY, doc TEXT, version TEXT, address TEXT, position INTEGER,
 total INTEGER, chars INTEGER, legacy INTEGER, created INTEGER, touched INTEGER,
 state TEXT, due INTEGER, token TEXT, failures INTEGER DEFAULT 0,
 published INTEGER DEFAULT 0, verified INTEGER DEFAULT 0, bytes INTEGER DEFAULT 0,
 revision TEXT, reason TEXT, lastRun INTEGER DEFAULT 0, remaining INTEGER)`);
  q("CREATE INDEX IF NOT EXISTS books_due ON books(due)");
  q("CREATE TABLE IF NOT EXISTS ready_claims(token TEXT PRIMARY KEY)");
  q("CREATE TABLE IF NOT EXISTS book_cost(token TEXT PRIMARY KEY,kind TEXT)");
  q(
    "CREATE TABLE IF NOT EXISTS book_rate(network TEXT PRIMARY KEY, until_ms INTEGER,n INTEGER)",
  );
}
export function requestBook(q, b, now, changed) {
  const id = b.version + "/" + b.doc;
  const [old] = q("SELECT * FROM books WHERE id=?", id);
  if (old && !["ready", "superseded", "observed"].includes(old.state))
    return old;
  if (old?.state === "observed" && b.observe) return old;
  if (b.network) {
    q("DELETE FROM book_rate WHERE until_ms<=?", now);
    const [r] = q(
      "INSERT INTO book_rate VALUES(?,?,1) ON CONFLICT(network) DO UPDATE SET n=n+1 RETURNING n",
      b.network,
      now + 60000,
    );
    if (r.n > 30) return { state: "limited" };
  }
  const state = b.observe ? "observed" : "queued";
  const saved = q(
    `INSERT OR REPLACE INTO books(id,doc,version,address,position,total,chars,legacy,created,touched,state,due,remaining)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`,
    id,
    b.doc,
    b.version,
    b.address,
    b.position,
    b.total,
    b.chars,
    +b.legacy,
    now,
    now,
    state,
    b.observe ? null : now + 1500,
    b.remaining,
  )[0];
  if (saved && old?.state !== state) changed?.(id, state);
  return saved;
}
export function scheduleBook(q, now, available, offers, adaptive = false) {
  const due = q("SELECT min(due) d FROM books")[0].d;
  if (due == null || due > now) return due;
  if (!available) return now + 10000;
  // Rotate at each batch. A waiting upgrade gets a turn after ten minutes.
  const [row] = q(
    `SELECT * FROM books WHERE due<=? ORDER BY
 CASE WHEN ?-max(created,lastRun)>600000 THEN -1 ELSE ${adaptive ? "0" : "legacy"} END,lastRun,created LIMIT 1`,
    now,
    now,
  );
  const token = crypto.randomUUID();
  q(
    "UPDATE books SET token=?,lastRun=?,due=? WHERE id=?",
    token,
    now,
    now + 120000,
    row.id,
  );
  offers.push({ kind: "book", id: row.id, token });
  return Math.max(now + 1500, q("SELECT min(due) d FROM books")[0].d);
}
export function finishBook(q, b, now, changed) {
  const [r] = q("SELECT * FROM books WHERE id=? AND token=?", b.id, b.token);
  if (!r) return false;
  const failures = b.failed ? r.failures + 1 : 0;
  const held = failures >= 4;
  const state = held ? "blocked" : b.state;
  const due =
    held || ["ready", "superseded", "idle"].includes(state)
      ? null
      : now +
        (failures
          ? Math.min(3600000, 30000 * 2 ** failures)
          : (b.delay ?? 2000));
  q(
    `UPDATE books SET state=?,due=?,token=NULL,touched=?,failures=?,published=?,verified=?,bytes=?,revision=?,reason=?,remaining=? WHERE id=?`,
    state,
    due,
    now,
    failures,
    b.published ?? r.published,
    b.verified ?? r.verified,
    b.bytes ?? r.bytes,
    b.revision ?? r.revision,
    b.reason ?? null,
    b.remaining ?? r.remaining,
    b.id,
  );
  if (state !== r.state) changed?.(b.id, state);
  return true;
}
export function bookReport(q, now) {
  return {
    afterReady: q(
      "SELECT count(*) n FROM ready_claims JOIN ledger USING(token) WHERE state='done'",
    )[0].n,
    rate: q(
      "SELECT 1.0*sum(actual)/nullif(sum(chars),0) rate FROM ledger WHERE state='done' AND actual>0 AND chars>0",
    )[0].rate,
    counts: q(
      "SELECT state,count(*) n,sum(remaining) characters,min(created) oldest FROM books GROUP BY state",
    ),
    costs: q(
      "SELECT kind,state,count(*) attempts,sum(chars) characters,sum(actual) credits FROM book_cost JOIN ledger USING(token) GROUP BY kind,state",
    ),
    rows: q(
      "SELECT id,address,state,published,verified,total,reason,? - created age,remaining,legacy FROM books WHERE state NOT IN ('ready','superseded','idle') ORDER BY state='blocked' DESC, created LIMIT 50",
      now,
    ),
  };
}
