# 04 · Durable passage citations for TPR

**Give Dhp 183 a permanent identity and keep both existing links.** The [reader](https://tipitakapalireader.org/read/dhp179-196?from=p598-1&to=p599-1) serves the chapter with the requested range in its URL. The [Pāli Markdown](https://tipitakapalireader.org/text/dhp179-196/pi.md?from=p598-1&to=p599-1) and corresponding JSON return the same two selected lines. In the deployment check, [the chapter](https://tipitakapalireader.org/api/v1/resolve?ref=dhp179-196) resolved with HTTP 200 while [Dhp 183](https://tipitakapalireader.org/api/v1/resolve?ref=Dhp%20183) returned 404. A wrong revision returned 409. The first useful change is to teach the resolver the verse and return both links.

## What the resolver should preserve

1. **Passage.** Register a permanent TPR key for each citable unit, its kind, parent and order. Record `dhp183` as a verse within `dhp179-196`. Map it to the inclusive TPR span `p598-1` through `p599-1` in this source revision. Keep the container and line identifiers scoped to their source. A new chapter layout can then leave verse citations intact.
2. **Wording.** Following the [CTS work and passage hierarchy](https://cite-architecture.github.io/ctsurn_spec/), distinguish work, edition or translation, and individual copy where relevant. Return language, script, translator or editor, source identifier and immutable revision. A language request can select a documented default. A pinned citation must reproduce that version or report its unavailability. Keep separate revisions for translations and alignment tables.
3. **Selection.** For part of a line, pair a [W3C TextQuoteSelector and TextPositionSelector](https://www.w3.org/TR/annotation-model/#text-quote-selector) on the pinned text. Define plain-text extraction, NFC normalization and line separators. Count Unicode code points from zero with an exclusive end. Save exact wording and adjacent context where permitted. Flag multiple matches for review during migration.

## Crosswalks with evidence

Store ordered source and target spans, relation, source release, evidence URL and review status. Support multiple spans on either side. Distinguish a missing alignment from an intentionally empty rendering.

| Target | Worked example and boundary |
| --- | --- |
| SuttaCentral | [Bilara Pāli](https://raw.githubusercontent.com/suttacentral/bilara-data/published/root/pli/ms/sutta/kn/dhp/dhp179-196_root-pli-ms.json) places the verse in `dhp183:1` through `:4`. Exclude the heading `:0`, which is empty in [Sujato’s English](https://raw.githubusercontent.com/suttacentral/bilara-data/published/translation/en/sujato/sutta/kn/dhp/dhp179-196_translation-en-sujato.json). Align the complete verse first. Verify individual line correspondences separately. |
| PTS and Chaṭṭhasaṅgīti | [Bilara markers](https://raw.githubusercontent.com/suttacentral/bilara-data/published/reference/pli/ms/sutta/kn/dhp/dhp179-196_reference.json) imply PTS first edition p. 27, second edition p. 52 and both [Sixth Council editions](https://raw.githubusercontent.com/suttacentral/sc-data/main/misc/root_edition.json) vol. 18 p. 41. Label these inferred page locations. The PTS first marker occurs at verse 179, the other three at 182. Reverse lookup should return all passages overlapping a page. |
| Taishō | A candidate parallel in [CBETA’s T210 XML](https://raw.githubusercontent.com/cbeta-org/xml-p5/master/T/T04/T04n0210.xml) runs from 諸惡莫作 through 是諸佛教。 at [T04 no. 210, 567b01–02](https://cbeta.org/en/line-header-info). The second line continues into other material. Retain the exact ending and mark the relationship as a parallel pending review. |

For export, describe citation rules in [TEI refsDecl](https://tei-c.org/release/doc/tei-p5-doc/en/html/ref-refsDecl.html) and retain local XML IDs for anchors. With a facsimile, attach [IIIF Presentation 3](https://iiif.io/api/presentation/3.0/) Canvas regions to the cited copy and group them into a Range across page turns.

## Compatibility and release tests

Resolve existing exact identifiers first. Apply case and spacing normalization only to recognized citation grammars. Publish an append-only alias history. Return candidates on ambiguity. Never recycle retired keys.

Seed the registry from a snapshot of current links. Record the commit behind [Bilara’s published branch](https://github.com/suttacentral/bilara-data#branches) and each imported CBETA release. Run the new resolver alongside the current one on that snapshot. Promote the registry and its crosswalks together after review, keeping the previous manifest available for rollback. Include these cases in every replay.

- `SN43` and `SN 43` return the collection and ordered children. `SN 43:1` and `sn43.1` return the first discourse. Preserve [Bilara’s `sn43.1:1.1`](https://raw.githubusercontent.com/suttacentral/bilara-data/published/root/pli/ms/sutta/sn/sn43/sn43.1_root-pli-ms.json) as a segment. A global colon replacement corrupts this distinction.
- `Dhp 183` and `dhp183` must round-trip to both legacy URLs. Verify the browser selection and compare Markdown with JSON, excluding neighboring verses. Reject reversed, foreign and missing endpoints before rendering.
- Replay a translation correction and a line split. Compare the old and new mapping tables before release. Preserve pinned text where archived, retain 409 for revision conflicts and return ordered successors for a split. Block release on cycles, duplicate aliases or unexplained changes in passage coverage.
