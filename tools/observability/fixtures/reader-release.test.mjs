import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyReader } from "./reader-release.mjs";

test("new releases reject a stale notice in either reader surface", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "tpr-notice-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "index.html"),
    '<script data-country-counts>const build = "0123456789abcdef"</script>');
  for (const stale of ["main.dart.js", "conversation.js"]) {
    for (const name of ["main.dart.js", "conversation.js"]) {
      const notice = name === stale ? "We keep timings, errors and actions for up to 45 days." : "";
      await writeFile(join(dir, name),
        `https://tpr-audio.polyanova.workers.dev Help improve TPR Type OFF to confirm ${notice}`);
    }
    await assert.rejects(
      verifyReader(dir, { production: true, checkReportingControls: true }),
      { message: `Retired diagnostics control or outdated retention notice in ${stale}` },
    );
  }
});

test("routed releases verify player assets, nested previews and both telemetry copies", async t => {
  const dir = await mkdtemp(join(tmpdir(), "tpr-routed-"));
  t.after(() => rm(dir, {recursive:true,force:true}));
  for (const folder of ["content","routing","read/chanting"])
    await mkdir(join(dir,folder),{recursive:true});
  const marker = "__TPR_READER_BUILD__";
  const telemetry = 'const build = "' + marker + '"';
  const shell = "<script>" + telemetry + "</script>";
  const files = {
    "sharing.js":"player",
    "sharing.css":"player styles",
    "index.html":shell,
    "main.dart.js":"reader",
    "conversation.js":"conversation",
    "conversation.css":"styles",
    "content/manifest.json":"{}",
    "read/chanting/daily.html":shell+"daily",
    "read/chanting-test.html":shell+"other",
  };
  const digest=createHash("sha256");
  for(const text of Object.values(files))
    digest.update(createHash("sha256").update(text).digest());
  const build=digest.digest("hex").slice(0,16);
  const write=(name,text)=>writeFile(join(dir,name),text.replace(marker,build));
  Object.assign(files,{"sharing-telemetry.js":telemetry,"routing/shell.txt":shell});
  for(const [name,text] of Object.entries(files)) await write(name,text);
  assert.equal(await verifyReader(dir),build);
  for(const name of ["sharing.js","sharing.css","read/chanting/daily.html","sharing-telemetry.js","routing/shell.txt"]){
    await write(name,"stale");
    await assert.rejects(verifyReader(dir), /digest mismatch|Mixed/);
    await write(name,files[name]);
  }
});
