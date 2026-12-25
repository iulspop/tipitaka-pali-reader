// Only load trusted archived JS bundles. All bindings, roles, storage and
// outbound services come from the local staging fixture, never the archive.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";

async function digest(worker) {
  const hash = createHash("sha256");
  for (const file of (worker.modules === true
    ? [worker.scriptPath]
    : worker.modules.map((m) => m.path)
  ).sort()) {
    hash.update(
      createHash("sha256")
        .update(await readFile(file))
        .digest(),
    );
  }
  return hash.digest("hex").slice(0, 16);
}
export async function rehearseRollback({
  mf,
  settings,
  companions,
  archive,
  token,
  message,
  grant,
  origin,
  scans,
}) {
  const current = [settings, ...companions];
  const [admin, reader, cleanup, intake] = current;
  assert(
    current.every(
      (w) =>
        w.name.endsWith("-staging") && typeof w.outboundService === "function",
    ),
  );
  const oldRoot = resolve(archive, "admin");
  const files = await readdir(oldRoot);
  const previous = new Map([
    [
      admin,
      {
        ...admin,
        modulesRoot: oldRoot,
        modules: [
          "index.js",
          ...(files.includes("server.js") ? ["server.js"] : []),
          ...(await readdir(join(oldRoot, "assets")))
            .filter((f) => f.endsWith(".js"))
            .map((f) => "assets/" + f),
        ].map((f) => ({ type: "ESModule", path: join(oldRoot, f) })),
      },
    ],
  ]);
  for (const [w, name] of [
    [intake, "intake"],
    [reader, "reader"],
  ]) {
    const modulesRoot = resolve(archive, name);
    previous.set(w, {
      ...w,
      modulesRoot,
      scriptPath: join(modulesRoot, "worker.mjs"),
    });
  }
  const evidence = {};
  for (const [worker, prior] of previous) {
    const before = await digest(worker),
      after = await digest(prior);
    assert.notEqual(
      before,
      after,
      "Rollback requires distinct compiled bundles for " + worker.name,
    );
    evidence[worker.name] = { before, after };
  }
  const initial = scans();
  const post = (route, body) =>
    mf.dispatchFetch("https://reader.invalid/api/" + route, {
      method: "POST",
      headers: {
        Origin: "https://reader.invalid",
        "Content-Type": "application/json",
      },
      cf: { country: "CA" },
      body: body && JSON.stringify(body),
    });
  const audit = async (workers, expected = 202) => {
    await mf.setOptions({ workers });
    const state = await mf.getR2Bucket("STATE", admin.name);
    const reports = await mf.getR2Bucket("REPORTS", admin.name);
    const mapping = "activity/" + crypto.randomUUID().replaceAll("-", "");
    await reports.put(
      mapping,
      JSON.stringify({ ...grant, expires: Date.now() - 1 }),
    );
    const report = await post("feedback", { action: "read", key: message.key });
    assert.equal(report.status, 200);
    assert.equal((await report.json()).messages[0].text, message.text);
    const url = origin + "/api/analytics/geography";
    assert.equal((await mf.dispatchFetch(url)).status, 403);
    assert.equal(
      (
        await mf.dispatchFetch(url, {
          headers: { "Cf-Access-Jwt-Assertion": token(600, "viewer") },
        })
      ).status,
      200,
    );
    const count = async () => {
      let n = 0;
      for (const { key } of (await state.list({ prefix: "geography/v2/" }))
        .objects) {
        for (const [code, , opens] of await (await state.get(key)).json())
          if (code === "CA") n += opens;
      }
      return n;
    };
    const prior = await count();
    assert.equal((await post("telemetry?country")).status, expected);
    assert.equal(await count(), prior + Number(expected === 202));
    await (await mf.getWorker(cleanup.name)).scheduled();
    assert.equal(await reports.head(mapping), null);
    const checkpoint = await (await state.get("retention/activity-v1")).json();
    assert.equal(checkpoint.removed, 1);
    assert.ok(checkpoint.completed);
    assert.equal(scans(), initial);
  };
  for (const [worker, prior] of previous) {
    await audit(current.map((w) => (w === worker ? prior : w)));
    await audit(current);
  }
  // Independent emergency configuration changes on the current code.
  await audit(
    current.map((w) => (w === reader ? { ...reader, serviceBindings: {} } : w)),
    404,
  );
  await audit(
    current.map((w) =>
      w === intake
        ? { ...intake, bindings: { ...intake.bindings, COLLECT: "0" } }
        : w,
    ),
    503,
  );
  await audit(current);
  return evidence;
}
