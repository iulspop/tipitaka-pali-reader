// Assemble independent rehearsal configs. No deploy, account access or secrets.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  cp,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { constants } from "node:fs";
import { parseArgs } from "node:util";
import { bindHistory, verifyReader } from "./reader-release.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildAudio } from "./audio-build.mjs";

const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const { build } = createRequire(
  new URL("../../audio/package.json", import.meta.url),
)("esbuild");

export async function stage(root, history) {
  const { config, staging } = JSON.parse(
    execFileSync(process.execPath, [file("./pilot.mjs")], {
      env: {},
      encoding: "utf8",
    }),
  );
  const audio = await buildAudio(join(root, "audio"));
  const retention = JSON.parse(
    await readFile(file("../retention/wrangler.jsonc"), "utf8"),
  );
  const admin = {
    ...staging.admin,
    name: "tpr-admin-staging",
    main: "index.js",
    compatibility_date: "2026-09-21",
    compatibility_flags: ["nodejs_compat"],
    no_bundle: true,
    rules: [{ type: "ESModule", globs: ["**/*.js", "**/*.mjs"] }],
    assets: { directory: "./client" },
    r2_buckets: [...staging.admin.r2_buckets, ...audio.r2_buckets],
    d1_databases: audio.d1_databases,
    durable_objects: {
      bindings: audio.durable_objects.bindings.map((b) => ({
        ...b,
        script_name: audio.name,
      })),
    },
  };
  const reader = {
    ...staging.reader,
    name: "tpr-reader-staging",
    main: "worker.mjs",
    compatibility_date: config.compatibility_date,
    assets: {
      directory: "./client",
      run_worker_first: ["/api/feedback", "/api/telemetry"],
    },
  };
  const workers = { admin, reader, intake: config, retention, audio };
  const client = join(root, "reader", "client");
  await cp(file("../../../build/observability-pilot"), client, {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    force: false,
    errorOnExist: true,
  });
  const readerBuild = await verifyReader(client);
  if (history !== undefined) bindHistory(workers, readerBuild, history);
  const buckets = new Map();
  for (const worker of Object.values(workers)) {
    if (
      !worker.name.endsWith("-staging") ||
      worker.routes ||
      worker.workers_dev !== false ||
      worker.preview_urls !== false ||
      worker.observability?.enabled !== false ||
      worker.observability?.logs?.enabled !== false ||
      worker.observability?.traces?.enabled !== false
    )
      throw Error("unsafe pilot settings");
    for (const { binding, bucket_name } of worker.r2_buckets) {
      if (
        !bucket_name.endsWith("-staging") ||
        (buckets.has(binding) && buckets.get(binding) !== bucket_name)
      )
        throw Error("inconsistent storage binding " + binding);
      buckets.set(binding, bucket_name);
    }
  }
  // Copy only the built modules and static assets. Never copy the generated
  // production wrangler.json, deployment metadata or local credentials.
  const dist = file("../../narration-admin/dist");
  const out = join(root, "admin");
  await mkdir(out, { recursive: true });
  await copyFile(join(dist, "server/index.js"), join(out, "index.js"));
  for (const [src, target] of [
    ["server/assets", "assets"],
    ["client", "client"],
  ])
    await cp(join(dist, src), join(out, target), { recursive: true });
  for (const [name, source] of [
    ["intake", "../ingest/worker.mjs"],
    ["reader", "../../feedback/worker.mjs"],
    ["retention", "../retention/worker.mjs"],
  ]) {
    await build({
      entryPoints: [file(source)],
      format: "esm",
      bundle: true,
      outfile: join(root, name, "worker.mjs"),
    });
  }
  for (const [name, worker] of Object.entries(workers))
    await writeFile(
      join(root, name, "wrangler.json"),
      JSON.stringify(worker, null, 2),
    );
  return workers;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const base = file("../../../build/observability-staging");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "pilot-"));
  const { values } = parseArgs({ options: { history: { type: "string" } } });
  const workers = await stage(
    root,
    values.history === undefined
      ? undefined
      : await readFile(values.history, "utf8"),
  );
  console.log(
    "Verified reader",
    await verifyReader(join(root, "reader", "client")),
  );
  console.log(root);
  console.log(Object.values(workers).map((w) => w.name));
}
