# 09 · Flutter handoff

Use [the local component catalog](catalog.md) to find each master and its variants. The screens in 09H are layout references. Keep the earlier clickable journeys for behavior. The dimensions below are defaults in logical pixels, subject to safe areas, text scale and actual font measurements.

## Running the reader

Use Flutter 3.38.5 as pinned in `.fvmrc`. Install the [release database parts](../../README.md#getting-the-databases) first. The existing Envied generator expects a local, ignored `.env` with FIREBASE_API_KEY, OPEN_ROUTER_API_KEY and DEEPSEEK_API_KEY. Empty values suffice for offline reader tests. Keep real credentials out of Git.

```sh
flutter pub get
flutter gen-l10n
dart run build_runner build --build-filter=lib/env/env.g.dart --build-filter='lib/**.freezed.dart'
python3 docs/design-system/generate.py --check
python3 docs/design-system/check-contrast.py
flutter test test/reader test/widget_test.dart
flutter run -d macos
```

The desktop target requires local Xcode signing configuration. For the complete data comparison, set `TPR_DATA_DIR` to a directory containing the joined `epitaka.db` and any `lang_<code>.db` packs. Set `TPR_LANG_EN` to the English database file. Run `flutter test` with both variables set. Tests rebuild the search index in isolated temporary copies. Allow several GB of free disk space.

### Review path

1. Start at MN 10 on a fresh profile. Open Library and filter its tree. Open a discourse and inspect the linked Aṭṭhakathā or Ṭīkā. The address and library keep separate state.
2. Click the final title, start a tab or press ⌘L or ⌘K (Ctrl on Windows and Linux). The address becomes a command palette over the passage. Type *vedanā*, use the arrows to select a match and press Enter. Escape dismisses the palette without a history entry. Choose Advanced search to carry the same query into the full results page. Switch to Concordance, preview a match, open it and use Back. Check the selected match and query. Try a direct address such as `M-i:313:1`.
3. Tap a Pāḷi word or hover on desktop. Inspect Forms and return to the passage. Select text, add a private note and check the sharing preview with and without the inclusion checkbox.
4. In More → Reading layout try a translation and a linked explanation. Resize Split, move each pane independently and reopen the tab. In Aa change size, typeface and theme. Try Listen and pause while looking up a word.

### Data and release boundaries

The original home remains available as a fallback for installations without sentence data. On first use the new reader copies mappable legacy bookmarks and previously saved tabs when restoration was enabled. It leaves the old records intact. Page anchors can land at the beginning of a sentence. Saved items use local preferences and do not sync back to legacy backup or cloud services. Window sessions have separate histories.

The automated checks cover widget sizes, dictionary and search interactions, voice offset mapping, session persistence, citation privacy and release data. Verify real screen readers, shaping for each script, device speech and interruption, language downloads and multi-window relaunch on each shipping platform. Some new labels still need translation. The designs below remain the acceptance criteria.

## Apply the theme

1. Run `python3 docs/design-system/generate.py`. The [Dart reference](../../lib/reader/tpr_design_tokens.dart) contains four complete color maps, metrics, durations and text styles. In the app, expose the selected map through an inherited theme. Start in Paper. Aa offers Automatic for readers who want to follow system brightness. For automatic mode use Paper by day and Night in the dark. Honor a system request for High contrast.
2. Bind each component to a role. For example, use `TprTokens.colors[mode]!['surface/reader']!` for the page and `TprTokens.type['reader/mobile']!.copyWith(color: TprTokens.colors[mode]!['text/primary'])` for its text. Map primary and on-primary to Material equivalents. Keep reader, notes, tabs, toolbar and mark roles separate in a ThemeExtension. Avoid opacity changes on tested pairs.
3. Register the licensed font files for Gentium Plus regular and italic, Lora regular and italic, Literata regular and Inter regular and medium before comparing metrics. The [font files and licenses](../../assets/fonts/reader/) are bundled with the reader. Honor existing font preferences. The [SVG assets](icons/) use currentColor on a 24-unit grid. Apply the foreground of the surrounding control, mirror directional navigation in RTL and give each icon button a localized accessible name. Decorative glyphs are excluded from semantics.
4. Set press feedback to 90 ms, reveal to 160 ms and modal sheet movement to 220 ms. Use ease-out for entry and ease-in for dismissal. Under reduced motion apply the final state immediately, including passage jumps.

## Choose the shell with LayoutBuilder

| Available width | Layout | Behavior under pressure |
| --- | --- | --- |
| Under 600 | Phone with floating address and bottom controls, 25 px reading gutters | Compact title with accessible full name. Stack companions. Show one bottom utility at a time. |
| 600–1099 | Compact tab strip above a shortened address, library in a drawer | Keep first and last location accessible through the breadcrumb menu. Require 320 px per side and 44 px for the divider or stack vertically. |
| 1100 and above | Desktop header, 384 px library, centered text up to 680 px, optional 334 px dictionary margin | If the reader would drop below 480 px, fold the library first, then show lookup as a transient panel. |

Reserve bottom padding equal to the visible controls plus safe area. Recalculate after keyboard, orientation, divider or font changes. Restore the first visible passage ID and intra-passage offset. The 320, 390, 768 and 1340 px specimens exercise these defaults. A 1280 px header appears in 09C.3.

### Desktop sidebars

For the desktop Flutter build, follow the [01B library](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=24-33776) and [03A margin dictionary](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=89-208392) where the earlier 09H.3 specimen differs. Keep the filter visible above the tree. Both panels run from the toolbar to the bottom of the reading area. At widths below 1198 px, narrow the library to preserve at least 480 px for reading with the dictionary open. Below 1180 px, move the library into a drawer while the dictionary is open.

Keep every sibling in an expanded library branch. Opening a title changes the selection and leaves neighboring rows in place. Reveal in library clears the filter, opens the path to the passage and scrolls to it. Only a deliberate filter narrows the tree to matching paths.

When a reader follows an Aṭṭhakathā or Ṭīkā link below a discourse, keep the linked row selected beneath that discourse. Save its source separately from the reading position for tab switching, history and session restoration. Opening a commentary directly uses its ordinary catalog path.

## Desktop tab strip

Follow the [Refined Lacquer prototype](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=11-8466) for the silhouette and grouping. The active tab joins the toolbar with curved feet. Give the reference and document title separate weights and colors. The strip begins at 46 logical pixels tall. Keep a deeper ochre band behind grouped documents, an italic gold group name and a single tab-search control at the left. The group names in Figma are examples. Render the reader’s own tabs and groups.

### Reader shortcuts

| Action | macOS | Windows and Linux |
|---|---|---|
| New tab with address focused | ⌘T | Ctrl+T |
| Close tab | ⌘W | Ctrl+W or Ctrl+F4 |
| Reopen most recently closed tab | ⇧⌘T | Ctrl+Shift+T |
| Next or previous tab | ⌘⌥→ or ⌘⌥←, ⇧⌘] or ⇧⌘[ | Ctrl+Page Down or Ctrl+Page Up |
| Cycle forward or backward | Ctrl+Tab or Ctrl+Shift+Tab | Ctrl+Tab or Ctrl+Shift+Tab |
| Select a numbered tab or the last tab | ⌘1–8 or ⌘9 | Ctrl+1–8 or Ctrl+9 |
| Move a tab | Ctrl+Shift+Page Up or Page Down | Ctrl+Shift+Page Up or Page Down |
| Search tabs | ⇧⌘A | Ctrl+Shift+A |
| Focus address | ⌘L or ⌘K | Ctrl+L or Ctrl+K |
| Back or forward | ⌘[ or ⌘], ⌘← or ⌘→ outside text fields | Alt+← or Alt+→ |
| New or close window | ⌘N or ⇧⌘W | Ctrl+N or Ctrl+Shift+W |
| Open a library link or address result in a background tab | ⌘ click | Ctrl+click |
| Open and switch to that tab | ⇧⌘ click | Ctrl+Shift+click |
| Open an address result in another tab | ⌥Return | Alt+Enter |

Middle-click a tab to close it. The last tab leaves a blank tab open. The reader has no private browsing mode.

## Component contracts

| Family | Flutter behavior and state |
| --- | --- |
| Navigation | One searchable tab control at the left. Italic group titles collapse their tabs. New tab focuses the address. Ancestor segments open a level menu, the terminal segment opens search. Desktop supports windows. On mobile drag up for full overview, reorder cards only there and provide accessible move actions. |
| Library | Use a lazy tree with stable IDs. A disclosure control expands the branch independently of opening the title. Keep the selected descendant when folding. Indent 15 px per level and cap indentation before labels become unreadable. Keep Aṭṭhakathā and Ṭīkā under the discourse. Highlight the current section with both the margin mark and semantics. |
| Search | Search all text by default, with title-only scope. Preserve the query and highlighted result when changing between passages and aligned concordance. Show source, excerpt and match position. Cancel stale requests, paginate long lists and preserve filters when retrying. |
| Reader | Offer Single, Interleaved or Split through More → Reading layout. Interleave aligned pairs with a 15 px translation inset and 4 px within each pair, then 19 px before the next. Permit English on both sides when available. Match a root to its translation or commentary and a commentary to its translation or subcommentary. Unrelated works belong in tabs. |
| Companion | Keep independent scroll positions. A deliberate passage selection aligns the other pane. Offer excerpts for multiple matches, Split at a heading for coarse links and the original or download for gaps. Opening the companion in a new tab preserves the pair. Expose divider adjustments to keyboard and screen reader users. |
| Dictionary | Desktop hover previews a word, click pins the margin lookup. Mobile tap opens the definition strip. Expand progressively to the footnote and full entry. Keep paragraph layout fixed during lookup. Escape or Back dismisses the top layer first and returns focus to the word. |
| Selection and saved items | Drag or extend a range to copy, highlight, annotate or share. Keep notes in footnotes. Store source, edition, passage anchor, range and recovery excerpt. Search Saved across bookmarks, highlights, notes and optional collections. Share text with citation. Require explicit inclusion of a private note every time. |
| History | Record deliberate jumps per tab. Back and Forward restore query, filters, position and companion state. A new jump discards the forward branch. Reopen closed tabs and interrupted sessions at their anchors. Clearing global history preserves saved items. |
| Appearance and voice | Aa opens a floating palette. Keep the title on scroll and allow a margin tap for full focus. The expanded player replaces the address row, with one pause action. Underline only the current spoken word. Pause preserves position. Scrolling away suspends automatic following. Keep dictionary selection independent. |
| Actions, inputs and overlays | Resolve disabled, pressed, hovered and resting states in that order. Add a visible 2 px focus ring for keyboard input. Use radio for one choice, checkboxes for independent inclusion and switches for immediate preferences. Trap focus in modal sheets and dialogs. Return focus to the trigger on dismissal. |
| Feedback and settings | Begin in the reader with a dismissible first-use hint. Keep script, language packs, downloads and chanting preferences in Settings. Distinguish loading, empty, offline, error and success. Retry a pack without clearing the passage. Use Undo for reversible changes and confirmation for destructive clearing. |

## Text, accessibility and release checks

Use [FontUtils](../../lib/utils/font_utils.dart) with the [script converter](../../lib/utils/pali_script_converter.dart). Keep menu locale independent from reading script. The line heights in 09G.2 are preview allowances. Measure actual ascent and descent with TextPainter and the active TextScaler. Use the larger of the style line height and shaped run height. Avoid forced struts, synthetic italics and breaks inside grapheme clusters.

| Script | Device starting point | Inspect |
| --- | --- | --- |
| Roman | Gentium Plus or user choice | ā ī ū ṅ ñ ṭ ḍ ṇ ḷ ṃ, combining equivalents and long compounds |
| Myanmar, Sinhala, Devanagari | PyidaungSu, NotoSansSinhala, NotoSansDevanagari | Stacked consonants and above-line marks |
| Thai, Lao, Tai Tham | Sarabun, Lao Pali Regular, NotoSansTaiTham | ฆํ and ฑํ without dotted circles, vowel order and depth |
| Brāhmī | Noto Sans Brahmi | Supplementary-plane shaping, selection and cursor movement |
| Khmer, Bengali, Gurmukhi, Gujarati, Telugu, Kannada, Malayalam, Tibetan, Cyrillic | Configured or platform fallback | Missing glyphs, joined forms, line clipping and script changes |

- At 100%, 150% and 200% scale, test narrow screens, split views, landscape, long translated labels and live resizing. Wrap labels, stack actions and scroll sheets. Retain the chosen text scale. Expand the desktop 32 px tree rows and 36 px controls to at least 44 × 44 on touch devices.
- Traverse with Tab and Shift+Tab. Use arrows within groups and trees, Enter or Space to activate, Escape to close one layer. Verify logical focus order and visible focus across all modes. Expose expanded, current, selected, disabled and checked states. Announce search totals and operation results once. Suppress per-word announcements during voice playback.
- Test VoiceOver and TalkBack, keyboard-only use, reduced motion, offline recovery, history restoration, saved-note privacy and background audio interruption. Verify text contrast on actual rendered overlays and all icon states.
- Run Flutter analysis, widget tests and screenshot comparisons when the reference is integrated. Figma measurements and solid-color checks alone cannot verify platform rendering or interaction.
