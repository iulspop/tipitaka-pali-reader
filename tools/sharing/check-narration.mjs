// Compare every published Pāḷi and English line with the reader's catalog.
// This is an offline alignment check. No recordings are requested.
import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import store from "../reader_cloud/route_store.cjs";
import { spokenLine } from "./spoken.mjs";
const site = process.argv[2] || "build/observability-release";
const load = (p) => fs.readFileSync(site + p);
const c = store.catalog(
  JSON.parse(load("/routing/catalog.json")),
  JSON.parse(load("/content/manifest.json")),
);
const records = {};
for (const name of fs.readdirSync(site + "/routing/narration"))
  Object.assign(
    records,
    JSON.parse(gunzipSync(load("/routing/narration/" + name))),
  );
let works = 0,
  spoken = 0,
  skipped = 0,
  unmatched = 0;
for (const entries of Map.groupBy(c.records, (w) => w.book).values()) {
  const st = store.requestStore(c, async (p) => load(p));
  for (const w of entries) {
    const d = await st.document(w, ["pi", "en"]);
    const r = records[w.key];
    if (!r) throw Error("Missing work " + w.key);
    const hashes = new Set();
    for (const [, groups] of typeof r[0] === "string" ? [r] : r)
      for (const lines of groups)
        for (const [id, lang, , hash] of lines) hashes.add(id + lang + hash);
    const rubrics = new Set(d.rubrics);
    const start = spoken;
    for (const [i, id] of d.ids.entries()) {
      for (const lang of ["pi", "en"]) {
        const value = d.texts[lang]?.[i];
        if (!value) continue;
        const { text, words } = spokenLine(value, w.source === "tpr-chanting");
        if (!words.length || rubrics.has(id)) {
          skipped++;
          continue;
        }
        const key =
          id + lang + store.digest(text.trim().normalize()).slice(0, 32);
        if (!hashes.has(key)) {
          if (unmatched++ < 10) console.error("Unmatched", w.key, id, lang);
        } else spoken++;
      }
    }
    if (spoken === start) throw Error("No speech in " + w.key);
    works++;
  }
}
console.log({ works, spoken, skipped, unmatched });
if (unmatched) process.exitCode = 1;
