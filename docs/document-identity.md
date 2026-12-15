# TPR document identity and corpus audit

14 December 2026 • Local release • Proposed identity rules

**Use a citation for a documented work, a permanent TPR identifier for an uncited work, and a separate passage identifier for a position within it.** Keep the current book, paragraph and line as lookup coordinates for this release. A catalogue heading alone is insufficient evidence for publishing a standalone page.

See the [URL proposal](url-specification.md) for where those identifiers appear.

## What the reader can address

The earlier 23,533 figure counted candidate URLs from the Solid sitemap. This audit uses the Flutter library after its citation corrections. There are 298 volumes and 38,777 navigation entries. The distinction changes what belongs in a sitemap.

| Source | Volumes | Flutter documents | Additional commentary entries | Section headings |
| --- | ---: | ---: | ---: | ---: |
| Mūla | 65 | 6,390 | 0 | 11,898 |
| Aṭṭhakathā | 64 | 0 | 1,945 | 5,574 |
| Ṭīkā | 88 | 0 | 1,333 | 7,474 |
| Añña | 69 | 0 | 0 | 3,231 |
| Grammar supplements | 3 | 0 | 0 | 0 |
| Chanting | 9 | 9 | 0 | 639 |
| **Total** | **298** | **6,399** | **3,278** | **28,816** |

The other 284 navigation entries are volume roots. Five whole works and the nine chanting books already count as documents. Commentary entries are recognized by a title pattern in [Branch.isLibraryDocument](../lib/reader/corpus.dart). Their labels alone do not establish which root text they explain.

All **9,677** document and commentary starts are distinct and point to existing lines. All 9,668 non-chant ranges returned text and none overlapped in the packed data. The remaining nine are guide roots. This is a baseline for testing the resolver, not a final page count.

**Do not discard the rest of the library.** 177 volumes have no such document entry. Across the packed texts, 759,062 lines fall outside those ranges, including 18,527 in volumes that also contain recognized documents. Preserve full-volume navigation, opening material and section anchors. Decide which long works warrant stable chapter pages after examining their structure.

## Exceptions the resolver must handle

1. **Raw IDs repeat.** The 38,069 source headings below level 10 carry 10,268 nonblank citation occurrences, 6,236 distinct values and 227 reused values. MN 10 appears on nested headings. Flutter applies [curated corrections](../lib/reader/library_headings.dart) and parent rules. Its 6,388 nonempty displayed references are unique after lowercasing, removing spaces and converting en dashes to hyphens. Keep the full source ID alongside the display form, especially for Vinaya. The 11 documents without a displayed citation are the nine guides and introductions at Th:4:1 and Vin-i:4:1.
2. **246 references denote spans.** These include 131 SN and 76 AN entries. SN 51.60 falls within SN 51.55–66, which has four lines at S-v paragraphs 1745 through 1748. A request for one member must disclose the group. There is no evidence here for a unique text or audio boundary for each member.
3. **Six navigation positions have two headings.** Vjb-pac:992:1, Vmv-ii:1183:1, Ja-ṭ-ii:1805:1, Ja-ṭ-ii:2201:1, Ja-ṭ-ii:2234:1 and Ja-ṭ-iii:96:1. Preserve both labels where meaningful. One passage can have several names.
4. **32 volume roots have no exact line at their stored start.** All affected entries are volume roots. For example, Mp-x points to paragraph 409 while the text begins at 410. Map a volume URL to its actual opening text. Never silently apply nearest-line lookup to a cited passage.
5. **Page references can be ambiguous.** All 67,557 page records point to existing lines. The legacy key annya_sadda_01 page 10 points to both Kacc:169:1 and Kacc:188:1. Retain both candidates pending disambiguation.
6. **Commentary links can branch.** All 497,931 line links have valid endpoints. For 100,616 source-line and destination-volume combinations there is more than one distinct destination line. Keep the ordered set. In the books table, 12 of 127 nonempty mula_ref fields, 7 of 137 attha_ref fields and 38 of 98 tika_ref fields contain multiple tokens. All tokens resolve after splitting on whitespace. Deduplicate the repeated Vin-ii and Sp-ii tokens. The current Corpus.related lookup checks whole strings, which can omit these works.
7. **Dictionary IDs need a separate namespace.** The bundled DPD table has 90,384 distinct word keys but 89,764 distinct numeric IDs and 460,190 distinct inflection keys in the inflection table. A surface word may resolve to multiple entries. A numeric ID alone cannot identify every stored row.

## Text, language and audio coverage

The current web release exports only English alongside Roman Pāḷi. The script selector lists 17 choices including Roman. These are rendering capabilities, not 17 independent editions or verified transliteration tests.

| Measure | Count |
| --- | ---: |
| Packed Pāḷi lines | 1,297,851 |
| Distinct book and paragraph pairs | 476,933 |
| Duplicate book, paragraph and line keys | 0 |
| Lines with nonempty English | 1,279,115 |
| Lines without English | 18,736 |
| Non-chant ranges with English in every slot | 9,580 |
| Non-chant ranges with partial English | 88 |

The partial ranges include 43 root documents and 45 commentary entries. The three grammar supplements have no English and account for 14,171 missing lines. For the other volumes, aligned array lengths and nonempty fields establish structural coverage only. They do not certify the language, quality, translator or accuracy of the alignment. Distinguish a translated title from a translated body.

The guides contain 648 headings, 774 display notes, 10,832 paired body rows and 59 English-only body rows. All 1,534 legacy redirects reference real rows. A guide URL must resolve redirects before scrolling or speaking. Exclude headings and notes from playback. Daily Chanting has two headings named Reverence at slots 4 and 100. Tuesday begins at 177. A bare heading name cannot serve as a unique key.

Preserve translation and audio attribution separately. The [import notes](../tools/reader_cloud/README.md) identify generated or adapted English passages and guide-specific credits. Store source, edition, translator if known, attribution, publication scope, generated status and review state where available. Use unknown for missing metadata. Do not infer a translator from a language code.

## Release stability and migration

The local pre-English and English manifests reference the same catalogue, page map and ordered source line packs. They share a source snapshot. They cannot demonstrate stability across a future editorial revision. Comparing the six guides from commit 89e612f with the current nine shows three additions and no changes to prior text, redirect targets or page lists. Seven Daily Chanting rows changed classification from body to display note. This changes playback even when words and paragraph numbers remain stable.

Proposed registry rules for the first published release:

- Assign each work, edition, translation and passage a durable key. Keep human citation aliases separate. Map each passage to one or more ordered source ranges per edition and release. Treat headings and page numbers as lookup aids.
- Freeze published keys. On import, compare the old and new coordinates, normalized text, neighboring passages and heading ancestry. Flag ambiguous matches for review. Repeated chants make a text hash alone unsafe.
- Preserve redirects for renames and merges. A split may resolve to an ordered span. Keep a record of removed keys and never reuse them. Export an exception list before publishing each release.
- Keep audio cache identity separate. Include spoken text, pronunciation and segmentation revisions, language, model and voice. Rebuild playlists when speech eligibility changes. Script display and user playback speed ordinarily do not change the recording.

## Reproducing this audit

Run from the Flutter repository with its dependencies and existing release packs. The first command also runs the existing reference coverage tests. The audit reads release data only.

```sh
flutter test --no-pub tools/reader_cloud/identity_audit_test.dart test/reader/library_audit_test.dart
python3 tools/reader_cloud/audit_identity.py
```

Optional comparison using the local reconstructed release databases, previous manifest and prior guide asset:

```sh
git show 89e612f:assets/chanting.json.gz > build/old-guides.gz
python3 tools/reader_cloud/audit_identity.py --sqlite-dir build/reader-data \
  --previous build/content-before-en --old-guides build/old-guides.gz
```

The SQLite source counts match the manifest export for sentences (1,283,680 plus 14,171 supplement lines), headings and cross-links. This comparison checks counts, not byte equality. The Python audit verifies hashes and sizes for the catalogue, line, translation, page and link packs it reads. The catalogue SHA-256 is 704c9f22895d042460b16b31ab5157e4479f3183196cf72d37896ec5b7e471c7.

Local outputs under build/ are identity-tree.json (Flutter projection), identity-documents.json (ranges and English coverage) and identity-audit.json (counts, per-volume coverage and exceptions). Regenerate these after changing any inputs.
