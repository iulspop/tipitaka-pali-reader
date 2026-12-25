// Check active bindings outside the three releases already pinned by
// writerReleases. Never log or store other Workers' metadata or settings.
import { isDeepStrictEqual } from "node:util";
import { readCommand } from "../rollout/inventory.mjs";
import { apps } from "../rollout/versions.mjs";

function inventory(read, account) {
  const who = read("auth", "whoami", "--json");
  if (
    !who?.authenticated ||
    who.accounts?.length !== 1 ||
    who.accounts[0].id !== account
  )
    throw Error("Wrong Worker account");
  const workers = read("workers", "list", "--per-page", "100");
  if (
    !Array.isArray(workers) ||
    workers.length >= 100 ||
    new Set(workers.map((w) => w.name)).size !== workers.length ||
    new Set(workers.map((w) => w.id)).size !== workers.length ||
    !apps.every((name) => workers.some((w) => w.name === name))
  )
    throw Error("Incomplete Worker inventory");
  return workers
    .map(({ name, id, deployed_on, updated_on }) => {
      if (
        !id ||
        typeof name !== "string" ||
        !/^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/.test(name) ||
        !Number.isFinite(Date.parse(deployed_on)) ||
        !Number.isFinite(Date.parse(updated_on))
      )
        throw Error("Invalid Worker identity");
      return { name, id, deployed_on, updated_on };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

function inspect(bindings, targets) {
  if (
    !Array.isArray(bindings) ||
    new Set(bindings.map((b) => b.name)).size !== bindings.length
  )
    throw Error("Missing Worker bindings");
  for (const b of bindings) {
    if (!b.name || !b.type) throw Error("Invalid Worker binding");
    if (
      b.type === "pipelines" &&
      (!b.pipeline ||
        targets.some((t) =>
          [t.stream, "tpr_prod_" + t.table].includes(b.pipeline),
        ))
    )
      throw Error("Another Worker may send to the stream");
    if (
      b.type === "r2_bucket" &&
      (!b.bucket_name || targets.some((t) => b.bucket_name === t.bucket))
    )
      throw Error("Another Worker may write to the bucket");
  }
}

export function checkOtherWorkers(targets, read = readCommand) {
  return checkBindings(targets, read, true);
}

// Final review has no separately pinned releases. The temporary sweeper
// must have relinquished its own write capability before certification.
export function checkAllWorkers(targets, read = readCommand) {
  return checkBindings(targets, read, false);
}

function checkBindings(targets, read, skipPinned) {
  if (
    !targets?.length ||
    targets.some(
      (t) =>
        !t.account ||
        t.account !== targets[0].account ||
        !t.stream ||
        !t.bucket ||
        !t.table,
    )
  )
    throw Error("Incomplete destination scope");
  const { account } = targets[0];
  try {
    const before = inventory(read, account);
    let versions = 0,
      assetsOnly = 0;
    for (const { name } of before) {
      if (skipPinned && apps.includes(name)) continue;
      const reply = read(
        "workers",
        "deployments",
        "list",
        "--worker",
        name,
        "--per-page",
        "1",
      );
      const live = (reply.deployments ?? reply)[0]?.versions;
      if (
        !Array.isArray(live) ||
        !live.length ||
        live.some(
          (v) =>
            !Number.isFinite(v.percentage) ||
            v.percentage < 0 ||
            v.percentage > 100,
        ) ||
        Math.abs(live.reduce((total, v) => total + v.percentage, 0) - 100) >
          1e-8
      )
        throw Error("Missing Worker deployment");
      for (const { version_id: id } of live) {
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
          throw Error("Unknown Worker version");
        const result = read("workers", "versions", "get", id, "--worker", name);
        if (result.id !== id) throw Error("Unknown Worker version");
        // A static-assets-only version has no executable module. Never
        // infer an empty binding list from a missing field alone.
        const config = result.assets?.config;
        if (
          !Object.hasOwn(result, "bindings") &&
          !Object.hasOwn(result, "main_module") &&
          !Object.hasOwn(result, "body_part") &&
          !Object.hasOwn(result, "startup_time_ms") &&
          !Object.hasOwn(result, "env") &&
          typeof config?.html_handling === "string" &&
          typeof config.not_found_handling === "string" &&
          config.run_worker_first === false
        )
          assetsOnly++;
        else inspect(result.bindings, targets);
        versions++;
      }
    }
    if (!isDeepStrictEqual(before, inventory(read, account)))
      throw Error("Concurrent Worker change");
    return { otherWorkers: before.length - apps.length, versions, assetsOnly };
  } catch (e) {
    if (e.message.startsWith("Inventory unavailable for "))
      throw Error("Worker inventory unavailable");
    throw e;
  }
}
