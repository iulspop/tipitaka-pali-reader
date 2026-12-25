import catalog from "../contracts/documents.generated.mjs";
import { pathFor } from "../ingest/document-time.mjs";

// Join only rows already authorized by the query. Never serialize the index.
export async function identifyDocuments(state, rows) {
  const days = new Map();
  const byEvent = new Map();
  let partial = false;
  for (const row of rows) {
    if (row.origin !== "reader" || !Number.isSafeInteger(row.received_at_ms) ||
        !["reader.active","document.open","narration.window","narration.start"].includes(row.name)) continue;
    const path = pathFor(row.received_at_ms);
    if (!days.has(path)) days.set(path, []);
    days.get(path).push(row.event_id);
  }
  const entries = [...days];
  for (let i=0;i<entries.length;i+=5) {
    await Promise.all(entries.slice(i,i+5).map(async ([path,ids])=>{
      try {
        const file = await state.get(path);
        if (!file) return;
        const day = await file.json();
        if (day.partial) partial = true;
        for (const id of ids) {
          const key = day.events[id];
          if (!Object.hasOwn(catalog,key)) continue;
          const [group,code,title] = catalog[key];
          byEvent.set(id,{key,group,code,title});
        }
      } catch { partial = true; }
    }));
  }
  return {byEvent, partial};
}

// Reconciled points are already deduplicated and scoped to window and build.
export function documentTime(points, index) {
  const totals = new Map();
  let unattributed = 0;
  for (const row of points) {
    if (row.origin !== "reader") continue;
    const reading = row.name === "reader.active" && row.visibility === "visible";
    const ms = reading ? row.active_ms : row.name === "narration.window" ? row.advanced_ms : 0;
    if (!(ms>0)) continue;
    const doc = index.byEvent.get(row.event_id);
    if (!doc) { unattributed++; continue; }
    const item = totals.get(doc.key) ?? {...doc,reading:0,listening:0};
    item[reading ? "reading" : "listening"] += ms;
    totals.set(doc.key,item);
  }
  const items = [...totals.values()].sort((a,b) =>
    (b.reading+b.listening)-(a.reading+a.listening) || a.key.localeCompare(b.key));
  return {items, partial:index.partial, unattributed};
}
