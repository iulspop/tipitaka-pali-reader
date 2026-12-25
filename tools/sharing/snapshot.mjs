// Operator-only read adapter. Run from outside any deployment directory.
// This command has no production write path. Never print rows or CLI errors
// containing private records. The last write to the vault is its completion pin.
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  statSync,
  realpathSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { backup } from "./recovery.mjs";
import { hash } from "./catalog.mjs";

function cf(args, raw = false) {
  const r = spawnSync("cf", args, {
    timeout: 60000,
    maxBuffer: 32 * 1024 * 1024,
    env: {
      ...process.env,
      CI: "true",
      CF_TELEMETRY_DISABLED: "1",
      WRANGLER_SEND_METRICS: "false",
    },
  });
  if (r.status !== 0)
    throw Error("Cloudflare read failed for " + args.slice(0, 2).join(" "));
  if (raw) return r.stdout;
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw Error("Unexpected CLI response");
  }
}

export function localVault(dir, create = false) {
  const root = resolve(dir);
  if (create) mkdirSync(root, { mode: 0o700 });
  if (realpathSync(root) !== root || (statSync(root).mode & 0o077) !== 0)
    throw Error("Use a private directory");
  const file = (key) => {
    if (!/^(registry|ready|source)\/[0-9a-f]{64}$/.test(key))
      throw Error("Invalid vault key");
    return join(root, key.replace("/", "-"));
  };
  return {
    async put(key, bytes) {
      if (!create || (await hash(bytes)) !== key.split("/")[1])
        throw Error("Unexpected object");
      writeFileSync(file(key), Buffer.from(bytes), { flag: "wx", mode: 0o600 });
    },
    async get(key) {
      return new Blob([readFileSync(file(key))]);
    },
  };
}

export async function snapshot(dir, dbID, bucket, databaseName) {
  if (
    !/^[0-9a-f-]{36}$/.test(dbID) ||
    !/^tpr-sharing-private-[a-z0-9-]+$/.test(bucket) ||
    bucket !== databaseName.replace("sharing-", "sharing-private-")
  )
    throw Error("Check the sharing resource names");
  if (
    !cf(["d1", "list"]).some((x) => x.uuid === dbID && x.name === databaseName)
  )
    throw Error("Unexpected sharing database");
  const db = {
    prepare: (s) => s,
    batch(stmts) {
      if (
        !stmts.every((s) =>
          /^SELECT \* FROM [a-z_]+ ORDER BY rowid LIMIT 5001$/.test(s),
        )
      )
        throw Error("Expected a snapshot read");
      const data = cf([
        "d1",
        "query",
        dbID,
        "--body",
        JSON.stringify({ sql: stmts.join(";") + ";", params: [] }),
      ]);
      if (
        data.length !== stmts.length ||
        data.some((d) => d.success === false || !Array.isArray(d.results))
      )
        throw Error("Incomplete snapshot");
      return data;
    },
  };
  const source = {
    get: (key) =>
      new Blob([
        cf(["r2", "objects", "get", key, "--bucket-name", bucket], true),
      ]),
  };
  const vault = localVault(dir, true);
  const pin = await backup(db, source, vault);
  writeFileSync(join(dir, "PIN"), pin + "\n", { mode: 0o600, flag: "wx" });
  return pin;
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [dir, dbID, bucket, name] = process.argv.slice(2);
  if (!dir || !name)
    throw Error(
      "Provide a new private directory, D1 UUID, bucket and database name",
    );
  await snapshot(dir, dbID, bucket, name);
  console.log("Snapshot complete. Preserve PIN separately before restoration.");
}
