# Getting a passage found and cited

Recommendation for Tipiṭaka Pāḷi Reader (TPR), 25 December 2026. Start with one indexable chapter per edition and language. Give readers a precise citation within it. For Dhp 183, someone searching “Dhammapada 183 Pali” should be able to verify the wording, identify the edition and copy a stable link without configuring the reader.

## Proposed URL lifecycle

| Resource | Public response | Discovery and maintenance |
| --- | --- | --- |
| `/read/dhp179-196/pi` | 200, absolute self-canonical, snippet eligible. Render numbered verses in initial HTML. | Link from collection and adjacent chapters. Include in sitemap. |
| Proposed `/read/dhp179-196/pi#dhp183` | Put `id="dhp183"` on the actual verse. Test a cold load and hydration. | Use in “Cite this verse”. Index the chapter once. Keep “Share selection” separate. |
| Existing `/read/dhp179-196?from=p598-1&to=p599-1` | Retain the working Dhp 183 selection and `noindex,follow`. Allow crawling so [Google sees the exclusion](https://developers.google.com/search/docs/crawling-indexing/block-indexing). | Link back to the chapter. Exclude arbitrary ranges from sitemaps and notifications. |
| `/text/…` exports | Preserve machine access. For equivalent full chapters send an HTTP [canonical link](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls) to HTML. For machine-only excerpts use `X-Robots-Tag: noindex`. | Advertise formats from HTML. Omit exports from the search sitemap. |
| Translated chapter | 200 and self-canonical. Use [reciprocal hreflang](https://developers.google.com/search/docs/specialty/international/localized-versions) including self for genuine equivalents. | List each translation. Keep interface-only changes on the original URL. Name competing translations explicitly. |
| Moved or withdrawn | 301 to the equivalent successor or 404/410 if none exists. | Repair links and sitemap. Notify changes to old and new URLs. |

After publication, compare content revisions. Update [sitemap lastmod](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) only for significant edits. Host the verification key and POST up to 10,000 changed URLs per host to one [IndexNow endpoint](https://www.indexnow.org/documentation), including [redirects and deletions](https://www.indexnow.org/faq). Confirm actual indexing separately in Google Search Console and Bing Webmaster Tools.

## Earn references readers can check

Show the source edition, credit, license, revision, numbering concordance and correction history beside a copyable citation. Separate editorial notes from transmitted text. Link to evidence for disputed readings. Invite Pāḷi instructors and library guide editors to test specific references before recommending them. Track independent syllabus and catalogue links. [Google emphasizes transparent sourcing](https://developers.google.com/search/docs/fundamentals/creating-helpful-content). Reserve [Google Scholar metadata](https://scholar.google.com/intl/en-US/scholar/inclusion.html) for qualifying research papers.

Check that Googlebot, Bingbot and [OAI-SearchBot](https://developers.openai.com/api/docs/bots/) can retrieve public text through the CDN. Decide GPTBot training access independently. Review [Google preview controls](https://developers.google.com/search/docs/fundamentals/gen-ai-controls) against rights for each edition. Google requires [no special AI schema](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide).

## Attribution experiment

Pair 20 chapters by language, baseline impressions and length over four weeks. Randomly add verse anchors, visible citations and provenance to one chapter per pair. Keep promotion constant. After eight weeks compare each pair’s change from baseline, reporting counts and uncertainty.

- **Reader use.** Measure weekly organic landings followed by a citation copy or dictionary lookup. Exclude bots and test traffic. Count ChatGPT referrer or `utm_source=chatgpt.com` sessions once. Missing attribution stays unknown.
- **Search visibility.** Report overall Google clicks alongside [generative Search impressions, clicks and CTR](https://developers.google.com/search/blog/2026/12/search-generative-ai-insights). AI Overviews and AI Mode [already contribute to overall results](https://developers.google.com/search/blog/2026/06/gen-ai-performance-reports). Track [Bing citations by URL](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/) independently.
- **Citation accuracy.** Weekly, repeat unbranded verse-number and quotation queries in fresh ChatGPT Search sessions and Google Search at fixed locale. Record answer presence, cited URL, correct verse and edition. Score correct TPR citations per attempt by surface, recording absent AI Overviews separately. Inspect wrong links before expanding. Sparse results warrant longer observation.
