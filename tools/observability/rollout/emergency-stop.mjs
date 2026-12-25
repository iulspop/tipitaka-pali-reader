// Prepare only. The normal release path requires healthy storage and admin.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readCommand } from "./inventory.mjs";
import { sundayStart } from "../ingest/rotation.mjs";
import { apps, singleVersion } from "./versions.mjs";

export function inspectIntake(account, read = readCommand) {
  const name = apps[0];
  const current = () => {
    const who = read("auth", "whoami", "--json");
    if (
      !/^[a-f0-9]{32}$/.test(account) ||
      !who.authenticated ||
      who.accounts?.length !== 1 ||
      who.accounts[0].id !== account
    )
      throw Error("Unexpected Cloudflare account");
    return singleVersion(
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
  };
  const id = current();
  const version = read("workers", "versions", "get", id, "--worker", name);
  if (version.id !== id || !Array.isArray(version.bindings))
    throw Error("Missing version bindings");
  const vars = {
    STAGE: "production",
    COLLECT: "0",
    GEOGRAPHY: "0",
    GROWTH: "0",
    PROBES: "0",
    RELEASE_EVENTS: "0",
    COLLECT_UNTIL: "0000000000000",
  };
  for (const key of ["STAGE", "STATE", "SUNDAY_FROM"]) {
    const matches = version.bindings.filter((b) => b.name === key);
    const [b] = matches;
    if (matches.length > 1 || (key === "STAGE" && !b))
      throw Error("Ambiguous intake identity");
    if (!b) continue;
    if (key === "STATE") {
      if (
        b.type !== "r2_bucket" ||
        b.bucket_name !== "tpr-telemetry-state-production"
      )
        throw Error("Unexpected intake state");
    } else if (
      b.type !== "plain_text" ||
      (key === "STAGE"
        ? b.text !== "production"
        : !Number.isFinite(sundayStart(b.text)))
    )
      throw Error("Unexpected intake metadata");
    else vars[key] = b.text;
  }
  if (current() !== id) throw Error("Concurrent intake release");
  return { name, id, vars };
}

export async function prepareStop(account, directory, read) {
  const template = JSON.parse(
    await readFile(new URL("intake.template.json", import.meta.url)),
  );
  const worker = await readFile(new URL("stopped-worker.mjs", import.meta.url));
  const { name, id, vars } = inspectIntake(account, read);
  if (template.name !== name) throw Error("Unexpected intake template");
  const config = {
    name,
    account_id: account,
    main: "worker.mjs",
    compatibility_date: template.compatibility_date,
    workers_dev: false,
    preview_urls: false,
    observability: template.observability,
    triggers: { crons: [] },
    vars,
  };
  await mkdir(directory, { mode: 0o700 });
  const put = (file, data) =>
    writeFile(join(directory, file), data, { mode: 0o600, flag: "wx" });
  await put("worker.mjs", worker);
  await put("previous-version.txt", id + "\n");
  await put("wrangler.json", JSON.stringify(config, null, 2));
  return { name, previousVersion: id };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [, , input, directory] = process.argv;
  if (!input || !directory)
    throw Error("Expected private rollout file and a new output directory");
  console.log(
    await prepareStop(JSON.parse(await readFile(input)).account, directory),
  );
}
