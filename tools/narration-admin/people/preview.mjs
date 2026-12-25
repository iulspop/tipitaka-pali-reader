// Assemble a separate Access-protected preview. Keep production narration controls read-only.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const [source, target, database, owner] = process.argv.slice(2);
const cfg = JSON.parse(readFileSync(source));
assert.equal(cfg.name, "tpr-admin-preview");
assert.equal(cfg.vars.ADMIN_HOST, "admin-preview.tipitakapalireader.org");
assert.equal(cfg.workers_dev, false);
assert.equal(cfg.preview_urls, false);
assert(
  cfg.vars.ACCESS_AUD &&
    cfg.vars.ACCESS_ISSUER &&
    Object.values(JSON.parse(cfg.vars.ACCESS_ROLES)).includes("owner"),
);
assert(/^[a-f0-9-]{36}$/.test(database) && owner.includes("@"));
cfg.vars.OWNER_EMAIL = owner;
cfg.vars.PASSKEYS = "1";
cfg.ratelimits = [
  {
    name: "AUTH_LIMIT",
    namespace_id: "18599",
    simple: { limit: 30, period: 60 },
  },
];
cfg.assets = {
  directory: "./client",
  binding: "ASSETS",
  run_worker_first: true,
};
cfg.d1_databases = [
  ...cfg.d1_databases.filter((b) => b.binding === "DB"),
  {
    binding: "PEOPLE",
    database_name: "tpr-dashboard-people",
    database_id: database,
  },
];
cfg.r2_buckets = [
  ...cfg.r2_buckets.filter((b) => b.binding !== "REPORTS"),
  { binding: "REPORTS", bucket_name: "tpr-private-feedback" },
];
cfg.send_email = [
  {
    name: "INVITES",
    allowed_sender_addresses: ["admin@notify.tipitakapalireader.org"],
  },
];
const dist = new URL("../dist/", import.meta.url);
mkdirSync(target, { recursive: true });
for (const path of ["client", "server/index.js", "server/assets"])
  cpSync(
    new URL(path, dist),
    resolve(
      target,
      path.replace("server/", "").replace("index.js", "server.js"),
    ),
    { recursive: true, errorOnExist: true, force: false },
  );
writeFileSync(resolve(target, "wrangler.json"), JSON.stringify(cfg), {
  mode: 0o600,
});
writeFileSync(
  resolve(target, "index.js"),
  `import app from './server.js';
export default {fetch(request,env,ctx) {
 const path = new URL(request.url).pathname;
 if(request.method !== "GET" && !(request.method==="POST" && (path==="/setup" || path.startsWith("/auth/") || path.startsWith("/api/people/") || ["/api/analytics/support","/api/analytics/query","/api/analytics/compare","/api/analytics/trace"].includes(path)))) return new Response(null,{status:403});
 return app.fetch(request,env,ctx)
}}`,
);
