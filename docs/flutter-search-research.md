# Making TPR discoverable with one Flutter reader

Research note, 14 December 2026

## Decision

The selected experiment is transparent crawler rendering. Browser navigations with fetch metadata open Flutter directly. The same document URL returns complete HTML from the same Flutter release packs for recognized crawlers and clients without browser navigation headers. There is no public HTML reader or automatic handoff.

This trades a second application for a crawler classification and cache management problem. An unidentified browser automation tool may get Flutter. A browser that omits fetch metadata may get plain HTML. Keep user data out of both responses and ensure that the two representations always correspond to the same document. User-agent identification is never an authorization check.

## What the deployed site exposes today

I fetched the [current deployment](https://tipitaka-pali-reader.polyanova.workers.dev/) and inspected a fresh Chromium session with Playwright. These are browser observations, not a Googlebot crawl or a Search Console report.

| Probe | Observation |
| --- | --- |
| Raw homepage | HTTP 200, 1,093 bytes. The body loads Flutter and contains no discourse. |
| Initial rendered homepage | One canvas, one accessibility placeholder, no visible body text via innerText, no anchors with href. |
| After activating accessibility | 52 Flutter semantics elements in this sample. Controls became readable. Still zero anchors with href. |
| After searching for SN 56.11 and pressing Enter | The address remained at the root. The title was exposed alongside many Library entries. After scrolling, different words appeared. No crawlable links appeared. |
| Direct /read/sn56.11 and /sitemap.xml | Both returned 404 on this deployment. These are proposed paths. |
| /robots.txt | HTTP 200. The response I received contained Cloudflare explanatory comments only. That does not establish what individual crawler requests receive from the edge. |

The Flutter reader builds a window of rows in [reading.dart](../lib/reader/reading.dart) using ScrollablePositionedList.builder. A screenshot or one accessibility snapshot cannot establish that the entire text was extracted. Verify opening, middle and final paragraphs independently.

## What the sources establish

### Flutter and Dart

Flutter documents [CanvasKit and Skwasm](https://docs.flutter.dev/platform-integration/web) and explains the search limitations in its [web FAQ](https://docs.flutter.dev/platform-integration/web/faq). Its [accessibility documentation](https://docs.flutter.dev/ui/accessibility/web-accessibility) describes the opt-in semantics DOM and enabling it programmatically. This is worth testing for assistive technology independently of search.

[Path URL strategy](https://docs.flutter.dev/ui/navigation/url-strategies) handles browser history. [Embedding Flutter](https://docs.flutter.dev/platform-integration/web/embedding-flutter-web) supports full-page takeover or rendering into designated elements. Neither feature serializes a widget tree into a complete HTML document. [Jaspr](https://docs.jaspr.site/dev/deploying) generates static sites in Dart and can [embed Flutter](https://docs.jaspr.site/going_further/flutter_embedding). It is a reasonable option if the publishing side grows. A small Dart generator can handle the pilot without adding a framework.

### Search engines

Google's [developer guide](https://developers.google.com/search/docs/fundamentals/get-started-developers) explicitly excludes content rendered in canvas from indexing. [Google's JavaScript guidance](https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics) explains the separate rendering stage. Test the original response and the rendered DOM. A successful fetch alone proves neither indexing nor visibility.

Google recommends [ordinary links with href](https://developers.google.com/search/docs/crawling-indexing/links-crawlable). Its [lazy-loading guidance](https://developers.google.com/search/docs/crawling-indexing/javascript/lazy-loading) explains why crawlers cannot be expected to scroll through the reader. Every independently meaningful text needs a direct path and inbound links. For a long unnumbered work, use coherent chapters with previous, next and volume links.

Google considers [dynamic rendering](https://developers.google.com/search/docs/crawling-indexing/javascript/dynamic-rendering) a workaround. Equivalent content delivered differently to bots is generally acceptable under that guidance. Maintaining bot detection, cache variants and content equivalence is extra work. Google's [spam policies](https://developers.google.com/search/docs/essentials/spam-policies) also distinguish legitimate accessibility content from text intentionally hidden to manipulate rankings. Avoid an invisible duplicate transcript built only for bots. Bing's [older guidance](https://blogs.bing.com/webmaster/2018/10/bingbot-Series-JavaScript%2C-Dynamic-Rendering%2C-and-Cloaking-Oh-My/) was more favorable to dynamic rendering. Verify current results through [Bing URL Inspection](https://www.bing.com/webmasters/help/url-inspection-55a30305).

### AI search

[Vercel and MERJ's analysis](https://vercel.com/blog/the-rise-of-the-ai-crawler) found limited JavaScript execution among major AI crawlers in 2024. [A later independent test](https://kant.dev/en/blog/can-ai-crawlers-read-javascript/) compared answers from pasted links with original HTML. Pasted-link retrieval and scheduled indexing are different mechanisms. Neither study establishes permanent behavior for every bot. Complete HTML works across both types of client.

Search access and model training can be configured separately. Check [OpenAI's OAI-SearchBot and GPTBot](https://developers.openai.com/api/docs/bots), [Anthropic's Claude-SearchBot and ClaudeBot](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler), and [PerplexityBot](https://docs.perplexity.ai/docs/resources/perplexity-crawlers). Verify actual requests in edge logs, including challenges and 403 responses. A spoofed user agent only tests one layer. Google's [AI search guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide) says it ignores llms.txt. No special AI markup guarantees a citation.

### Practitioner evidence, with limitations

* [A Flutter site with a working HTML blog](https://dev.to/devshakib/google-indexed-the-blog-and-nothing-else-on-my-flutter-web-site-2o7m) removed its HTML after Flutter's first frame. The author reports a rise from 18 to 99 indexed pages after retaining content and submitting important pages. Several changes happened together, and hundreds of URLs remained unindexed. This is a useful warning about automatic takeover, not evidence for a particular success rate.
* [A CanvasKit site using static HTML shells](https://dev.to/101rakibulhasan/how-i-got-a-flutter-web-app-canvaskit-indexed-by-google-with-static-seo-shells-315d) shared the content database across templates and Flutter. The author kept articles fully static. The article case is closest to TPR.
* [Flutter's indexing issue](https://github.com/flutter/flutter/issues/46789) and [flutter_prerender](https://pub.dev/documentation/flutter_prerender/latest/) describe driving a browser and extracting semantics. This could help with a handful of fixed screens. Applying it to TPR would require scrolling, resolving unloaded rows, preserving order, checking completeness and deduplicating controls.
* [Reddit discussion with the Flutter team](https://www.reddit.com/r/FlutterDev/comments/ok7dyx/) and [Hacker News discussion](https://news.ycombinator.com/item?id=31344863) describe separating public pages from app experiences. For TPR, the entire collection is public content. A marketing homepage alone would miss nearly every useful search.
* [A Reddit package demonstration](https://www.reddit.com/r/FlutterDev/comments/1v0r82k/solving_flutter_web_seo_and_search_engine/) shows the appeal of bot-specific delivery. One indexed demo cannot establish complete long-document coverage. [An experimental Flutter-to-HTML compiler on Hacker News](https://news.ycombinator.com/item?id=46743098) and [the developer's Reddit discussion](https://www.reddit.com/r/FlutterDev/comments/1qll4yo/i_built_a_flutter_html_compiler_its_incomplete/) illustrate the maintenance risk of translating arbitrary widgets. TPR already has the structured text upstream of those widgets.

## Implementation implications for TPR

1. Agree on a shared document identifier with the Flutter router. A request for /read/sn56.11 should return the document even with scripts disabled. A fragment such as #p42 can identify a paragraph within it. The app should honor the incoming reference ahead of the last saved tab. Inside Flutter, history changes can keep the same public path without a reload.
2. Extract from the release packs used by [CloudCorpus](../lib/reader/cloud_corpus.dart). The current [Corpus](../lib/reader/corpus.dart) imports Flutter and database dependencies. Share pure Dart decoding and boundary rules or export normalized rows during the pack build. Avoid duplicating translation alignment and heading rules. [main_cloud.dart](../lib/main_cloud.dart) currently resolves content/ relative to the browser URL. Verify asset and pack paths from nested URLs.
3. Generate escaped HTML with a title, canonical URL, collection navigation, document heading, meaningful subheadings, stable paragraph IDs, Pāḷi and English language tags, and accurate translator, edition and attribution information. Use the same fonts and color tokens for a simple reading page. Keep the complete transcript and navigation available to crawlers. Keep accessibility support in the Flutter app.
4. Keep controls, voice choices, search filters and private notes out of public URLs and cached HTML. Do not generate a separate copy per script, font or layout. Use distinct edition URLs for genuinely distinct translations when needed. Check each edition's publication terms before adding it to the public export.
5. Link from collection to volume to document using ordinary anchors. Generate the sitemap from that same list, return real 404s, and redirect aliases to a single preferred path. Separate cache entries by representation or bypass caching for these responses. Check that app fallback rules and offline caches do not replace them with the generic Flutter shell.

### Scale and hosting

I counted 298 volumes in the local web export. Using its current sitemap selection rule, 23,539 heading candidates yield 23,533 distinct document keys. Six keys repeat, including Vjb-pac~992 and Vmv-ii~1183. Some repeats have different labels for the same paragraph. Resolve aliases against the actual document boundaries before assigning URLs. These figures estimate deployment size and do not establish the number of independently useful pages.

[Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) list 20,000 static files per version on Free and 100,000 on Paid. The estimated document count alone exceeds the Free limit. Measure all existing assets and check the actual plan. If needed, publish generated HTML objects to storage behind the existing Worker. A small pilot can use ordinary static files.

## Local pilot

Run these commands at the project root with Flutter 3.38.5 and the English release in build/content. Restart the server after regenerating data.

```sh
python3 tools/reader_cloud/build_web.py --indexing-pilot
flutter test --no-pub tools/reader_cloud/indexing_pilot_test.dart
python3 tools/reader_cloud/serve_pilot.py
```

Open http://127.0.0.1:8768/read/sn56.11 in a browser. Compare the response at that same address with a search user agent.

```sh
curl -i -A Googlebot http://127.0.0.1:8768/read/sn56.11
```

The other pilot keys are sn1.1, mn10 and annya_chant_daily~1. The sitemap lists only the pilot URLs. The exporter parses the generated HTML and checks every Pāḷi and English row against the Flutter document. The preview server keeps document responses out of caches and serves the transcript from outside the static asset directory.

This pilot handles incoming links only. Full history integration, all other routes, production edge routing, and verification with real crawlers remain separate work. Before a public test, check crawler matching and cache isolation on the deployed edge, sitemap origins, edition credits, publication terms, and whether the service worker intercepts deep links. Inspect the rendered HTML and indexed canonical separately in Search Console and Bing Webmaster Tools. A successful local fetch cannot establish actual indexing or AI citations.
