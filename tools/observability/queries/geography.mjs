import { projected } from "../contracts/budget.mjs";
import { countryDay, day, interval } from "../ingest/country.mjs";

// Successful reader opens, including reloads. Only the unfiltered
// 24-hour view may use this. Never return country breakdowns on trace lookups.
export async function geography(env, from, to) {
  if (
    env.GEOGRAPHY !== "1" ||
    !env.STATE ||
    projected(env) >= 400 ||
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to - from !== day ||
    from % interval !== 0
  )
    return;
  try {
    const counts = new Map();
    for (
      let midnight = Math.floor(from / day) * day;
      midnight < to;
      midnight += day
    ) {
      const { records } = await countryDay(env.STATE, midnight);
      for (const [code, slot, opens] of records) {
        const at = midnight + slot * interval;
        if (at >= from && at < to)
          counts.set(code, (counts.get(code) ?? 0) + opens);
      }
    }
    const countries = [];
    for (const [code, opens] of counts) {
      if (opens >= 5) countries.push({ code, opens });
    }
    countries.sort((a, b) => b.opens - a.opens || a.code.localeCompare(b.code));
    return { countries, suppressed: counts.size - countries.length };
  } catch {
    // A missed map must never fail the main dashboard.
    return undefined;
  }
}

import {activeKey, isCountry} from "../ingest/country.mjs";
export async function activeGeography(env, from, to) {
  if (env.GEOGRAPHY !== "1" || !env.STATE || projected(env)>=400 ||
      !Number.isSafeInteger(from) || !Number.isSafeInteger(to) ||
      from<0 || to<=from || to-from>28*day) return;
  try {
    const latest = new Map();
    for(let d=Math.floor(from/day)*day;d<to;d+=day){
      const object = await env.STATE.get(activeKey(d));
      if(!object) continue;
      const records = await object.json();
      for(const [key,[code,at]] of Object.entries(records)){
        const alias = key.split("/")[0];
        if(!isCountry(code) || !Number.isSafeInteger(at) || !/^[a-f0-9]{32}$/.test(alias)) return;
        if(at>=from && at<to && at>(latest.get(alias)?.at ?? -1)) latest.set(alias,{code,at});
      }
    }
    const counts = new Map();
    for(const {code} of latest.values()) counts.set(code,(counts.get(code)??0)+1);
    const countries = Array.from(counts,([code,active])=>({code,active}))
      .sort((a,b)=>b.active-a.active || a.code.localeCompare(b.code));
    return {active:latest.size,countries,suppressed:counts.size-countries.length};
  } catch { return undefined; }
}
