// Deploy a confirmed reader's dashboard independently. CLI logs can include
// private binding values, so only emit release identifiers and stage names.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { configs } from "./assemble.mjs";
import { readCloudflare } from "./inventory.mjs";

const worker = "tpr-narration-admin";
export { singleVersion } from "./versions.mjs";
import { singleVersion, checkRouting, readReleases } from "./versions.mjs";

// Active daily reconciliation compares physical deliveries to the intake
// journal. An older writer would make successful deliveries look untracked.
// Stopped releases must remain available even when intake is unavailable.
export function journalPrerequisites(intake, planned, now = Date.now()) {
  if (planned.DELIVERY_JOURNAL !== "1" || Number(planned.COLLECT_UNTIL) <= now)
    return [];
  const matches = (name, type, key, value) => {
    const bindings = intake.bindings.filter((b) => b.name === name);
    return bindings.length === 1 && bindings[0].type === type &&
      bindings[0][key] === value;
  };
  const missing = ["RECEIPTS", "DELIVERY_JOURNAL"].filter(
    (name) => !matches(name, "plain_text", "text", "1"),
  );
  if (!matches("STATE", "r2_bucket", "bucket_name", "tpr-telemetry-state-production"))
    missing.push("STATE");
  return missing;
}

export async function releaseAdmin({
  expected,
  apply,
  run,
  check,
  sleep = wait,
}) {
  const current = () =>
    singleVersion(
      JSON.parse(
        run([
          "workers",
          "deployments",
          "list",
          "--worker",
          worker,
          "--per-page",
          "1",
        ]).stdout,
      ),
    );
  const verify = () => {
    if (current() !== expected)
      throw Error(
        "Admin deployment changed. Review current release before proceeding.",
      );
    const secrets = JSON.parse(
      run(["workers", "secrets", "list", "--worker", worker]).stdout,
    );
    if (!(secrets.secrets ?? secrets).some((s) => s.name === "SQL_TOKEN"))
      throw Error("Missing dashboard read credential");
  };
  verify();
  const missing = await check();
  run(["deploy", "--dry-run", "--no-provision"]);
  if (!apply) return { dryRun: true, previous: expected, intakePrerequisites: missing ?? [] };
  const pending = await check();
  if (pending?.length)
    throw Error("Update telemetry intake before publishing Admin. Check " + pending.join(", "));
  verify();
  const { stdout, stderr } = run(["deploy", "--prebuilt", "--no-provision"]);
  const next = (stdout + "\n" + stderr).match(
    /Current Version ID:\s*([0-9a-f-]{36})/i,
  )?.[1];
  if (!next)
    throw Error(
      "Deployment response uncertain. Inspect current version before retrying.",
    );
  for (let i = 0; i < 5; i++) {
    if (i) await sleep(2000);
    const observed = current();
    if (observed === next)
      return { dryRun: false, previous: expected, current: next };
    if (observed !== expected) break;
  }
  throw Error(
    "Could not confirm deployed version. Inspect current version before retrying.",
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [metadata, dir, expected, mode, ...extra] = process.argv.slice(2);
  if (!expected || extra.length || (mode && mode !== "--apply"))
    throw Error(
      "Supply private metadata, assembled directory, expected admin version and optionally --apply",
    );
  const input = JSON.parse(readFileSync(metadata, "utf8"));
  const cwd = resolve(dir, "admin");
  const check = async () => {
    const resources = readCloudflare();
    if (input.account !== resources.account) throw Error("Unexpected account");
    const versions = readReleases();
    checkRouting(input, versions);
    const { admin, intake } = await configs(input, resources);
    if (
      readFileSync(join(cwd, "cloudflare.config.ts"), "utf8") !== admin ||
      readFileSync(join(dir, "READY"), "utf8").trim() !==
        input.history.at(-1).build
    )
      throw Error("Reassemble with confirmed history and current inventory");
    return journalPrerequisites(versions[0], intake.vars);
  };
  const run = (args) => {
    const r = spawnSync("cf", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 4e6,
      timeout: 180000,
      env: {
        ...process.env,
        CI: "true",
        CF_TELEMETRY_DISABLED: "1",
        WRANGLER_SEND_METRICS: "false",
        NO_COLOR: "1",
      },
    });
    if (r.status !== 0)
      throw Error(
        "Cloudflare command failed: " +
          args.slice(0, 3).join(" ") +
          ". Check deployment state before retrying.",
      );
    return r;
  };
  console.log(
    await releaseAdmin({ expected, apply: mode === "--apply", run, check }),
  );
}
