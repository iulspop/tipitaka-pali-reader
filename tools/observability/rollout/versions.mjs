import { readCommand } from "./inventory.mjs";
import { sundayStart } from "../ingest/rotation.mjs";

export function singleVersion(response) {
  const latest = (response.deployments ?? response)[0];
  const versions = latest?.versions;
  if (
    versions?.length !== 1 ||
    versions[0].percentage !== 100 ||
    !/^([a-f0-9]{8}-[a-f0-9-]{27})$/.test(versions[0].version_id)
  )
    throw Error("Expected a single fully deployed Worker version");
  return versions[0].version_id;
}

export const apps = [
  "tpr-telemetry-production",
  "tpr-narration-admin",
  "tipitaka-pali-reader",
];

export function readReleases(read = readCommand) {
  const live = (name) =>
    singleVersion(
      read(
        "workers",
        "deployments",
        "list",
        "--worker",
        name,
        "--per-page",
        "1",
      ),
    );
  const versions = apps.map((name) => {
    const id = live(name);
    const result = read("workers", "versions", "get", id, "--worker", name);
    if (result.id !== id || !Array.isArray(result.bindings))
      throw Error("Missing version bindings");
    return { id, bindings: result.bindings };
  });
  if (versions.some(({ id }, i) => live(apps[i]) !== id))
    throw Error("Concurrent release");
  return versions;
}

// Future cutovers can be staged one Worker at a time. Once either layout
// could have stored Sunday traffic, never silently reinterpret history.
export function checkRouting(input, versions, now = Date.now()) {
  const requested = sundayStart(input.sundayFrom);
  if (!Number.isSafeInteger(now) || versions.length !== apps.length)
    throw Error("Missing deployed versions");
  for (const { bindings } of versions.slice(0, 2)) {
    const matches = bindings.filter((b) => b.name === "SUNDAY_FROM");
    if (
      matches.length > 1 ||
      (matches.length && (matches[0].type !== "plain_text" || !matches[0].text))
    )
      throw Error("Invalid deployed Sunday routing");
    const active = sundayStart(matches[0]?.text);
    if (active !== requested && Math.min(active, requested) <= now)
      throw Error("Cannot rewrite active Sunday routing");
  }
}
