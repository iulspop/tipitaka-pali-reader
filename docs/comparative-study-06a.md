# 06A · How TPR connects a text to its companions

[Redesign plan](ui-redesign-plan.md) · [Library architecture](library-architecture-05a.md) · [Earlier split prototype](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=65-37849)

**Recommendation for 06B.** Suggest Interleaved for a translation of the same work. Suggest Split for a commentary or subcommentary. Let a reader follow a passage link and then read ahead independently. Offer interleaved commentary only where the boundaries of the matching passages have been checked.

## What a reader can do in MN 10

In the section on feelings, select the sentence about pleasant feeling. Its English translation shares its Pāḷi sentence address, `M-i 313:2`. The paragraph containing it also links to several discussions, including `Ps-i 1331`, where line 2 explains pleasant feeling. This is a useful example for testing English alongside English commentary. The paragraph lookup alone cannot establish which sentence points to which explanation.

Open the commentary as a primary text. Its paragraph 1331 links to three subcommentary paragraphs. Offer the Ṭīkā as one work. Keep the three passage choices inside that work. Opening a companion in a new tab should leave the original pair and reading positions intact.

## Translation coverage checked

The connected TPR database reported 1,283,680 Pāḷi sentences and 1,279,116 English sentences. These are separate totals. A count difference cannot identify individual gaps. English was the only installed translation there. A Thai lookup confirmed that the Thai database was absent. The app's [installer](../lib/services/language_installer.dart) lists 22 language options.

I checked every returned line in the following consecutive ranges with English enabled, including headings and closing lines. All 259 Pāḷi lines returned a nonempty English entry. This checks presence only. Translation quality and coverage elsewhere remain unverified.

| MN 10 section | Mūla | Aṭṭhakathā | Ṭīkā |
| --- | --- | --- | --- |
| Feelings | M-i 312–314 · 17 lines | Ps-i 1330–1347 · 91 lines | Ps-t-i 1182–1192 · 73 lines |
| Mind | M-i 315–317 · 16 lines | Ps-i 1348–1353 · 30 lines | Ps-t-i 1193–1196 · 32 lines |

These are internal ePitaka book and paragraph addresses. The reader sees MN 10 § 113 and § 114. Related sections differ considerably in length, even within one discourse. Matching scroll percentages would put the reader at an arbitrary point in the explanation.

## Passage links checked

These are outgoing targets returned by TPR's paragraph-level commentary lookup. A dash means that the lookup returned no target of that kind. It says nothing about whether an entire work exists.

| Source | Aṭṭhakathā targets | Ṭīkā targets |
| --- | --- | --- |
| MN 10 · M-i 312, heading | — | — |
| M-i 313 | Ps-i 1331, 1341, 1344, 1345 | Ps-t-i 1183, 1184, 1185, 1190, 1191 |
| M-i 314, closing line | — | Ps-t-i 1183, 1184 |
| M-i 315, heading | — | — |
| M-i 316 | Ps-i 1349, 1350, 1351 | Ps-t-i 1194, 1195 |
| M-i 317, closing line | — | — |
| Ps-i 1331 | — | Ps-t-i 1183, 1184, 1190 |
| Ps-i 1349 | — | Ps-t-i 1194 |
| DN 22 · D-ii 1378 | Sv-ii 1535, 1539, 1541, 1542 | Sv-pt-ii 1308, 1309, 1311, 1314 |
| AN 4.1 · A-iv 8 | Mp-iv 1001 | Mp-t-iv 1027 |
| A-iv 10 | Mp-iv 1002 | — |
| A-iv 13 | Mp-iv 1002 | Mp-t-iv 1028 |

- **Headings can be empty.** Inspect the section before deciding what companions to offer. M-i 312 alone hides both works.
- **Links can skip a layer.** M-i 314 has direct Ṭīkā links. Requiring every route to pass through the Aṭṭhakathā loses those links.
- **Multiple starting points can share a destination.** A-iv 10 and 13 lead to the same commentary paragraph. Preserve the passage the reader came from. Of A-iv 6–13, only 8, 10 and 13 returned any targets.
- **The same heading can belong to different works.** MN 10 and DN 22 both contain Vedanānupassanā. Use their respective book links to choose the correct commentary.

## What the current app preserves

1. [Sentence page composition](../lib/services/repositories/sentence_page_content_repo.dart) looks up each enabled translation by book, paragraph and line. Missing translations leave a gap without shifting subsequent matches. [Language visibility](../lib/services/provider/shown_languages_provider.dart) depends on installed packs and user preferences.
2. [Sentence links](../lib/services/repositories/xray_repo.dart) retain source and destination sentence addresses. This helper extracts bold terms, skips targets without a term and combines repeats within a book. For comparison, query the underlying links before term filtering and retain distinct destinations.
3. [Forward and reverse page navigation](../lib/services/repositories/sentence_paragraph_mapping_repo.dart) resolves links to pages, limits the query to 200 rows and combines destinations on the same page. The [reader controller](../lib/ui/screens/reader/controller/reader_view_controller.dart) falls back to legacy page mappings when sentence data is absent. Preserve exact source and destination addresses for comparison, with a page as a fallback.

## Tests for the companion picker

| Situation | Expected behavior |
| --- | --- |
| English MN 10 and English commentary | Resolve the linked Pāḷi addresses first, then fetch English independently on each side. |
| Several explanations | Show one companion per work. At the selected passage, give short excerpts to distinguish the destinations. |
| Section match only | Open Split at the verified heading. Allow independent scrolling and a deliberate return to the linked passage. |
| Translation missing at one line | Keep the place, explain the gap and offer the Pāḷi original. Distinguish a missing language download from a gap in an installed pack. |
| No verified target | Keep the current reading position. Offer a known work separately if available. Avoid guessing from a title or a nearby paragraph. |

## Scope and reproduction

The checkout omits the [database files](../assets/database/read.md). I used the connected TPR status, chapter, passage and commentary tools together with the Dart source. To repeat, use the book IDs and ranges above with the passage tool in English, and request commentary for each listed source paragraph. The connected SQL tool returned an unknown-tool error. The counts describe the returned samples. A complete audit of raw sentence links, coverage across language packs and on-device scrolling remains open.
