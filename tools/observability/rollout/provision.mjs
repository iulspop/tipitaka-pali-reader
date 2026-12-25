// Read-only provisioning plan. No account credentials, mutations or implicit
// repair of partial destinations. The approved window ends at a UTC Monday.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  receiptSlice,
  tableRange,
  week,
  weeklyBucket,
} from "../ingest/rotation.mjs";
import { schema } from "../ingest/worker.mjs";
import { inspectWeek, readCloudflare } from "./inventory.mjs";
import { checkPrivateBucket } from "../retention/catalog.mjs";
import { checkRouting, readReleases } from "./versions.mjs";

const day = 86400000;

export function definition(table) {
  const bucket = weeklyBucket("production", table);
  const name = "tpr_prod_" + table;
  const output = name + "_out";
  return {
    bucket: { name: bucket },
    stream: {
      name,
      format: { type: "json" },
      schema: { fields: structuredClone(schema) },
      http: { enabled: false, authentication: true },
      worker_binding: { enabled: true },
    },
    catalog: { bucket },
    sink: {
      name: output,
      type: "r2_data_catalog",
      format: { type: "parquet", compression: "zstd" },
      config: {
        namespace: "tpr",
        bucket,
        table_name: table,
        rolling_policy: { file_size_bytes: 104857600, interval_seconds: 300 },
      },
    },
    pipeline: {
      name: name + "_pipeline",
      sql: "INSERT INTO " + output + " SELECT * FROM " + name,
    },
  };
}

export function provisionPlan(input, resources, read, now = Date.now()) {
  const { account, start, through, expiresOn, sundayFrom } = input;
  const end = Date.parse(through);
  if (
    !/^[a-f0-9]{32}$/.test(account) ||
    account !== resources.account ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(start) ||
    start <= 0 ||
    now >= end ||
    !(end > start) ||
    end % day ||
    week(end) === week(end - 1) ||
    end - tableRange(week(start)).start > 42 * day ||
    !(Date.parse(expiresOn) >= end)
  )
    throw Error("Invalid provisioning account, window or expiry");
  const destinations = [];
  const routing = { SUNDAY_FROM: sundayFrom };
  for (let at = Math.max(now, start); at < end;) {
    const { name: table, end: close } = receiptSlice(routing, at);
    const { start: open, deadline } = tableRange(table);
    const expiry = Date.parse(input.sinkExpires?.[table] ?? expiresOn);
    if (!(expiry >= close))
      throw Error("Insufficient sink lifetime for " + table);
    const found = inspectWeek(resources, table);
    if (found)
      checkPrivateBucket(
        { stage: "production", table, bucket: found.bucket },
        read,
      );
    else if (open <= now && start <= now)
      throw Error("Missing active destination " + table);
    destinations.push({
      table,
      action: found ? "preserve" : "propose",
      from: Math.max(open, start),
      close,
      deadline,
      ...(found ? {} : { definition: definition(table) }),
    });
    at = close;
  }
  return {
    destinations,
    additionalBuckets: destinations.filter((d) => d.action === "propose")
      .length,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const input = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const resources = readCloudflare();
  checkRouting(input, readReleases());
  const plan = provisionPlan(input, resources);
  console.log(JSON.stringify(plan, null, 2));
}
