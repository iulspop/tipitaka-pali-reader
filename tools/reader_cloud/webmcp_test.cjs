const { test, before } = require("node:test");
const assert = require("node:assert/strict");
let client, specifications;
before(async () => ({ client, specifications } = await import("./webmcp.mjs")));

test("four explicit, read-only research tools", () => {
  assert.deepEqual(
    specifications.map((s) => s.name),
    ["tpr_web_resolve", "tpr_web_evidence", "tpr_web_search", "tpr_web_verify"],
  );
  for (const { annotations, inputSchema } of specifications) {
    assert.equal(annotations.readOnlyHint, true);
    assert.equal(inputSchema.additionalProperties, false);
    assert.deepEqual(
      inputSchema.oneOf?.map((o) => o.required),
      inputSchema.properties.url ? [["ref"], ["url"]] : undefined,
    );
  }
});
const url = "https://palireader.org/read/mn1?from=p7-2&via=share#p7-2";
test("invalid arguments, unknown authority and mixed scopes never reach fetch", async () => {
  let count = 0;
  const call = client(() => count++);
  for (const [op, args] of [
    ["constructor", {}],
    ["resolve", null],
    ["resolve", { ref: " " }],
    ["resolve", { ref: "a".repeat(129) }],
    ["resolve", { ref: "mn1", notes: true }],
    ["evidence", {}],
    ["evidence", { url, ref: "mn1" }],
    ["evidence", { url, include: ["gloss", "gloss"] }],
    ["evidence", { url, include: ["anything"] }],
    ["verify", { url, quote: "x" }],
    ["verify", { url, lang: "en", quote: "x".repeat(2001) }],
    ["search", { q: "one", cursor: "https://example.com" }],
    ["search", { q: "one", collection: "sn", work: "mn1" }],
    ["search", { q: "one", limit: "1000" }],
    ["search", { q: "one", revision: "1" }],
    ...[
      "http://palireader.org/read/mn1",
      "https://palireader.org.evil.test/read/mn1",
      "https://x@palireader.org/read/mn1",
      "https://palireader.org:8000/read/mn1",
      "https://palireader.org/admin",
      "https://palireader.org/read/mn1?notes=1",
      "https://palireader.org/read/%2fmn1",
      "https://127.0.0.1/read/mn1",
    ].map((url) => ["evidence", { url }]),
  ])
    assert.equal(
      (await call(op, args)).error?.code,
      "invalid_input",
      JSON.stringify(args),
    );
  assert.equal(count, 0);
});
test("public URLs are data only and credentials and referrals are omitted", async () => {
  const requests = [];
  const record = { evidence: [{ text: "[himself as] <script>" }] };
  const call = client((path, init) => {
    requests.push({ path, init });
    return Response.json(record);
  });
  const data = await call(
    "evidence",
    { url, include: ["gloss", "story"] },
    undefined,
    true,
  );
  assert.deepEqual(data, { ...record, toolVersion: 1 });
  const { path, init } = requests[0];
  assert(path.startsWith("/api/v1/research?"));
  const query = new URLSearchParams(path.split("?")[1]);
  assert.equal(query.get("url"), url.replace("&via=share", ""));
  assert.equal(query.get("include"), "gloss,story");
  assert.equal(init.mode, "same-origin");
  assert.equal(init.referrerPolicy, "no-referrer");
  assert.equal(init.redirect, "error");
  assert.equal(init.credentials, "omit");
  assert.equal(init.cache, "no-store");
  assert.equal(init.headers["X-TPR-WebMCP"], "selection");
  const params = { ref: "mn1", quote: "<private>", lang: "en" };
  await call("verify", params);
  assert.equal(requests[1].path, "/api/v1/verify");
  assert.equal(requests[1].init.method, "POST");
  assert.deepEqual(JSON.parse(requests[1].init.body), params);
  await call("search", { q: "mn 1" });
  assert.match(requests[2].path, /limit=10/);
});
test("failures are bounded without leaking private details or retrying", async () => {
  for (const [send, code] of [
    [
      () => {
        throw Error("private");
      },
      "unavailable",
    ],
    [() => new Response("<html>private</html>"), "unavailable"],
    [() => new Response("private", { status: 429 }), "rate_limit"],
    [
      () =>
        Response.json({ code: "private", trace: "private" }, { status: 503 }),
      "unavailable",
    ],
    [
      () =>
        Response.json(
          { code: "stale_selection", detail: "private" },
          { status: 409 },
        ),
      "stale_selection",
    ],
    [() => Response.json({ text: "ā".repeat(33000) }), "response_too_large"],
    [() => Response.json(null), "unavailable"],
  ]) {
    let attempts = 0;
    const result = await client(() => {
      attempts++;
      return send();
    })("evidence", { url });
    assert.equal(attempts, 1);
    assert.equal(result.error.code, code);
    assert(!JSON.stringify(result).includes("private"));
  }
});
test("bounded concurrency, cancellation, timeout and slot recovery", async (t) => {
  let received = 0;
  const call = client(
    (_, { signal }) =>
      new Promise((resolve, reject) => {
        received++;
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const a = new AbortController();
  const run = () => call("resolve", { ref: "MN 1" }, a.signal);
  const first = run(),
    second = run();
  assert.equal((await run()).error.code, "busy");
  assert.equal(received, 2);
  a.abort();
  for (const result of [await first, await second, await run()])
    assert.equal(result.error.code, "cancelled");
  assert.equal(received, 2);
  const timeout = new AbortController();
  t.mock.method(AbortSignal, "timeout", (ms) => {
    assert.equal(ms, 8000);
    return timeout.signal;
  });
  const pending = call("search", { q: "test" });
  timeout.abort();
  assert.equal((await pending).error.code, "timeout");
  assert.equal(received, 3);
});
