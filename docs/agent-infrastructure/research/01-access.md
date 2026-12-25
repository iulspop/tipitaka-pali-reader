# How agents can find and quote Dhp 183

Use the [Pāḷi chapter](https://tipitakapalireader.org/read/dhp179-196/pi) for search discovery, the bounded Markdown for exact extraction, and the reader for human verification. Supply both URLs when an agent needs to quote a selection. Keep the original paragraph IDs through every conversion.

## Direct observations on 25 December 2026

Ordinary unauthenticated curl GETs to TPR with no crawler impersonation or JavaScript produced the following results. Sizes are response body bytes in these requests.

| Request | Result | What an extractor sees |
| --- | --- | --- |
| [Reader range](https://tipitakapalireader.org/read/dhp179-196?from=p598-1&to=p599-1) | 200, UTF-8 HTML, 159,513 bytes | 38 paragraphs with IDs, including verse 179, both halves of 183 and the chapter ending. Pāḷi and English occupy adjacent spans. Both the canonical and Markdown alternate omit the range. |
| [Pāḷi Markdown range](https://tipitakapalireader.org/text/dhp179-196/pi.md?from=p598-1&to=p599-1) | 200, UTF-8 `text/markdown`, 538 bytes | Chapter heading, attribution, release and layer identifiers, then exactly `p598-1` and `p599-1` with reader links. Only the first line carries the verse number. |

Both responses set `X-Robots-Tag: noindex, follow` and `Cache-Control: no-store`. The unbounded Pāḷi reader returned `index, follow` and a self-canonical. [TPR robots.txt](https://tipitakapalireader.org/robots.txt) allowed all paths and advertised a sitemap. Crawl permission and index eligibility are separate.

The web reader available in this session reported both ranges and robots.txt inaccessible. It exposed no cause. These observations establish neither a provider block nor a successful assistant citation.

## Documented behavior by product

| Product | Discovery and direct access | TPR implication |
| --- | --- | --- |
| [OpenAI](https://developers.openai.com/api/docs/bots) | OAI-SearchBot handles search, GPTBot relates to training, and ChatGPT-User may visit on demand outside normal robots rules. | Evaluate search and pasted links independently. |
| [Claude](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler) | Claude-SearchBot, Claude-User and ClaudeBot respectively cover search, user requests and training. Anthropic documents robots compliance. | Preserve initial HTML. The [API fetch tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool) lacks JavaScript rendering. |
| [Perplexity](https://docs.perplexity.ai/docs/resources/perplexity-crawlers) | PerplexityBot indexes for search. Perplexity-User generally ignores robots rules for requested visits. | Check both identities against published IP ranges when diagnosing access. |
| [Google Search](https://developers.google.com/search/docs/appearance/ai-features) and [Gemini URL Context](https://aistudio.google.com/docs/url-context) | Search AI features require indexed, snippet-eligible pages. URL Context checks a cache before live retrieval and lists HTML but omits `text/markdown`. | Offer HTML fallback. [Google-Extended](https://developers.google.com/crawling/docs/google-extended) governs covered training and grounding outside Search. |
| [Bing and Copilot](https://blogs.bing.com/webiq/2026/11/web-iq-is-now-broadly-available-build-better-agents-that-keep-up-with-the-world/) | Bingbot supports the search index underlying Copilot. | Track [reported citations](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/) separately from crawl counts. |
| [Grok API](https://docs.x.ai/developers/tools/web-search) | Web Search can search and browse within allowed domains. | Test with TPR allowed. Crawler identity and Markdown support remain unverified. |
| [Open MCP Fetch reference](https://raw.githubusercontent.com/modelcontextprotocol/servers/main/src/fetch/README.md) | Converts HTML to Markdown and defaults to 5,000 output characters with offset pagination. | Prefer the short range. Verify that conversion retains IDs. |

## Decision and alternative

Keep arbitrary selection URLs out of the index. Link explicitly to range-preserving exports. If Markdown fails, extract the two named paragraphs from HTML using `span[data-layer="pi"]` within each. An alternative for clients that discard DOM IDs is a small HTML excerpt with visible IDs and a chapter backlink. Generate it from the same records to avoid divergent readings.

## Repeatable acceptance test

1. In fresh sessions with web tools enabled, ask each product to locate Dhp 183 on TPR without a URL. Record product, date, mode, discovered URL and citation destination.
2. Separately supply each benchmark URL alone. Ask for the exact Pāḷi, both paragraph IDs and a working source link. Record tool retrieval status where exposed. Mark unsupported or unavailable modes untested.
3. Compare against both Markdown lines in order, preserving diacritics and punctuation. Fail omissions, added English, neighboring verses and broken links separately. A memorized verse cannot establish retrieval. Check whether the cited destination actually exposes both lines.
