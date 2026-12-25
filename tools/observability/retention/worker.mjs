// Private cleanup of immutable support mappings only. No catalog or audio binding.
const checkpoint = "retention/activity-v1";
const keyPattern = /^activity\/[a-f0-9]{32}$/;
const day = 86400000;
export async function sweep(env, now = Date.now()) {
  if (env.CLEANUP !== "1") return;
  if (!Number.isSafeInteger(now) || now <= 0) throw Error("clock");
  const { REPORTS, STATE } = env;
  const prior = await STATE.get(checkpoint);
  const { after, started, completed } = prior ? await prior.json() : {};
  if (after !== undefined && !keyPattern.test(after)) throw Error("checkpoint");
  const page = await REPORTS.list({
    prefix: "activity/",
    startAfter: after,
    limit: 20,
  });
  if (page.truncated && !page.objects.length) throw Error("incomplete list");
  const result = { checked: now, scanned: 0, removed: 0 };
  let last = after;
  for (const { key } of page.objects) {
    if (!keyPattern.test(key) || (last && key <= last))
      throw Error("unexpected key");
    last = key;
    result.scanned++;
    const obj = await REPORTS.get(key);
    if (!obj) continue;
    const link = await obj.json();
    if (
      typeof link.thread !== "string" ||
      !/^[a-f0-9]{64}$/.test(link.thread) ||
      !Number.isSafeInteger(link.expires) ||
      typeof link.id !== "string"
    )
      throw Error("invalid mapping");
    if (link.expires > now) {
      const thread = await REPORTS.get("threads/" + link.thread);
      const messages = thread ? await thread.json() : [];
      if (!Array.isArray(messages)) throw Error("invalid thread");
      if (
        messages.some(
          (m) =>
            m.from === "reader" &&
            m.id === link.id &&
            "activity/" + m.activityRef === key &&
            Date.parse(m.at) + 30 * day > now,
        )
      )
        continue;
    }
    // The report is committed before a random, write-once mapping is written.
    // A lost delete response leaves the old checkpoint for an idempotent retry.
    await REPORTS.delete(key);
    if (await REPORTS.head(key)) throw Error("removal unconfirmed");
    result.removed++;
  }
  if (page.truncated) {
    if (completed) result.completed = completed;
    result.after = last;
    result.started = started ?? now;
  } else result.completed = now;
  const saved = await STATE.put(checkpoint, JSON.stringify(result), {
    onlyIf: prior ? { etagMatches: prior.etag } : { etagDoesNotMatch: "*" },
  });
  if (!saved) throw Error("checkpoint changed");
  return result;
}

export default {
  async scheduled(_event, env) {
    await sweep(env);
  },
  fetch() {
    return new Response(null, { status: 404 });
  },
};
