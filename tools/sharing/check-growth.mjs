// Read only the two aggregate reports. Never request session facts, event
// payloads or browser histories. Passing this gate verifies consistency, not
// that an end user received a share or that a particular visit was counted.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  correctionStatus,
  incompleteDelivery,
} from "../observability/ingest/receipts.mjs";

const day = 86400000;
const count = (n) => Number.isSafeInteger(n) && n >= 0;
export function checkGrowth(date, read, now = Date.now()) {
  const start = Date.parse(date + "T00:00:00Z");
  if (
    !Number.isFinite(start) ||
    new Date(start).toISOString().slice(0, 10) !== date
  )
    throw Error("Expected a UTC calendar date");
  if (now < start + day) return "UTC day still open";
  const report = read("daily/v1/" + date);
  if (!report || report.date !== date || report.version !== 1)
    return "Daily report missing";
  if (report.intakeLoss !== false || incompleteDelivery(report.receipts, true))
    return "Delivery incomplete";
  const journal = report.delivery?.journal;
  if (
    !Array.isArray(journal) ||
    !["reader", "audio", "feedback", "deployment"].every((p) =>
      journal.some(
        (r) => r.producer === p && ["matched", "quiet"].includes(r.status),
      ),
    )
  )
    return "Journal incomplete";
  if (!report.delivery.association?.complete)
    return "Session coverage incomplete";
  if (correctionStatus(report, now) !== "corrected")
    return "Second pass unverified";
  const archive = read("daily/v1/growth/" + date);
  const c = archive?.clips;
  if (
    archive?.through !== date ||
    archive.version !== 1 ||
    archive.updated !== report.updated ||
    c?.version !== 1 ||
    !count(c.days) ||
    c.days < 1 ||
    c.days > 7 ||
    c.days !== archive.coverage?.days
  )
    return "Matching growth aggregate missing";
  for (const chain of [
    ["visits", "eligible", "started", "engaged", "complete"],
    ["eligible", "taps", "tapStarts"],
    ["started", "tapStarts"],
    ["started", "automatic"],
    ["visits", "continued"],
    ["visits", "reshare", "afterEngagement"],
    ["publishAttempts", "published"],
  ]) {
    if (chain.some((k, i) => !count(c[k]) || (i > 0 && c[k] > c[chain[i - 1]])))
      return "Invalid clip population";
  }
  if (c.tapStarts + c.automatic > c.started) return "Overlapping starts";
  const results = ["resolved", "copied", "cancelled", "failed", "unknown"];
  if (
    !count(c.intents) ||
    results.some((k) => !count(c[k])) ||
    results.reduce((sum, k) => sum + c[k], 0) !== c.intents
  )
    return "Inconsistent creator outcomes";
  if (c.pending !== 0 || c.unmapped !== 0)
    return "Pending or unmapped observations";
  if (!c.visits || !c.eligible || !c.started)
    return "Insufficient playback observations";
  return "Consistent aggregates";
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [date, stage] = process.argv.slice(2);
  if (!["production", "staging"].includes(stage))
    throw Error("Specify UTC date and stage");
  function read(key) {
    const run = (...args) => {
      const result = spawnSync(
        "cf",
        [
          "r2",
          "objects",
          ...args,
          "--bucket-name",
          "tpr-telemetry-state-" + stage,
        ],
        {
          timeout: 30000,
          maxBuffer: 8000000,
          env: { ...process.env, CI: "true", CF_TELEMETRY_DISABLED: "1" },
        },
      );
      if (result.status !== 0) throw Error("Aggregate read failed");
      try {
        return JSON.parse(result.stdout);
      } catch {
        throw Error("Invalid aggregate response");
      }
    };
    const list = run("list", "--prefix", key);
    return (list.objects ?? list).some((r) => r.key === key)
      ? run("get", key)
      : null;
  }
  const state = checkGrowth(date, read);
  console.log(stage, date, state);
  if (state !== "Consistent aggregates") process.exitCode = 2;
}
