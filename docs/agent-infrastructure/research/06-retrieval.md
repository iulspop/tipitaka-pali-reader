# 06 · Finding a quotation, a word family or an idea

Give the caller three search intents. For quotations, return the attested wording and all matching locations. For word families, show which form and analysis matched. For topics, search aligned translations alongside Pāli and label the evidence language. Each result needs a stable work and row range, edition, language, revision, original text, match offsets and a reason for inclusion.

## Local Dhammapada experiment

Run `python3 -B docs/agent-infrastructure/research/retrieval_test.py` from the repository root with Node and the local export. The [test](retrieval_test.py) passes 972 paired rows to the reader’s [search engine](../../../tools/reader_cloud/public_search.cjs) in memory. It prints the manifest digest and discrepancies. No network, embedding model or deployed endpoint was involved.

The target was verse rows containing *bāla* in the sense of fool or foolish, including inflections, joined forms and compounds. Reviewing Pāli *bāl-* candidates and aligned English *fool-* results yielded 26 positive rows. Chapter labels and summaries count as negatives. This small pool favors the methods used to find candidates. It measures one family’s unranked recall within that pool.

| Search over all rows | Relevant / returned | Recall | False positives |
| --- | ---: | ---: | ---: |
| Exact Pāli token `bālo` | 10 / 10 | 38% | 0 |
| Folded Pāli prefix `bal` | 26 / 36 | 100% | 10 |
| Exact tokens linked to `bāla 1` in the local forms shard | 24 / 27 | 92% | 3 |
| English prefix `fool` projected to Pāli rows | 25 / 30 | 96% | 5 |

Form expansion missed *bālamanveti* (231:1) and *bālasaṅgatacārī* (673:1). Its three extras were summaries. English recovered both misses but rendered *bālassa* as “his” at 234:1. It also retrieved *dummedhaṃ* at 527:1, useful for a topic search but outside this word family. Even a whole-token folded search for *bālaṃ* matches both “fool” at 411:1 and *balaṃ*, “strength”, at 359:1.

## Quotation checks

At Dhp 183, marked `Sabbapāpassa akaraṇaṃ` and English `doing no evil` each located 598:1. ASCII `sabbapapassa akaranam` needed folding. The paraphrase `avoid all evil` returned zero. So did `undertaking the good purifying`, which crosses into 599:1. The refrain `etaṃ buddhāna sāsanaṃ` matched both 599:1 and 606:1 (Dhp 185).

[Block postings](../../../tools/reader_cloud/search_blocks.cjs) already support folded Pāli and English lookup. Keep the [router](../../../tools/reader_cloud/route_search.cjs) for candidate selection. Add bounded adjacent-row matching within a verse, including across pack boundaries. Preserve both anchors. Exact marks still allow differences in punctuation and case, so compare the original span before asserting a verbatim quote. Show alternate readings separately.

## What to build and measure

1. Build reverse lemma postings from versioned forms during export. Preserve competing analyses. Test [DPD’s compound and sandhi splits](https://digitalpalidictionary.github.io/features/deconstructor/) as additional candidates with visible boundaries. Review ambiguous cases before accepting a split.
2. For open questions, compare ranked lexical retrieval using [SQLite FTS5 BM25](https://sqlite.org/fts5.html#the_bm25_function) with embeddings of English passages linked back to Pāli. Test direct Pāli embeddings separately. [Multilingual E5’s model card](https://huggingface.co/intfloat/multilingual-e5-base) warns of low-resource degradation and 512-token truncation. Its published Mr. TyDi results do not establish Pāli quality.
3. Pool candidates by source span and compare [reciprocal rank fusion](https://cormack.uwaterloo.ca/cormack/cormacksigir09-rrf.pdf) against each method alone. Sum `1 / (60 + rank)` over the lists containing each span. This lets lexical and vector results contribute without assuming their raw scores share a scale. Keep literal matches first for quotations.
4. On held-out works, have bilingual reviewers judge paraphrases, repeated formulas, negation and unanswered questions. Report recall@10, first relevant rank, unsupported quotations, p95 latency and index bytes by intent and translation coverage. Track how many relevant passages have no aligned translation. Adopt semantic retrieval only where it improves discovery while preserving citation accuracy.
