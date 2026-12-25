import assert from "node:assert/strict";
import test from "node:test";
import { journalPrerequisites, releaseAdmin, singleVersion } from "./rollout/admin-release.mjs";
const expected = crypto.randomUUID(),
  next = crypto.randomUUID();
const version = (id) => [{ versions: [{ version_id: id, percentage: 100 }] }];
test("admin release defaults to dry-run and refuses concurrent changes or missing credentials", async () => {
  let active = expected,
    applied = 0,
    secret = true;
  const run = (args) => {
    if (args[1] === "deployments")
      return { stdout: JSON.stringify(version(active)) };
    if (args[1] === "secrets")
      return { stdout: JSON.stringify(secret ? [{ name: "SQL_TOKEN" }] : []) };
    assert(args.includes("--no-provision"));
    if (args.includes("--prebuilt")) {
      applied++;
      active = next;
      return { stdout: "", stderr: "Current Version ID: " + next };
    }
    assert(args.includes("--dry-run"));
  };
  const params = { expected, run, check: async () => {} };
  assert.equal((await releaseAdmin(params)).dryRun, true);
  await assert.rejects(
    releaseAdmin({
      ...params,
      apply: true,
      check: async () => {
        active = next;
      },
    }),
    /changed/,
  );
  active = expected;
  secret = false;
  await assert.rejects(releaseAdmin({ ...params, apply: true }), /credential/);
  assert.equal(applied, 0);
  secret = true;
  assert.equal((await releaseAdmin({ ...params, apply: true })).current, next);
  assert.equal(applied, 1);
  assert.throws(() =>
    singleVersion([
      {
        versions: [
          ...version(expected)[0].versions,
          ...version(next)[0].versions,
        ],
      },
    ]),
  );
});

test("admin reports an older intake on dry run and rechecks before activating reconciliation", async () => {
  const now = 1234;
  const planned = { DELIVERY_JOURNAL: "1", COLLECT_UNTIL: "2345" };
  const intake = { bindings: [
    { name: "STATE", type: "r2_bucket", bucket_name: "tpr-telemetry-state-production" },
    { name: "RECEIPTS", type: "plain_text", text: "1" },
  ] };
  const check = () => journalPrerequisites(intake, planned, now);
  const run = (args) => {
    if (args[1] === "deployments") return { stdout: JSON.stringify(version(expected)) };
    if (args[1] === "secrets") return { stdout: '[{"name":"SQL_TOKEN"}]' };
    assert.ok(args.includes("--dry-run"), "no remote changes");
  };
  const preview = await releaseAdmin({ expected, run, check });
  assert.deepEqual(preview.intakePrerequisites, ["DELIVERY_JOURNAL"]);
  assert.deepEqual(journalPrerequisites(intake, planned, 2345), []);
  intake.bindings.push({ name: "DELIVERY_JOURNAL", type: "plain_text", text: "1" });
  assert.deepEqual(check(), []);
  let calls = 0;
  await assert.rejects(releaseAdmin({ expected, apply: true, run, check: () => {
    if (++calls === 2) intake.bindings[0].bucket_name = "wrong";
    return check();
  }}), /intake.*STATE/);
  intake.bindings.push(intake.bindings[1]);
  assert.deepEqual(check(), ["RECEIPTS", "STATE"]);
});
