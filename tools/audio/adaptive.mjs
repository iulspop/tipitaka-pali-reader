// Positions are generation groups. Offsets are audible seconds from the
// playhead, accounting for language, speed and any section boundary.
export function horizon(seconds) {
  return seconds >= 600 ? 300 : seconds >= 120 ? 180 : seconds >= 30 ? 120 : 60;
}

export function validWindow(b) {
  return (
    typeof b?.session === "string" &&
    (b.stop === undefined || b.stop === true) &&
    /^[\w-]{24}$/.test(b?.session) &&
    Number.isSafeInteger(b.seq) &&
    b.seq > 0 &&
    (b.stop === true ||
      (Number.isSafeInteger(b.elapsed) &&
        b.elapsed >= 0 &&
        Array.isArray(b.groups) &&
        b.groups.length > 0 &&
        b.groups.length <= 96 &&
        b.groups.every(
          (g, i) =>
            Array.isArray(g) &&
            g.length === 2 &&
            g.every(Number.isSafeInteger) &&
            g[0] >= 0 &&
            g[0] < 1000000 &&
            g[1] < horizon(b.elapsed) &&
            (i === 0
              ? g[1] === 0
              : g[0] > b.groups[i - 1][0] &&
                g[1] >= b.groups[i - 1][1] &&
                g[0] - b.groups[0][0] < 96),
        )))
  );
}

export function initializeWindows(q) {
  q(`CREATE TABLE IF NOT EXISTS listening_windows(
    session TEXT PRIMARY KEY,id TEXT,seq INTEGER,born INTEGER,expires INTEGER,
    horizon INTEGER,positions TEXT,network TEXT)`);
  q("CREATE INDEX IF NOT EXISTS by_window ON listening_windows(id,expires)");
  q("CREATE TABLE IF NOT EXISTS full_requests(id TEXT PRIMARY KEY)");
  q(
    "CREATE TABLE IF NOT EXISTS generated_groups(token TEXT,id TEXT,first INTEGER,last INTEGER,heard INTEGER,started INTEGER,PRIMARY KEY(token,first))",
  );
  q(
    "CREATE INDEX IF NOT EXISTS group_usage ON generated_groups(id,first,last)",
  );
  q("CREATE INDEX IF NOT EXISTS group_age ON generated_groups(started)");
}

// Tombstones reject a late heartbeat after a pause or seek.
export function updateWindow(q, b, now, stressed = false) {
  const [old] = q("SELECT * FROM listening_windows WHERE session=?", b.session);
  if (old && (old.seq >= b.seq || !old.horizon || old.id !== b.id))
    return false;
  if (
    !old &&
    q(
      "SELECT count(*) n FROM listening_windows WHERE network=? AND expires>?",
      b.network,
      now - 60000,
    )[0].n >= 60
  )
    return false;
  const born = old?.born ?? now;
  const seconds = b.stop
    ? 0
    : Math.min(
        stressed ? 60 : 300,
        horizon(Math.min(b.elapsed, (now - born) / 1000 + 1)),
      );
  const positions = b.stop ? [] : b.groups.filter(([, s]) => s < seconds);
  q(
    "INSERT OR REPLACE INTO listening_windows VALUES(?,?,?,?,?,?,?,?)",
    b.session,
    b.id,
    b.seq,
    born,
    now + (b.stop ? 0 : 60000),
    seconds,
    JSON.stringify(positions),
    b.network,
  );
  if (!b.stop) {
    const pos = positions[0][0];
    if (b.script === "kannada" || b.script === "roman") {
      const id = (b.script === "kannada" ? "v2" : "v1") + b.id.slice(2);
      q(
        "UPDATE generated_groups SET heard=? WHERE id=? AND first<=? AND last>? AND heard IS NULL AND token IN (SELECT token FROM ledger WHERE state='done')",
        now,
        id,
        pos,
        pos,
      );
    }
    // A heartbeat renews the lease. Avoid fetching the same manifests
    // again when the last pass already satisfied this exact window.
    if (
      old &&
      old.expires > now &&
      JSON.parse(old.positions)
        .map((g) => g[0])
        .join() === positions.map((g) => g[0]).join() &&
      q(
        "SELECT 1 FROM books WHERE id=? AND state='idle' AND touched>?",
        b.id,
        now - 45000,
      ).length
    )
      return true;
    q(
      "UPDATE books SET due=?,state='queued',position=? WHERE id=? AND state='idle'",
      now,
      pos,
      b.id,
    );
  }
  return true;
}

export function demand(q, id, now, stressed = false) {
  if (q("SELECT 1 FROM full_requests WHERE id=?", id).length) return null;
  const rows = q(
    "SELECT positions,expires,horizon FROM listening_windows WHERE id=? AND expires>?",
    id,
    now,
  );
  const offsets = new Map();
  for (const row of rows)
    for (const [i, s] of JSON.parse(row.positions)) {
      if (stressed && s >= 60) continue;
      offsets.set(i, Math.min(offsets.get(i) ?? Infinity, s));
    }
  return [...offsets].sort((a, b) => a[1] - b[1]);
}

export function nextSpan(groups, entries) {
  const missing = groups.filter(([i]) => !entries[i]?.length);
  if (!missing.length) return null;
  const [start, seconds] = missing[0];
  const ids = new Set(missing.map(([i]) => i));
  let end = start + 1;
  while (ids.has(end)) end++;
  return { start, end, seconds };
}

export function retireWindows(q, now) {
  q("DELETE FROM listening_windows WHERE expires<=?", now - 60000);
  // Also retires pre-adaptive automatic plans on first boot. Published
  // recordings and already-submitted provider jobs are never removed.
  q(
    `UPDATE books SET due=NULL,token=NULL,state='idle' WHERE state IN
    ('recording','queued','waiting','paused') AND published<total
    AND id NOT IN (SELECT id FROM full_requests)
    AND id NOT IN (SELECT id FROM listening_windows WHERE expires>?)`,
    now,
  );
  for (const row of q(
    "SELECT job,idx,doc FROM jobs WHERE priority=3 AND state IN ('waiting','offered') AND owner LIKE 'upgrade:%'",
  )) {
    const info = JSON.parse(row.idx);
    const groups = demand(q, info[6] + "/" + row.doc, now);
    if (!groups) continue;
    const allowed = new Set(groups.map(([i]) => i));
    const [first, last] = info[9] ?? info[4] ?? [info[0], info[0] + 1];
    if (
      !info[9] ||
      !allowed.has(info[0]) ||
      allowed.size < last - first ||
      Array.from({ length: last - first }, (_, n) => first + n).some(
        (i) => !allowed.has(i),
      )
    )
      q("UPDATE jobs SET expires=? WHERE job=?", now, row.job);
  }
}

export function windowReport(q, now) {
  const windows = q(
    `SELECT address,version,count(*) listeners,max(horizon) seconds,
    json_extract(positions,'$[0][0]') position FROM listening_windows JOIN books USING(id)
    WHERE expires>? GROUP BY id,json_extract(positions,'$[0][0]'),horizon ORDER BY expires DESC LIMIT 50`,
    now,
  );
  const usage = q(
    `SELECT count(*) generated,count(heard) heard,
    coalesce(sum(CASE WHEN heard IS NULL THEN actual ELSE 0 END),0) unheardCredits,
    count(*)-count(actual) unreported FROM generated_groups JOIN ledger USING(token)
    WHERE ledger.state='done' AND generated_groups.started>=?`,
    now - 30 * 86400000,
  )[0];
  const pressure = q(
    "SELECT count(*) active,count(CASE WHEN priority=3 THEN 1 END) background FROM jobs WHERE state='running'",
  )[0];
  const pending = q(
    "SELECT priority,count(*) n FROM jobs WHERE state IN ('offered','waiting') GROUP BY priority",
  );
  return { windows, ...usage, ...pressure, pending };
}
