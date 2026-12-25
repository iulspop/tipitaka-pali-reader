// Read-only deployment review. Return version references and counts only.
// Never print Worker settings, account identifiers or provisioning manifests.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { reviewTokenExposure } from "../retention/account-tokens.mjs";
import { inspectReadScope } from "./read-scope.mjs";
import { configs } from "./assemble.mjs";
import { readReleases } from "./versions.mjs";
export { readReleases };
import { readCommand, readCloudflare } from "./inventory.mjs";
import { reviewRelease, reviewCatalogs } from "./release-review.mjs";

export async function preflight(
  input,
  resources,
  versions,
  inventory,
  now = Date.now(),
  read,
) {
  const files = await configs(input, resources, now, read);
  return reviewRelease(input, resources, versions, inventory, now, files, read);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const savePins = args[0] === "--save-pins" ? args.splice(0, 2)[1] : undefined;
  const scope = args[0] === "--read-scope" ? args.splice(0, 2)[1] : undefined;
  const [metadata, ...paths] = args;
  if (!metadata || !paths.length)
    throw Error("Supply private configuration and weekly provisioning records");
  const load = (path) => {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      throw Error("Unreadable private metadata");
    }
  };
  const input = load(metadata);
  const resources = readCloudflare();
  if (input.account !== resources.account) throw Error("Unexpected account");
  const result = await preflight(
    input,
    resources,
    readReleases(),
    paths.flatMap((p) => load(p).tables),
  );
  if (process.env.TPR_POLICY_PROFILE) {
    result.visibleTokenExposure = reviewTokenExposure(
      input.account,
      result.tables,
      readCommand,
      process.env.TPR_POLICY_PROFILE,
    );
  }
  if (scope) {
    const reference = load(scope);
    if (input.readScope && reference.id !== input.readScope.id)
      throw Error("Read credential references differ");
    result.readCredential = inspectReadScope(
      input,
      reference,
      process.env.TPR_POLICY_PROFILE,
    );
  }
  const pins = reviewCatalogs(
    result.tables,
    input.catalogPins,
    Date.now(),
    readCommand,
    true,
  );
  result.missingPins = Object.keys(pins).filter(
    (table) => !input.catalogPins?.[table],
  );
  if (savePins)
    writeFileSync(savePins, JSON.stringify({ catalogPins: pins }, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
  console.log(JSON.stringify(result, null, 2));
}
