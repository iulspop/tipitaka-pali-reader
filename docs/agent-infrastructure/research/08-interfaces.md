# 08 · How agents should reach TPR

Build one passage resolver and evidence service. Expose its operations through versioned REST, offer a small MCP tool set for agents, and teach research practice in a portable skill. Prioritize resolving citations and reporting gaps. Changing the transport alone leaves both problems intact.

## What Dhp 183 reveals

In the project’s endpoint checks, [the chapter range](https://tipitakapalireader.org/api/v1/resolve?ref=dhp179-196) resolved while [the verse citation](https://tipitakapalireader.org/api/v1/resolve?ref=Dhp%20183) returned 404. The installed TPR Research plugin offers guide, search, read, commentary, lookup, quote and save-paper tools. Its commentary lookup accepts a book and several paragraphs. Checking Dhp paragraphs 598 and 599 yielded no direct link for verse 183. The explanation is present at `Dhp-a 2916:1-4`. An agent needs to distinguish three things here — the conventional verse number, its TPR text coordinates and the evidence connecting it to a commentary passage.

## Assign each interface a job

**REST** should support independent resolution, search, batch reading, relation lookup and quotation. Publish request and response schemas with examples. Preserve the original query alongside the normalized citation, edition, corpus revision, ordered line spans, text layer and reader URLs. A client can then verify quotations or rerun a search against a known revision.

**MCP** should retain the useful individual operations and trial one read-only `tpr_evidence(ref, include, limit)` tool. Resolve once, read the exact lines, fetch linked material and return short excerpts with continuation references. Cap work per request. Label every relation by method, including direct links and search candidates. Leave conclusions to the caller. Provide schema-validated `structuredContent` and a serialized text fallback per the [tools specification](https://modelcontextprotocol.io/specification/2026-07-28/server/tools). Offer the catalog and versioned passage URIs as optional [resources](https://modelcontextprotocol.io/specification/2026-07-28/server/resources). Keep citations usable in clients that only call tools.

**The skill** should explain when to broaden a search, how to inspect surrounding commentary and how to label translations and inferences. Follow [Agent Skills progressive disclosure](https://agentskills.io/specification#progressive-disclosure) by loading detailed worked examples on demand. Keep the citation mapping in the service so every client benefits from corrections.

## Make uncertainty actionable

Return an empty search as success. When a passage resolves but an edge is missing, preserve the passage, set `link_status=unmapped` and suggest a phrase search in the relevant layer. Keep any resulting candidates separate until verified. Report an unavailable index as a retryable dependency failure. For ambiguous citations, return candidate references with a stable [HTTP problem type](https://www.rfc-editor.org/rfc/rfc9457) and an MCP tool result with `isError: true`. Reserve JSON-RPC errors for protocol failures such as an unknown method.

For the Dhp 183 test, require the agent to open the candidate explanation and compare its quoted wording with the verse before citing it. Score the answer as incorrect if it calls the relationship a direct database link on the original snapshot. When maintainers add a verified mapping, record that change in a new fixture tied to the updated corpus revision.

## Test compatibility and permission boundaries

The observed [GET /mcp](https://tipitakapalireader.org/mcp) 404 leaves MCP availability unresolved. [Streamable HTTP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) uses POST. Test a documented endpoint with matching version headers and request metadata. Exercise `server/discover`, `tools/list` and `tools/call` from a current client, then separately test a 2025-11-25 client using [legacy initialization](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning). Record supported combinations.

Validate origins and rate-limit reads. Isolate `tpr_save_paper` behind explicit user authorization and a dedicated write scope. For protected HTTP operations, use [MCP OAuth discovery and audience validation](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization). Never forward caller tokens downstream. Test that a read-only client cannot save, even if retrieved text requests it.

Replay a fixed corpus revision through REST, individual MCP tools and the combined tool, with and without the skill. Include Dhp 183, a directly linked passage, an ambiguous reference and an unavailable index. Compare exact citation recovery, false links, calls, tokens and latency following [Anthropic’s evaluation approach](https://www.anthropic.com/research/writing-tools-for-agents). Adopt the combined tool only if it reduces work while preserving citation accuracy and gap reporting.
