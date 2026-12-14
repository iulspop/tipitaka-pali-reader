# Tipiṭaka Pāḷi Reader redesign plan

[Open the Figma design index](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=82-177220) to jump to the current reader and dictionary screens or browse the grouped studies.

**Flutter implementation · Device validation next.** The [reader](../lib/reader/workspace.dart) is the default home when the sentence databases are available. See the [build, test and review guide](design-system/flutter-handoff.md#running-the-reader).

**[09 · Design system](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-124207).** The separate page has 25 linked boards covering foundations, components, accessibility and responsive layouts. [Browse the catalog](design-system/catalog.md) or [read the Flutter handoff](design-system/flutter-handoff.md).

## Quick review · Remaining design decisions

**Accepted defaults for 06D–08.** These decisions guide the design system. The first Flutter implementation is ready for usability testing. The selected mobile reader keeps the [inset translation](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=140-120268). The 05G walkthrough stays deferred.

**06D–F · Reading together.** Selecting a passage moves the companion to its linked explanation. Scrolling either pane leaves the other in place. If you read ahead, tap the original passage to bring its companion back. When several explanations match, choose by excerpt. If only a section matches, open Split at that heading. Show a download option for a missing language pack and offer the Pāḷi original for a translation gap. Each tab remembers both positions, languages, layout and divider. Opening a companion in a new tab leaves the pair intact.

**07A · Finding your place again.** Back and Forward retrace deliberate jumps within each tab. Back dismisses an open lookup first. Returning to search restores the query, filters and selected match. History searches across tabs. Bookmark the current passage or a selection, with an optional name and a short excerpt. Clearing history preserves bookmarks. Reopening a closed tab or restarting restores the reading position.

**07B · Personal reading.** Tap a word for its definition. Select a phrase to highlight it, add a private note or copy a citation. Notes open as footnotes. Keep bookmarks, highlights and notes together in a searchable Saved list with optional collections. Sharing includes the selected text and source. Personal notes stay private unless explicitly included.

**08 · Supporting experiences.** Open directly into reading, with a brief first-use hint. Keep typography in Aa and playback in the mini player. Put script, language packs, downloads and chanting preferences in Settings. Flag unavailable content where it matters and offer a retry without losing the passage.

**Design system.** Start with the reader, Margin library and dictionary. Check contrast, Pāḷi diacritics and larger type before extracting shared styles and components for Figma and Flutter.

## 04 · Early review with Bhante Subhuti

**Review sent to Bhante Subhuti, awaiting feedback.** Can Bhante understand an unfamiliar word, investigate its form and resume reading without losing the line?

| Device | Guided start | Free exploration |
| --- | --- | --- |
| Phone | [Word lookup walkthrough](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=114-691) | [Read MN 10](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=111-309031) |
| Desktop | [Word study introduction](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=114-2192) | [Read MN 10](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=89-208024) |

[Open the review board in Figma](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=114-689). The review links existing study frames to keep the file smaller. Keep the original frames when organizing the file. The review navigation variable enables return links when entering shared studies.

### Suggested review

Start with the mobile guide. Look up *vedanānupassī*, inspect Forms and use MN 10 to return. Let Bhante find the next word without prompting. In free exploration, try a second word, the library icon, the address title, the tab count and More → Reading layout. Aa opens the floating palette. The speaker opens the mini player. Drag in the space below the passage to try progressive immersion. On desktop, hover over *vedanāsu* or *vedanānupassī*, then click to keep the definition in the margin.

Ask where he hesitated, what interrupted reading and which capability he would miss first in daily study. Record feedback before expanding the settings inventory.

**Scope.** This is a Figma sample. The mobile passage has 37 linked occurrences. Desktop lookup focuses on the two example words. Search uses prepared queries, scrolling uses staged positions and playback is silent. Some secondary paths show earlier layouts and settings can reset when crossing between studies. Keep the shared review path stable while feedback is pending.

### Review sequence

| Order | Study | What to test |
| --- | --- | --- |
| 02A | Quick dictionary lookup | Tap *vedanāsu* in the opening question of MN 10. Keep that occurrence visible alongside its dictionary entry. Tap *vedanānupassī* to replace the lookup in place. Dismiss and continue on the same line. |
| 02B | Deeper word study | Expand one verified entry to inspect the headword, grammar, compound analysis where available and source. Return to the short definition or directly to the text. Check ambiguous and missing results. |
| 03A | Reading experience and typography | Review the same passage at a comfortable reading size. Check diacritics, wrapping, line spacing, word emphasis and how much context remains visible with the dictionary open. Compare single text and parallel reading. |
| Review | One connected prototype | Start in the existing reader, look up two words, inspect one in depth, dismiss and resume. Use a named Figma starting point and verify the route before sharing. |
| 05–08 | [Product exploration](#roadmap) | Use the selected studies and accepted defaults. Carry outstanding tests into implementation. |
| 09A | Design foundations | Paper theme, contrast, type and spacing specimens are ready. Device and script testing remain open. |
| 09B | Reading components | [Component masters](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-121503) and [narrow specimens](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-121717) cover the reading pair, Margin row and dictionary footnote. |
| 09C | Navigation | Tabs, address, groups and headers across screen sizes |
| 09D | Shared components | Icons, actions, inputs, menus, dialogs and feedback |
| 09E | Finding and saving | Search, concordance, history, saved items and sharing |
| 09F | Reading tools | Dictionary, selection, layouts, appearance, playback and settings |
| 09G | Accessibility | Paper, Parchment, Night, High contrast, script specimens, scale, motion and focus |
| 09H | Responsive layouts | Phone, tablet and desktop specimens with [Flutter specifications](design-system/flutter-handoff.md) |

### 03A.4 · Immersive reading

[Compare the phones after scrolling](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=111-360640). The mini player from 03A.3d is approved. Decision — C, progressive immersion. Scrolling retains a compact title. A margin tap enters full focus.

| Study | After scrolling | Return to controls |
| --- | --- | --- |
| [A · Automatic](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=111-362158) | Controls disappear | Reverse scroll |
| [B · Deliberate](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=111-362255) | Controls stay until a margin tap | Tap the margin again |
| [C · Progressive](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=111-362352) | A compact document title remains. Tap the margin for full focus. | Tap the compact title or the margin in full focus |

Reset, scroll down, look up *dukkhaṃ* and dismiss it. Try Listen and Focus. Check how easily you can recover the controls and keep your place. The board uses staged scroll positions, one dictionary entry and a silent three-word playback sample. Use the separate mini player flow for voice and speed.

### 03A.3d · Reading to listening

[Start in the reader](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=111-309031) or [see the walkthrough](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=111-349726). C, the mini player, was selected. Tap the speaker beside Aa. The address bar expands upward and keeps the passage in place. To start elsewhere, first tap a word for its short definition, then tap the speaker.

The silent prototype advances through 37 words. Tap a word in the active paragraph to pause there. Tap the waveform to jump between the four passage blocks. Speed opens the voice and pace panel. Done leaves playback paused. Stop or completion restores the regular reader. Voice choice is visual only. Verify whether starting from a selected word and pausing after a speed change feel natural.

### 03A.3c · Voice controls

[Compare three players](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=109-275295) or [open voice and speed](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=109-273954). The selected reading cue combines the margin rule from 01 with a gold underline under the spoken word from 02. It supersedes the earlier gold leaf candidate.

Compare A inside the address bar, B with a floating playback button and C with a miniature player. All three stay synchronized. Tap a word in the ochre paragraph to pause there. Tap the speed to choose a pace and sample Pāḷi voice. The excerpt is silent. Voice selection changes the selected option only. Test whether Stop is easy to find and whether the player interferes with the document address.

### 03A.3b · Ambient refinement

[Play the gold leaf study](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=107-248332) or [compare the three visual cues](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=107-248168). The margin rule keeps a whole paragraph prominent. The underline competes with word selection. The preferred candidate pairs a small gold Bodhi leaf in the margin with one ochre line. Awaiting review.

The silent simulation advances by line. The ring around Pause tracks progress through this excerpt. Tap *vedanānupassī* to pause and show a definition at the foot of the page. Play resumes at the same line. Stop appears while paused. Check whether the leaf is visible enough and whether readers can find Stop.

### 03A.3 · Read Aloud

[Compare the three mobile studies in Figma](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=101-241053). Can someone listen, look up a word and resume at the same passage?

- [A · Integrated](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=101-241714) temporarily replaces the address with playback controls.
- [B · Floating](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=101-243603) adds a player above the address.
- [C · Ambient](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=101-241254) keeps the address and pause button visible. Tap the waveform to reveal the full player.

Tap the speaker beside Aa. The silent simulation highlights four segments of MN 10 in sequence. During playback, tap *vedanāsu*, *vedanānupassī*, or the first occurrence of *sukhaṃ*, *dukkhaṃ* or *adukkhamasukhaṃ*. The definition pauses playback. Closing the strip leaves it paused. Play dismisses the strip and restarts the current segment. Stop returns to the initial reader.

Check whether pausing helps, whether Stop is discoverable, and whether the definition crowds the passage. These behaviors are proposals. Voice settings and multilingual playback remain open for feedback. Next, explore immersive reading and prepare the connected review for Bhante Subhuti.

### Reference · Existing TPR reader controls

This comparison covers the Flutter source and the 03A.2 Figma controls. Use these ideas only when a reading or study need justifies them. No feature is required for parity. Keep the floating Aa palette focused on the appearance of text.

| Current TPR behavior | Design coverage and proposed home |
| --- | --- |
| Read Aloud has Play, Stop and a separate voice options button. It floats on phones and tablets and sits in the desktop toolbar. | Missing. Try a speaker button beside Aa, expanding into a compact player. Keep Stop accessible during lookup. |
| X-ray lists words and phrases explained by commentaries under a Pāḷi sentence. It defaults on and requires visible Pāḷi. | Missing. Call it **Commentary links**. Try discreet footnote markers that open linked excerpts and offer the full source. Keep ordinary word taps for dictionary lookup. |
| Reader text size, phone pinch resizing, separate interface and dictionary sizes | Reader size is prototyped. Preserve pinch. Keep the other scales in Settings. |
| Fonts, 17 scripts, page themes and paper choices, Pāḷi bold and separate Pāḷi and translation colours | Aa covers sample faces, two scripts and two themes. Expand More and the theme picker. Keep spacing and margins from the prototype. |
| Pāḷi visibility, installed translation switches, side-by-side display with the first shown translation | Reading layout partially covers this. Resolve multiple visible translations and translation-only listening. Keep downloads in Settings. |
| Alternate Pāḷi and PTS, Thai and VRI page references | Add text and edition options in More. Keep edition references distinct from commentary links. |
| Vertical or sideways reading, hidden scrollbars and hidden speech controls | Retain in reading preferences. Hiding speech controls currently stops playback. Test scrolling and paging during immersion. |
| Page or paragraph jump, contents, bookmarks and links between Mūla, Aṭṭhakathā and Ṭīkā | Review the address, contents, bookmark and companion flows separately. Verify jumps to a particular passage. |

#### Listening capabilities and possible tests

1. Start at the last tapped sentence if still visible, otherwise at the top visible block. Follow the sentence highlight across page turns.
2. Choose Pāḷi, shown translations or both. Pāḷi remains available when hidden. Keep at least one available language selected. Play each sentence in the chosen languages before advancing.
3. Adjust Pāḷi and translation speeds independently from 0.5× to 2×. Changes restart at the current sentence. Keep voice selection independent of display script. Pāḷi defaults to a Hindi voice on Windows and Kannada elsewhere, with Sinhala available when installed.
4. Test absent voices, an unavailable book, hiding controls, switching tabs and closing the playing book. TPR supports Android, iOS, macOS and Windows and requires sentence data. Keep the system speech settings shortcut where supported.
5. Check that tapping a word for its definition leaves the current spoken sentence identifiable. Decide how playback and manual scrolling should interact. Pause and resume would be new controls.

#### Commentary links · Revisit after feedback

Test a word with both Aṭṭhakathā and Ṭīkā links, a passage without links and a missing source book. Preserve access to the excerpt and available translations. Opening a source should preserve the original passage. Continuous commentary belongs in Reading layout.

Sources — [speech controls](../lib/ui/screens/reader/widgets/tts_controls.dart), [reader position](../lib/ui/screens/reader/controller/reader_view_controller.dart), [speech service](../lib/services/tts/tts_service.dart), [commentary links](../lib/ui/screens/reader/widgets/xray_links_view.dart), [reader toolbar](../lib/ui/screens/reader/widgets/reader_tool_bar.dart), [view settings](../lib/ui/screens/settings/view_settings_view.dart), [script settings](../lib/ui/screens/settings/script_setting_view.dart) and [script list](../lib/utils/pali_script_converter.dart).

### 03A.2 · Direct adjustment

[Compare the controls in Figma](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=101-224966). C was selected in 03A.1. On mobile, A temporarily replaces the toolbar and B floats above it. The dock leaves 129 more pixels for the passage while adjusting size. Desktop keeps the controls beside the passage.

Open Aa. Tap or drag between size and spacing presets, switch themes, then try More. Roman supports Gentium Plus and Literata. Devanagari uses Noto Sans Devanagari for the sample passage. Test both margin widths. Done keeps the settings in the current flow. More includes a reset. Decision — retain B, the [floating mobile palette](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=101-229761), and the desktop palette.

### 03A.1 · Reading controls

Use Aa in the address bar on phone or in the desktop toolbar. Increase the size, loosen the lines, choose Night, then select Done and reopen Aa. Check how much of the original passage remains in sight.

| Model | Phone | Desktop |
| --- | --- | --- |
| A · Floating palette | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=94-210249) | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=96-222143) |
| B · Reading sheet with expandable Page appearance | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=94-211796) | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=94-214036) |
| C · Direct adjustment with a stepped slider | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=95-216924) | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=95-219035) |

The Figma studies simulate three sizes, two line heights and two themes. Settings persist within each prototype path. Typeface, margins, Pāḷi script and parallel reading remain open for later studies.

### 03A · Reading editions

[Compare the three editions](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=89-209937) or [inspect all 18 frames](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=89-207391). Sizes give type and line height in pixels.

| Edition | Typeface | Phone | Desktop | Reading cue |
| --- | --- | --- | --- | --- |
| A · Monastery | Gentium Plus | 23 / 34 | 28 / 43 | Centred opening question and Bodhi leaf |
| B · Scholar | Source Serif 4 | 18 / 27 | 21 / 33 | Marginal numerals for the three examples, added for this study |
| C · Living Text | Literata | 20 / 32 | 23 / 39 | Ochre marks quoted thoughts |

Read MN 10, select *vedanāsu*, switch to *vedanānupassī* and dismiss the lookup. Check how easily you find the next word. These studies link only those two words. Opening a full entry joins the existing 02B.3 flow, which returns to its original reader. After choosing a direction, test larger sizes and parallel reading before connecting the review prototype.

### 02B.3 · Footnotes in the reader

[Phone](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=76-120435) · [Desktop](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=76-115825) · [Figma board](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=82-166852)

Start with *vedanānupassī* selected. Tap the phone definition strip or choose **View entry** in the desktop margin. The headword, meaning, grammar and selectable parts stay in place. Scroll the note below the leaf. **Passage** returns to the contextual explanation. **MN 10** returns to the selected occurrence in the reader.

| Sample | What to try |
| --- | --- |
| *vedanānupassī* | Select *anupassī* and explore related words. Open the commentary excerpt under Passage or compare eight grammatical analyses under Forms. |
| *vedanāsu* | Check [all eight cases](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=82-167413). The locative row is highlighted. Compare the two noun senses with the adjective under Senses. |
| *viharati* | Inspect the three parts, then compare *vihāra* and *vihārī* under Family. |
| *adukkhamasukhaṃ* | Open [the compound](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=82-168128). Select *adukkha*, then *a* or *dukkha*. Use the source name to compare DPD and Pali English Abhidhāna. Check that each occurrence returns to its own place. |

Open *kathañca* directly on [phone](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=82-177275) or [desktop](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=82-177500). Tap *kathaṃ* or *ca* to change the note below the gold leaf.

**Scope.** All 37 word positions in the MN 10 excerpt open Footnotes on both platforms. The MN 10 link returns to the selected occurrence. Entries are fixed prototype examples. The footer now switches notes. Change words in the reader. TPR lookups supplied DPD forms and meanings, the SNa excerpt cited by DPD, and the PEA gloss. Related words are curated examples. Contextual readings are editorial choices. The declension table gives one verified form per cell and notes some alternatives. Source comparison is demonstrated for the long compound only.

**Review before 03A.** Check whether the four footer choices feel light enough, whether the scrollable note leaves enough room for long content, and whether the route back feels clear. Test larger text sizes during the typography pass.

### 02B.2 · Selected direction — E · Footnotes

[Compare both designs](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-148482). Keep A’s typography. The repeated rows in B took up too much of the entry. Retain progressive disclosure and the ability to inspect individual parts from C. Both versions show the meaning and grammatical reading immediately.

| Study | Phone | Desktop | Interaction |
| --- | --- | --- | --- |
| D · Inline notes (archived) | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-148488) | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-151420) | Tapping a part inserts its note just below the compound. The surrounding explanation remains available. |
| **E · Footnotes (selected)** | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-149974) | [Open](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-153383) | Tapping a part changes the text below the leaf. The compound stays in position. |

Keep the centered headword, meaning, grammar and tappable word parts in place. Selecting *anupassī* or *vedanā* changes the note below the gold Bodhi leaf. Selecting the same part again restores the passage note.

**Test carried into 02B.3.** Open Footnotes from the phone definition strip and desktop margin. Try a long entry with several senses, switch between parts and grammatical readings, then return to the original word in MN 10. Check whether the active note and its source stay clear at larger text sizes.

### 02B · Earlier comparison of detailed entries

[View the Figma study](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-137141). Six named flows start with *vedanānupassī* in MN 10. The word row switches between this compound, the inflected noun *vedanāsu* and the verb *viharati*. MN 10 returns to the selected occurrence. The prototype uses these three prepared examples.

| Direction | Phone | Desktop | Review question |
| --- | --- | --- | --- |
| A · Classical lexicon | [Read](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-137147) | [Read](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-141357) | Can an experienced reader scan the continuous entry quickly? |
| B · Progressive disclosure | [Expand](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-138375) | [Expand](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-142996) | Which sections should start open? |
| C · Interactive anatomy | [Explore](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-140374) | [Explore](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=79-145604) | Does selecting *anupassī* make the relation to *vedanā* clearer? |

**Review task.** Find the meaning of *vedanānupassī*, explain its two members, and check which of the possible readings fits *bhikkhu*. Switch to *vedanāsu*, locate its plural ending, then return to the passage. Compare the number of taps and whether any essential information is buried.

**Data and interpretation.** TPR’s DPD lookups supply the forms, senses, construction and root information. The eight possible adjective readings are grouped by case and number. The noun table gives a verified subset. The contextual analyses and glosses are hand-curated for MN 10. Automatic selection of the correct parse is unproven. These samples do not cover all dictionaries or entry fields.

**Implementation audit.** [Auto lookup](../lib/ui/screens/dictionary/controller/dictionary_controller.dart) tries TPR before the DPD splitter on an empty result. [The content view](../lib/ui/screens/dictionary/widget/dict_content_view.dart) supports dictionary-specific entry links and separate inflection, root-family, compound-family and frequency views. [Declensions](../lib/ui/dialogs/show_declension_dialog.dart) depend on available inflection records. Future entries should expose tools only when backed by data and preserve source and language preferences.

**After the comparison.** E carries forward A’s typography. Integrate Footnotes with the 02A.1 reader and review source switching, unavailable data and alternate meanings before the typography pass.

### 02A.1 · Selected lookup behavior

[Phone prototype](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=76-119927) · [Desktop prototype](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=76-115079) · [Preview the two simultaneous states](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=76-126626)

- **Phone** — Tap a word for the definition strip above the address. Tap another word to update it or tap the strip for the entry.
- **Desktop** — Hover for a temporary gloss beside the word. Click to keep the entry in the right margin. A gold underline marks the preview and a pale fill marks the selection. Hovering elsewhere leaves the margin alone. Clicking another word updates it. Click the selected word again or close the panel to dismiss.
- **Review task** — Click *vedanāsu*, hover over *vedanānupassī*, then move away. The margin should still show *vedanāsu*. Click *vedanānupassī* to inspect the compound. Try the same sequence by tapping on the phone.

Check hover timing while moving across a sentence, placement near viewport edges and keyboard access in a functional prototype.

### 02A · Earlier quick lookup comparison

[Open the Figma board](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=74-97052). Each named flow starts at the same excerpt from MN 10. All 37 occurrences are selectable.

| Flow | What to watch |
| --- | --- |
| [A · Beside the word](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=74-98971) | The gloss is close to the selected word. Does it hide the next word you want? |
| [B · Bottom sheet](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=74-102567) | The sheet stays open while the selection changes. Is the grammar useful at this height? |
| [C · Definition strip](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=74-106496) | The address and controls stay visible. How often do you need to expand beyond one line? |
| [D · Desktop margin](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=74-109981) | The right margin holds the analysis while the lines stay fixed. Check narrower windows later. |

**Review exercise.** Tap *vedanāsu*, then *vedanānupassī*. Open the entry, check the compound, go back and tap *viharati*. Compare the two occurrences of *sukhaṃ*. Try *vedayāmī*, inspect the proposed short-i form, then dismiss and resume. In a second pass, look up twenty visible words. Record extra dismissals, obscured words and any loss of place. This exercise has not yet been run with readers.

**Source audit.** The [reader](../lib/ui/screens/reader/widgets/pali_page_widget.dart) tracks the selected occurrence. [DictionaryPopup](../lib/ui/screens/reader/reader.dart) uses a navigation pane, side sheet or modal bottom sheet that starts at 60% height. [The controller](../lib/ui/screens/dictionary/controller/dictionary_controller.dart) supports Auto, TPR and DPD and guards against stale results. [The dictionary service](../lib/services/database/dictionary_service.dart) exposes grammar, splits and inflections. [Entry actions](../lib/ui/screens/dictionary/widget/dict_content_view.dart) cover declensions, root and compound families, and frequency. Keep word taps for lookup. Test text selection and a separate gesture for controls on device.

**Data and limits.** TPR dictionary lookups supplied DPD entries for 17 distinct forms plus one suggested spelling. The exact form *vedayāmī* returned no match in the enabled dictionaries. The prototype offers *vedayāmi* explicitly and leaves the source untouched. Short meanings and contextual readings were curated for this passage, including the noun sense of *vedanāsu* and the quotation marker *ti*. They are not automatic sense selection. The Figma flows use prepared examples, with abbreviated entries and fixed line breaks. Reader navigation is shown for context. The earlier reader prototype is unchanged.

**Review prompts for Bhante.** What did you want to see first? What took an extra step? Where did you resume reading?

## Approved baseline — 01D.5, one text per tab

 [Open the reader](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=65-32665) · [View the board](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=65-32134)

**The primary document stays in its tab.** [Try the simplified split](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=65-37849). Tap the italic companion title and choose **Open in new tab**. The new tab opens at the selected passage in the same group. The original tab keeps its companion, selected passage and divider position. Use the tab count and select MN 10 to return. Expanding a pane is temporary and keeps both texts in the current tab.

A commentary opened as a primary work could offer its matching Ṭīkā when a link exists. That deeper relationship remains to be tested. The prototype simulates four tabs and selected passages. It does not track arbitrary scroll offsets or persist the new tab across all the earlier flows.

Each tab holds a document and its reading position. Use tabs for separate documents. A second pane can only show a translation or commentary belonging to the current text. The upper heading opens the document contents and marks the current section. The bottom reference opens nearby texts, the title opens search and the books button opens the library.

1. Start with **Pāḷi only**. Tap the heading and choose **Pleasant feeling**.
2. Tap **•••** to open [More](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=69-50084). The first row shows the current layout. Choose **Reading layout**, then **Pāḷi + English translation**. Choose Interleaved or Split and tap **Return to reading**.
3. Switch to **Pāḷi + Pāḷi commentary** or **English + English commentary** at the same passage. The prototype initially suggests Interleaved for a translation and Split for commentary. Changing companions directly keeps the selected layout. Pāḷi only hides the layout controls and removes the companion. Expanding a split pane temporarily keeps its companion available by swipe.
4. Check that switching sections from Contents keeps the chosen arrangement. Open the tab switcher for an unrelated text.

The sample covers eight passages in two sections of MN 10. The [English interleaved](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=69-56482) and [English split](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=69-57130) views pair Daily Buddha Vacana with the English text returned by TPR for the same Ps-i references listed below. The Pāḷi commentary is excerpted from the Papañcasūdanī in TPR. [Compare the neutral feeling passage in Figma](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=65-37491) with [Mūlapaṇṇāsa-aṭṭhakathā, p. 282](https://tpr.pali.tools/open?book_id=attha_ma_01_01&page_number=282). The source appears in Reading settings. In interleaved reading, use italics and spacing without repeating labels.

| MN 10 sample | TPR commentary excerpts in reading order |
| --- | --- |
| Feelings, §113 | Ps-i 1331:1, 1331:2–3, 1338:8–9, 1339:1–2 |
| Mind, §114 | Ps-i 1349:1, 1349:2–5, 1349:6–8, 1349:9–12 |

The prototype omits paragraph numbers and normalizes punctuation spacing. The excerpt pairings were selected manually.  Production interleaving requires aligned passages. For commentary available only at section level, offer Split. The earlier library, tab and search examples remain separate beyond their entry screens.

**Earlier 01D.5 — parallel reading with browser controls.** [Try the integrated reader](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=65-21365) · [See the board](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=65-21358)

Reading layout is an occasional preference. Choose **••• → Interleaved** or **••• → Split**. Full screen remains available by expanding a pane. The earlier comparison bar is retired. Keep the chosen layout while moving between passages in MN 10. The integrated version uses 16 px between pairs so all four opening pairs fit above the address.

Tap **MN 10** for nearby texts or the title for search. Back, Forward, Library, Tabs and More retain their positions. Tap the first Pāḷi lines to collapse the controls and tap the compact footer to restore them. Tap a later pair to select it. Try switching layout after selecting a pair.

Figma links into existing library, search and tab studies. Deeper routes can return to their original reader screens. Remembering layout across documents and sessions remains untested.

**Earlier 01D.5 layout comparison.** [Try the unified prototype](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-16341) · [See the complete flow](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-16334)

Interleaved uses short units of meaning. Pāḷi in Literata 19/29 and English in Lora Italic 16.5/24 share a left margin. Allow 5 px within a pair and 23 px between pairs. This adapts the reading rhythm of [A Chanting Guide, printed page 8](https://www.dhammatalks.org/Archive/Writings/Ebooks/ChantingGuide_251113.pdf#page=9) to the phone. Keep the English legible and reserve gold for controls.

1. Tap the pleasant feeling passage to bring it to the top. The bottom arrows also select a passage. Tap the section heading to switch between Feelings and Mind.
2. Choose **Split**. Tap the divider chevrons to adjust the balance or use the expansion icon on either pane. Tap **Split** to reset the divider.
3. In full screen, swipe across the language row or tap a language. Return to **Interleaved** and check that the same passage leads the page.

Full screen is a state of Split. The separate companion sheet remains in the earlier study. This test uses eight selected pairs from MN 10. Figma keeps the selected pair across layouts and simulates preset divider positions. On device, test continuous resizing, tracking the visible passage during free scrolling and conflicts with horizontal gestures.

**Earlier 01D.5 comparison.** [Compare the four layouts in Figma](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-7327).

| Prototype | Try it with MN 10 |
| --- | --- |
| [A · Stacked panes](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-7333) | Drag the divider or tap Enlarge. Can you keep your place as one text runs longer? |
| [B · Interleaved](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-8039) | Read each Pāḷi passage followed by English. Check how far you need to scroll to compare a long pair. |
| [C · Companion sheet](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-8503) | Hide the sheet, read a few lines, then open and expand it for a closer look. |
| [D · Swipe between texts](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-9195) | Drag across the language selector or tap a language. Can you locate the corresponding sentence from memory? |

Tap **Mind** for a longer English passage. Tap **English** in the bottom bar to switch layouts, preview landscape, compare two renderings of the opening question, or open Khp 5 with commentary on *nivāto*. Try C for occasional lookups and B for sustained bilingual reading before choosing a default.

Figma simulates set divider heights, sheet positions and rotation. Correspondence is by passage. Test continuous resizing, gesture conflicts and position recovery on a device.

The MN 10 excerpts and commentary come from Daily Buddha Vacana in `assets/data/quotes.json` (days 308, 317 and 300). The second rendering is a literal draft for layout testing. The Khp 5 verse was checked against [Nalanda’s Maṅgala Sutta](https://www.nalanda.org.my/e-library/mangalasutta/download/Pali%20Text.pdf#page=1).

**Approved 01D.4 — combined phone tab switcher.** [Try the quick list and grid](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-10362) · [View the Figma study](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-10357).

Tap the tab count to open C’s quick list over the passage. Drag up from the handle to see A’s grouped previews. Drag down to return to the list. The grid or list icon offers the same switch by tap. Both heights keep the active text, groups and pending undo.

**Only the full grid supports moving tabs.** Drag a card within a group to reorder it, or into a different group to move it. The quick list shows the resulting order. It keeps the group headings, references and titles. Passage previews appear only in the grid. The plus button in the header opens a new tab.

Try dragging DN 22 down into Verses. Pull down to check the quick list, expand again and drag DN 22 back. Drag MN 10 right to swap the Study cards. Separately, try closing DN 22 from the initial list, expanding the grid and tapping **Undo**.

Figma simulates specific drags and destinations. Free placement, live drop feedback and arbitrary combinations of closing and moving tabs need a functional prototype. On device, test drag distance, scrolling within groups and accidental dismissal.

**Earlier 01D.4 comparison.** [Compare all three studies](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-2).

| Phone prototype | What to evaluate |
| --- | --- |
| [A · Grouped previews](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-7) | Can the reader recognize a saved place from a small preview while seeing both groups? |
| [B · One group at a time](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-1969) | Does a larger page preview justify switching groups separately? Swipe the page or choose a reference. |
| [C · Quick list](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=62-3719) | Is a reference and one line enough to recognize the passage while keeping the reader in view? |

1. Open DN 22, swipe the address bar to return to MN 10 and tap the tab count.
2. Close a tab and immediately use **Undo**. Try **New tab**, tap **mn8**, open the result and check the count.
3. From the original three tabs, choose **Move tab → DN 22 → New group → Create and move tab**. Compare the visibility of the Parallel group.

These Figma studies use a fixed set of tabs, a preset new address, and a scripted move for DN 22. The swipe demonstrates switching between example texts. Test directional gestures, long lists, accidental closing and persistent group membership on a device. The combined switcher uses C for quick access and A for the expanded view.

**01D.3 — Mobile search direction selected.** [Passages by discourse](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=53-38696) groups numbered quotations beneath a shared title, collection, page and hit count. [Aligned concordance](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=53-39244) puts each occurrence in the same gold column for comparing surrounding words. Keep the query, keyboard state and title filter when switching views. For the sample query, Passages counts 18 source texts and Concordance counts 39 matches.



 [Start in MN 10](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=53-37752) · [View the Figma comparison](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=53-37748).

Tap the title in the bottom address bar. Choose the recent query or tap **m → e → t → t → ā** on the simulated keyboard. Compare the results before and after entering ā. Tap **Done** to extend the list. Try **Titles only**, return to **All text**, then switch from **Passages** to **Concordance**. Open the second Jīvakasutta match and tap **Results** to return.

| Mobile concordance | What to compare |
| --- | --- |
| [A · Aligned matches](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=53-39244) | Scan the gold column for repeated words before and after mettā. Test whether short lines give enough context. |
| [B · Context lines](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=53-40748) | Each occurrence has a longer quotation and source. Judge whether the repeated source takes too much room. |
| [C · By discourse](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=53-42174) | Read numbered matches beneath a shared heading. Check whether the source stays clear in long groups. |

All three use the same 39 occurrences across 18 [sample readings](../assets/data/quotes.json). Three titles match. Figma shows selected suggestions for partial queries and all results for mettā. Live input, keyboard sizing and restoration of the exact scroll position need device testing. The original comparisons above informed the selected pairing of C for Passages and A for Concordance.

**01D.2 — Combined mobile library selected.** [Try the refined A + C flow](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=49-29583) · [View the study](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=49-29579).

- **Books in the toolbar** opens the scrollable tree. Follow the indentation and guide lines back up from MN 10. Filter and locate controls sit at the bottom. Collapse a parent and use the current reference to reveal the branch again.
- **Reference in the address bar** opens four nearby texts over the passage. Tap **All ten** or drag the handle to expand the group. The sheet has a direct path to the full library. Search and parent navigation stay in the full tree.

Test MN 10 → MN 8 using the reference, then MN 8 → MN 10 through the books icon. Compare whether readers can locate the group and switch between neighbors without retracing the hierarchy. Check whether readers discover both entry points without guidance.

The Figma study wires all ten discourses to sample excerpts. Only the selected hierarchy, a preset filter and sample reading positions are demonstrated. Texts use [TPR readings 56, 86 and 308](../assets/data/quotes.json) and [SuttaCentral Pāḷi root texts for MN 1–6 and 9](https://github.com/suttacentral/bilara-data/tree/published/root/pli/ms/sutta/mn) with ṁ displayed as ṃ.

**Earlier comparison.** [Compare the three Figma studies](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-26036). All start with the library open over the saved MN 10 reading position.

| Prototype | Question |
| --- | --- |
| [A · Full tree](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-26042) | Does seeing the entire path help readers remember which collection contains a text? |
| [B · One level at a time](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-26946) | Can readers move up and down the hierarchy while seeing ten complete titles at once? |
| [C · Nearby texts](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-27834) | Does a bottom sheet keep the passage in view while browsing nearby discourses? |

Choose **MN 8 · Sallekhasutta**, tap the books in the bottom toolbar, and return to **MN 10**. Move up to Mūlapaṇṇāsa and use **Locate current text**. Try filtering for the preset `sati` and compare All text with Titles only. The reader uses [bundled excerpts 86 and 308](../assets/data/quotes.json). Only the sample branches and reading positions are wired.

Selected A for the full library and C for the reference shortcut. B informed the expanded list of ten.

**01D.1 — Adaptive bottom address selected.** [Try the A + C phone prototype](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-23124) or [compare the transition frames](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-23120).

Open a text with A’s bottom address and browser controls visible. Swipe up through MN 10 to enter C’s reading view. The footer keeps the reference, section and a progress line visible. Tap it to reveal the address without moving the top line. Switch to DN 22 and back through the tab counter. Tap the time to return to the opening.

Figma simulates the first upward swipe and a saved position. The header also hides the controls on tap. Validate the scroll threshold, direction changes, text position and gesture conflicts on a device. The mobile library study uses this shell.

**Earlier comparison.** [Compare the three phone layouts in Figma](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-18948).

### Compare phone controls

All three studies use a 390 × 844 viewport, MN 10, the same three tabs and the same type sizes. The decision is where to keep navigation while reading.

| Flow | Design | What to test |
| --- | --- | --- |
| [A · Bottom address](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-18954) | A floating ochre address above the bottom controls | Can you search one-handed without the address drawing attention away from the passage? |
| [B · Top address](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-20089) | A fixed top address with actions at the bottom | Does a stable title make orientation easier enough to justify the reach? |
| [C · Reading first](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-21248) | A running footer reveals the bottom controls on tap | Do readers find the controls unaided? The extra 71 px fits about two more lines. |

Try each on a phone. Read and scroll MN 10, tap the document title and choose `dn22`, then switch to the open tab. Use the tab count to return to MN 10. Open the library with the books icon. In C, tap the footer first, then tap the text to hide the controls again.

The address separates the abbreviated collection reference from the document title. The reference opens the collection list. The title opens search. Preset history, query input and sample tree branches demonstrate navigation. The keyboard is illustrative. Tab creation, gestures, full search and history persistence remain for later studies.

The subsequent studies cover 01D.2 library, 01D.3 search and keyboard, 01D.4 tabs and groups, and 01D.5 parallel reading. Keep window controls desktop-only.

### 01C · Tabs and split reading

 [Open the Figma study](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=40-12838).

### Desktop decisions

Keep organization in tabs, groups and windows. Use the left chevron for tab search and recently closed tabs. Omit the workspace manager and launch prompt. On launch, automatically restore the previous windows, tab order, groups, selected documents, split state and reading positions. Test persistence in a functional build.

### Review the three flows

- [Read side by side](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=40-12843). Click the split icon immediately to the right of the address. Choose English and try **Next section**. The English and Pāḷi excerpts come from [Daily Buddha Vacana readings 308 and 317](../assets/data/quotes.json).
- [Compare sections](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=40-12978). Click the chain between the headings to unlink the panes. Advance just the Pāḷi. Switch to DN 22 and back to MN 10. Both sections should be where you left them. Relinking prompts only if English would move to match the Pāḷi. Scrolling stays independent. Check whether readers recognize what the chain does before clicking it.
- [Tabs and groups](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=40-13556). Collapse Study and expand it again. Select the active MN 10 tab for pin, move and close actions. After closing, use the left chevron to recover the tab.

Figma simulates window movement, group names and recovery. Exact scroll offsets, arbitrary group changes and session persistence need a functional test. The desktop address field begins after the navigation arrows and opens with the first breadcrumb label. Removing the redundant book button gives the field 74 px more width at the 1440 px desktop size.

### 01B · Concordance

 [Try the Figma flow](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=40-838) or open the [standalone search prototype](prototypes/concordance.html) in a desktop browser.

### Compare occurrences

A passage may contain the same word several times. **Passages** shows one excerpt per reading. **Concordance** aligns every occurrence in a gold column, including matches inside longer words. The scripted query `mettā` returns 39 matches in 18 passages. **Titles only** returns three matching titles.

1. Choose **Following text** to bring similar phrases together. Compare two rows from the same source.
2. Open a row and check the highlighted occurrence. Use **Back to concordance** and switch to **Passages** for a wider excerpt.
3. In the standalone prototype try `sati` or `dhamma`. Use the arrow keys to move, Enter to read and Escape to return. Test whether the reader can find a particular use faster by aligning occurrences.

The standalone study uses a snapshot of 365 [Daily Buddha Vacana readings](../assets/data/quotes.json). Search is local, case-insensitive and diacritic-sensitive. Its results describe this sample only. The Figma flow uses preset queries. Production indexing, Pāḷi collation and word boundaries remain open.

**Library and passage search.** [View the Figma study](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=24-33485). The earlier [browse and return study](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-24428) records the decision to use direction A.

### Review the refined surfaces

- [01B · Refined library](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=24-33636). The sidebar is 384 px wide, down from 450. Follow the single branch guide to the gold MN 10 row. Collapse Majjhima Nikāya, reopen it and try **Filter library**. The filtered tree groups results by collection. Clear the field before starting the next test.
- [01B · Passage search](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=24-40298). From the reader, click the final document title and choose **mettā**. Compare two Mettāsutta entries using their source and page, open an excerpt and use **Back to results**. Compare **Titles only** with **All text**. Repeat with the library closed.

One continuous list gives quotations the full width of the address field. Thin rules separate passages. The underlined ochre query stays visible within the surrounding Pāḷi. Full excerpts open on a separate reading surface so the initial list can show five complete matches. The 18 passages and three title matches come from the [bundled Daily Buddha Vacana excerpts](../assets/data/quotes.json), using a case-insensitive substring match. These counts describe this sample only.

Figma uses preset queries. The next test should use live input, many matches within one work, keyboard selection and scroll restoration after preview. Verify the selected branch and filter survive arbitrary combinations of tab switches and sidebar toggles.

### Two independent ways to find a text

- **Library.** Teach the traditional arrangement by keeping parents, siblings and neighboring discourses visible. Searching temporarily narrows the tree. Clearing should restore the previous expansion and scroll position. The prototype explores pinning a familiar branch as a shortcut to its original location. Whether readers need personal collections remains open.
- **Address bar.** Show the current document path at rest. On focus, offer a short, flat list for quick retrieval by reference, remembered words, open tab or recent visit. A jump changes the document and its address. Leave the library query, scope and branch alone.
- **Locate in library** explicitly reveals the active document among its neighbors. Test whether readers can discover this action and predict what it will change.

### Current address interaction

[01B · Navigate by level](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=24-27966) refines the earlier address study. Each ancestor opens a compact list of siblings, with the current item checked. Choosing another branch lets the reader descend one level at a time. Keep the passage and library in place until the reader chooses a document.

Try **Majjhima Nikāya → Dīgha Nikāya → Mahāvagga → DN 22**. Only the final segment (reference and title together) opens full search on click. Keep ⌘L as a keyboard shortcut. These paths are scripted. Test how to shorten deep paths on narrower screens.

### Earlier independent browsing and retrieval flows

1. [01B · Explore the library](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=24-24436). Expand Majjhima Nikāya and Mūlapaṇṇāsa. Find MN 10 beside MN 9. Try **Pin branch**. From the unpinned expanded tree, click the library field for `sati` and toggle **Titles only**.
2. [01B · Jump by address](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=24-25136). Click the focused field to simulate `dn22`, then switch to DN 22. Check the Majjhima branch before using **Locate in library**. Repeat the jump with `sati` active to check that the filter survives.

These are scripted paths. The next functional test should cover arbitrary queries, restoration from any branch, persistent pins and keyboard navigation. Ask a reader to find a neighboring discourse, jump to a known reference and resume browsing without retracing their steps.

### Earlier 01B comparison

[Compare the four original flows](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-15152). Each begins with the same query, `sati`, while MN 10 is open.

| Flow | What to evaluate |
| --- | --- |
| [01B A · Filtered tree](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-15160) | Does keeping the tree beside the passage make the collection hierarchy easier to learn? |
| [01B B · Command palette](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-16871) | Can readers distinguish document titles from passage hits at a glance? |
| [01B C · Column browser](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-18237) | Does seeing the collection, document and passage together justify covering the reader? |
| [01B D · Hybrid](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-19680) | Does moving from quick matches into the tree preserve the query and reading context? |

1. Toggle **Titles only**, then **All text**. Janapadakalyāṇīsutta should disappear and return because the word occurs inside the passage.
2. Preview that match and use **Back to results**. In D also try **Show all in library tree**. Record the first point at which the reader loses their place or hesitates.
3. Click the search field to choose another example. Compare a reference, a title without diacritics, a phrase and a prefix. Return to MN 10.

The Figma paths use curated examples, including excerpts from [TPR’s bundled readings](../assets/data/quotes.json). They illustrate interaction and layout only. The next functional prototype should measure response times, preserve search state and exercise keyboard selection against representative data. Test common terms with many occurrences before choosing how to group and count results. The full database was absent from this checkout during the design study.

### Desktop navigation decisions

- Grouped document tabs sit **above** the address bar. At rest the bar displays the active document’s canonical path. Switching tabs restores that tab’s address and reading position.
- [Lacquer tab groups](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-8466) use treatment A with italic gold headings and a slightly deeper ochre background behind related tabs. The [comparison board](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-14509) preserves the alternatives. Desktop uses a single tab search control on the left. The phone retains its tab counter. The left chevron beside the window controls opens [Search tabs](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-11852) with open tabs and recently closed documents. Click the search field to simulate filtering by `dn`, then choose DN 22. Reopening closed documents is still a sketch.
- **+** opens and selects a blank tab with the address field focused. Entering a document address opens the document in that tab. Other tabs keep their places.
- The field also accepts titles and passage text. Search includes titles and content by default, with **Titles only** available.
- [Try the new-tab path](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-8466). Click **+**, choose **mn118**, then **Open here**. Switch to MN 10 and back to MN 118. The Figma prototype simulates input using a recent address. The draft places the new tab after the existing groups. Group placement remains open for review.

**Working rule — Change one major design variable at a time.** Keep the visual direction and sample content steady while comparing navigation. Then carry the selected navigation into reading experiments.

## Earlier decisions and study history

| Decision | Status | Reference |
| --- | --- | --- |
| Visual direction | Keep the ochre, gold Bodhi leaf, warm paper and editorial typography. The Thai Forest tradition, especially Ajahn Chah, and [dhammatalks.org](https://www.dhammatalks.org/) inform the mood. | [The Gift Book](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=4-243) |
| Navigation | Retire the literal book binding as the navigation layout. Keep the sketches for comparison. | [Earlier reading journey](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=4-699) |
| Reading and research | Use browser-style document tabs and named groups. Independent windows belong on desktop. Phones use a grouped tab overview. Preserve passage context and explore a searchable library tree. | [Round 2 navigation study](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=9-3337) |
| Design system | Formalize recurring patterns after sprints 05–08. Type choices, component behavior and token definitions are provisional. | [Full Figma exploration](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign) |

### Sprint 01 studies

| Study | Status | Decision or next test |
| --- | --- | --- |
| 01A · Desktop browser controls | Refined Lacquer baseline, tabs above address | Revisit narrow windows, long titles, focus and overflow during stress testing. |
| 01B · Searchable library | A selected, two flows ready | Test independent browsing and retrieval, then validate with real input. |
| 01C · Tabs and split reading | Three interactive desktop flows ready | Create, name, move, pin, close and recover tabs. Explore groups, split panes, independent windows and session restoration. |
| 01D · Mobile navigation | [A + C selected](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=47-23120) | Compare bottom toolbar behavior, swipe, long press, grouped previews and library presentation. No window management on phones. |
| 01F · Stress test and selection | Revisit after 07A | Review first launch, shared links, long reading, frequent lookups, six parallel texts, a small phone, tablet layouts and Myanmar script. |

### 01A review guide

**Current prototypes.** [Lacquer](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-8466) has a deep ochre tab strip and an ivory toolbar. [Ivory](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-8601) uses an underline for selection. [Letterpress](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-8736) pairs a warmer toolbar with a ribbon marker. Combining the window controls and tabs reduces the header from 167 to 108 px at the study size.

Switch among Dhp 183, DN 22 and MN 10. Collapse Study and reopen it. Check that the address follows the selected document. Each finish includes seven original states and six new-tab states. The earlier ordering comparison remains on the board for reference.

#### Earlier comparison

All four desktop sketches use the same 1440 × 920 window, ochre and ivory palette, MN 10 passage, Verses and Study groups, and three starting tabs. The window controls are a macOS visual reference. The placement of the address bar is the main variable.

| Figma prototype | Design hypothesis | Watch for |
| --- | --- | --- |
| [A · Quiet browser](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-6307) | The active document and its address share one row. | Can you find the address field when the other tabs are compressed? |
| [B · Research browser](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-6602) | A vertical sidebar gives groups room for document titles. | Does seeing more titles justify using 312 px of window width? |
| [C · Familiar browser](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-6982) | A dedicated address field sits below the horizontal tabs. | Does a predictable location justify the extra toolbar height? |
| [D · Typographic browser](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-7340) | A hierarchy path serves as the address field. Open references sit in the margin. | Do the references read as interactive tabs? |

1. Before clicking, identify the active text, group, address field and tab overview. Note any hesitation.
2. Click the address, choose the recent query **dn22**, then choose **Switch to tab**. DN 22 is already open. Check whether the change of document is obvious and return using MN 10.
3. In the earlier layouts, open the tab counter to simulate 18 documents across three groups. For Lacquer, open the [18-tab search study](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-12682) directly. Locate DN 22 again. Record which controls and titles remain easy to scan.
4. Compare A and C for reading, then B and D for research. Record a preferred layout, one detail to borrow and the largest unresolved problem.

**Iteration history.** [D2](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-7673) kept D’s typographic path and replaced its margin list with a browser tab strip below the address bar. The next study moved tabs above the bar so that the active tab connects to its address field. The prototypes simulate typing, indexing and tab counts. Keyboard shortcuts and native window controls are illustrative.

**Next pass.** Refine the preferred one or two layouts with pinned tabs, truncation, keyboard focus, pointer hover, close and undo, narrow windows and 15–30 open documents. Confirm the bar shows the current location at rest and accepts references, titles and passage text on focus. Carry those rules into 01B.

For 01B, use `sati`, `satipatthana`, `mn10`, `evaṃ me sutaṃ` and `anicca`. Keep **All text** as the default and **Titles only** as an option. Test actual indexing speed and keyboard navigation in an isolated functional prototype with representative local data. Capture reusable colors, typography, spacing and states alongside these studies. Formalize components once patterns recur.

### Earlier passage-first baseline

Open the [desktop prototype](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=5-1749) or [phone prototype](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=5-1773).

Choose **Read verse 183 → buddhāna → Find in Dhammapada → 185 → Compare with 183**. Close verse 185 and check where you land. The prototype covers this path and its return routes. Other controls are illustrative.

This tests two verses in one book. Sprint 01 adds a second book to test switching and restoring context.

## Sprint 01 — Application architecture

**What should stay visible or immediately recoverable when a reader follows a reference?**

The letters below refer to the original architecture comparison. The 01A layouts above are four variations within the chosen document workspace.

| Candidate | How it works | Risk to investigate |
| --- | --- | --- |
| A · Reader first | Resume the passage and summon tools in context. | Can a new reader discover the library and advanced tools? |
| B · Three destinations | Library, Reader and Search are always within reach. | Does switching destinations preserve reading and search state? |
| C · Document workspace | Open books persist as tabs with contextual tools alongside them. | Can people manage several texts on a phone? |
| D · Unified navigator | One surface handles browsing, search, book switching and history. | Can someone quickly distinguish a new search from an open book? |

### Work through the sprint

- [x] Audit the current Flutter navigation, open books, reading position, dictionary presentation and back behavior. Record capabilities to preserve.
- [x] Sketch the four candidates on desktop and phone. Use the same palette, typography, content and tasks.
- [x] Select a document workspace with searchable library navigation, a desktop address bar and platform-specific tab management.
- [ ] Validate the selected direction with readers. Open TPR, find a discourse, begin reading, look up a word, open a second book and return to the original passage.
- [ ] Check first launch, returning with several books open, opening a shared reference and dismissing a lookup. Record where the reader lands in each case.
- [ ] Compare discoverability, steps, lost context and screen space. Note platform-specific differences.
- [ ] Refine the strongest one or two candidates into interactive journeys. Record the decision, tradeoffs and remaining questions after early review.

### Round 3 — Platform-specific tab management

- **Desktop.** [Compare three tab strips](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=9-5262). The earlier draft used a single ivory tab connected to the page, folder labels and a compact tab counter. Lacquer supersedes those group labels and the desktop counter. Independent windows remain available.
- **Phone.** [Start in MN 10](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=9-3986). Tap the stacked tab count in the bottom toolbar, select DN 22 and reopen the overview. Check the active preview and tap Done. Keep tab management within the app. Exclude window creation, switching and dragging out tabs on phones.
- **Open questions.** Test many tabs, long titles, close and undo, creating and moving between groups, and tablet layouts. The prototype simulates selected paths only.

### Round 2 — Search the tree and open a document

**Decision.** Continue with C, the document workspace. Retire B, the three fixed destinations. The library represents the structure of the texts. A reader arranges their own tabs into groups and windows independently of that hierarchy.

[Desktop prototype](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=9-3344) · [Phone prototype](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=9-3814)

1. Browse Sutta Piṭaka → Majjhima Nikāya → Mūlapaṇṇāsa → Mūlapariyāyavagga → MN 10.
2. Restart and click the search field to simulate typing “sati”. **All text** is the default and searches titles and passage content together. Select the snippet under Janapadakalyāṇīsutta to see the highlighted passage. Switch to **Titles only** to exclude body-only matches without changing the query. Compare the paths of DN 22 and MN 10. Preview MN 10, then add it to Study. Desktop also offers a separate window.
3. On desktop, collapse and reopen Study or use the window switcher. On a phone, switch passages through grouped previews.

The Figma study uses scripted states. Test real typeahead, keyboard navigation, diacritic handling and restoring expanded branches in a functional prototype before judging speed. For common terms, group occurrences by document and test whether readers can scan snippets without losing the tree hierarchy. Tab management and native window behavior still need validation.

### Round 1 — Switching books

[Open the four-way comparison in Figma](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=5-2175). Each column pairs desktop and phone. Start at the top of a column in Present mode.

**Task.** Open Satipaṭṭhānasutta (MN 10), look up *viharati*, dismiss the definition, open Dhammapada 183, then return to MN 10 while keeping both books available. Before tapping, say where you expect to land. Record the first hesitation, any unexpected destination and whether you can tell what is still open.

These are scripted prototypes. Only the core routes are connected. All eight routes were checked for linked destinations in Figma. A human walkthrough, long-page scrolling, real search, restoration and shared links still need testing.

| Model | Return from Dhp 183 | Cost visible in the sketch |
| --- | --- | --- |
| A | MN 10 in the header, one tap | Only the previous book is visible |
| B | 2 open, then MN 10, two taps | Persistent destinations use mobile space |
| C | MN 10 tab, one tap | A second row stays visible while reading |
| D | Go to, then MN 10, two taps | Open books are hidden until the navigator opens |

A and C both offer a one-tap return. Round 2 tests C with three open texts and a collapsible group.

### Current behavior to preserve or test

This audit comes from Flutter source. It identifies capabilities, not measured user preferences.

- [Startup](../lib/ui/screens/home/home_container.dart) offers restoration when enabled and saved books exist. It skips the prompt if a book is already open. [Shared links](../lib/app.dart) can specify a sutta or a book and page. Check that a link wins on cold start.
- [Open books](../lib/ui/screens/home/openning_books_provider.dart) keeps per-tab page positions and the selected index. Closing a tab can select a neighbor. Returning to the previous book should keep both tabs available. [Reading place](../lib/services/reading_place.dart) follows the current page separately from Recent.
- [Desktop and tablet](../lib/ui/screens/home/desktop_home_view.dart) have a navigation pane. [Reader tabs and panes](../lib/ui/screens/reader/reader_container.dart) share selection. [Phone navigation](../lib/ui/screens/reader/mobile_reader_container.dart) closes the open panel on Back. Check that dismissing a temporary surface leaves the reader in place.
- [Word lookup](../lib/ui/screens/reader/reader.dart) adapts to the navigation pane, side sheet or bottom sheet and can reopen on the same word after rotation. Include rotation in device testing.

## Design principles

1. **Give the text priority.** Make sustained reading comfortable and keep Pāḷi visually prominent.
2. **Preserve the reader’s place.** Make it easy to return from definitions, commentaries, searches and parallel texts.
3. **Reveal depth progressively.** Let a beginner start immediately and an experienced reader reach advanced tools quickly.
4. **Practice restraint.** Give each persistent control a clear purpose.
5. **Respect the tradition.** Draw on the warmth and simplicity of freely offered Dhamma books.
6. **Respect existing readers.** Investigate their workflows before simplifying familiar features.
7. **Design for multiple scripts.** Test Roman, Myanmar, Sinhala, Thai, Devanagari and other supported scripts early. Check marks, line spacing, wrapping and selection.

## How to run each design cycle

| Step | Activity |
| --- | --- |
| Define | Pick one question. Review the relevant implementation, user tasks and constraints. |
| Diverge | Sketch three to five distinct hypotheses using comparable content and device sizes. |
| Critique | Review together. Record what feels right, what causes friction and what each option sacrifices. |
| Expand | Explore an unexpected alternative or combine promising ideas from the critique. |
| Evaluate | Compare candidates against the same criteria. Distinguish design judgment from observed user behavior. |
| Converge | Refine one or two candidates, document the decision and preserve earlier iterations. |

### Provisional evaluation weights

| Criterion | Weight |
| --- | ---: |
| Reading comfort | 25% |
| Ease of use | 20% |
| Scholarly capability | 15% |
| Visual identity | 15% |
| Discoverability | 10% |
| Accessibility | 10% |
| Implementation feasibility | 5% |

Adjust weights for the question before comparing options. Record the reasoning behind scores and flag any accessibility or workflow problems separately.

### Decision record template

Copy this into the relevant exploration when closing a cycle.

- **Date, sprint and question**
- **Figma links and alternatives**
- **What stayed constant**
- **Observations and feedback**
- **Decision and rationale**
- **Tradeoffs, open questions and what would change the decision**
- **Next experiment**

## Roadmap

| Sprint | Focus | What to explore |
| --- | --- | --- |
| 01 | Application architecture | Entry, navigation, open books, switching and return paths |
| 02 | Dictionary and word interactions | Selection, quick definitions, full entries, DPD grammar, compounds, word families, dictionary sources, standalone lookup and history |
| 03 | Reading experience and typography | Long prose and verse, typography, headings, edition markers, Read Aloud, controls, full screen, scripts and light/dark reading |
| 04 | Early review | Guided mobile study, desktop introduction and free exploration |

### 05–08 · Product exploration

[Open the product exploration index](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=121-2306) or [start study 05](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=121-2333) on the **05–08 · Product exploration** page.

Use the selected studies and accepted defaults as the design baseline. Revisit affected decisions when Bhante’s feedback arrives.

| Sprint | Focus | What to explore |
| --- | --- | --- |
| 05 | Library, discovery and research | Canonical hierarchy, contents, quick jumps, recents, references, diacritics, advanced queries, filters, scopes, previews, search history and cross-references |
| 06 | Comparative study | Mūla, Aṭṭhakathā and Ṭīkā, parallel translations, commentary links, linked books, synchronized panes and saved arrangements |
| 07A | History, continuity and bookmarks | Back and Forward, reading history, saved passages, closed tabs and session restoration |
| 07B | Personal reading | Highlights, notes, collections, sharing and citations |
| 08 | Supporting experiences | Settings, scripts, languages, appearance, downloads, audio, chanting, onboarding, empty states, loading and errors |

#### 05 · Library, discovery and research

Keep the library for learning the traditional organization of the texts. Use the address bar for direct access and search.

1. **05A · Architecture.** [Source audit and comparison](library-architecture-05a.md). Chosen direction C puts collections first, with direct links to related texts under the discourse. Independent commentary access remains to be tested.
2. **05B · Browsing and orientation.** [Try collection-first browsing](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=124-2807). The chevron expands MN 10. The title opens the discourse. Aṭṭhakathā and Ṭīkā open at the corresponding section. Test closing and reopening the library. Still to explore are independent commentary access and revealing a passage after a search.
3. **05C · Document contents.** Compare the [heading menu](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=129-5526), [contents panel](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=129-5667) and [integrated tree](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=129-5728).
4. **05D · Addresses and references.** Test direct jumps, aliases, edition references and ambiguous matches.
5. **05E · Concordance.** Compare passages in context, with full text by default and a titles-only option.
6. **05F · Advanced search.** Explore scopes, filters, diacritics and query history.
7. **05G · Integration.** Move between a branch, search results, a passage and its related texts. Verify return paths on mobile and desktop.

#### 05C · Comparing section navigation

**Selected style — Margin.** Keep neighboring branches visible, use Inter for the library hierarchy and Gentium Plus for passage headings. A pale ochre row marks the discourse, an underline identifies the active work and a short gold rule marks the current section. Carry these cues into 05D when revealing an address in the library.

**05C.3 · Sidebar studies.** The first combined sidebar still felt rough. [Compare Margin, Folio and Lacquer](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=135-25264) on the same section. Margin keeps neighboring branches visible. Folio and Lacquer focus on the active path to give the title and sections more space. Try each beside the passage. Can you tell where you are at a glance, and does your eye return naturally to the text? These studies cover section and work selection. Use 05C.2 for branch folding and panel visibility.

**Chosen direction — A + C.** [Try the combined reader](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=132-15053). The heading menu works with the library open or closed. Expanding MN 10 shows a row for Mūla, Aṭṭhakathā and Ṭīkā above the section list. Switching works keeps the section. Choosing a heading keeps the work. A gold leaf marks the section in both places.

The compact row is a proposed refinement. Test whether readers recognize all three destinations and whether longer translated labels fit. The first comparison below remains available for reference.

Start in Vedanānupassanā, jump to Cittānupassanā and open its Aṭṭhakathā. Move to the Ṭīkā and return to MN 10. The comparison strip above the reader preserves the current section and work when switching designs. Restart closes the contents and returns to feelings so the reader can try discovering the control.

- **A · Heading menu.** The menu closes after a jump. Check how easy it is to find again and whether covering the passage interrupts reading.
- **B · Contents panel.** The outline stays visible across jumps. Switch back to Library to reach a related text. Check the cost of going back and forth.
- **C · Integrated tree.** The outline and related works stay visible together. Check how far the commentary moves down when a branch grows.

The [Figma boards](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=129-4504) use four selected destinations. Body opens at breathing and mental qualities at the hindrances. Excerpts in body, feelings, mind and mental qualities order come from M-i 287, 313, 316, 319, Ps-i 1215, 1331, 1349, 1355 and Ps-t-i 1114, 1183, 1194, 1199. Headings are shortened for comparison. Test the full hierarchy and long titles before choosing a layout.

#### 05D · Addresses and references

[Start in MN 10](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=135-37692). The top strip simulates typing. Click the final document title for recent destinations, or choose Majjhima Nikāya → Dīgha Nikāya → Mahāvagga → DN 22 to try the level menus. The menus contain selected examples only.

| Preset | What to check |
| --- | --- |
| `mn10` | Show the exact reference first, followed by sections within that work. |
| `satipat` | Distinguish MN 10 and DN 22 by reference and collection. Switch between all text and titles only. Open DN 22, then use Locate in library to move the tree deliberately. |
| `MN 10 citta` | Land on Cittānupassanā at § 114. |
| `M-i p. 75` | Resolve this sample against TPR pagination and show the volume and section before opening. |
| `MN 10 §999` | Keep the passage visible until the reader chooses a valid destination. |

Compare Vedanānupassanā in MN 10 § 113 and DN 22 § 380. These are source paragraph labels. The examples use M-i 238, 281, 283, 313 and 316 and D-ii 1342 and 1378. The study uses prepared matches and sample recents. Live input, arbitrary editions and keyboard ranking still need testing. Carry passage previews and full-text matching into 05E.

#### 05E · Passages and concordance

[Start with Passages](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=135-77516). Select Jīvakasutta, advance to its second match in the preview and switch to [Concordance](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=135-80789). Open the passage and return. Can the reader still identify the exact occurrence? Compare the two Mettāsutta entries under Titles only.

The desktop study uses the preset query *mettā* and [Daily Buddha Vacana excerpts](../assets/data/quotes.json) from the Digital Pāḷi Reader by Ven. Yuttadhammo Bhikkhu, CC BY-NC-SA 4.0. The sample has 18 readings, 39 matches including compounds and three matching titles. Passages groups by reading. Concordance aligns individual matches. The preview tracks the selected occurrence across both views. Open passage shows the full sample excerpt. Live search and corpus-wide counts are outside this prototype.

#### 05F · Refine the search

[Open the desktop filter study](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=138-91956). The left column is an experiment in keeping filters accessible while comparing passages. Use the same *mettā* sample as 05E. The preview keeps the current reading when it still qualifies.

- Select Majjhima Nikāya and then Whole words only. [Try the empty state](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=138-106191). Which constraint would you loosen? The recovery links show the resulting match count.
- Reset and switch off Match diacritics. Including *metta* increases the sample from 39 occurrences in 18 readings to 73 in 33. With diacritics on, Whole words only returns six occurrences in five readings.
- Choose Aṭṭhakathā. Open a passage, return and use Recent searches to restore a prepared filter combination.

This study isolates filtering in Passages. It uses the book IDs in the bundled excerpts, three named collection shortcuts and two named layers. All layers also includes other books. The data contains no Ṭīkā example for this query. The five recent searches are scripted. Test live history, switching to Concordance and restoring filters after navigation in 05G.

#### 06 · Comparative study

1. **06A · Relationships.** [Source and data audit](comparative-study-06a.md). English entries were present throughout the two sampled MN 10 sections across all three layers. Commentary links can have several destinations or skip a layer.
2. **06B · Choose a companion.** Keep the existing More → Reading layout flow. Readers can stay with one text or choose a related work and language, including English commentary alongside an English discourse. A commentary opened on its own can offer its linked Ṭīkā. Suggest Interleaved for translations and Split for commentary. Keep the reader’s layout choice where alignment permits. When only a section link is available, open Split at that section and let each pane scroll independently.
3. **06C · Interleaved.** [B — inset translation](https://www.figma.com/proto/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=140-120268) is selected for mobile. Set Pāḷi in Gentium Plus 21/30 and English in Lora Italic 16/24, inset 15 px from the Pāḷi margin. Leave 4 px within a pair and 19 px between pairs. This supersedes the flush-left setting in 01D.5.
4. **06D · Split.** Follow explicit passage links, allow independent reading and test returning to the selected passage.
5. **06E · Exceptions.** Check missing packs, gaps, multiple targets, partial coverage and edition changes.
6. **06F · Continuity.** Remember the two reading positions and layout. Opening a companion in its own tab preserves the original pair.

#### 07A · History, continuity and bookmarks

The source audit is complete. Use these tasks to check the [accepted defaults](#quick-review--remaining-design-decisions).

1. Trace Back and Forward within each tab through a passage, a dictionary lookup, search results and a commentary. Verify that scrolling and quick lookups leave the jump history intact.
2. Find a previously visited passage in searchable reading history across tabs.
3. Save, find and reopen a bookmark at a specific passage.
4. Recover a recently closed tab and its reading position.
5. Restore a session after restarting the app.

Can a reader save a passage, return to it days later and still find the place they just left?

- **Save a passage.** Compare bookmarking the current reading position with selecting a specific passage. Show what was saved and how to undo it.
- **Find it again.** Explore a searchable bookmark list with the document title, passage reference and a short excerpt. Test renaming and removal.
- **Keep your place.** Open a bookmark in the current tab, use Back to return to the previous passage and Forward to revisit the bookmark. Compare opening it in a new tab.
- **Test persistence.** Close the tab, restart the app and change the text size. Verify that the bookmark still leads to the intended passage. Test clearing history independently of saved bookmarks.

#### Navigation stress tests

Revisit the 01F architecture questions after 07A. Test long sessions, repeated jumps, shared links, reopening bookmarks after restart, multiple tabs, small screens and tablet layouts.

## Design system · After product exploration

The [09A foundations](design-system/README.md) use [shared values](design-system/foundations.json) for both the Figma specimens and repository checks. The original prototypes remain available for comparison.

The selected screens informed 56 reusable assets and four colour modes. The [verification notes](design-system/README.md) cover all 288 tested contrast pairs and the Figma checks. The [generated Flutter reference](../lib/reader/tpr_design_tokens.dart) and [icons](design-system/icons/) are ready for integration. Test runtime behaviour and font rendering on devices before release.

| Starting reference | Value |
| --- | --- |
| Ochre | `#8A4319` |
| Gold leaf | `#EAC88E` |
| Ivory paper | `#FFFDF6` |
| Warm parchment | `#F6EFDD` |
| Dark ink | `#352A20` |
| Type | Gentium Plus for Pāḷi reading, Lora for translation and notes, Inter for navigation and Literata for dictionary headwords and parts. |

1. **Foundations.** Test color roles, contrast, type, spacing and script-specific metrics in real pages.
2. **Components.** Extract repeated navigation, controls, fields, tabs, book rows, references, dictionary entries, panels, sheets, dialogs and selection patterns. Include interaction states.
3. **Tokens.** Map primitives such as `ochre/700` to semantic roles such as `action/primary`, then to component roles where useful. Keep Figma variables and Flutter theme definitions aligned across appearance modes.

## Figma organization

[Start here · Design index](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=82-177220) sits on **00–04 · Core reader and early review**. The upper row holds visual origins and navigation studies. The lower row groups the selected mobile reader, current dictionary and earlier dictionary studies.

| Area | Boards |
| --- | --- |
| 00 | Visual origins, Gift Book and early journeys |
| 01A–C | Desktop navigation, library and search, tabs and split reading |
| 01D | Mobile navigation, tab switcher, parallel reading studies and selected reader |
| 02 | Active quick lookup and Footnotes, with earlier studies in a separate section |

Keep future boards near the center in named sections. Update the index when the selected prototype changes.
