import { projected } from "../contracts/budget.mjs";

// ISO 3166-1 alpha-2. Ignore unknown, Tor and non-country edge codes.
const countries = new Set(
  `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP
KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY
MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY
QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ
VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(/\s+/),
);

export const day = 86400000,
  interval = 300000;
const limit = 2000;
const internal = "X-TPR-Edge-Country";

// Only forward the country from Cloudflare. Never forward client headers.
export function countryHeaders(request, env) {
  const code = request.cf?.country;
  return env.GEOGRAPHY === "1" && countries.has(code)
    ? { [internal]: code }
    : null;
}

export async function countryDay(bucket, midnight) {
  const key = "geography/v2/" + new Date(midnight).toISOString().slice(0, 10);
  const old = await bucket.get(key);
  if (old?.size > 96000) throw Error("country limit");
  const records = old ? await old.json() : [];
  if (!Array.isArray(records) || records.length > limit)
    throw Error("country state");
  let total = 0;
  for (const r of records) {
    if (
      !Array.isArray(r) ||
      r.length !== 3 ||
      !countries.has(r[0]) ||
      !Number.isInteger(r[1]) ||
      r[1] < 0 ||
      r[1] >= day / interval ||
      !Number.isSafeInteger(r[2]) ||
      r[2] < 1 ||
      (total += r[2]) > limit
    )
      throw Error("invalid country counter");
  }
  return { key, old, records, total };
}

// Aggregate only. No request, session, device or reader identifiers.
export async function recordCountry(request, env, now) {
  if (env.GEOGRAPHY !== "1" || projected(env) >= 400) return;
  const code = request.headers.get(internal);
  if (!countries.has(code)) return;
  const midnight = Math.floor(now / day) * day;
  const slot = Math.floor((now - midnight) / interval);
  for (let i = 0; i < 3; i++) {
    const { key, old, records, total } = await countryDay(env.STATE, midnight);
    if (total >= limit) return;
    const entry = records.find((r) => r[0] === code && r[1] === slot);
    if (entry) entry[2]++;
    else {
      records.push([code, slot, 1]);
      records.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    }
    if (
      await env.STATE.put(key, JSON.stringify(records), {
        onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: "*" },
      })
    )
      return;
  }
}

// Same 32-day lifecycle as the private daily growth facts. Five-minute
// slots preserve both boundaries of a rolling window, including travel.
export const activeKey = ms => "growth/v1/day/" + new Date(ms).toISOString().slice(0,10) + "-map";
export const isCountry = code => countries.has(code);
export async function recordActive(request, env, now, rows) {
  const code = request.headers.get(internal);
  const token = request.headers.get("X-TPR-Map");
  if (env.GEOGRAPHY !== "1" || env.GROWTH !== "1" || projected(env) >= 400 ||
      !countries.has(code) || !/^[a-f0-9]{32}$/.test(token) || !env.BROWSER_SECRET ||
      !rows.some(r => (r.name === "narration.window" && r.advanced_ms > 0) ||
        (r.visibility === "visible" && ((r.name === "reader.active" && r.active_ms > 0) ||
          ["library.navigate","workspace.action","search.open_result","selection.action",
           "search.execute","document.open","dictionary.lookup","narration.start","feedback.send"].includes(r.name)))))
    return;
  const encode = s => new TextEncoder().encode(s);
  const key = await crypto.subtle.importKey("raw", encode(env.BROWSER_SECRET),
    {name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const bytes = await crypto.subtle.sign("HMAC",key,encode("tpr/map/v1/"+token));
  const alias = Array.from(new Uint8Array(bytes,0,16), b=>b.toString(16).padStart(2,"0")).join("");
  const path = activeKey(now);
  const slot = Math.floor(now / interval);
  for (let i=0;i<4;i++) {
    const old = await env.STATE.get(path);
    const records = old ? await old.json() : {};
    const entry = alias + "/" + slot;
    if (records[entry]?.[0] === code || records[entry]?.[1] >= now || old?.size > 1500000) return;
    records[entry] = [code,now];
    if (await env.STATE.put(path,JSON.stringify(records),{
      onlyIf:old ? {etagMatches:old.etag} : {etagDoesNotMatch:"*"}
    })) return;
  }
}
