import { minimumRawDays } from "../ingest/rotation.mjs";
// Historical, deliberately read-only. No credentials, account IDs or row data.
// Reconstruct coarse intervals from the two-bucket staging log and ledger.
// These measurements must never act as authority to detach a production week.
import { pathToFileURL } from "node:url";
import { tableRange, week } from "../ingest/rotation.mjs";
import { cleanupDuration } from "./window.mjs";
import { probeMinutes } from "../rollout/production.mjs";

import { measuredIntervals, planningBounds } from "./timing-bounds.mjs";
const times = planningBounds(measuredIntervals);

export function timingRisk(end, deadline = tableRange(week(end - 1)).deadline) {
  const days = (deadline - end) / 86400000;
  if (
    !Number.isSafeInteger(end) ||
    end % 86400000 ||
    ![358, 359, 364].includes(days) ||
    new Date(end).getUTCDay() !== (days === 359 ? 0 : 1)
  )
    throw Error("Expected Monday UTC or split table deadline");
  const probeLeadMs = (60 - Math.max(...probeMinutes)) * 60000;
  const margin = (days - minimumRawDays) * 86400000;
  const requiredMs = cleanupDuration(1, times);
  return {
    sample: "staging-20261222",
    scheduledLastProbe: new Date(end - probeLeadMs).toISOString(),
    requiredMs,
    slackAfterProbeMs: margin + probeLeadMs - requiredMs,
    // Equality has no headroom. Even an earlier receipt needs live sizing.
    receiptRiskFrom: new Date(end + margin - requiredMs).toISOString(),
    lastMillisecondSlackMs: margin + 1 - requiredMs,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const end = Date.parse(process.argv[2]);
  const risk = timingRisk(end);
  console.log(
    JSON.stringify(
      {
        ...risk,
        measuredIntervalsMs: measuredIntervals,
        planningIntervalsMs: times,
        buckets: 2,
        filesPerBucket: 5,
        maxCombinedScanBytes: 56487,
        scenarios: [1, 2, 10].map((pages) => ({
          pages,
          currentMs: cleanupDuration(pages, times),
          oneMinuteWithClaimRecoveryMs: cleanupDuration(pages, times, 60000),
        })),
      },
      null,
      2,
    ),
  );
}
