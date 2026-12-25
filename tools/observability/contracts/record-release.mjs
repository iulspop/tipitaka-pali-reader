// Offline manifest generator for an already confirmed reader deployment.
// Print the value shared by ingestion and admin, without publishing anything.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { deployments } from "./deployments.mjs";

export function recordRelease(
  history,
  html,
  timestamp,
  action,
  now = Date.now(),
) {
  const entries = deployments({ READER_DEPLOYMENTS: history });
  const build = html.match(/const build = "([a-f0-9]{16})"/)?.[1];
  const at = Date.parse(timestamp);
  if (
    !build ||
    !Number.isSafeInteger(at) ||
    new Date(at).toISOString() !== timestamp ||
    at > now ||
    !["publish", "rollback"].includes(action)
  )
    throw Error("Invalid build, UTC timestamp or action");
  const rollback = action === "rollback";
  const prior = entries.at(-1);
  if (prior?.at === at && prior.build === build && prior.rollback === rollback)
    return entries;
  if (rollback && !entries.some((d) => d.build === build))
    throw Error("Unknown rollback target");
  return deployments({
    READER_DEPLOYMENTS: [...entries, { build, at, rollback }],
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [index, time, action] = process.argv.slice(2);
  if (!index || !process.env.READER_DEPLOYMENTS)
    throw Error(
      "Set READER_DEPLOYMENTS (use [] only for a fresh stage) and supply index.html, UTC timestamp and action",
    );
  console.log(
    JSON.stringify(
      recordRelease(
        process.env.READER_DEPLOYMENTS,
        readFileSync(index, "utf8"),
        time,
        action,
      ),
    ),
  );
}
