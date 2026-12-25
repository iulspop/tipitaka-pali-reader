// Produce a separate, offline rehearsal artifact. Never read production config.
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { mkdir, readFile, writeFile, copyFile, cp } from "node:fs/promises";
import { stagingBindings } from "./bindings.mjs";
import { accountCeiling } from "../../audio/account.mjs";
const audio = createRequire(
  new URL("../../audio/package.json", import.meta.url),
);
const file = (path) => fileURLToPath(new URL(path, import.meta.url));

export async function buildAudio(directory) {
  const intake = JSON.parse(
    await readFile(file("../ingest/wrangler.jsonc"), "utf8"),
  );
  const name = "tpr-audio-staging";
  const queue = "tpr-narration-staging";
  const config = {
    ...stagingBindings(intake).audio,
    name,
    main: "audio.mjs",
    compatibility_date: "2026-09-21",
    vars: {
      COLLECT: "0",
      ELEVENLABS_API_KEY: "synthetic-only",
      OPUS_PUBLICATION: "1",
    },
    r2_buckets: [{ binding: "AUDIO", bucket_name: name }],
    d1_databases: [
      {
        binding: "DB",
        database_name: name,
        database_id: "<STAGING_DATABASE_ID>",
      },
    ],
    durable_objects: {
      bindings: [{ name: "POOL", class_name: "CapacityPool" }],
    },
    migrations: [{ tag: "capacity-v1", new_sqlite_classes: ["CapacityPool"] }],
    queues: {
      producers: [{ binding: "JOBS", queue }],
      consumers: [
        {
          queue,
          max_concurrency: accountCeiling,
          max_batch_size: 1,
          max_batch_timeout: 1,
          max_retries: 2,
        },
      ],
    },
  };
  const { outputFiles } = await audio("esbuild").build({
    entryPoints: [file("../../audio/edge.mjs")],
    format: "esm",
    bundle: true,
    write: false,
    plugins: [
      {
        name: "isolated-audio",
        setup(build) {
          build.onResolve(
            { filter: /^@evan\/opus\/wasm\/opus\.wasm$/ },
            () => ({ path: "./opus.wasm", external: true }),
          );
          build.onResolve({ filter: /^\.\/provider\.mjs$/ }, () => ({
            path: file("./audio-provider.mjs"),
          }));
        },
      },
    ],
  });
  const code = outputFiles[0].text;
  if (
    code.includes("api.elevenlabs.io") ||
    code.includes("xi-api-key") ||
    !code.includes("isolated fixture required")
  )
    throw Error("unsafe audio bundle");
  await mkdir(directory, { recursive: true });
  await copyFile(
    audio.resolve("@evan/opus/wasm/opus.wasm"),
    join(directory, "opus.wasm"),
  );
  await cp(file("../../audio/migrations"), join(directory, "migrations"), {
    recursive: true,
  });
  await writeFile(join(directory, config.main), code);
  await writeFile(
    join(directory, "wrangler.json"),
    JSON.stringify(config, null, 2),
  );
  return config;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await buildAudio(file("../../../build/observability-audio-pilot"));
