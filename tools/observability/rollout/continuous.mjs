// Apply to the reviewed launch release. Preserve secrets, asset bindings,
// origin checks, deployment history, budget and independent feature switches.
export function continuousConfig(source, app, stream, readId) {
  if (![stream, readId].every(id => /^[a-f0-9]{32}$/.test(id)))
    throw Error("Missing continuous Basin binding");
  function replace(pattern, value) {
    const next = source.replace(pattern, value);
    if (next === source) throw Error("Unexpected launch config " + pattern);
    source = next;
  }
  replace(/COLLECT_UNTIL: bindings.text\("1801440000000"\),/, 'BASIN_FROM: bindings.text("1798416000000"),');
  if (app === "intake") {
    replace(/NEXT_TABLE: bindings.text\("events_20261228"\),/, "");
    replace(/NEXT_STREAM: bindings.pipeline\(\{[\s\S]*?(?=STATE: bindings.r2)/,
      'CONTINUOUS_STREAM: bindings.pipeline({streamId: "' + stream + '"}),\n');
  } else if (app === "admin") {
    replace(/TABLES: bindings.text\("events_20261221,[^"]+"\),/, 'TABLES: bindings.text("events_20261221"),');
    replace(/STREAM_UNTIL: bindings.text\("1801440000000"\),/, 'STREAM_UNTIL: bindings.text("1798416000000"),');
    replace(/SINK_EXPIRES: bindings.text\("1801526400000"\),/, 'CONTINUOUS_SQL_TOKEN_ID: bindings.text("' + readId + '"),');
  } else if (app !== "reader") throw Error("Unknown worker");
  return source;
}
