# 09 · Tipiṭaka Pāḷi Reader design system

[Open the Figma index](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-124207) · [Browse all components](catalog.md) · [Read the Flutter handoff](flutter-handoff.md)

The **09 · Design system** page contains 25 specimen boards. Start with 09H for assembled screens, 09G for appearance and accessibility, or 09B–F for reusable parts. The 56 local assets comprise 24 variant sets and 32 standalone components. Search Assets for TPR. The earlier review and exploration pages retain their original prototypes.

## 09A · Paper theme

| Board | What to inspect |
| --- | --- |
| [Reading on paper](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-121141) | Compare the same MN 10 passage in the Margin tree, reader and dictionary. |
| [Colour and contrast](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-121207) | Check the intended foreground and background combinations. |
| [Type specimens](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-121339) | See all 18 text styles and their line heights. |
| [Spacing and larger text](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-121438) | Compare the same two passage pairs at default and 150% type in a 390 px column. |

## Decisions from the audit

- **Reader.** The [mobile](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=111-309031) and [desktop](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=89-208024) studies use two near-identical inks. Consolidate body text on #352A20 and action text on #8A4319. Keep the mobile toolbar brown #82401D and desktop tab background #733517.
- **Gold.** Gold leaf #EAC88E gives 1.57 to 1 against ivory paper. Reserve it for ornament on paper and accents on the dark bars. It reaches 4.87 to 1 on the toolbar. Use deeper gold #A66A23 for the [Margin](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=135-25419) section marker, paired with ochre text. Keep functional symbols such as the compound separator in ochre. Decorative rules alone cannot identify an active control.
- **Type.** Keep Gentium Plus 23/34 on phones and 28/43 on desktop for the main Pāḷi text. The [selected interleaved layout](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=140-120268) uses Gentium Plus 21/30 and Lora Italic 16/24. Preserve Literata for [dictionary headwords and parts](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=82-166858). Use Inter for interface labels. The new line heights for formerly auto-sized labels are starting values for component tests.
- **Spacing.** The translation starts 15 px inside the Pāḷi edge. Leave 4 px within pairs and 19 px between them. At 390 px wide, two pairs with 24 px top and bottom padding measured 321 px at default type and 696 px at 150%. Let the content grow. Keep the passage anchored when text size changes. The 32 px tree row applies to desktop. Start with at least 44 px for mobile touch targets.

## Working with the values

[foundations.json](foundations.json) mirrors **TPR · Foundations** (40 colors and 32 metrics), **TPR · Colour roles** (27 aliases per mode) and 18 **TPR/** text styles. Paper uses the top-level color map. Parchment, Night and High contrast use complete maps under modes. Set a parent frame’s color mode to preview its nested instances. Use semantic roles such as `text/action`. Keep Figma and the JSON in sync when editing. Enlarged type specimens have intentional local overrides.

Run these commands from the repository root with Python 3.10 or later.

```sh
python3 docs/design-system/check-contrast.py
python3 docs/design-system/generate.py --check
```

After an intentional change to foundations or [icon paths](icons.json), run `python3 docs/design-system/generate.py` to rebuild the [Flutter constants](../../lib/reader/tpr_design_tokens.dart) and [36 SVGs](icons/). The generator needs no third-party packages.

## Verification · 13 December 2026

- Each of the four modes passed 72 specified opaque pairs using unrounded sRGB ratios. Project targets are 4.5 to 1 for text and 3 to 1 for meaningful marks. Recheck composited colors in the app.
- The live Figma check matched palette values, metrics, aliases in all four modes and text styles to the source data. All 25 index targets resolved. The page contained 159 individual components including variants and 398 instances. No visible text exceeded the bounds of its immediate parent in the geometry check.
- The responsive specimens show phones at 320 and 390 px, tablet at 768 px and desktop at 1340 px. Flutter widget tests exercise these widths. Device shaping and assistive technology remain release checks. Brāhmī requires the bundled font on device.

## 09B · Reading components

[A passage in context](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-121579) and [When space is tight](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-121717) contain 30 instances. Insert from Assets or edit the [component masters](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=147-121503). These are layout specimens. The original prototypes demonstrate navigation.

| Local component | How to use it |
| --- | --- |
| TPR / Reader / Reading pair | Choose Interleaved, Original or Translation gap. Edit Pāḷi and English in the instance. Stack pairs with 19 px between them. The gap sample is simulated. |
| TPR / Library / Margin row | Set Title and State. Four branch states combine selection with disclosure. Section and Current section mark locations within a work. Indent the parent by 15 px per level. Desktop rows grow beyond 32 px as needed. |
| TPR / Dictionary / Footnote | Edit the source, headword, gloss, grammar, formation, note heading and explanation. Toggle grammar, formation and navigation separately. The footer illustrates the Passage state. |

At 320 px wide the 29 px headword broke *adukkhamasukhaṃ* mid-syllable. The specimen uses the **dictionary/headword-compact** style at 24/34 and hides the navigation row. These are explicit overrides. In the app, preserve user scaling, allow wrapping and keep navigation accessible when moving it outside the note.

Figma checks covered retaining the title when a selected row folds, retaining Pāḷi when switching to Original, and reducing the footnote height when hiding word formation. No visible text exceeded its parent in the two specimen boards.
