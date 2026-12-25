// Read-only inventory and local assembly. Provisioning and catalog teardown
// require separate authority. Never mint or serialize a credential here.
import { isDeepStrictEqual } from "node:util";
import { validManifest } from "./object-manifest.mjs";
import { readFile, mkdir, writeFile, copyFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { readCloudflare } from "../rollout/inventory.mjs";
import { writerState } from "./catalog.mjs";
import { retirementWindow } from "./window.mjs";
import {
  retirementTarget,
  validateProof,
  replacementRule,
} from "./retired.mjs";

// Build from the version returned by detachWeek, including after reply loss.
// No bearer credentials or object manifest go into the generated Worker.
export async function prepareDetachedWeek({
  target,
  ledger,
  result,
  read,
  clock = Date.now,
}) {
  const key = "handoff/v1/" + target.bucket;
  const saved = await ledger.get(key);
  const intent = await saved?.json();
  if (
    target.stage !== "production" ||
    intent?.phase !== "detached" ||
    result?.phase !== "detached" ||
    !saved?.etag ||
    saved.etag !== result.proof?.intentVersion ||
    ![
      "stage",
      "table",
      "bucket",
      "account",
      "catalog",
      "revision",
      "namespaceId",
      "tableId",
      "credentialId",
      "stream",
      "pipeline",
      "sink",
    ].every((k) => target[k] && target[k] === intent[k]) ||
    !validManifest(intent) ||
    intent.reconciled !== true
  )
    throw Error("Invalid detached maintenance record");
  const resources = readCloudflare(read);
  if ((await ledger.get(key))?.etag !== saved.etag)
    throw Error("Changed maintenance record");
  const plan = prepareWeek(
    {
      ...intent,
      writers: result.proof.writers,
      drained: result.proof.drained,
      intentVersion: saved.etag,
    },
    resources,
    clock(),
  );
  if (
    plan.window.status !== "eligible" ||
    !isDeepStrictEqual(plan.proof, result.proof)
  )
    throw Error("Unsafe cleanup package");
  return plan;
}

export function prepareWeek(input, resources, now = Date.now()) {
  const {
    account,
    table,
    bucket,
    catalog,
    namespaceId,
    tableId,
    newest,
    detached,
    writers,
    drained,
  } = input;
  const ledger = "tpr-retirement-state-production";
  if (
    typeof account !== "string" ||
    !/^[a-f0-9]{32}$/.test(account) ||
    account !== resources.account
  )
    throw Error("wrong account");
  const vars = {
    REVISION: input.revision,
    HANDOFF_VERSION: input.intentVersion,
    STAGE: "production",
    TABLE: table,
    BUCKET: bucket,
    ACCOUNT: account,
    CATALOG_ID: catalog,
    NAMESPACE_ID: namespaceId,
    TABLE_ID: tableId,
    RETIRE: "1",
    STOP_AT: String(now + 86400000),
  };
  const { prefix, deadline } = retirementTarget(vars, now);
  const window = retirementWindow(input, now);
  if (
    input.rows === 0 &&
    !(
      input.emptyVerified === true &&
      input.emptyHistory === true &&
      input.dataFiles === 0 &&
      input.objects > 0 &&
      input.reconciled === true
    )
  )
    throw Error("empty week requires separate review");
  if (
    typeof input.intentVersion !== "string" ||
    !/^[a-f0-9]{32}$/.test(input.intentVersion)
  )
    throw Error("Missing detached handoff version");
  const marker = {
    account,
    bucket,
    catalog,
    prefix,
    revision: input.revision,
    intentVersion: input.intentVersion,
  };
  const proof = {
    ...marker,
    newest,
    detached,
    writers,
    drained,
    removed: 0,
    ...(input.rows === 0 ? { rows: 0, emptyVerified: true } : {}),
  };
  validateProof(vars, proof, now);
  for (const name of [bucket, ledger]) {
    if (resources.buckets.filter((b) => b.name === name).length !== 1)
      throw Error("missing or ambiguous bucket");
  }
  if (writerState(resources, { ...input, stage: "production" }) !== "detached")
    throw Error("Catalog or writer remains");
  const config = `import { bindings, defineConfig, triggers } from "cf/config";
export default defineConfig({
  worker:{
    name:"tpr-retire-${table.slice(7).replace("_sun", "-sun")}-production",
    compatibilityDate:"2026-12-14",
    entrypoint:"retention/retired.mjs",
    workersDev:false, previewUrls:false,
    observability:{enabled:false,traces:{enabled:false},logs:{enabled:false,invocationLogs:false}},
    triggers:[triggers.scheduled({schedule:"*/5 * * * *"})],
    env:{
      RETIRED:bindings.r2({name:"${bucket}"}),
      STATE:bindings.r2({name:"${ledger}"}),
      ${Object.entries(vars)
        .map(([k, v]) => k + ":bindings.text(" + JSON.stringify(v) + ")")
        .join(",\n      ")}
    }
  }
});
`;
  return { config, marker, proof, deadline, window, vars };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [file, dir] = process.argv.slice(2);
  if (!file || !dir)
    throw Error("Supply private evidence file and new directory");
  const input = JSON.parse(await readFile(file, "utf8"));
  const { config, marker, proof, deadline, window } = prepareWeek(
    input,
    readCloudflare(),
  );
  await writeWeek(dir, { config, marker, proof, window });
  console.log(
    "Prepared local retirement files for",
    marker.bucket,
    "deadline",
    new Date(deadline).toISOString(),
  );
}

export async function writeWeek(dir, { config, marker, proof, window }) {
  await mkdir(dir, { mode: 0o700 });
  for (const sub of ["retention", "ingest"]) await mkdir(join(dir, sub));
  for (const name of [
    "retention/retired.mjs",
    "retention/object-manifest.mjs",
    "ingest/rotation.mjs",
  ])
    await copyFile(new URL("../" + name, import.meta.url), join(dir, name));
  for (const [name, value] of Object.entries({
    "cloudflare.config.ts": config,
    "replacement-lock.json": JSON.stringify({
      rules: [replacementRule(marker.prefix)],
    }),
    "retirement.json": JSON.stringify(marker),
    "window.json": JSON.stringify(window),
    "ledger.json": JSON.stringify(proof),
  }))
    await writeFile(join(dir, name), value, { mode: 0o600, flag: "wx" });
}
