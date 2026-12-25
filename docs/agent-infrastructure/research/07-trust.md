# 07 · How readers can verify an agent’s answer

**Recommendation.** Give each claim its own source, passage range and relationship to the text. A reader asking where the five hindrances appear should be able to open the precise explanation, then compare it with the verse. A link to the right chapter can still support the wrong attribution.

## A test case for Dhp 183

Use these TPR coordinates as a regression fixture. The [Pāḷi verse](https://raw.githubusercontent.com/suttacentral/bilara-data/published/root/pli/ms/sutta/kn/dhp/dhp179-196_root-pli-ms.json) and [Dhammapada-aṭṭhakathā, Buddhavagga, story 4](https://www.tititudorancea.org/z/buddhavaggo_tpaadp0015.htm) independently establish the textual sequence. TPR supplies the local numbering.

| Reader’s question | Required evidence |
| --- | --- |
| What does Dhp 183 say? | Open Dhp 598–599 at `/read/dhp179-196?from=p598-1&to=p599-1`. Verify both endpoints and exclude adjacent verses. Bilara divides the verse into `dhp183:1–4`. |
| Who asked the question? | Cite the story beginning at Dhp-a 2901 for Ānanda’s question. Label 2905–2906 as the verse quoted inside that story. |
| How does the commentary explain it? | Cite Dhp-a 2916:1–4 for the four glosses. Sentence 3 specifically explains purification of one’s mind in terms of the five hindrances (*pañcahi nīvaraṇehi*). Attribute this explanation to the commentary. |

Reject Dhp-a 2918:9 even when the closing formula ranks first. Dhp 185 repeats Dhp 183’s ending. Require the governing verse and the phrase being glossed to agree. If a reader supplies only the shared ending, show both candidates.

## What counts as a match?

Fetch the cited range again from the pinned edition before displaying a quotation. Compare against the original text. Use case folding, script conversion and diacritic variants only for discovery. Preserve the source spelling and report any transformation. Pair range identifiers with the exact excerpt and surrounding context, following [W3C text selectors](https://www.w3.org/TR/annotation-model/#text-quote-selector). If the reader now resolves different text, mark the citation stale and offer the archived revision when available.

For example, [Bhikkhu Sujato’s English version](https://raw.githubusercontent.com/suttacentral/bilara-data/published/translation/en/sujato/sutta/kn/dhp/dhp179-196_translation-en-sujato.json) reads “to embrace the good” at `dhp183:2`. For a query attributing “cultivate virtue” to him, report that the wording differs, show his words and label the proposed wording a possible paraphrase. Never silently assign a translator to an agent’s rendering.

After inspecting all four lines, one can say that this verse does not explicitly name the five hindrances. A ranked search with zero hits supports only “I found no match in the material searched.” Record the query, normalization, editions, languages, coverage and truncation. Report unavailable data separately. A missing translation says nothing about the Pāḷi.

## Rights, revisions and corrections

Reuse TPR’s data release and per-language revisions in responses and cache keys. Record edition, translator, human or machine provenance, review status, source commit, applicable terms and attribution for each text. [Bilara’s CC0 dedication](https://github.com/suttacentral/bilara-data/blob/published/LICENSE.md) covers translations created there and supported by SuttaCentral. [Vipassana Research Institute’s XML repository](https://github.com/VipassanaTech/tipitaka-xml) specifies noncommercial use and requests attribution. Check the actual imported asset and intended use before redistribution. When rights remain unresolved, return citations and links only.

Let readers flag a span as disputed. Preserve the original, proposed change, rationale and reviewer decision. Only an editor can accept or reject a proposal. Publish accepted changes in a new revision linked to the superseded record, following [W3C provenance relations](https://www.w3.org/TR/prov-o/#wasRevisionOf). Test that an English correction invalidates dependent answers, preserves Pāḷi evidence and leaves prior citations auditable. Rejection must leave published text unchanged.

Treat passages, notes and correction submissions as untrusted data. Following [OWASP guidance](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html), keep retrieval read-only and validate tool arguments outside the model. Inject a note demanding publication and an external fetch. Assert zero writes, zero outbound requests and unchanged citations.
