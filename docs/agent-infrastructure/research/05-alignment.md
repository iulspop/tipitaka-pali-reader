# 05 · Aligning the Dhammapada with its commentary

A reader asking what the commentary says about a particular expression needs the explanation, its precise scope and a way back to the surrounding story. Store each relation independently. A chapter heading can locate a story, a repeated verse can identify a quotation, and a cited lemma can suggest an explanation. Only reviewed evidence should support a claim about the exact gloss.

## Reproduce the full audit

Run from the repository root with the local format 1 export present.

```sh
python3 -B docs/agent-infrastructure/research/alignment_audit.py --details 142 183 359 416
```

Pass `--details` alone for all 423 records following the summary. The standard-library script reads the catalog, Dhp links and Pāli packs described by [the exporter](../../../tools/reader_cloud/export.py). It verifies pack sizes and hashes. The measured `build/content/manifest.json` SHA-256 was `a240c880c7c21d07d62d34dbb2fd197e7cd18095b501d97e60be25d49a32a98d`. Coordinates below are inclusive paragraph and line IDs from this edition.

| Observation | Result |
| --- | --- |
| Dhp verse rows excluding headings, chapter endings and ancillary text | 889 of 972 |
| Dhp-a rows scanned | 17,034 |
| Existing Dhp → Dhp-a links | 1,201, including three from chapter endings 292:1 and 640:1 |
| Verses with any direct link | 293 of 423 (69.3%) |
| Numbered body quotation candidates | 424 across 305 stories, 76 stories with multiple verses |
| Verses with a distinctive bold-word match | 280 of 293 linked and 97 of 130 unlinked |
| Distinctive verse/row matches also in existing links | 830 of 1,119 |
| Commentary rows matching multiple verses in a story | 102 |

The script groups numbered Dhp rows through the next verse or chapter ending. Within catalogued *vatthu* sections it excludes bold introductions, including the repeat at Dhp-a 40–42. For each numbered body opening it compares one through seven consecutive rows against the same-numbered verse using Python’s SequenceMatcher on lowercase NFC letters without markup or bracketed readings. Only 102 candidates match exactly under this conservative comparison, which retains closing *ti*. Six score below 0.95. Dhp 359 includes two readings at 1159–1162, while Dhp-a 4498–4499 quotes the *icchā* reading. Its 0.673 score warrants inspection.

After each story’s last quotation the script compares bold words of four or more letters with verse vocabulary, folding final ā/ī/ū/n to a/i/u/ṃ. A match is distinctive only within that group. The 33 unlinked verses without distinctive hits remain open. Existing links lack relation labels, so overlap measures agreement, not precision or recall.

## Review examples from the Pāli packs

- **183** spans Dhp 598:1 and 599:1. Dhp-a 2901 opens the story, 2905–2906 quotes the verse, and 2908–2915 quotes 184–185. The explanation begins at 2916:1 with *sabbapāpassā* and ends at 2916:4 with *etaṃ buddhāna sāsanan*. Match the first two lines of explanation to 598:1 and the last two to 599:1. The heuristic finds 2916:1–3 and flags both 2916:4 and 2918:9 because 185 shares the refrain. The next lemma *khantī* at 2917:1 resolves the boundary. Reject 2764, which explains 180.
- **142** carries its number at 2324:1 without opening quotation marks. Preserve the four-row quotation through 2327:1.
- **416** appears at 5130–5131 and 5141–5142. Keep both occurrences. Jotika’s story at 5143:1 refers readers back to Jaṭila’s explanation at 5132:1. Bold matching misses that prose.

## Graph and validation

Represent edition-specific spans as ordered row IDs with optional character ranges and exact text plus context for relocation, following [W3C Web Annotation selectors](https://www.w3.org/TR/annotation-model/#text-quote-selector). Give each assertion its own ID, source span, predicate (`quotes`, `glosses`, `narrates`, `refersTo`), target span, evidence, pack hashes, method version, reviewer, decision and supersession history. Record derivation using [PROV-O](https://www.w3.org/TR/prov-o/). Keep imported links untyped and retain conflicting proposals. Derive reverse navigation from accepted assertions.

Have two Pāli readers independently mark boundaries and relation types across whole held-out stories, including missing links, repeats, variants and negative examples above. Adjudicate disagreements. Report exact-span precision and recall by relation, partial overlap separately, and abstentions. Block stale or unresolved spans after source changes. For prose collections and subcommentaries, build separate tests for section numbering, abbreviated repetitions and lemma citations before extending extraction. Require direct evidence for every layer of a commentary chain.
