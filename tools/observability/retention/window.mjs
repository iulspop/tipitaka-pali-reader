import { minimumRawDays } from "../ingest/rotation.mjs";
// Offline planning only. An estimate never authorizes detachment or deletion.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tableRange } from "../ingest/rotation.mjs";

import { cleanupDuration, fitsSweepWindow, tick } from "./duration.mjs";
export { cleanupDuration, fitsSweepWindow };
const day = 86400000;
const count = (n) => Number.isSafeInteger(n) && n >= 0;

// A verified empty catalog needs no made-up newest timestamp. A missing
// table, timed-out scan or absence of one producer's rows never proves empty.
export function retirementWindow(input, now = Date.now()) {
  const { table, newest, rows, objects, timings, revision } = input;
  const { start, end, deadline } = tableRange(table);
  if (!count(now) || now < end) throw Error("Week is still open");
  if (
    input.sealed !== true ||
    input.writers !== 0 ||
    input.drained !== true ||
    input.completeListing !== true ||
    input.allOrigins !== true ||
    !count(rows) ||
    !count(objects) ||
    typeof revision !== "string" ||
    !revision ||
    revision !== input.confirmedRevision
  )
    throw Error("Incomplete or unstable inventory");
  if (
    rows === 0
      ? newest !== null
      : !count(newest) || newest < start || newest >= end
  )
    throw Error("Inconsistent receipt range");
  const upload = input.newestUpload;
  if (upload !== undefined && (!count(upload) || !upload || upload > now))
    throw Error("Invalid object upload time");
  const eligible = Math.max(
    (rows ? newest : start) + minimumRawDays * day,
    upload === undefined ? 0 : upload + day,
  );
  const budget = deadline - Math.max(eligible, now);
  // R2 lists at most 500 objects. The independent marker may consume a slot.
  const pages = Math.max(1, Math.ceil(objects / 499));
  if (!Number.isSafeInteger(pages * tick)) throw Error("Inventory too large");
  const result = { table, eligible, deadline, availableMs: budget, pages };
  if (!timings)
    return {
      ...result,
      status:
        now >= deadline
          ? "overdue"
          : budget <= pages * tick
            ? "at-risk"
            : "unmeasured",
    };
  const requiredMs = cleanupDuration(pages, timings);
  return {
    ...result,
    requiredMs,
    slackMs: budget - requiredMs,
    status:
      now >= deadline
        ? "overdue"
        : budget <= requiredMs || !fitsSweepWindow(requiredMs, timings)
          ? "at-risk"
          : now < eligible
            ? "waiting"
            : "eligible",
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = retirementWindow(
    JSON.parse(readFileSync(process.argv[2], "utf8")),
  );
  console.log(
    JSON.stringify(
      {
        ...result,
        eligible: new Date(result.eligible).toISOString(),
        deadline: new Date(result.deadline).toISOString(),
      },
      null,
      2,
    ),
  );
  if (["overdue", "at-risk", "unmeasured"].includes(result.status))
    process.exitCode = 1;
}
