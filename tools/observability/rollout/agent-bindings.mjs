// Apply to an existing production cf/config Worker without changing reader
// assets, unrelated bindings or the cadence of existing ingest jobs.
export function agentBindings(config, app, release, db) {
  if (
    !["reader", "intake", "admin"].includes(app) ||
    !/^[0-9a-f]{16}$/.test(release) ||
    db?.name !== "tpr-agent-aggregates" ||
    !/^[0-9a-f-]{36}$/.test(db.uuid)
  )
    throw Error("Invalid agent rollout");
  function bind(key, expr) {
    const found = config.match(
      new RegExp("\\b" + key + ':\\s*bindings\\.text\\("[a-z0-9]+"\\)'),
    );
    if (found) config = config.replace(found[0], key + ": " + expr);
    else if (config.includes(key + ": " + expr + ",")) return;
    else if (config.includes(key + ":"))
      throw Error("Existing binding needs review: " + key);
    else if (config.includes("env: {"))
      config = config.replace("env: {", "env: {\n " + key + ": " + expr + ",");
    else throw Error("Missing Worker env");
  }
  const text = (key, value) =>
    bind(key, "bindings.text(" + JSON.stringify(value) + ")");
  text("AGENT_RELEASE", release);
  if (app !== "reader")
    bind(
      "AGENT_DB",
      'bindings.d1({name:"tpr-agent-aggregates",id:"' + db.uuid + '"})',
    );
  if (app === "admin") {
    text("AGENT_DASHBOARD", "on");
    text("AGENT_SIGNALS", "on");
  } else text("AGENT_TELEMETRY", "on");
  if (app === "reader")
    bind(
      "AGENT_INGEST",
      'bindings.worker({worker:"tpr-telemetry-production"})',
    );
  if (app === "intake") {
    text("AGENT_RETENTION", "approved");
    const cron = 'schedule: "1,11,21,31,41,51 * * * *",';
    if (!config.includes(cron)) throw Error("Review intake schedule");
    if (!config.includes('"6,16,26,36,46,56 * * * *"'))
      config = config.replace(
        cron,
        cron +
          '\n }), triggers.scheduled({schedule: "6,16,26,36,46,56 * * * *",',
      );
  }
  return config;
}
