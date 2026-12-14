# 05A · Library architecture

[Compare the three models in Figma](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=123-2348) · [View the boards](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=123-2346) · [Roadmap](ui-redesign-plan.md)

**Recommendation for 05B — try C with a separate commentary index.** A reader who learned where MN 10 lives should be able to use that knowledge to find its commentary. A reader who knows the commentary by name should be able to open it directly. Both routes should reach the same text.

In the comparison, use **Start**, **MN 10** and **Commentary** to change all three columns together. The trees are abbreviated snapshots with edited display names. The MN 10 chevron in C also switches between the last two snapshots. Rankings are design judgments pending reader testing.

| Rank | Approach | Best case | Cost |
| --- | --- | --- | --- |
| 1 | C · Collection first | Find the discourse once, then see related works in place. | Can hide independent works or imply complete coverage. Keep a separate index and show only verified links. |
| 2 | A · Piṭaka first | Locate a basket and compare its layers. | Changing layers means tracing the same collection twice. |
| 3 | B · Text layer first | Go straight to a known commentary or subcommentary. | Readers must understand the layer terms before seeing familiar collections. Use this strength in the index. |

## What TPR does today

The [library screen](../lib/ui/screens/home/book_list_page.dart) and [preferences](../lib/services/prefs.dart) support four remembered views. Cards and Tree use layer tabs. Baskets starts from a piṭaka and offers layers underneath. Layers puts Mūla, Aṭṭhakathā, Ṭīkā and Añña at the top. The database field `books.basket` identifies a layer. Category codes supply the grouping into piṭakas. Preserve the curated sort order and a route to uncategorized works.

The connected TPR catalogue returned 286 entries across Mūla (65), Aṭṭhakathā (64), Ṭīkā (88) and Añña (69). These count catalogue entries. Several can share an installed volume. The [local database files](../assets/database/read.md) were absent, so the examples below combine source inspection with connected catalogue, chapter, commentary and deep link lookups. Installed app behavior remains untested.

## Cases the design must handle

### Same heading, different discourses

Follow Sutta Piṭaka → Majjhima Nikāya → Mūlapaṇṇāsa → Mūlapariyāyavagga → **MN 10**. Keep MN 9 visible beside it. In Dīgha Nikāya → Mahāvagga, **DN 22** has the same source title. Both also contain Vedanānupassanā.

| Public reference | Source heading | TPR heading location | Feelings section |
| --- | --- | --- | --- |
| MN 10 | 10. Mahāsatipaṭṭhānasuttaṃ | [M-i 280:1](https://tpr.pali.tools/open?book_id=mula_ma_01&page_number=70&name=m%C5%ABlapa%E1%B9%87%E1%B9%87%C4%81sap%C4%81%E1%B8%B7i&note=&selected_text=MTAuIE1haMSBc2F0aXBh4bmt4bmtaMSBbmFzdXR0YeG5gw%3D%3D) · p. 70 | [M-i 313:1](https://tpr.pali.tools/open?book_id=mula_ma_01&page_number=75&name=m%C5%ABlapa%E1%B9%87%E1%B9%87%C4%81sap%C4%81%E1%B8%B7i&note=&selected_text=MTEzLuKAmOKAmCBLYXRoYcOxY2EgcGFuYSwgYmhpa2toYXZlLCBiaGlra2h1IHZlZGFuxIFzdQ%3D%3D) · p. 75, opening prose |
| DN 22 | 9. Mahāsatipaṭṭhānasuttaṃ | [D-ii 1341:1](https://tpr.pali.tools/open?book_id=mula_di_02&page_number=231&name=mah%C4%81vaggap%C4%81%E1%B8%B7i&note=&selected_text=OS4gTWFoxIFzYXRpcGHhua3hua1oxIFuYXN1dHRh4bmD) · p. 231 | [D-ii 1377:1](https://tpr.pali.tools/open?book_id=mula_di_02&page_number=236&name=mah%C4%81vaggap%C4%81%E1%B8%B7i&note=&selected_text=VmVkYW7EgW51cGFzc2FuxIE%3D) · p. 236, heading |

Keep the public reference visible. Preserve source spellings alongside familiar aliases such as Satipaṭṭhānasutta for MN 10. The 9 in the second heading is local to the volume. Neither it nor the internal paragraph identifiers in the links can supply the public citation. In [shortcut lookup](../lib/services/repositories/sutta_repository.dart), test an exact normalized match for MN 10 ahead of prefix matches such as MN 100.

### A heading can have no links while its passage has several

In M-i the heading at 312 returned no commentary. Paragraph 313 led to several Ps-i passages including [Ps-i 1331:1](https://tpr.pali.tools/open?book_id=attha_ma_01_01&page_number=279&name=m%C5%ABlapa%E1%B9%87%E1%B9%87%C4%81saa%E1%B9%AD%E1%B9%ADhakath%C4%81+%28pa%29&note=&selected_text=MTEzLiBFdmHhuYMgYmhhZ2F2xIEgY3VkZGFzYXZpZGhlbmEga8SBecSBbnVwYXNzYW7EgXNhdGlwYeG5reG5rWjEgW5h4bmDIGthdGhldHbEgQ%3D%3D). Paragraph 314 led to Ps-ṭ locations including [Ps-t-i 1183:1](https://tpr.pali.tools/open?book_id=tika_ma_01&page_number=367&name=m%C5%ABlapa%E1%B9%87%E1%B9%87%C4%81sa%E1%B9%AD%C4%ABk%C4%81+%28pa%29&note=&selected_text=MTEzLiBTdWtoYeG5gyB2ZWRhbmFudGkgZXR0aGEgc3VraGF5YXTEq3RpIHN1a2jEgQ%3D%3D). Check the passage range before reporting availability. Show several targets when needed and distinguish a general work link from an exact passage match. Inspect [passage relationships](../lib/services/repositories/xray_repo.dart) when implementing this.

Allow a commentary to open as a primary document, with a linked Ṭīkā where available. Opening a companion in a new tab leaves the source tab intact. Keep an independent catalogue path for works like Visuddhimagga, classified under Aṭṭhakathā, even where no discourse pairing exists.

### Two works can share a physical volume

[Mp-iii 327:1](https://tpr.pali.tools/open?book_id=attha_an_02&page_number=69&name=duk%C4%81dinip%C4%81taa%E1%B9%AD%E1%B9%ADhakath%C4%81&note=&selected_text=MS4gQsSBbGF2YWdnbw%3D%3D) in the Tikanipāta commentary opens on page 69. [Mp-iv 1000:1](https://tpr.pali.tools/open?book_id=attha_an_02&page_number=250&name=duk%C4%81dinip%C4%81taa%E1%B9%AD%E1%B9%ADhakath%C4%81&note=&selected_text=MS4gQW51YnVkZGhhc3V0dGF2YeG5h%2BG5h2FuxIE%3D) in the Catukkanipāta commentary opens on page 250. Both use `attha_an_02`. Give each part its own label and destination. Preserve book and page for existing bookmarks. The [volume parts repository](../lib/services/repositories/volume_parts.dart) already derives part ranges. Fall back to the original volume when ranges are missing.

The library can focus the first tab matching a book ID for a page jump. Test two tabs showing different parts of this volume before reusing a tab. Preserve the intended part and passage.

### Other structures and reading options

- Dhammasaṅgaṇī → Mātikā → Tikamātikā is a valid destination. Follow each work’s own headings. Keep Añña accessible independently.
- The [contents tree](../lib/ui/screens/home/widgets/book_toc_tree.dart) highlights by page and [sentence contents](../lib/services/repositories/sentence_toc_repo.dart) compress heading levels. Use a finer anchor when two headings share a page. Retain legacy contents when sentence data is absent.
- Offer [available translations](../lib/services/provider/shown_languages_provider.dart) with the chosen work. Keep [script, variants and edition page markers](../lib/ui/screens/settings/script_setting_view.dart) as reading or reference options. A genuinely distinct edition needs its own source identity.

## 05B · What to test next

[Try C in the reader](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=124-2807). The first slice covers MN 10. Its chevron controls the related works even when the title is selected. The title returns to the root text. Aṭṭhakathā and Ṭīkā are direct destinations. Section navigation stays in the reader. Close the library, change sections and reopen it to check the branch state.

The two example sections use excerpts from M-i 313 and 316, Ps-i 1331 and 1349, and Ps-t-i 1183 and 1194. Spacing and quotation marks were normalized. These are prepared section matches. The prototype makes no assumption of sentence alignment. Other branches and browser controls are illustrative.

1. Find MN 10 without typing. Close the panel, reopen it and locate MN 9. Can the reader name the collection and chapter?
2. Jump to DN 22 from the address bar. Use **Reveal in library** to explain where it lives. Keep a manually browsed branch stable until the reader asks to reveal the active passage.
3. Reach the same commentary from MN 10 and from its own index. Test what happens when a heading has no direct link.
4. Open both Aṅguttara examples in separate tabs. Switch back and verify that the correct part, heading and reading position return.

If readers repeatedly retrace branches to find independent commentaries, compare a more prominent layer index against A before committing to C.
