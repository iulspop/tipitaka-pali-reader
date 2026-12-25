import catalog from "../contracts/documents.generated.mjs";
import { afterConflict, writeAttempts } from "./contention.mjs";

export const pathFor = ms => "daily/v1/document-time/" + new Date(ms).toISOString().slice(0,10);

// A private event index for the existing Basin schema. A retry cannot
// duplicate time. The same public catalog resolves titles at query time.
export async function recordDocuments(state, now, rows, documents) {
  const entries = [];
  for (const row of rows) {
    const key = documents.get(row.event_id);
    if (typeof key === "string" && Object.hasOwn(catalog, key))
      entries.push([row.event_id,key]);
  }
  if (!entries.length) return;
  const path = pathFor(now);
  for (let i = 0; i < writeAttempts; i++) {
    if (i) await afterConflict(i - 1);
    const file = await state.get(path);
    const day = file ? await file.json() : {events:{}};
    let count = Object.keys(day.events).length;
    for (const [id,key] of entries) {
      if (Object.hasOwn(day.events,id)) continue;
      if (++count > 40000) {
        if (day.partial) return;
        day.partial = true;
        break;
      }
      day.events[id] = key;
    }
    if (await state.put(path, JSON.stringify(day), {
      onlyIf: file ? {etagMatches:file.etag} : {etagDoesNotMatch:"*"},
    })) return;
  }
  throw Error("Document index contention");
}
