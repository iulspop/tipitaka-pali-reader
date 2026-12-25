# Discovery from a single verse

25 December 2026

**Fix the first link an agent follows.** The live GET checks for this review found that [Dhp 183 in the reader](https://tipitakapalireader.org/read/dhp179-196?from=p598-1&to=p599-1) returned HTML even with `Accept: text/markdown`. Its Markdown and JSON alternates targeted the entire chapter, `/text/dhp179-196.md` and `/text/dhp179-196.json`. Neither carries the selection. The [exact Pāli Markdown](https://tipitakapalireader.org/text/dhp179-196/pi.md?from=p598-1&to=p599-1) already returned the two requested lines. An agent following the advertised alternate could quote a neighboring verse.

## P0 · Preserve the citation

Generate the HTML head and HTTP [Link header](https://www.rfc-editor.org/rfc/rfc8288.html) from the same validated selection. For this reader URL, send the following header and escape ampersands in the HTML equivalent.

```http
Link: </text/dhp179-196/pi.md?from=p598-1&to=p599-1>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"
```

Link back from Markdown to the selected reader URL. Offer JSON as an alternate only after verifying identical boundaries and language. Label whole-chapter links separately. The [registered relations](https://www.iana.org/assignments/link-relations) distinguish a substitute representation from explanatory material. Pointing `describedby` at the covering guide follows the [llms.txt v2.1 proposal](https://llmstxt.org/). The sampled reader lacked that relation. Keep an ordinary visible Markdown link for clients that discard headers and head elements.

## P1 · Give unfamiliar clients a short path

[TPR’s llms.txt](https://tipitakapalireader.org/llms.txt) returned 200 as plain text and already guides catalog, search, context and clipping. Put the working verse pair near the top. Give the guide a project heading, short summary and grouped links. Link to a browsable directory of collections, books and chapters with stable identifiers, languages and edition provenance. Generate it alongside the guide. External directories are optional referral channels. Measure successful retrieval from a cold start before spending time on listings.

`/llms-full.txt` returned 404. Treat it as a [bulk documentation convention](https://developers.cloudflare.com/style-guide/how-we-docs/ai-consumability/). If offline users need it, offer a bounded guide bundle with a revision and byte count. Keep corpus downloads separate by collection and redistribution rights.

Advertise the existing [API catalog](https://tipitakapalireader.org/.well-known/api-catalog) from the homepage via `rel="api-catalog"`. It returned 200 with `application/linkset+json`. Validate [RFC 9727](https://www.rfc-editor.org/rfc/rfc9727.html) endpoint anchors, profile parameter and reachable links. Connect each service to human guidance via `service-doc` and a tested [OpenAPI description](https://spec.openapis.org/oas/v3.2) via `service-desc`. Include range semantics, response types, invalid IDs and limits. Run the examples through a generated client.

## P1 · Test negotiated Markdown before enabling it

Keep explicit URLs usable without custom headers. For reader requests, prefer HTML for absent `Accept`, wildcards and equal preferences. Honor explicit Markdown preference, specificity and exclusions such as `text/markdown;q=0`. Return 406 when neither representation is acceptable. These are proposed choices within [HTTP negotiation](https://www.rfc-editor.org/rfc/rfc9110.html#section-12.5.1).

Merge `Accept` into `Vary` on both variants and 304s. Use distinct ETags. Verify [edge cache configuration](https://developers.cloudflare.com/cache/concepts/vary/) preserves language, both bounds and format. Bypass shared caching until proven. Warm caches in both orders, repeat through palireader.org redirects and test changed bounds, stale validators, GET and HEAD. Assert [cache isolation](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.1), exact diacritics, two lines and no adjacent verses. Reject invalid or reversed ranges without silently expanding them.

## P2 · Add tools where clients can use them

GET `/mcp` returned 404. That probe cannot establish which remote tools exist. Document the actual endpoint before considering the [MCP Registry](https://registry.modelcontextprotocol.io/). Test [MCP version negotiation](https://modelcontextprotocol.io/docs/2026-07-28/learn/versioning), including 2026-07-28 `server/discover`, older initialization and a read-only lookup matching the fixture. Discovery RPCs assume a known endpoint.

Pilot a browser tool for reading the current selection. Feature-detect registration because [Chrome documentation](https://developer.chrome.com/docs/ai/webmcp/updates) uses `document.modelContext` while the [WebMCP community draft](https://webmachinelearning.github.io/webmcp/) uses `window.toolManager`. Test navigation, cancellation and unsupported browsers. Defer another manifest while the [Agent Resource Discovery draft](https://datatracker.ietf.org/doc/draft-jimenez-dawn-ard-initial-contact/) still considers reusing the API catalog.
