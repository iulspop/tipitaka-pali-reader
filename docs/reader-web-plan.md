# One Flutter reader, permanent links

*Tipiṭaka Pāḷi Reader · Product and architecture plan · 14 December 2026*

**Our goal is to let anyone open, read, hear and share an exact passage of the Tipiṭaka.** A reader should be able to send a link to a discourse or a Tuesday chant. The recipient should land in the right place on a phone or computer, with the source and available translations clear.

## 1. The product decision

Keep Flutter as the reader across web, macOS, Windows, Linux, iOS and Android. On the web, load the requested text on demand so a first visit does not require downloading the entire library. Introduce changes to established desktop and mobile workflows incrementally.

We tried a second reader in Solid and TanStack Start. Matching the typography, sidebar, voice controls and saved state across two implementations took repeated work. We paused that port and preserved it in local commit `2d3b753` in the sibling web repository. It remains an option if the Flutter discovery experiment falls short.

**The next user-facing priority is affordable, natural Pāḷi and English narration.** A shareable listening link should use the same passage identity as a reading link. A portrait MP4 is useful when someone wants to send a short excerpt through Messages. A link lets the recipient continue reading in context.

## Where things stand

| Area | Current state |
| --- | --- |
| Corpus | The local release has been audited. Identity rules and URL conventions are drafts. |
| Routing | A local prototype opens four specific paths. The general resolver and permanent passage registry are still to be built. |
| Discovery | The prototype can return equivalent HTML. Public indexing, ranking and AI citations remain unverified. |
| Audio | TPR has bilingual playback, voice selection, highlighting and clip export code. Voice availability varies by platform. Affordable narration at corpus scale remains a goal. |

**Next decision.** Agree on the identity rules and test cases before freezing public paths. The first implementation should resolve documents in Dart independently of the browser router.

## 2. What the corpus audit tells us

The local release contains 298 volumes and 38,777 navigation entries. Publishing a URL for every heading would create duplicate or misleading destinations. The first registry should distinguish works, passages and navigation labels.

| Audited resource | Count | What it means |
| --- | ---: | --- |
| Recognized documents | 6,399 | 6,388 with unique normalized citations, nine chanting guides and two uncited introductions |
| Additional commentary entries | 3,278 | Candidate works whose relationships to root texts need verification |
| Section headings | 28,816 | Navigation points, sometimes sharing a location |
| Pāḷi lines | 1,297,851 | Source text across the packed release |
| Lines with English | 1,279,115 | Structural coverage only. 88 non-chant ranges have partial coverage. |
| Cross-references | 497,931 | A source can lead to several valid destinations. |
| Dictionary word keys | 90,384 | Lookups can return several entries or senses. |
| Script choices | 17 | Ways to display Pāḷi, including Roman |

All **9,677 document and commentary starts** are distinct and point to existing lines in this release. A later release can move them. The audit also found 177 volumes without a recognized document entry and 32 volume roots whose stored starting address misses the text. Keep full-volume navigation, including introductions and material outside recognized ranges.

### How we propose to keep links stable

- **Work.** Assign a permanent TPR key. Register the corrected citation as a readable alias where available. Give uncited works, volumes and chanting sections their own registered identities.
- **Passage.** Assign an enduring key within its work. Store reading order and release-specific book, paragraph and line ranges separately. Inserting a paragraph must leave existing links intact.
- **Updates.** Compare text, neighboring passages and heading ancestry across releases. Preserve redirects for merges, map splits to ordered spans and flag uncertain matches. Never reuse a retired key.
- **Ambiguity.** Return the available choices. A volume may open at its first real line. A missing passage must never silently move to a nearby paragraph.

## 3. What a shared link should mean

These examples are **proposed conventions**. The passage label `p12` illustrates the syntax. Permanent paragraph keys have yet to be assigned.

| Proposed link | What the recipient should see |
| --- | --- |
| `/sn56.11` | The discourse in their preferred reading layout |
| `/sn56.11#p12` | The same work, positioned at a stable passage |
| `/sn51.60` | The full SN 51.55–66 group with the requested member identified |
| `/sn56.11/commentary` | The verified commentary or a choice of related texts |
| `/en/sn56.11` | The designated English translation with its credits |
| `/en/sn56.11?alongside=pi&script=thai` | English alongside Pāḷi rendered in Thai script |
| `/chanting/daily/tuesday` | The Tuesday section of Daily Chanting |
| `/dictionary/dukkha` | A lookup with the available entries and senses |

### Languages, editions and attribution

A language prefix selects the text. Script changes how Pāḷi is displayed. The interface language remains independent. A named edition or translation gets its own identifier so two English translations can coexist. Store translator, source, review status, generated or adapted content and publication scope where known. Show gaps and uncertain alignment explicitly. The current packed release pairs Roman Pāḷi with English.

### Sharing a chant

Suppose someone sends `/chanting/daily/tuesday?listen=pi&loop=section`. TPR should open Tuesday, offer Pāḷi playback and repeat the section when enabled. It should skip headings and display notes. The recipient controls the voice, paid usage and any model downloads. Credentials and private reading history stay out of the link.

### Browser behavior

Copy the work or passage by default. Offer a separate option to include language, script or listening settings. Opening a link should reuse a matching tab. Back and Forward should restore deliberate navigation and position. The browser applies the passage fragment locally. API and CLI requests must supply the passage separately because fragments never reach the server.

## 4. One source for every client

A shared Dart resolver should take a work or alias, optional passage, language, edition and translation, and a corpus release. It should return the requested and resolved identities, ordered text ranges, available translations, coverage, attribution and preferred URL. Unknown and ambiguous requests need distinct outcomes. Flutter, the HTML exporter and future tools should all consume that result.

### How discovery would work

At the same URL, normal browser navigation opens Flutter directly. The local pilot serves equivalent HTML to recognized crawlers and plain HTTP requests such as curl. An automated browser may receive Flutter. A webview without navigation headers may receive HTML. The pilot disables document caching. Production must keep responses separate, preserve equivalent content and return accurate HTTP status codes.

The pilot covers SN 1.1, SN 56.11, MN 10 and Daily Chanting under temporary `/read/` paths. Before expansion, verify text parity, redirects, service-worker behavior, credits and publication permissions. Publish a small sitemap of canonical works. Check actual indexed URLs, selected canonicals, impressions and referrals. Track AI citations separately. If discoverability remains poor, revisit the web architecture using that evidence.

### Delivery sequence

| Stage | Deliverable and completion check |
| --- | --- |
| 1. Audit and URL draft | Audit completed. Agree on aliases, passage keys, translation defaults and the public domain. |
| 2. Shared Dart resolver | Start with 6,388 cited documents and nine guides. Test groups, missing and ambiguous targets, and migration across releases. |
| 3. Flutter routing | Verify direct links, reloads, history, tabs, offline behavior and legacy redirects. |
| 4. Crawler rendering | Generate equivalent HTML and stable anchors from the resolver. Compare every pilot row. |
| 5. Public indexing pilot | Deploy a small set and measure what search engines actually index. |
| 6. Corpus rollout | Expand in verified batches, including uncited works, commentary and volumes. Preserve published links. |
| 7. API, MCP and CLI | Expose the same cited text, metadata and human links through each interface. |

**First acceptance tests.** SN 56.11 should return 46 lines and MN 10 should return 329. SN 51.60 should disclose its four-line group. Tuesday begins at slot 177 in this release. “Reverence” must offer both slots 4 and 100.

### Supporting documents

[Corpus audit](document-identity.md) · [URL specification](url-specification.md) · [Indexing research and pilot](flutter-search-research.md) · [Reading clips](reading-clips.md)
