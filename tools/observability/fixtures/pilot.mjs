import { fieldCatalog } from "../contracts/catalog.mjs";
// Offline manifest only. Never creates resources or loads account credentials.
import { stagingBindings } from "./bindings.mjs";
import { schema } from "../ingest/worker.mjs";
import { rawRetentionDays, week, weeklyBucket } from "../ingest/rotation.mjs";
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { enums, bounds, journeys } from "../contracts/events.mjs";
const { values } = parseArgs({
  options: { "pair-ending": { type: "string" } },
});
const ending = values["pair-ending"];
const now = Date.now();
const last =
  ending === undefined ? now + 7 * 86400000 : Date.parse(ending + "T00:00:00Z");
if (
  ending !== undefined &&
  (!/^\d{4}-\d{2}-\d{2}$/.test(ending) ||
    !Number.isFinite(last) ||
    week(last) !== "events_" + ending.replaceAll("-", "") ||
    now - last < rawRetentionDays * 86400000)
)
  throw Error(`Use a fresh historical UTC Monday at least ${rawRetentionDays} days ago`);
const tables = [week(last - 7 * 86400000), week(last)];
const config = JSON.parse(
  readFileSync(new URL("../ingest/wrangler.jsonc", import.meta.url)),
);
Object.assign(config.vars, { TABLE: tables[0], NEXT_TABLE: tables[1] });
const streamIds =
  ending !== undefined
    ? [
        process.env.TPR_PAIR_FIRST_STREAM_ID,
        process.env.TPR_PAIR_SECOND_STREAM_ID,
      ]
    : [process.env.TPR_CURRENT_STREAM_ID, process.env.TPR_NEXT_STREAM_ID];
if (
  streamIds.some(Boolean) &&
  (!streamIds.every((id) => /^[a-f0-9]{32}$/.test(id)) ||
    streamIds[0] === streamIds[1])
) {
  throw Error("Provide two distinct Cloudflare stream IDs");
}
config.pipelines = tables.map((_, i) => ({
  binding: i ? "NEXT_STREAM" : "STREAM",
  stream: streamIds[i] || (i ? "<NEXT_STREAM_ID>" : "<CURRENT_STREAM_ID>"),
}));
const plan = tables.map((table, i) => {
  return {
    namespace: "tpr",
    bucket: weeklyBucket(config.vars.STAGE, table),
    table,
    stream: "tpr_staging_" + table,
    streamId: config.pipelines[i].stream,
    sink: "iceberg_" + table,
  };
});
console.log(
  JSON.stringify(
    {
      version: 1,
      historicalPair: ending,
      queryLayout: { CATALOG_LAYOUT: "weekly", STAGE: config.vars.STAGE },
      schema,
      fields: fieldCatalog(),
      enums,
      bounds,
      journeys,
      config,
      plan,
      staging: stagingBindings(config),
    },
    null,
    2,
  ),
);
