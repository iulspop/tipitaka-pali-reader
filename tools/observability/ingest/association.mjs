// The raw browser value is never persisted or included in a trace.
import { validId } from "../contracts/events.mjs";
import { clientRelease } from "../contracts/deployments.mjs";
const day = 86400000;
const path = (n, shard) => "associations/v1/" + new Date(n * day).toISOString().slice(0, 10) + "/" + shard;

export async function associate(env, input, now) {
  const today = Math.floor(now / day);
  if (!input || Object.keys(input).sort().join() !== "browser,build,firstDay,session" ||
      !validId(input.browser) || !validId(input.session) || input.browser === input.session ||
      !validId(input.build,16) || clientRelease(env,input.build,now) === "unknown" ||
      !Number.isSafeInteger(input.firstDay) || input.firstDay < 19000 || input.firstDay > today + 1)
    return 400;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.BROWSER_SECRET),
    {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode("tpr/browser/v1/" + input.browser));
  const alias = Array.from(new Uint8Array(bytes).slice(0,16), b=>b.toString(16).padStart(2,"0")).join("");
  const {session} = input;
  const object = path(today, session[0]);
  for (let i=0;i<4;i++) {
    const prev = await env.STATE.get(object);
    const entries = prev ? await prev.json() : {};
    if (entries[session]) return entries[session].alias === alias ? 202 : 409;
    if (Object.keys(entries).length >= 1024) return 429;
    entries[session] = {alias,firstDay:Math.min(today,input.firstDay)};
    if (await env.STATE.put(object,JSON.stringify(entries),{
      onlyIf:prev ? {etagMatches:prev.etag} : {etagDoesNotMatch:"*"}
    })) return 202;
  }
  return 503;
}

// A tab session may straddle midnight. Clock skew and delayed sends may
// also place its first association on the next receipt day.
export async function associations(state, from, rows) {
  const sessions = new Set(rows.filter(r=>r.origin==="reader" && validId(r.session_id)).map(r=>r.session_id));
  const found = new Map();
  const today = Math.floor(from/day);
  for (const shard of new Set([...sessions].map(s=>s[0]))) {
    for (const n of [today-1,today,today+1]) {
      const entry = await state.get(path(n,shard));
      if (!entry) continue;
      for (const [session,value] of Object.entries(await entry.json())) {
        if (!sessions.has(session)) continue;
        const old = found.get(session);
        if (old === null || (old && old.alias !== value.alias)) found.set(session,null);
        else found.set(session,{session,...value});
      }
    }
  }
  return [...found.values()].filter(Boolean);
}
