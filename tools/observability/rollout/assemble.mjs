import { existsSync } from 'node:fs';
import { reviewCatalogs, reviewRelease } from "./release-review.mjs";
import { inspectReadScope } from "./read-scope.mjs";
import { inspectResearchAccess } from "./research-access.mjs";
import { researchBindings } from "../contracts/research.mjs";
// Offline release assembly after read-only discovery. No account credentials,
// tokens, Worker secret values or deployment commands belong here.
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { checkRouting, readReleases } from "./versions.mjs";
import { journalCost } from "./journal-cost.mjs";
import { checkAdmission } from "../retention/admission.mjs";
import { receiptSlice, tableRange } from "../ingest/rotation.mjs";
import { production, prepareReaderRelease } from "./production.mjs";
import { handoff, readCloudflare, readCommand } from "./inventory.mjs";
import { verifyReader } from "../fixtures/reader-release.mjs";
const root = fileURLToPath(new URL("../../../", import.meta.url));
const template = (name) => readFile(new URL(name, import.meta.url), "utf8");
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export async function configs(input, resources, now = Date.now(), read) {
  const {
    start,
    history,
    projectedCents,
    expiresOn,
    account,
    issuer,
    audience,
    owner,
    ownerEmail,
    audioDB,
    peopleDB,
  } = input;
  if (
    ![audioDB, peopleDB, owner].every(
      (x) => typeof x === "string" && uuid.test(x),
    ) ||
    audioDB === peopleDB ||
    !/^[a-f0-9]{32}$/.test(account) ||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
    !/^[a-f0-9]{64}$/.test(audience) ||
    !/^[^\s@]+@[^\s@]+$/.test(ownerEmail) ||
    !Number.isFinite(Date.parse(expiresOn))
  )
    throw Error("Missing deployment metadata");
  if (resources.account !== account)
    throw Error("Cloudflare account does not match private configuration");
  // A redeploy must not extend the approved window as the current week changes.
  const { through } = input;
  if (through !== undefined && input.weeks !== undefined)
    throw Error("Conflicting rollout windows");
  const { tables, sundays, retained, missing, streamUntil } = handoff(
    resources,
    start,
    now,
    through === undefined
      ? (input.weeks ?? 2)
      : Math.ceil((Date.parse(through) - now) / 604800000),
    input.sundayFrom,
  );
  if (missing.length)
    throw Error("Missing private weekly destinations: " + missing.join(", "));
  if (Date.parse(expiresOn) < Date.parse(streamUntil))
    throw Error("Renew credentials before rotation");
  for (const t of [...tables, ...sundays]) {
    const expiry = Date.parse(input.sinkExpires?.[t.table] ?? expiresOn);
    const { end } = receiptSlice(
      { SUNDAY_FROM: input.sundayFrom },
      tableRange(t.table).start,
    );
    if (!Number.isFinite(expiry) || expiry < end)
      throw Error("Insufficient sink lifetime for " + t.table);
  }
  const release = production({
    tables,
    sundays,
    sundayFrom: input.sundayFrom,
    retained,
    start,
    history,
    projectedCents,
    journalForecast: input.journalForecast,
    billingReview: input.billingReview,
    expiresOn,
    through,
    stopCollectionAt: input.stopCollectionAt,
    now,
  });
  const env = {
    ...release.admin,
    ACCOUNT: account,
    ACCESS_AUD: audience,
    ACCESS_ISSUER: issuer,
    ACCESS_ROLES: JSON.stringify({ ["sub:" + owner]: "owner" }),
    OWNER_EMAIL: ownerEmail,
  };
  // Only the public service identifier and its dedicated audience belong
  // in the admin deployment. The caller holds the secret.
  if (input.research !== undefined)
    Object.assign(env, researchBindings(input.research, audience));
  if (input.research?.enabled) {
    const report = inspectResearchAccess(
      { ...input, stage: "production" },
      read,
      () => now,
    );
    env.AGENT_EXPIRES = String(Date.parse(report.expires));
  }
  if (input.readScope && Number(release.intake.COLLECT_UNTIL) > now) {
    const policy = inspectReadScope(
      { ...input, through: streamUntil },
      input.readScope,
      process.env.TPR_POLICY_PROFILE,
      read,
      now,
    );
    env.SQL_TOKEN_ID = input.readScope.id;
    env.SQL_TOKEN_EXPIRES = String(Date.parse(policy.expires));
  }
  if (
    input.retirementReview === true &&
    resources.buckets.filter(
      (b) => b.name === "tpr-retirement-state-production",
    ).length !== 1
  )
    throw Error("Missing or ambiguous retirement ledger");
  const substitutions = {
    __REVIEW__:
      input.retirementReview === true
        ? 'RETIREMENT_REVIEW: bindings.worker({worker:"tpr-retirement-review-production"}),'
        : "",
    __CRONS__: JSON.stringify(release.adminSchedules),
    __BINDINGS__: Object.entries(env)
      .map(([k, v]) => k + ": bindings.text(" + JSON.stringify(v) + "),")
      .join("\n"),
    __AUDIO_DB__: JSON.stringify(audioDB),
    __PEOPLE_DB__: JSON.stringify(peopleDB),
  };
  const admin = (await template("admin.template")).replace(
    /__[A-Z_]+__/g,
    (k) => {
      if (!Object.hasOwn(substitutions, k)) throw Error("Unknown binding");
      return substitutions[k];
    },
  );
  const reader = {
    ...JSON.parse(await template("reader.template.json")),
    vars: release.reader,
  };
  const intake = {
    ...JSON.parse(await template("intake.template.json")),
    vars: release.intake,
    pipelines: release.pipelines,
    triggers: { crons: release.intakeSchedules },
  };
  return { reader, intake, admin };
}

export async function assemble(
  input,
  resources,
  destination,
  readerRoot,
  now = Date.now(),
  candidate = false,
  inventory = [],
) {
  const files = await configs(input, resources, now);
  const admission = checkAdmission(
    files.intake.vars,
    input.retentionBounds,
    now,
  );
  const journal = admission.length ? journalCost(input) : null;
  if (admission.length && !input.readScope)
    throw Error(
      "Supply the approved readScope token metadata for active collection",
    );
  const versions = readReleases();
  checkRouting(input, versions, now);
  const review = admission.length
    ? reviewRelease(input, resources, versions, inventory, now, files)
    : null;
  if (review)
    review.catalogPins = reviewCatalogs(
      review.tables,
      input.catalogPins,
      now,
      readCommand,
    );
  const { build } = createRequire(
    new URL("../../audio/package.json", import.meta.url),
  )("esbuild");
  const target = resolve(destination);
  await mkdir(target, { mode: 0o700 });
  const put = (file, content) =>
    writeFile(join(target, file), content, { mode: 0o600, flag: "wx" });
  const dist = join(root, "tools/narration-admin/dist");
  const apps = ["admin", "intake", "reader"];
  if (input.retirementReview === true) apps.push("retirement-review");
  for (const app of apps) {
    await mkdir(join(target, app), { mode: 0o700 });
    await put(
      app + "/package.json",
      JSON.stringify({
        private: true,
        type: "module",
        devDependencies: { cf: "1.1.0", wrangler: "4.172.1" },
      }),
    );
  }
  if (input.retirementReview === true) {
    await put(
      "retirement-review/cloudflare.config.ts",
      await template("../retention/review.template"),
    );
    await build({
      entryPoints: [
        join(root, "tools/observability/retention/review-worker.mjs"),
      ],
      bundle: true,
      format: "esm",
      outfile: join(target, "retirement-review/worker.mjs"),
    });
  }
  const copy = join(target, "reader", "client");
  await cp(readerRoot, copy, { recursive: true });
  if (candidate) {
    const { tables, sundays, retained } = handoff(
      resources,
      input.start,
      now,
      files.intake.pipelines.filter((p) => !p.binding.endsWith("_sun")).length,
      input.sundayFrom,
    );
    const prepared = await prepareReaderRelease(
      { ...input, tables, sundays, retained, now },
      copy,
    );
    if (
      prepared.intake.PROJECTED_CENTS !== files.intake.vars.PROJECTED_CENTS ||
      prepared.intake.COLLECT_UNTIL !== files.intake.vars.COLLECT_UNTIL ||
      prepared.intake.SUNDAY_FROM !== files.intake.vars.SUNDAY_FROM
    )
      throw Error("Candidate changed retention routing");
    files.intake.vars = prepared.intake;
  } else if (
    (await verifyReader(copy, { production: true })) !==
    files.intake.vars.RELEASE
  ) {
    throw Error("Reader artifact differs from confirmed release");
  }
  for (const [src, to] of [
    ["client", "client"],
    ["server/assets", "assets"],
    ["server/index.js", "server.js"],
  ])
    await cp(join(dist, src), join(target, "admin", to), { recursive: true });
  await put("admin/cloudflare.config.ts", files.admin);
  await put("admin/index.js", "export {default} from './server.js';\n");
  await put(
    "admin/wrangler.config.ts",
    await template("wrangler.config.ts.template"),
  );
  for (const [name, source] of [
    ["intake", "tools/observability/ingest/worker.mjs"],
    ["reader", "tools/feedback/worker.mjs"],
  ]) {
    if (name === "reader" && existsSync(join(copy, "routing/catalog.json"))) {
      const { bundle, routingConfig } = createRequire(import.meta.url)("../../reader_cloud/build_routes.cjs");
      Object.assign(files.reader, routingConfig, {
        assets: { ...files.reader.assets, ...routingConfig.assets },
      });
      bundle(join(target, name, "worker.mjs"));
    } else await build({
      entryPoints: [join(root, source)],
      bundle: true,
      format: "esm",
      outfile: join(target, name, "worker.mjs"),
    });
    await put(name + "/wrangler.json", JSON.stringify(files[name], null, 2));
  }
  if (review) {
    const latest = readReleases();
    if (latest.some(({ id }, i) => versions[i].id !== id))
      throw Error("Worker versions changed during assembly");
    await put("release-review.json", JSON.stringify(review, null, 2));
  }
  if (journal) await put("journal-cost.json", JSON.stringify(journal, null, 2));
  await put("retention-plan.json", JSON.stringify(admission, null, 2));
  if (candidate) {
    await put("CANDIDATE", files.intake.vars.READER_CANDIDATE + "\n");
  } else {
    await put("READY", files.intake.vars.RELEASE + "\n");
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [metadata, destination, readerRoot, ...args] = process.argv.slice(2);
  const candidate = args[0] === "--candidate";
  if (candidate) args.shift();
  const inventory = [];
  while (args.length) {
    if (args.shift() !== "--inventory" || !args.length)
      throw Error("Expected --inventory followed by a provisioning file");
    try {
      inventory.push(
        ...JSON.parse(await readFile(args.shift(), "utf8")).tables,
      );
    } catch {
      throw Error("Unreadable provisioning record");
    }
  }
  if (!readerRoot)
    throw Error(
      "Supply private metadata path, new output directory and production reader directory",
    );
  const input = JSON.parse(await readFile(metadata, "utf8"));
  const resources = readCloudflare();
  if (resources.account !== input.account) throw Error("Unexpected account");
  await assemble(
    input,
    resources,
    destination,
    readerRoot,
    Date.now(),
    candidate,
    inventory,
  );
  console.log("Release assembled. No Workers deployed.");
}
