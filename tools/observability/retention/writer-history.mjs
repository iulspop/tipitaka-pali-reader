// Version metadata is read locally before removing the stream. Store only the
// ordered release digest and count, never deployment authors or binding values.
import { createHash } from "node:crypto";
import { destination, receiptSlice, tableRange } from "../ingest/rotation.mjs";
import { readCommand } from "../rollout/inventory.mjs";
import { apps, singleVersion } from "../rollout/versions.mjs";

export function journalHistory(
  target,
  close,
  fencedAt,
  current,
  read = readCommand,
) {
  const { start } = tableRange(target.table);
  if (
    !Number.isSafeInteger(close) ||
    close <= start ||
    !Number.isSafeInteger(fencedAt) ||
    fencedAt < close
  )
    throw Error("Invalid journal history interval");
  const [worker] = apps;
  const history = read(
    "workers",
    "deployments",
    "list",
    "--worker",
    worker,
    "--per-page",
    "100",
  );
  const list = history?.deployments ?? history;
  if (!Array.isArray(list) || !list.length || singleVersion(list) !== current)
    throw Error("Intake history changed");
  let previous = Infinity,
    covered = false,
    active = false;
  const releases = [];
  const seen = new Map();
  for (const deployment of list) {
    const at = Date.parse(deployment.created_on);
    if (!Number.isSafeInteger(at) || at >= previous)
      throw Error("Ambiguous intake history");
    const until = previous;
    previous = at;
    if (at > fencedAt) continue;
    const id = singleVersion([deployment]);
    if (!seen.has(id)) {
      const version = read(
        "workers",
        "versions",
        "get",
        id,
        "--worker",
        worker,
      );
      if (version.id !== id || !Array.isArray(version.bindings))
        throw Error("Missing historical intake bindings");
      const bindings = new Map(version.bindings.map((b) => [b.name, b]));
      if (bindings.size !== version.bindings.length)
        throw Error("Duplicate intake bindings");
      const env = {};
      const routes = [];
      for (const b of version.bindings) {
        if (
          b.type === "plain_text" &&
          [
            "DELIVERY_JOURNAL",
            "TABLE",
            "NEXT_TABLE",
            "SUNDAY_FROM",
            "STAGE",
          ].includes(b.name)
        )
          env[b.name] = b.text;
        if (b.type === "pipelines") {
          if (!b.pipeline) throw Error("Missing historical stream identity");
          if (
            [target.stream, "tpr_prod_" + target.table].includes(b.pipeline)
          ) {
            routes.push(b.name);
            env[b.name] = b.pipeline;
          }
        }
      }
      if (routes.length) {
        const state = bindings.get("STATE");
        const slice = receiptSlice(env, start);
        if (
          routes.length !== 1 ||
          env.DELIVERY_JOURNAL !== "1" ||
          env.STAGE !== "production" ||
          state?.type !== "r2_bucket" ||
          state.bucket_name !== "tpr-telemetry-state-production" ||
          slice.name !== target.table ||
          slice.end !== close ||
          destination(env, start) !== target.stream
        )
          throw Error("Unverified delivery journal coverage");
      }
      seen.set(id, routes.length === 1);
    }
    if (seen.get(id) && at < close && until > start) active = true;
    releases.push([at, id]);
    if (at < start) {
      covered = true;
      break;
    }
  }
  if (!covered || !active) throw Error("Incomplete intake history");
  return {
    releases: releases.length,
    digest: createHash("sha256").update(JSON.stringify(releases)).digest("hex"),
  };
}
