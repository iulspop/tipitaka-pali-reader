import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectIntake, prepareStop } from "./emergency-stop.mjs";
const account = "a".repeat(32);
const id = "12345678-1234-1234-1234-123456789abc";
function fake({ split, changed, stage = "production" } = {}) {
  let reads = 0;
  return (...args) => {
    if (args[0] === "auth")
      return { authenticated: true, accounts: [{ id: account }] };
    assert.equal(
      args[args.indexOf("--worker") + 1],
      "tpr-telemetry-production",
    );
    if (args[2] === "list")
      return [
        {
          versions: [
            {
              percentage: split ? 50 : 100,
              version_id: changed && reads++ ? id.replace("1", "2") : id,
            },
          ],
        },
      ];
    assert.equal(args[2], "get");
    return {
      id,
      bindings: [
        { name: "STAGE", type: "plain_text", text: stage },
        { name: "SUNDAY_FROM", type: "plain_text", text: "2026-12-27" },
        { name: "SECRET", type: "secret_text" },
      ],
    };
  };
}
test("prepare an intake-only stop without storage, admin or reader", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "tpr-stop-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "stop");
  assert.equal((await prepareStop(account, dir, fake())).previousVersion, id);
  const config = JSON.parse(await readFile(join(dir, "wrangler.json")));
  assert.equal(config.vars.COLLECT, "0");
  assert.equal(config.vars.SUNDAY_FROM, "2026-12-27");
  assert.deepEqual(config.triggers.crons, []);
  assert.doesNotMatch(
    JSON.stringify(config),
    /SECRET|r2_buckets|pipelines|services/,
  );
  const { default: worker } = await import(join(dir, config.main));
  const env = new Proxy(
    {},
    {
      get() {
        throw Error("binding touched");
      },
    },
  );
  for (const method of ["GET", "POST"])
    assert.equal(
      (await worker.fetch(new Request("https://ingest/audio", { method }), env))
        .status,
      410,
    );
  await worker.scheduled({}, env);
  await assert.rejects(prepareStop(account, dir, fake()), /EEXIST/);
});
test("stop checks account, stage and stable sole intake deployment", () => {
  assert.throws(() => inspectIntake("b".repeat(32), fake()), /account/);
  assert.throws(
    () => inspectIntake(account, fake({ stage: "staging" })),
    /metadata/,
  );
  assert.throws(() => inspectIntake(account, fake({ split: true })), /single/);
  assert.throws(
    () => inspectIntake(account, fake({ changed: true })),
    /Concurrent/,
  );
});
