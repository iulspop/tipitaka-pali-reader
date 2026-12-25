// Opt-in, read-only local stdio adapter. No HTTP listener, redirects or outbound requests.
const { serve } = require("./routes.cjs");
const fs = require("node:fs/promises");
const readline = require("node:readline");
const origin = "https://tipitakapalireader.org";
const assets = {
  fetch: async (request) => {
    const path = new URL(request.url).pathname;
    if (!/^\/(routing|content)\/[\w.-]+$/.test(path))
      throw Error("Unknown resource");
    return new Response(
      await fs.readFile("build/observability-release" + path),
    );
  },
};
const methods = {
  tpr_evidence: [
    "/api/v1/research",
    ["ref", "url", "lang", "include", "cursor", "revision"],
    "Read a reference or TPR reader URL and optionally reviewed gloss, story and repetition.",
  ],
  tpr_resolve: [
    "/api/v1/resolve",
    ["ref"],
    "Resolve a published TPR reference.",
  ],
  tpr_search: [
    "/api/v1/search",
    ["q", "lang", "work", "cursor"],
    "Search public texts. Follow the revision-bound cursor.",
  ],
};
async function run() {
  let initialized = false,
    ready = false;
  for await (const line of readline.createInterface({ input: process.stdin })) {
    let id = null;
    const send = (obj) =>
      console.log(JSON.stringify({ jsonrpc: "2.0", id, ...obj }));
    try {
      if (line.length > 8192) throw Error();
      const req = JSON.parse(line);
      id = req.id;
      if (req.jsonrpc !== "2.0" || Array.isArray(req)) throw Error();
      const params = req.params || {};
      if (id === undefined) {
        if (req.method === "notifications/initialized" && initialized)
          ready = true;
        continue;
      }
      let result;
      if (req.method === "initialize") {
        const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];
        initialized = true;
        ready = false;
        result = {
          protocolVersion: versions.includes(params.protocolVersion)
            ? params.protocolVersion
            : versions[0],
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "tpr-local", version: "1.0.0" },
        };
      } else if (req.method === "ping") result = {};
      else if (!ready) throw Error();
      else if (req.method === "tools/list")
        result = {
          tools: Object.entries(methods).map(
            ([name, [, keys, description]]) => ({
              name,
              description,
              annotations: { readOnlyHint: true, openWorldHint: false },
              inputSchema: {
                type: "object",
                additionalProperties: false,
                ...(name === "tpr_evidence"
                  ? { oneOf: [{ required: ["ref"] }, { required: ["url"] }] }
                  : { required: [keys[0]] }),
                properties: Object.fromEntries(
                  keys.map((k) => [
                    k,
                    { type: "string", maxLength: k === "url" ? 3072 : 256 },
                  ]),
                ),
              },
            }),
          ),
        };
      else if (req.method === "resources/list")
        result = {
          resources: [
            {
              name: "Reader guide",
              uri: origin + "/llms.txt",
              mimeType: "text/plain",
            },
          ],
        };
      else if (req.method === "resources/read" || req.method === "tools/call") {
        const tool = req.method === "tools/call";
        let path = "/llms.txt";
        if (tool) {
          if (!Object.hasOwn(methods, params.name)) throw Error();
          const [route, keys] = methods[params.name],
            a = params.arguments;
          if (
            (params.name === "tpr_evidence"
              ? !!a?.ref === !!a?.url
              : !a?.[keys[0]]) ||
            Object.entries(a).some(
              ([k, v]) =>
                !keys.includes(k) ||
                typeof v !== "string" ||
                v.length > (k === "url" ? 3072 : 256),
            )
          )
            throw Error();
          path = route + "?" + new URLSearchParams(a);
        } else if (params.uri !== origin + path) throw Error();
        const response = await serve(
          new Request(origin + path),
          assets,
          null,
          "pilot",
          { TPR_RESEARCH: "on", TPR_RELATIONS: "on" },
        );
        const text = await response.text();
        result = tool
          ? { content: [{ type: "text", text }], isError: !response.ok }
          : { contents: [{ uri: params.uri, text, mimeType: "text/plain" }] };
      } else {
        send({ error: { code: -32601, message: "Unsupported method" } });
        continue;
      }
      send({ result });
    } catch {
      send({
        error: { code: -32602, message: "Invalid or unavailable request" },
      });
    }
  }
}
if (require.main === module && process.env.TPR_MCP === "on") run();
