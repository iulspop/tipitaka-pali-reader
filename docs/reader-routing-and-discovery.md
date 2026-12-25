# A durable web edition of the Tipiṭaka

Research and design proposal for Tipiṭaka Pāḷi Reader · 24 December 2026

**Decision.** Publish each work as a complete, citable HTML document. Give each Pāḷi source edition its own address and each work one stable translation address per available language. Represent reading arrangements as optional settings on those addresses. Offer the same text as Markdown and structured JSON, with inexpensive passage retrieval and a bounded search API. Make the public website usable without Flutter. Flutter adds the interactive workspace.

**Success test.** Someone sends a link to a paragraph today. Years later it still opens the intended passage in an eligible installed app or on the web. A search engine can find the work through ordinary links. An assistant can retrieve three surrounding passages, name the translator, and cite a link that opens correctly for a person.

This is a design for review. URLs below are proposed unless identified as observed. Only the existing reader, source code and public endpoints were inspected. No publishing settings changed.

## 1 · What we have today

Production spot check and release inventory, reader build `b8f6efaa7ecf08a5`

| Observation | Consequence |
|---|---|
| [MN 10](https://tipitakapalireader.org/read/mn10) returns 200, a bilingual article, 330 passage IDs and zero opening anchor tags in the initial HTML. It declares `noindex,nofollow`. | We already have substantial content. The pilot explicitly withholds it from search and provides no crawl path onward. |
| [The feelings passage](https://tipitakapalireader.org/read/mn10#p313-1) exists in the HTML. The Pāḷi begins “113.‘‘ Kathañca pana”. | Internal paragraph 313 and visible number 113 have different meanings. Preserve both. |
| The 4 preview paths are MN 10, SN 1.1, SN 56.11 and Daily Chanting. Saved sessions, parameters or fragments currently skip the visible preview. | Test direct links, returning readers and anchors first. They are precisely where immediate HTML matters. |
| `/sitemap.xml`, `/llms.txt`, `/read/mn10.md`, `/read/mn10.json`, `/search?q=metta` and both new-domain app association files returned 404. `/robots.txt` returned 200 with explanatory comments. | A robots file alone does not establish indexing, crawler access through the firewall, or app association. |
| 289 manifest volumes, 3,386 content blocks, English translation packs. Chanting is loaded separately. 38,069 catalog headings, 27,801 without a code, 6,236 distinct nonempty normalized `sc_id` values. 227 codes recur within a volume, including 865 headings for `patthana1.2`. | Headings are not a document count. Neither first-match lookup nor one document per heading is safe. Determine ranges before assigning public IDs. |
| The built release already contains 11,452 files. | Multiplying files by editions, scripts and formats will outgrow a single static deployment. [Cloudflare lists 20,000 free and 100,000 paid static assets per Worker version](https://developers.cloudflare.com/workers/platform/limits/). |

Reproduce the inventory by reading the catalog pack referenced by `content/manifest.json`, decompressing gzip as needed, and grouping its third list by trimmed lowercase `sc_id`. Compare each group with the reader's resolved document boundaries. The 227 repetitions are review candidates, not 227 proven conflicts.

Relevant code paths are `lib/reader/indexing_pilot.dart`, `lib/main_cloud.dart`, `lib/reader/cloud_corpus.dart`, `lib/reader/session.dart`, `lib/reader/mobile_search.dart`, `tools/reader_cloud/reading_preview.cjs` and `tools/reader_cloud/indexing_pilot_test.dart`.

## 2 · Which architecture should we choose?

Scores are design judgments on a five-point scale. Weights favor longevity 30%, discovery 25%, citation fidelity 20%, sharing 15% and operating simplicity 10%. They are not measured ranking improvements.

| Model | Longevity | Discovery | Citation | Sharing | Simplicity | Weighted |
|---|---:|---:|---:|---:|---:|---:|
| Stable work and edition paths, optional view settings | 5 | 5 | 5 | 5 | 3 | **4.80** |
| Single work path with all editions in query parameters | 4 | 3 | 4 | 5 | 4 | **3.90** |
| Separate path per script, language pair and layout | 3 | 2 | 4 | 4 | 1 | **2.90** |
| Flutter shell with fragment navigation | 3 | 1 | 2 | 4 | 5 | **2.65** |

Three precedents matter. [W3C on durable URIs](https://www.w3.org/Provider/Style/URI) favors addresses that survive software and organizational changes. [Canonical Text Services](https://cite-architecture.github.io/ctsurn_spec/) separates a work, version and passage. [SuttaCentral's Bilara](https://github.com/suttacentral/bilara-data) gives segments explicit IDs and separates text from its arrangement into files. Adopt these principles while keeping ordinary web links. See also [SuttaCentral's MN 10 edition](https://suttacentral.net/mn10/en/sujato) and [the Dhammatalks edition](https://www.dhammatalks.org/suttas/MN/MN10.html). Never infer that different editions use identical segment boundaries.

## 3 · The public address contract

Use HTTPS on `tipitakapalireader.org`. Keep the existing `/read/` prefix. Lowercase ASCII public identifiers, no trailing slash except the root, UTF-8 query values. Normalize known aliases in one hop. Reserve final `.json` and `.md` extensions. A dot inside `sn1.1` is part of the ID. Match registered IDs before treating anything as a file. Keep titles, authors' display names, database row offsets and hosting technology out of permanent keys.

| Purpose | Example |
|---|---|
| Work and default study view | `/read/mn10` |
| Stable location in the work | `/read/mn10#p313-1` |
| Passage range for server and app | `/read/mn10?from=p313-1&to=p315-1#p313-1` |
| Reference with a dot | `/read/sn56.11` |
| Dhammapada chapter by established verse range | `/read/dhp1-20` |
| Display alias after mapping has been verified | `/read/dhp/1` → `/read/dhp1-20` |
| Human-readable additional text | `/read/chanting/daily` with permanent alias from `/read/annya_chant_daily~1` |
| Collection | `/library/mn` |
| Current English translation | `/read/mn10/en` |
| Individual Pāḷi edition | `/read/mn10/pi/vri` |
| Commentary with its own range | `/read/ps-mn10` if a distinct document exists |
| Immutable scholarly citation | `/revision/2026-12-24/read/mn10/pi/vri#p313-1` |

Edition and commentary keys above are illustrative. Verify attribution, availability and boundaries before assignment. Freeze each Pāḷi edition key to one editorial lineage. Serve the current translation directly at the language URL, even after a change of translator. A generic work link follows corrections. A pinned edition must retain its exact text, or explicitly explain its withdrawal. Only offer immutable citations once we operate an archive.

### A registry, independent of each build

Maintain a small version-controlled registry of permanent work IDs, historical aliases, parent collections, source ranges, verified external references, editions, contributors, rights and passage mappings. Generate the lookup tables and test vectors for the Worker, Flutter web and native clients together.

- Match exact normalized citations first. MN 10 must never open MN 100. For recurring codes, map the verified parent range or show a disambiguation page. Allocate permanent local IDs for unreferenced documents. Never derive a fresh ID from today's title on each export.
- Freeze existing published anchors. Maintain an old-to-new mapping for splits and merges. Include old HTML anchor elements where practical. The browser keeps a fragment locally, so the server cannot repair an old anchor by inspecting the request. [URI fragment behavior](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment)
- Distinguish a TPR paragraph, printed paragraph number, page, verse, SuttaCentral segment and translation alignment. Represent mappings as exact, overlapping or uncertain. A missing translation gets an explicit gap. No automatic renumbering.
- A commentary can cover multiple source passages or none exactly. Link many-to-many relationships with coverage metadata. Give substantive commentary documents independent canonical URLs.
- Persist the registry, redirects, signed-off text snapshots and export instructions independently of Cloudflare. Require a release diff of retired IDs, changed passage ranges and changed license flags. Never recycle an ID.

### One canonical translation per language

**A shared translation link promises the same passage in the requested language. The wording can change.** For each work and translation language, publish at most one current translation. Corrections, a new translator and a complete replacement all keep the same URL. A work may have no translation in a given language.

| Link | What it follows |
|---|---|
| `/read/mn10/en#p313-1` | Current English at the same source passage |
| `/read/mn10/en.json?from=p313-1` | Current English with the resolved revision, attribution and source alignment |
| `/read/mn10/pi/vri?primary=en&secondary=de#p313-1` | VRI Pāḷi alongside the current English and German translations, each updated independently |
| `/revision/r42/read/mn10/en#p313-1` | Exact English wording and attribution in an archived snapshot, if available |

**Publishing model.** A unique pair of work ID and language points to the current translation revision. Each revision records contributors, provenance, rights, source edition where known, passage alignments, and publication date. A different Pāḷi display edition reuses the same translation through verified mappings. Never imply that the translator used the displayed edition without evidence.

**When the text changes.** Keep anchors on the work’s permanent source passages. If the replacement merges two sentences, keep both anchors and point them to the combined translation. If it splits one, land at the first aligned segment. Where a match is missing or uncertain, show the source passage and explain the gap. Preserve a saved quotation with its original attribution and flag any highlight that can no longer be located confidently.

Publish the text, credits, alignments, HTML, Markdown, JSON and search index together under one release pointer. Refresh affected ETags, sitemap dates, previews and caches. Reuse unchanged audio. Invalidate changed speech by its actual text and voice settings, and prevent an in-flight old recording from being labeled current. Rollback restores the previous pointer without changing links.

**Sharing and indexing.** Copy passage follows the current translation. Offer a separate Cite this revision action only for archived material. Agents quoting verbatim should include the revision and attribution, with an archive URL when available. Only the current language URL belongs in sitemaps and hreflang. Serve it directly with a self-canonical link. If a translation is withdrawn, retain a useful explanation and source link at its former address and remove it from discovery until restored.

**Acceptance test.** Save an English link and bookmark at paragraph 113. Replace the English translation with one from another translator that merges this passage with its neighbor. Confirm both still open on the right text, credits change, German remains untouched, search finds the new wording, and an archived citation still displays the original quote.

### Source editions in the routing contract

**Launch with one Pāḷi source per work.** Defer the edition picker, page overlays and edition comparison. Keep Script and Show textual variants as independent display controls. No future edition is advertised until its actual text is imported and verified for that work.

Reserve the following grammar across HTML, Markdown, JSON and native links. Resolve the registered work path first. A translation language stands alone. Reserve `pi` for Pāḷi source editions. A revision prefix may qualify any reading path. Reject registry entries whose paths would collide with another work’s edition URL.

```text
/read/{work}
/read/{work}/{translation-language}
/read/{work}/pi/{source-edition}
/revision/{snapshot}/read/{work}/{translation-language}
/revision/{snapshot}/read/{work}/pi/{source-edition}
```

A destination carries a work ID, optional language and edition ID, optional snapshot, passage range and separate view settings. The registry assigns each work a permanent anchor source, a current default edition and a set of published editions. The anchor source is fixed when the work is first published. Keep these fields even while only one edition exists.

| Request | Resolution after a second source is added |
|---|---|
| `/read/mn10` | Open the work in the reader’s available preferred edition or the catalog default. Public HTML has a deterministic default. Keep this URL stable without a permanent redirect to today’s edition. |
| `/read/mn10#p313-1` | Use the original anchor source even if the preferred edition has changed. Preserve the anchor in the HTML. Apply the same rule for unqualified ranges sent with `from`. |
| `/read/mn10/pi/vri#p313-1` | Resolve only in the named source. Changing script, layout or translations never changes that identity. |
| `/read/mn10/pi/bjt#p313-1` | If unavailable, return 404 with a link to available editions. If published, validate the anchor in that edition independently. A missing fragment is handled in the reader because the server never receives it. |
| `/read/mn10/pi/vri.json?from=p313-1` | Return the same source and passage as the corresponding HTML citation, including its resolved edition key and revision. |

Copy document keeps the generic work link. Copy passage uses the language URL for a translation and the named source URL for Pāḷi. Copy current view additionally serializes the visible layers and their presentation. Existing links with no edition remain valid. When an edition is added, test with two sources where identical passage IDs refer to different wording and different boundaries. Confirm that old citations, bookmarks, cached previews and search results still resolve to the original source.

### Which Tipiṭaka is being read?

Separate the Pāḷi source edition, its digital transcription, its revision, the display script, the printed page references and each translation. The work ID groups related texts. A citation identifying exact wording should pin a revision. A revision pins a particular release of that edition.

The original TPR settings in `lib/ui/screens/settings/script_setting_view.dart` expose PTS, Thai and VRI page markers and alternate readings independently of script. The cloud export in `tools/reader_cloud/export.py` currently packs one Pāḷi stream per volume and a legacy TPR page map. The library heading metadata identifies VRI in ePitaka and describes ePitaka paragraph addresses. Confirm provenance per work before assigning source keys, especially outside the three baskets.

| Proposed URL | Meaning |
|---|---|
| `/read/mn10` | The work, with preferred or default edition |
| `/read/mn10/pi/vri#p313-1` | A specific Pāḷi text and its passage |
| `/read/mn10/pi/vri?script=sinh&pages=pts,thai&variants=1` | Same wording in Sinhala script with available parallel page markers and variant readings |
| `/read/mn10/pi/vri?primary=en&secondary=de&layout=columns` | Two translations aligned to this source where possible |
| `/read/mn10/pi/vri?compare=pi/pts&layout=split` | Two independent Pāḷi texts, only if both texts and their alignment are available |
| `/editions/vri` | Editorial history, provenance, coverage, rights and available works |

These are illustrative keys. A page map warrants a reference overlay. Only a verified, separately publishable text warrants its own reading route. Qualify ambiguous edition names by publication or editor before freezing a key. Keep page lookups keyed by pagination system, volume and page. Display a reference-only label when the original wording is unavailable.

- **Passages.** Scope anchors by work and edition. Keep historical bare work anchors tied to their original source. Resolve through an explicit correspondence table when changing editions. Handle splits, merges, reordered text and missing passages. If uncertain, open the cited source and offer nearby alternatives. Never assume paragraph numbers correspond across editions.
- **Translations.** Record the translator's source edition if known separately from the edition currently displayed alongside it. Describe alignment separately from provenance. Allow a translation to relate to several source traditions or an unknown source.
- **Search and agents.** Filter Pāḷi text with `/search.json?q=mettā&lang=pi&edition=vri`. Expose available texts, reference-only page systems and alignment confidence separately in the catalog. Return the matched edition and edition-qualified link. Group parallel hits by work when searching all editions, preserving every source.
- **Indexing.** Give genuinely different published texts self-canonical addresses and explicit editorial links. Keep script, page overlay and layout variants out of the sitemap. Two Pāḷi editions have the same language, so hreflang cannot distinguish them.
- **Reader state.** Include edition identity in bookmarks, selections, progress and search results. Bind generated audio to the actual spoken text and generation settings. Switching the display script or page markers alone should reuse audio. Verify text identity before reusing recordings across editions.

### Sharing and layout

```text
/read/mn10?script=sinh&primary=en&secondary=de&layout=columns&widths=40,30,30#p313-1
/read/mn10/en
/read/mn10?companion=ps-mn10&layout=split&widths=55,45
```

Use `pi` for Pāḷi and script subtags such as `Latn`, `Sinh`, `Knda`, `Deva`, `Mymr` and `Thai`. Emit `lang="pi-Sinh"` on Sinhala-script Pāḷi. Kannada script does not imply a Kannada translation. Map legacy internal `pli` and `ro` in their specific contexts. [W3C language tags](https://www.w3.org/International/articles/language-tags/)

Use ordered content layers beneath the UI. Each carries a language, resolved revision, optional script, role and alignment. Select the Pāḷi edition in the path. Select translations by language alone.

| Kind | Recommended keys |
|---|---|
| Content | `script`, `primary`, `secondary`, `show`, `companion` |
| Arrangement | `layout=single/interleaved/split/columns`, `widths`, `sync`, `order` |
| Presentation | `theme`, `size`, `spacing`, `margin`, `font`, `notes`, `variants`, `numbers` |
| Location | `from`, `to`, passage fragment, optional explicit companion anchor |

Offer Copy document, Copy passage and Copy current view. Only the last includes personal display choices. Explicit parameters win over local preferences, then device defaults. Accessibility overrides remain available. Apply overrides to the tab and preserve the recipient's defaults. On narrow screens adapt columns to interleaving and keep the requested arrangement intact for wider screens. Show a small unavailable-edition notice instead of silently substituting a different translator.

Keep the work page's initial public content deterministic. Apply saved theme before paint, then adapt local presentation without overwriting explicit edition choices. Keep reading links usable in plain HTML. Use pushState for deliberate navigation, replaceState for settled scroll and slider changes. Handle popstate without adding another history entry. Test workspace tab switching, browser restore and back-forward cache.

### Shared quotes and clips open in context

**Decision.** One tap opens the complete document with the shared words visibly highlighted. Place the first selected line about one third of the way down the readable viewport, below fixed controls. Show enough surrounding text to read on in either direction. No intermediate quote page, login, install prompt or automatic playback.

A recipient sees this message even when the destination app suppresses link previews.

```text
“Thus have I heard.”

MN 10 · The Great Discourse on the Establishing of Mindfulness
https://tipitakapalireader.org/read/mn10/en?from=p281-1&mark=0-18&src=r42#p281-1
```

The sentence and anchor are present in the current MN 10 pilot. The route, selector and revision ID above are proposed. The first 18 characters include the period. The next sentence must remain unmarked.

| Action | What is shared |
|---|---|
| Copy | Plain selected text, preserving the familiar keyboard behavior |
| Copy quote with link | Quote, concise reference, translation credit where applicable and one HTTPS link |
| Copy highlight link | The same URL alone |
| Share quote | The system share sheet with the quote and URL, with a copy fallback |
| Share clip, when recording returns | Video plus a suggested caption and that same highlighted passage link |

Put these actions where the selection happens, on desktop right-click and mobile long-press. A bookmark is never required. Show the quote and destination before sharing. Keep the user’s notes out of generated URLs, link cards and default captions. The native apps, browser reader, HTML and clip exporter must use one destination model.

#### What to commit to in the URL

Use the reading URL itself. A share works without creating a database row or uploading a clip. Keep the existing fragment for browser scrolling, plus a server-visible location for HTML rendering, app handoff and social previews. A fragment alone never reaches the server. Browser [text fragments](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment/Text_fragments) are a useful optional enhancement, but they can be stripped before JavaScript runs and are sensitive to wording. Avoid relying on them for Flutter or native clients.

| Field | Meaning |
|---|---|
| Path | Work and quoted layer, e.g. `/read/mn10/en` or `/read/mn10/pi/vri`. Ensure that layer is visible even if local preferences normally hide it. |
| `from`, optional `to` | First and last passage IDs, inclusive and scoped to the work and source. Without a finer selection, highlight the whole shared passage range. |
| `mark=0-18` | Start offset inclusive in the first passage and end offset exclusive in the last. For a contiguous range include all intervening text in that layer. |
| `src=r42` | Immutable origin revision used to interpret the offsets. The ordinary link still opens the current translation. An explicit archive path pins the old text. |
| `#p281-1` | Redundant native HTML destination for clients that support anchors. Generate it from `from`. The validated `from` wins on conflicts. |

A bare fragment retains its existing navigation meaning. An explicit share includes `from` to request a highlight. Treat the field names and encoding as provisional until the device trial. A single-language contiguous selection is the common case. Retain ordered per-layer spans internally for bilingual quotes, skipped lines and selections crossing headings. Test a repeated, self-contained span parameter for those cases before standardizing it. Never collapse discontinuous spans into one falsely attributed quote. For unsupported selections share explicit passage links per work and disclose the reduced precision.

**Coordinates.** Define the exact normalized source string for each layer and revision in the corpus export. Use NFC, Unicode scalar offsets, preserved punctuation and whitespace, and grapheme-safe boundaries. Exclude layout decorations and page labels. Convert Flutter and DOM UTF-16 indices at the boundary. Keep a mapping from each supported displayed script to the source. Preserve a requested script when sharing that text. For transformations where only word-level matching is possible, show the resulting whole-word highlight before sending. Never use viewport coordinates, line wraps, a global character count or a voice timestamp to identify text.

**Corrections.** Validate work, layer, range, revision and bounds. A matching source revision permits direct marking. For a changed revision, recover the original quote and surrounding context from the source archive or a verified revision map. Match only within aligned passages, using [W3C text quote selectors](https://www.w3.org/TR/annotation-model/#text-quote-selector) as the model. If the match is unique, mark the new location. If repeated, changed, missing or unverifiable, land at the source passage with “The wording has changed” or “Exact selection unavailable” and offer the original when licensed. Never apply old offsets blindly. If an archive is unavailable at launch, use an immutable passage version ID to verify unchanged text and fall back to passage-level location on mismatch.

**Reading experience.** The first HTML response marks the selected words with semantic `<mark>` spans and scroll margins. Preserve full text and normal navigation. Give Flutter the resolved spans and the reader’s current scroll position. Handoff must preserve the highlight without snapping back if the recipient has begun scrolling. Render a theme-aware temporary highlight distinct from narration and permanent annotations. Offer Clear and Return to shared passage. Reload or Back should restore the original shared destination until explicitly cleared. Do not write to saved highlights or change the recipient’s global reading settings.

**Current implementation gap.** `lib/reader/passage_selection.dart` and `Mark.spans` already retain per-line selections. `lib/reader/reading.dart` maps some script conversions to whole words. `lib/reader/tools.dart` builds a document-only `?read=…&via=share` URL and may omit it when a reference cannot be resolved. Replace that step with registry lookup and range serialization. Ensure Daily Chanting and works without SuttaCentral IDs are first-class test cases. Remove the preview skip for recognized share parameters in `tools/reader_cloud/reading_preview.cjs`.

#### Preview cards and video delivery

- Return the quote metadata near the beginning of the HTML response without relying on JavaScript. Use the normalized share URL without its fragment as the distinct [Open Graph object](https://ogp.me/), and the clean work or language URL as the search canonical for the equivalent full text. Keep share variants out of sitemaps. Use a TPR-branded 1200 × 630 image as a test baseline with readable type and room for cropping. Use short source-verified excerpts and accurate attribution. Fall back to the document card when uncertain. Never render arbitrary query text into a public image.
- [Apple Messages](https://developer.apple.com/documentation/technotes/tn3156-create-rich-previews-for-messages) reads server-supplied metadata, with guidance on size limits. [Slack](https://api.slack.com/robots) caches previews. Test cold and cached cards and assume some recipients will see no card. Cache verified card assets by text revision, selected range, language, script and design version. Bound rendering cost. No preview request should open a reader session, start audio generation, increment active readers or create a new share record.
- **Clip later.** Keep the first version local. Capture passage spans from the actual narration sequence, including pauses, seeks and language switches. Prepare the MP4 before the final Share tap so the browser has a fresh user gesture. Check file support with `navigator.canShare`, then offer the video plus a single caption containing the citation URL. Always provide Copy caption and link and Save video. Put a short readable TPR reference on the video itself so the source survives reposting. Do not claim delivery based on a share-sheet completion event.
- A receiving app can discard a caption or file. See [Web Share conversion rules](https://www.w3.org/TR/web-share/#sharedata-dictionary), [MDN sharing requirements](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share) and [Flutter share_plus limitations](https://pub.dev/packages/share_plus#known-issues). The current recorder in `web/reading_clip.js` downloads an MP4. A local file cannot provide a publicly fetchable video preview. Reserve `/clip/{id}` only if we later choose to host published videos. Every clip must retain an independent passage link that survives removal of the media.

#### Before freezing the grammar

Run an end-to-end trial on real iOS and Android phones, including Messages, WhatsApp, Telegram, Signal, email and at least one social posting flow. Include desktop copy/paste and an in-app browser. Record the URL that arrives, whether it remains tappable, whether the caption and MP4 survive, whether the preview shows the right passage, which app opens, and whether the selected characters match at first paint and after handoff. Test without an installed app, with a cold and warm app, and when the user prefers the browser.

Use repeated phrases, mid-sentence and multi-paragraph quotes, Pāḷi with combining marks, Sinhala and Kannada, English-only and bilingual clips, a renamed translation, changed wording, stripped fragments, a long query and an offline recipient. Require correct passage recovery even without the fragment. Compare a short path alias only if actual clients regularly break the tested query format. Share detection should distinguish copy, share-sheet handoff and a real recipient reading the passage without assigning tracking IDs to senders.

## 4 · Discovery and search results

The high-value work is making the corpus reachable and useful. [Google's AI guidance](https://developers.google.com/search/docs/appearance/ai-features) emphasizes indexed, snippet-eligible pages and ordinary search fundamentals. It describes no special ranking benefit from Markdown or an AI text file. Check Search Console's current generative-feature inclusion controls when launching.

| Resource | Policy |
|---|---|
| Library, collection, work | 200, self-canonical HTML, crawlable internal links, sitemap |
| Substantive translation or source edition | 200, self-canonical, clearly labeled language and translator, sitemap |
| Visual variation with equivalent text | Canonical link to the corresponding clean page, exclude variants from sitemaps |
| Unique ad hoc multilingual combinations | `noindex`, allow fetching, reference the constituent editions. Avoid claiming equivalence to a page missing half the text. |
| Curated script edition | Pilot only when it has genuine reading demand and reliable transliteration. Provide a clean permanent edition path and real navigation. |
| Search queries, filters, concordances, temporary comparisons | `noindex`, no sitemap, no links enumerating arbitrary states |
| JSON, Markdown, snippets and archived duplicates | Fetchable, `X-Robots-Tag: noindex` by default, explicit source links to HTML |
| Invalid work or impossible edition | Real 404 with suggestions. Use 410 for confirmed permanent removals. Temporary backend failures get 503. |

Use one consistent canonical across internal links, HTML and sitemaps. Use permanent redirects only for proven equivalents. Allow crawlers to see a noindex response. Blocking the same URL in robots.txt prevents that. If crawlers spend too much time on filters, eliminate generated crawl paths, then selectively limit crawling after checking indexing effects. [Canonical guidance](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls) · [Robots directives](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag) · [Faceted navigation](https://developers.google.com/crawling/docs/faceted-navigation)

### What to publish in the initial response

1. A unique title such as “MN 10 · The Great Discourse on the Establishing of Mindfulness · Tipiṭaka Pāḷi Reader”. Show the exact source title, verified common aliases, translation source, attribution and edition date. Explain ambiguous names such as the similar titles of MN 10 and DN 22.
2. Semantic article, headings, real paragraphs and passage permalinks. Include visible breadcrumbs, a table of contents, neighboring texts, collection links and verified parallels using ordinary `<a href>` links. Give the homepage a real path into the library. [Google crawlable links](https://developers.google.com/search/docs/crawling-indexing/links-crawlable)
3. Provide the full published document in HTML without requiring JavaScript, a click or infinite scroll. For exceptionally large works use stable editorial chapters with a linked contents page. Detect missing translations before publishing. Preserve selection and visible passage during Flutter handoff, including links with a fragment or saved session. Do not replace text while the reader is selecting it.
4. Supply an accurate description, Open Graph metadata, absolute preview image URL and source links. A fragment cannot customize the server's link card. An explicit `from` query can, if the excerpt is publishable. Never echo arbitrary user text into cards.
5. Use JSON-LD with [CreativeWork](https://schema.org/CreativeWork), BreadcrumbList, verified contributors, source, license, inLanguage, isPartOf and translationOfWork. Match visible content. This helps describe relationships and offers no guarantee of a rich result. [Google structured data policies](https://developers.google.com/search/docs/appearance/structured-data/sd-policies)

A bilingual study page is useful for readers. Dedicated monolingual edition pages give search engines clear language signals. Use reciprocal absolute hreflang links, including self-links, for equivalent language versions. Use x-default for a neutral selector where appropriate. Use the current canonical translation for each language in the cluster. Avoid automatic language redirects. [Google multilingual guidance](https://developers.google.com/search/docs/specialty/international/managing-multi-regional-sites) · [Localized alternatives](https://developers.google.com/search/docs/specialty/international/localized-versions)

Publish a sitemap index split by collection and edition, capped at 50,000 entries and 50 MB uncompressed per sitemap. Calculate lastmod from meaningful text, metadata or link changes. Keep it unchanged across unrelated Flutter releases. Advertise the index in robots.txt, submit to Google Search Console and Bing Webmaster Tools, optionally send changed canonical URLs through IndexNow. [Sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) · [IndexNow protocol](https://www.indexnow.org/documentation)

## 5 · A small interface for agents and research tools

Build all formats from one normalized document tree. Every published passage has its source ID, display number, language, edition, heading ancestry, canonical HTML link and text. Attach license and attribution at edition level. Preserve verse lines, punctuation, footnotes, variant readings, gaps and split alignments. A test should compare the ordered IDs and normalized text of HTML, Markdown, JSON and Flutter.

| Request | Response |
|---|---|
| `GET /read/mn10` | Complete study HTML and alternate format links |
| `GET /read/mn10.md` | UTF-8 Markdown, metadata, headings, stable passage links and text |
| `GET /read/mn10.json` | Structured document, schema version, revision and ordered passages |
| `GET /read/mn10/en.md` | Current English translation |
| `GET /read/mn10.json?from=p313-1&before=1&after=1` | One passage and its neighbors, clipped at document boundaries |
| `GET /read/mn10.md?from=p313-1&to=p315-1` | Inclusive source range with human-readable citation links |
| `GET /library/mn.json` | Ordered works, stable keys, titles and available editions |
| `GET /api/v1/resolve?ref=MN%2010` | Exact or ambiguous match, valid links and source mappings |
| `GET /api/v1/search?q=vedan%C4%81&lang=pi` | Bounded results with durable citations |
| `GET /api/v1/catalog` | Available collections, languages, scripts, editions, coverage and revisions |

Prefer explicit extensions first. A literal `#p313-1` never reaches the HTTP handler. Document range parameters in every guide. Make the first page of large JSON responses self-describing with next links and explicit completeness. Never silently truncate an edition. Limit context on passage fetches, e.g. 20 neighboring segments in either direction. Reserve `from+to` for ranges and `from+before/after` for windows.

### Worked retrieval

An assistant receives “Where does MN 10 begin discussing feelings?” It can resolve MN 10, search its English passages, retrieve surrounding Pāḷi and English, then cite [MN 10, paragraph 113](https://tipitakapalireader.org/read/mn10#p313-1). Give agents the exact HTML URL in each result so they never have to invent an anchor.

```http
GET /search.json?q=feelings&work=mn10&lang=en&in=passages&limit=5
GET /read/mn10.json?from=p313-1&before=1&after=1
```

Illustrative abridged passage object, using a verified passage from the pilot and proposed URLs and an illustrative revision ID

```json
{
  "work": "mn10",
  "source_edition": "vri",
  "id": "p313-1",
  "printed_number": "113",
  "url": "https://tipitakapalireader.org/read/mn10/pi/vri#p313-1",
  "layers": [
    {"lang":"pi-Latn","text":"113.‘‘ Kathañca pana, bhikkhave, bhikkhu vedanāsu vedanānupassī viharati?"},
    {"lang":"en","revision":"r42","url":"https://tipitakapalireader.org/read/mn10/en#p313-1","text":"“And how, bhikkhus, does a bhikkhu dwell contemplating the nature of feelings in feelings?"}
  ]
}
```

The full response also identifies edition keys, contributors, revision, rights and the requested window. For machine annotations store the edition revision, exact quote and short prefix/suffix in addition to the ID. Offsets alone drift as editors correct a text. [W3C Web Annotation](https://www.w3.org/TR/annotation-model/#text-quote-selector)

### Discovery and transport

- Publish a short `/llms.txt` with corpus scope, rights, citation instructions, discovery links and a few working examples. Include `/guide/agents.md` for search syntax and a warning about partial translations. [The llms.txt proposal](https://llmstxt.org/) is optional. Avoid a multi-million-token whole-canon file.
- Publish `/openapi.json` with operation IDs `resolveReference`, `listWorks`, `getDocument`, `getPassages` and `searchPassages`. Provide JSON Schema examples and a changelog. Advertise through [RFC 9727](https://www.rfc-editor.org/rfc/rfc9727.html) at `/.well-known/api-catalog` using `application/linkset+json`, linking to the [OpenAPI description](https://spec.openapis.org/oas/v3.1.1.html). Add an MCP adapter later if there is demand. It should call the same operations.
- Link formats from HTML and HTTP Link headers. Send `text/markdown; charset=utf-8`, `application/json` or `text/html; charset=utf-8`. Send ETags, support conditional GET and HEAD, and expose the same revision across formats. [Markdown media type](https://www.rfc-editor.org/rfc/rfc7763.html) · [Web Linking](https://www.rfc-editor.org/rfc/rfc8288.html)
- Optionally negotiate `Accept: text/markdown` on clean URLs later. Default browsers and wildcard Accept requests to HTML. Honor quality weights. Emit `Vary: Accept` for every negotiated response and explicitly key the edge cache by resolved format. [Cloudflare's Markdown for Agents](https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents/) is worth testing on ordinary help pages. For scripture, generate from the corpus to preserve citations and alignments.
- For bulk research, offer licensed, versioned per-collection JSON Lines downloads plus checksums and change manifests. This gets repeat crawlers off the interactive search path. Verify separate rights for web display, excerpts, exports and reuse per edition before enabling each format.

### Discovery policy is separate from model training

Allow ordinary search access to approved public HTML. Review Googlebot, Bingbot, OAI-SearchBot, Claude-SearchBot and PerplexityBot against actual firewall rules. Check agent-initiated retrieval separately. OpenAI distinguishes OAI-SearchBot, ChatGPT-User and GPTBot. Anthropic distinguishes Claude-SearchBot, Claude-User and ClaudeBot. A decision to support retrieval does not settle the training policy. Keep the latter a separate editorial choice. Test legitimate requests through Cloudflare and check response bodies for challenges. Do not grant trusted access on the strength of a user-agent string. Serve the same public content to readers and crawlers.

[OpenAI crawler documentation](https://developers.openai.com/api/docs/bots) · [Anthropic crawler documentation](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler) · [Perplexity crawlers](https://docs.perplexity.ai/docs/resources/perplexity-crawlers)

## 6 · Search URLs, including advanced search

**One search grammar, three public representations.** `/search` opens the interface. `/search.md` renders a short cited list. `/search.json` and `/api/v1/search` use a single versioned handler. A plain `/search` can explain how to search, while submitted result pages are noindex. The controls round-trip through parse → render → serialize on desktop, mobile and web.

| Example | Intent |
|---|---|
| `/search?q=metta` | Ordinary search across available languages |
| `/search?advanced=1` | Open the advanced form with no automatic query |
| `/search?q=mettā&lang=pi&marks=exact&in=passages&collection=mn&view=concordance&sort=text` | Pāḷi, exact marks, MN passages, aligned matches |
| `/search?q=mindfulness&lang=en&in=titles&collection=suttanta` | English title search |
| `/search?q=vedanā&lang=pi&volume=m-i&sort=following` | Compare the words following a match in one volume |
| `/search?q=मेत्ता&lang=pi&script=deva&in=passages` | Pāḷi typed in Devanagari |
| `/search.md?q=feelings&work=mn10&lang=en&limit=5` | Brief cited results for a single work |
| `/search.json?q=vedanā&lang=pi&collection=mn&view=concordance&limit=20` | Structured concordance |

The examples use human-readable Unicode. Encode query values with a standard URL builder. For example `mettā` serializes as `mett%C4%81`. Escape literal plus signs, ampersands and hashes. Normalize Unicode to NFC. Preserve original text in the interface and source snippets.

| Field | Contract |
|---|---|
| `q` | Search text. Empty opens the form. Require a nonempty query in the API. |
| `in` | `all`, `titles` or `passages` |
| `lang`, `script`, `edition` | `all`, `pi` or available translation language. Script describes Pāḷi input. Edition filters Pāḷi sources only. Language selects the current translation. |
| `collection`, `volume`, `work` | At most one scope. Stable registry key, never a localized dropdown label or implicit “current volume”. |
| `marks` | `fold` by default or `exact` for vowel length and marks. Exact marks remains case insensitive. |
| `view`, `sort` | `list` or `concordance` and `text` or `following`. Include context and match spans in concordance JSON. |
| `advanced` | User interface state only. Any nondefault filter should be visible on arrival. |
| `hit` | Optional stable selected occurrence including work, passage, edition and occurrence number. Avoid relying on the result position. |
| `limit`, `cursor`, `revision` | Default 20, cap 50 initially. Cursors bind the normalized query, ordering and revision. A copied search normally reruns against the latest corpus. |

**Existing versus new.** Today's mobile form already supports titles/passages, language, collection, volume, exact marks, concordance and following-text order. The reader uses language-specific index shards, folds Pāḷi marks and verifies matches against source blocks. Scoped work search, stable occurrence links, a public HTTP executor and revision-pinned pagination are new work. Distinguish exact marks from exact phrase matching. Later add explicit `match=phrase|all|any|prefix`, exclusions and bounded proximity only after specifying tokenization, sentence boundaries and cross-script behavior. Avoid a proprietary query language in v1.

**Keep ordinary reader search local.** The reader currently downloads shards and matches on the device. Do not send keystrokes to the server or write every draft to browser history. Support loading shared GET links, generating them on Copy search, and local in-app state for unshared searches. A URL with a query can end up in logs and history. Redact raw query strings from analytics and error reports, use a restrictive referrer policy, and keep notes and selections out of public requests.

**Agent search needs an actual service.** A crawler cannot use the on-device Flutter index by fetching an empty shell. Build a small read-only Worker endpoint over the release's term dictionary and posting lists. Prototype against existing shards, compare with Flutter fixtures, then precompute passage postings and following-word sort keys if common queries exceed budget. Use candidate filtering and source verification. Avoid a corpus scan for punctuation, one-letter prefixes or arbitrary regex.

Return query interpretation, applied filters, revision, coverage, hits, stable source URLs, snippets, language, edition, context, next cursor and completion status. Sort deterministically with a passage and occurrence tiebreaker. Use a bounded work budget and return an explicit partial flag when a complete result is unavailable. Never pass a truncated top-k list off as a fully sorted result. Return 400 for invalid combinations, 404 for missing works, 409 for stale search cursors, 429 with Retry-After for rate limits, and 503 for temporary index failures. Use [RFC 9457 problem details](https://www.rfc-editor.org/rfc/rfc9457.html).

## 7 · Installed apps and old links

Use ordinary HTTPS for all new sharing. Configure Universal Links for iOS and macOS, verified App Links for Android and supported Windows app URI handlers. Keep the existing custom protocol for explicit Open in app fallback, including Linux. Associate reading and library routes only when the installed app can resolve them. Reserve a separate machine path under `/api/v1/` and exclude machine representations, web-only pages and authentication from app handoff. Test exclusions on each supported OS. Native clients must gracefully handle unsupported editions and links to newer features, with a web-only escape route that prevents reopen loops.

The OS makes its choice before an eligible web request. Pasting into an address bar, same-site navigation and user preferences can keep a link in the browser. Keep a visible Open in app affordance. A redirect from the old domain cannot guarantee the same handoff as associating the old domain directly. [Apple guidance](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links) · [Android App Links](https://developer.android.com/training/app-links/about) · [Windows website handling](https://learn.microsoft.com/en-us/windows/apps/develop/launch/web-to-app-linking)

| Accepted historical form | Resolution |
|---|---|
| `https://tpr.pali.tools/open?sutta=mn118` and `/open/` | Exact verified citation, then fallback choices |
| `tpr.pali.tools://open?sutta=mn118` | Existing native protocol handler |
| `/open?book_id=mula_ma_01&page_number=70&selected_text=…&note=…` | Map original volume/page, decode bounded Base64 or historical raw text locally, disambiguate with excerpt |
| `/?read=mn118&via=share` | Clean work URL, retaining intended passage if supplied |
| Existing pilot paths and anchors | Permanent aliases and old anchor targets |

The original share builders are in `lib/ui/screens/reader/reader.dart` and `lib/ui/screens/home/bookmark_page.dart`. See `lib/app.dart` for native decoding and `lib/reader/workspace.dart` for page and excerpt resolution. Old page lookup can land at the next available page. Mark approximate matches explicitly. Never put decoded notes into public HTML, search snippets, logs, canonical redirects or share cards. Historical URLs already contain those query strings, so redact at the old host too. Coordinate with its operator and native release maintainers. Do not assume control of that domain.

## 8 · Publishing, rollout and measurement

```text
Corpus + permanent registry + rights manifest
                 │
      validate ranges and aliases
                 │
      revisioned normalized text
        ┌────────┼──────────┐
        │        │          │
    HTML/MD    JSON      search index
        └────────┼──────────┘
         private R2 artifacts
                 │
         Worker + edge cache
           │             │
     HTTP readers    Flutter handoff
```

Use this as a publishing layer alongside current Flutter packs. Keep high-volume text generation out of request handling. Prebuild ordinary work pages, popular editions and common language fragments. Compose rare combinations from aligned segments. Cache shared content by revision, work, edition set, script, range and format. Keep theme, font and spacing client-side. Do not vary the public cache on arbitrary cookies, raw query order, tracking tags or user agents. Normalize allowlisted parameters, bound cache cardinality and avoid caching arbitrary searches publicly. Test HTML → Markdown → HTML in both cache orders. Publish the revision pointer only after text, routes and indexes match. Preserve the prior pointer for rollback.

**Economics.** At 12 scripts and 20 distinct translation languages, two ordered, different translations yield 4,560 configurations per work before layout permutations. Separating language layers reduces that illustrative case to 32 reusable source layers plus alignment. Start with existing infrastructure and measure cold reads, cache-hit ratio, search CPU and requests per query before estimating monthly spending. The existing under-$5 goal is a budget target, not a verified cost.

| Phase | Deliverable | Ready when |
|---|---|---|
| 1 | Permanent registry, historical resolver, compatibility fixtures | All existing pilot paths and anchors resolve. Ambiguous references cannot silently select an unrelated heading. |
| 2 | Vertical slice across the four pilots and a linked library hub | Each has HTML, Markdown, JSON, source credit, stable anchors, alternate links and no-JS navigation. One passage retrieval matches the reader. A shared quote lands on the exact highlighted words in HTML and Flutter. |
| 3 | Native handoff and three-layer route parser | Cold and warm app launches, web fallback, desktop/mobile history and shared highlights pass the real-device trial. Unavailable layers preserve intent. |
| 4 | Public discovery for approved editions | Remove pilot noindex selectively. Submit a small sitemap. Verify actual returned HTML, canonical choice and crawler access before scaling. |
| 5 | Shared search grammar and read-only API | UI and HTTP produce the same ordered IDs on fixtures for folded marks, scripts, titles, scopes, block boundaries and concordances. Publish OpenAPI, agent guide and llms.txt. |
| 6 | Expand by collection, then edition | Audit published counts, rights, broken links, stale revisions, actual search impressions and cost. Add bulk exports and an MCP adapter only when justified. |

**Test the difficult cases.** MN 10 vs MN 100, SN 1.1 with dots and suffixes, a Dhammapada chapter, Daily Chanting, nested commentary, a repeated code, a reference-only page map, two editions with different paragraph boundaries, a work with no public reference, a missing translation, one-to-many alignment, a moved passage, a legacy page with two matching excerpts, and a native app too old for three layers.

**Report separately** crawl discovery, selected canonicals, impressions by edition, valid citations, failed passage resolution, first readable text, position drift during handoff, search latency and spend. Separate bots and prefetches from active readers. Log low-cardinality failure reasons and aggregate crawler activity. Use the same short research questions across tools and manually verify their cited passage, edition and URL. Search ranking, AI inclusion and citations remain external outcomes.

**Recommended first release.** Make the four existing works exemplary. The go/no-go demonstration is an agent finding paragraph 113 in MN 10 through search, fetching its context and sending a citation that opens at the same place in the browser and installed reader. That proves the entire architecture before publishing the corpus.
