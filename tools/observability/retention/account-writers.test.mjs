import test from "node:test";
import assert from "node:assert/strict";
import { apps } from "../rollout/versions.mjs";
import { checkOtherWorkers } from "./account-writers.mjs";
const target = {
  account: "a".repeat(32),
  bucket: "retiring",
  table: "events_20261221",
  stream: "b".repeat(32),
};
const at = "2026-12-23T00:00:00Z";
function run(bindings, drift = false, extra = {}) {
  let calls = 0;
  const one = crypto.randomUUID(),
    two = crypto.randomUUID();
  const workers = [...apps, "another"].map((name) => ({
    name,
    id: name,
    deployed_on: at,
    updated_on: at,
  }));
  return checkOtherWorkers([target], (...cmd) => {
    if (cmd[0] === "auth")
      return { authenticated: true, accounts: [{ id: target.account }] };
    if (cmd[1] === "list") {
      if (drift && calls++)
        return workers.map((w) => ({
          ...w,
          deployed_on: "2026-12-24T00:00:00Z",
        }));
      return workers;
    }
    if (cmd[1] === "deployments")
      return [
        {
          versions: [
            { version_id: one, percentage: 99 },
            { version_id: two, percentage: 1 },
          ],
        },
      ];
    assert.equal(cmd[1], "versions");
    if (cmd[3] === two && bindings === undefined) return { id: two, ...extra };
    return { id: cmd[3], bindings: cmd[3] === two ? bindings : [] };
  });
}
test("even a 1% deployment can block stream or catalog retirement", () => {
  for (const binding of [
    { type: "pipelines", pipeline: target.stream },
    { type: "pipelines", pipeline: "tpr_prod_" + target.table },
    { type: "r2_bucket", bucket_name: target.bucket },
    { type: "pipelines" },
    { type: "r2_bucket" },
  ])
    assert.throws(() => run([{ name: "TEST", ...binding }]), /Another Worker/);
  assert.deepEqual(
    run([{ name: "TEST", type: "r2_bucket", bucket_name: "unrelated" }]),
    { otherWorkers: 1, versions: 2, assetsOnly: 0 },
  );
  assert.throws(() => run([], true), /Concurrent/);
});
test("missing or ambiguous Worker inventory cannot authorize a fence", () => {
  for (const list of [
    [],
    {},
    Array(100).fill({}),
    [...apps, ...apps].map((name) => ({ name, id: name })),
  ]) {
    assert.throws(
      () =>
        checkOtherWorkers([target], (...args) =>
          args[0] === "auth"
            ? { authenticated: true, accounts: [{ id: target.account }] }
            : list,
        ),
      /Incomplete/,
    );
  }
});
test("only a scriptless assets version can omit bindings", () => {
  const assets = {
    config: {
      html_handling: "auto-trailing-slash",
      not_found_handling: "none",
      run_worker_first: false,
    },
  };
  assert.equal(run(undefined, false, { assets }).assetsOnly, 1);
  for (const extra of [
    {},
    { assets, main_module: "worker.js" },
    { assets, startup_time_ms: 0 },
    { assets, body_part: "legacy" },
    { assets, env: {} },
    { assets: { config: { ...assets.config, run_worker_first: true } } },
  ])
    assert.throws(
      () => run(undefined, false, extra),
      /Missing Worker bindings/,
    );
});
