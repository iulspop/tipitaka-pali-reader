// Create a validated batch for the private D1 database. This CLI neither
// deploys nor grants browser probes a remote write credential.
import { readFileSync } from "node:fs";
import { bucket, periods } from "../queries/agent-delivery.mjs";
import { snapshot } from "../queries/agent-reports.mjs";
import { probeAgents } from "../ingest/agent-probes.mjs";

const release = process.argv[2];
const {
  rows,
  at,
  release: checked,
} = JSON.parse(readFileSync("build/agent-lab/live-browser.json", "utf8"));
if (
  checked !== release ||
  !Number.isSafeInteger(at) ||
  at > Date.now() ||
  Date.now() - at > 3600000
)
  throw Error("Run the live browser checks for the current release first");
const batch = [];
const db = {
  prepare(sql) {
    return {
      bind(...params) {
        return {
          run() {
            batch.push({ sql, params });
          },
        };
      },
    };
  },
};
const live = await probeAgents();
for (const [source, list] of Object.entries({ ...live, webmcp: rows })) {
  const through = bucket(source === "webmcp" ? at : Date.now());
  for (const period of Object.keys(periods))
    await snapshot(db, source, release, period, through, list);
}
process.stdout.write(JSON.stringify({ batch }));
