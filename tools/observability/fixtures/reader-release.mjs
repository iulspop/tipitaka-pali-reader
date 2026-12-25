// Recompute the build_web.py digest after copying. A concurrent build or a
// stale HTML preview must not become the trusted release for another client.
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { deployments } from "../contracts/deployments.mjs";

export async function verifyReader(
  directory,
  { production = false, checkReportingControls = false } = {},
) {
  const index = await readFile(join(directory, "index.html"), "utf8");
  const marker = /const build = "([a-f0-9]{16})"/g;
  const build = index.matchAll(marker).next().value?.[1];
  if (!build) throw Error("Missing reader build");
  if (production && !index.includes("<script data-country-counts>"))
    throw Error("Missing country counter");
  const hash = createHash("sha256");
  const add = (bytes) =>
    hash.update(createHash("sha256").update(bytes).digest());
  // Full routing deploys the public player even when the editor is disabled.
  // Its JS and CSS lead the asset digest. The telemetry file and dynamic
  // route shell are derived after the build ID is injected.
  const files = await readdir(directory);
  if (files.includes("sharing-telemetry.js") || index.includes('src="/sharing.js"')) {
    for (const name of ["sharing.js", "sharing.css"])
      add(await readFile(join(directory, name)));
    const telemetry = await readFile(join(directory, "sharing-telemetry.js"), "utf8");
    const route = await readFile(join(directory, "routing/shell.txt"), "utf8");
    if (!telemetry.includes(`const build = "${build}"`) ||
        ![index,route].every(html => html.includes(">" + telemetry + "</script>")))
      throw Error("Mixed sharing telemetry");
  }
  function shell(html) {
    const markers = [...html.matchAll(marker)];
    if (markers.length !== 1 || markers[0][1] !== build)
      throw Error("Mixed reader builds");
    add(html.replace(markers[0][0], 'const build = "__TPR_READER_BUILD__"'));
  }
  shell(index);
  for (const name of [
    "main.dart.js",
    "conversation.js",
    "conversation.css",
    "content/manifest.json",
  ]) {
    const asset = await readFile(join(directory, name));
    if (
      name === "main.dart.js" &&
      !production &&
      asset.includes("tpr-audio.polyanova.workers.dev")
    )
      throw Error("Rebuild the pilot with a synthetic TPR_AUDIO_URL");
    if (
      production &&
      name === "main.dart.js" &&
      !asset.includes("https://tpr-audio.polyanova.workers.dev")
    )
      throw Error("Missing production audio endpoint");
    if (
      checkReportingControls &&
      (name === "main.dart.js" || name === "conversation.js") &&
      /Share reader diagnostics|Count reader opens by country|Share playback statistics|We keep timings, errors and actions for up to/.test(asset)
    )
      throw Error(`Retired diagnostics control or outdated retention notice in ${name}`);
    if (checkReportingControls && name === "main.dart.js" &&
        (!asset.includes("Help improve TPR") || !asset.includes("Type OFF to confirm")))
      throw Error("Missing unified reporting switch or confirmation");
    add(asset);
  }
  const previews = await readdir(join(directory, "read"), { recursive: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  if (production && !previews.some((name) => name.endsWith(".html")))
    throw Error("Missing production reading previews");
  // build_web.py sorts Path objects by component, including nested works.
  const ordered = previews.filter(name => name.endsWith(".html")).sort((a,b) => {
    const x = a.split("/"), y = b.split("/");
    for (let i = 0; i < Math.min(x.length, y.length); i++)
      if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return x.length - y.length;
  });
  for (const name of ordered)
    shell(await readFile(join(directory, "read", name), "utf8"));
  if (hash.digest("hex").slice(0, 16) !== build)
    throw Error("Reader digest mismatch");
  return build;
}

// A build timestamp is not evidence of publication. Only attach a history
// explicitly supplied by the operator after confirming the deployed artifact.
export function bindHistory(workers, build, history, now = Date.now()) {
  const entries = deployments({ READER_DEPLOYMENTS: history });
  const latest = entries.at(-1);
  if (!latest || latest.build !== build || latest.at > now)
    throw Error("History does not end with this confirmed reader release");
  const json = JSON.stringify(entries);
  const { admin, intake } = workers;
  if (
    [admin, intake].some(
      (w) => w.vars.STAGE !== "staging" || !w.name.endsWith("-staging"),
    )
  )
    throw Error("Staging Workers only");
  admin.vars.READER_DEPLOYMENTS = json;
  intake.vars.READER_DEPLOYMENTS = json;
}
