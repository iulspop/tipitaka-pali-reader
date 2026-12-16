# Separating George’s Pāḷi and English narration

Research note · 16 December 2026 · Reader revision `2625af6`

## December 16 deployment checkpoint

The approved pilot uses the guarded cuts from `af48efd` for SN 1.7–1.9. Fresh Opus requests select the revised 32 kbps packets through the existing audio Worker. Existing offline copies can keep their original cuts. The PCM masters, live generation, encoder defaults and all other documents are unchanged. The automated checks below support this limited trial. Human listening remains pending before wider rollout.

| Document | Verified packets | Previous manifest | Pilot manifest |
|---|---:|---|---|
| sn1.7 | 14 | 9f7362c7ba6249b2ade250c0fa773565d48f9e33dcc7562ed68965a822b84d9f | 3f040e6e88bd8556d13a304489a053f7f98893da77f349c0aab82804eed8cf7f |
| sn1.8 | 14 | 3a846552bf61340e28017d9e34326a1d96ff158145adbe8c737018495d9aa25a | a1b306cf4f14f30526b670feebbd163484d24b3d060079ef83fe9f3b1189fa92 |
| sn1.9 | 22 | 266466399c6f09b4d45e8ad5701e42c100c00bd800fb74cb49ceb11918aa1019 | b593eddbb21f8466879b61e1d9fef3b3f4f846d3a74c3113263dcd5120d74136 |

For rollback, resolve the document ID from the catalog and check that the private R2 selector at `private/opus/<id>` still points to the pilot manifest and the current master. Restore the previous variant hash in that selector with an ETag precondition. Verify the public document with and without `?audio=opus`. Leave the immutable files in place.

## Goal 3 · Bilingual narration quality

Preserve the full Pāḷi and English of George’s performance in each listening mode. Start with complete lines and an uninterrupted reference, then screen proposed cuts for damage to either language. Provide a private, randomized good/bad review with optional notes, run regression checks on the verified corpus and document the results. Keep masters intact and require listening review before expanding the pilot.

## Decision

Keep the bilingual performance as the master. First review complete Pāḷi and English lines using the existing audio. If listeners confirm missing or foreign syllables, estimate where the last sound of one language finishes and the first sound of the other begins. Only then look for a quiet edit point. Use a separate decision about how much pause to leave when two sentences in the same language become neighbours.

The investigation uses saved recordings and local analysis. No new synthesis or remote alignment requests were needed. Human listening scores are pending.

## Full-line review

The private review now plays two complete Pāḷi lines and their English equivalents, with the continuous bilingual recording for context. Start with SN 1.7–1.9. Listen for a missing beginning, clipped ending, foreign syllable or unnatural pause. Rate A and B independently. Some pairs are identical controls. A complete source line can still be part of a longer verse.

Each passage and language gets a separate randomized order. The page saves ratings and optional notes locally when browser storage is available. Export results downloads a JSON file with the version mapping. Export before changing browsers or clearing site data. No scores or audio are sent anywhere.

The new guard starts its quiet-region search after the timestamp of the final character in the last word, plus a 10 ms margin. This is a lower bound. It does not estimate how long the sound lasts. The verified snapshot contains character starts only. No new provider request was made to investigate end times.

| Measure | Earlier candidate | Guarded candidate |
|---|---:|---:|
| Language changes checked | 2,608 | 2,608 |
| Proposed moves | 1,544 | 1,538 |
| Proposed moves conflicting with final character or word starts | 11 | 0 |
| Joins above −45 dBFS RMS | 1 | 5 |

The stricter version declines uncertain moves. The five loud joins are S-i 265 into Pāḷi, S-i 278 in both directions, S-i 280 into Pāḷi and Daily Chanting 227 into English. All five appear in the listening page. Thirty word timing conflicts and three additional final-character conflicts remain at original boundaries. The 134 transitions between separate runs remain outside this comparison. All 312,441,600 samples reconstructed in order and the 24,405 word starts retained their absolute positions.

Run the audit from the repository root with the [verified local snapshot](narration-low-bandwidth.md#existing-recordings). Then use `node tools/audio/check-join-review.mjs` with Playwright installed under tools/narration-admin. Set WEBKIT_PATH if the local browser executable differs from Playwright’s default. Chrome and WebKit passed all eight cases offline on macOS at 375 px width. The checks cover metadata, playback startup, order persistence, ratings and export. Human scores are pending. No production edits were made.

## Independent checks before listening

The [offline checker](../tools/audio/check_join_speech.py) reconstructs each verified take and looks for two different risks. Silero sees the uninterrupted performance before any language is removed. The splice check skips the muted language and measures the change between the last retained PCM sample and the first sample that follows it. It checks both playback modes separately within each take.

| Screen | Checked | Original flags | Guarded flags | Newly flagged |
|---|---:|---:|---:|---:|
| Sustained speech around a switch | 2,608 | 54 | 4 | 0 |
| Large Pāḷi splice step | 1,209 | 145 | 4 | 0 |
| Large English splice step | 1,209 | 148 | 3 | 0 |

The speech check requires five consecutive 32 ms frames at probability 0.5 or higher around the cut. Detector lag and quiet consonants limit its precision. A large step exceeds 184 signed PCM units, about −45 dBFS. This heuristic screens for clicks. It cannot establish whether a syllable survived or whether a click is audible after encoding. The seven remaining steps involve S-i 265, 278 and 280 in both modes and the Pāḷi transition into Daily Chanting 228.

For the 37 distinct loud or timing-conflicted switches, local Whisper base.en found a unique match to the first or last three English words in 30 windows after punctuation and case normalization. **Prioritize S-i 278 and S-i 280.** The recognizer placed the English onset about 140 ms and 200 ms before the retained English respectively. A quiet cut can still land after speech has begun. Check the uninterrupted recording on both sides. The three loud switches into Pāḷi had estimated English endings 1.02–1.30 seconds before the cut. Those times leave room to investigate an earlier boundary, but English recognition cannot locate the first Pāḷi consonant. All such estimates are review hints. No edit uses them automatically.

Reproduce from the repository root with the verified snapshot, matching local audio catalog, Python with faster-whisper 1.2.1 and NumPy, and a cached Systran faster-whisper-base.en model. Omit `--english` for the regression checks alone. Reports in `build/narration/recode/review/` contain private references and transcript fragments. Keep them local.

```sh
node tools/audio/audit-cuts.mjs build/narration/recode/verified.json
python tools/audio/test_join_speech.py
HF_HUB_OFFLINE=1 python tools/audio/check_join_speech.py --english --check
```

The check fails on incomplete detector windows or a newly flagged speech window or splice, even when the aggregate improves. It compares corresponding joins within the same run. Separate takes and the effects of the decoder remain outside this test.

### Compressed playback

For SN 1.7, 1.8 and 1.9, six sentences per mode scheduled with zero stalls and zero measured scheduling gaps in all nine runs. First scheduling took 1.26–2.07 seconds. Each emulated iPhone WebKit session used a separate 128 kbps audio link and 32 kbps Opus. This checks scheduling on macOS using the local web build. Physical iPhone playback and perceived quality still need review.

```sh
node tools/audio/compare-cuts.mjs
for id in sn1.7 sn1.8 sn1.9; do
  CUT_RATE=32 CITATION="$id" SENTENCES=6 node tools/audio/check-slow.mjs --local --compact --all-modes
done
```

## What the earlier review actually measured

[The review builder](../tools/audio/audit-cuts.mjs#L76) selects English → Pāḷi transitions. It plays the **last** 60,000 samples of English and the **first** 60,000 samples of Pāḷi, capped by the relevant line. At 24,000 samples per second that is 2.5 seconds. All ten Pāḷi WAV headers in the local page contain exactly that much audio. None plays the full Pāḷi line. The next transition, Pāḷi → English, is missing from this test.

| Example | Original line | Revised line, approx. | Revised start moved earlier | Revised words starting beyond preview |
|---|---:|---:|---:|---:|
| SN 1.7 | 4.615 s | 4.676 s | 121 ms | 2 of 5 |
| SN 1.8 | 5.320 s | 5.373 s | 109 ms | 4 of 7 |
| SN 1.9 | 2.670 s | 2.735 s | 121 ms | 0 of 3 |
| S-i 265, line 1 | 4.865 s | 5.140 s | 346 ms | 4 of 7 |
| S-i 280, line 1 | 4.405 s | 4.834 s | 429 ms | 2 of 5 |

The original lengths come from packet sample counts in the verified manifest. Revised length equals original length plus the next boundary shift minus the current boundary shift, using the rounded millisecond shifts in the private joins report. Word counts use the stored character timing map, not human annotations. A word may start before the cap and finish after it. Even an intact clip may be a verse fragment rather than a complete grammatical sentence.

For SN 1.8 the next word, *kālo*, is timestamped about 2.709 seconds into the revised line. The review ends before it. Beginning the excerpt earlier also ends it earlier on the source timeline, even when the revised line is longer. The WAV excerpts bypass Opus. Nothing in this comparison implicates the 32 kbps encoder.

## What can still go wrong in the full audio

1. [Provider ingestion](../tools/audio/provider.mjs#L156) keeps character starts. Both the [streaming](../tools/audio/provider.mjs#L156) and [complete](../tools/audio/provider.mjs#L245) paths omit character ends. The [ElevenLabs SDK](https://github.com/elevenlabs/elevenlabs-python/blob/main/src/elevenlabs/types/character_alignment_response_model.py) exposes both arrays. Confirm the actual fields on the next ordinary request. End times could equal the next start or contain estimated durations. They need independent validation.
2. [The deployed splitter](../tools/audio/sentence-cuts.mjs) scores local amplitude and proximity to a timestamp midpoint. At a group boundary the slice may already contain the onset of the other language. A splitter working inside that group alone cannot return those samples to the next group.
3. [The private candidate](../tools/audio/performance-cuts.mjs#L103) reconstructs adjacent groups from the same take. Its left limit is based on the **start** of the outgoing final word plus 240 samples, just 10 ms. Its right limit is the incoming first word start. A pause inside a long word or an early timestamp can make the wrong gap look plausible. The guard does not prove that a word was cut.
4. The [existing audit](narration-low-bandwidth.md#private-separation-review) found 176 loud joins out of 2,608, falling to one with the candidate. That measures energy in a 20 ms window. A quiet point inside a stop consonant can score well. Reassembling all samples proves that nothing disappeared from the bilingual timeline. It cannot prove that Pāḷi-only playback retained those samples. Thirty timestamp conflicts stayed unchanged and 134 boundaries between runs were excluded. Report those cases separately.

## What the literature contributes

| Source | Finding and implication for TPR |
|---|---|
| [Google, LibriTTS, sections 3.3–3.4](https://arxiv.org/pdf/1904.02882) | The audiobook pipeline aligned normalized text to speech with a modified YouTube Auto-sync system, required word agreement for aligned sentences and handled excessive silence separately. Use the exact narration script and flag mismatches. TPR must preserve access to passages that a training corpus could discard. |
| [ElevenLabs, Cue](https://elevenlabs.io/blog/cue-aligner) and [Forced Alignment API](https://elevenlabs.io/docs/overview/capabilities/forced-alignment) | Aligning a finished recording is a distinct operation from generating speech with timestamps. Cue is an interesting second opinion. The vendor describes broader research coverage than the API language list, which omits Pāḷi. Its benchmarks do not establish bilingual George accuracy. Consider only a small private comparison if simpler checks fail. |
| [Meta, MMS-FA](https://docs.pytorch.org/audio/main/generated/torchaudio.pipelines.MMS_FA.html) and [multilingual alignment tutorial](https://docs.pytorch.org/audio/stable/tutorials/forced_alignment_for_multilingual_data_tutorial.html) | Broad multilingual training makes this a plausible offline baseline. The documented model lacks an explicit word-boundary token and carries a noncommercial license. Verify fit before distribution. Preserve a reversible map through romanization and normalization. Collapsing ā/a or ṭ/t can remove useful distinctions. |
| [PyTorch, blank ambiguity](https://docs.pytorch.org/audio/2.8.0/tutorials/ctc_forced_alignment_api_tutorial.html) and [Huang et al., ICASSP 2024](https://arxiv.org/abs/2406.02560) | CTC, a common speech alignment method, can assign a label for just a few frames of a longer sound. A blank between labels can still contain speech. Never interpret a blank as permission to cut. |
| [Montreal Forced Aligner, local refinement](https://montreal-forced-aligner.readthedocs.io/en/v3.1.2/user_guide/implementations/fine_tune.html) | Realign neighbouring speech sounds around an initial estimate. Its 1 ms refinement step does not imply 1 ms accuracy. A custom dictionary could help with recurring names and compounds, but it must describe what George actually said, including deviations from ideal pronunciation. |
| [Code-switched Urum–Russian field data, 2025](https://aclanthology.org/2025.fieldmatters-1.1/) | Including the second language improved alignment of the lower-resource language in this study. This motivates retaining both languages as context. The language pair and recording conditions differ from ours. |
| [WhisperX, Interspeech 2023](https://www.isca-archive.org/interspeech_2023/bain23_interspeech.html), [NVIDIA NeMo Forced Aligner](https://docs.nvidia.com/nemo-framework/user-guide/latest/nemotoolkit/tools/nemo_forced_aligner.html) and [Silero VAD source](https://github.com/snakers4/silero-vad/blob/master/src/silero_vad/utils_vad.py) | Speech detection and alignment serve different purposes. NeMo accepts known text and can return several levels of timing. Silero exposes minimum silence and padding separately. Use detected speech as a warning against cutting. It cannot identify which language owns a sound. |
| [Berkeley, Tools for Creating Audio Stories, chapter 4](https://www2.eecs.berkeley.edu/Pubs/TechRpts/2015/EECS-2015-237.html) and [Adobe Research, context-aware speech editing](https://research.adobe.com/publication/context-aware-prosody-correction-for-text-based-speech-editing/) | Breathing, pauses and the rhythm across an edit affect perceived naturalness. Listen to the newly adjacent sentences. Preserve original pitch and pace until there is concrete evidence they need correction. |
| [Pāḷi chanting dataset](https://github.com/pnfo/pali-tts-dataset/releases/tag/v2.0) | A relevant language resource, with 94 hours of chanting and paired text. Its pauses were processed and its delivery differs from George. Use it for linguistic coverage ideas, not as ground truth for our exact edits. |

I found no published evaluation of this specific narrator alternating Pāḷi and English. No published average error or model ranking resolves the choice for TPR.

## Ranked next steps

These are engineering judgments ranked by how much uncertainty each step removes for its cost. They are not measured model scores.

1. **Correct the listening test.** Play an uninterrupted bilingual reference, the complete outgoing and incoming lines, and the two complete same-language lines that become neighbours. Include both switch directions. Mark any intentionally shortened preview and offer full context. Use identical source coverage for both variants and anonymous randomized ordering. Start with the three reported suttas.
2. **Mark acceptable cut intervals.** On existing masters, label the last audible outgoing sound and the first incoming sound. Mark breaths, uncertainty, source omissions and any switch with no safe gap. Evaluate each side independently. The ideal answer can be an interval, not a single sample.
3. **Protect speech first.** Use explicit language and line IDs from the script. Preserve the original performance across groups only when continuity is established. Estimate both edges from available timestamps and neighbouring sounds. Consider all plausible gaps in the interval. Prefer the original point when safe. If the evidence conflicts, retain the existing audio and flag it. Do not borrow from unrelated takes or fade through uncertain speech.
4. **Use independent alignment for unresolved cases.** Compare English anchors in context with a multilingual or phonetic aligner on short overlapping windows. Score both languages separately. A borrowed Pāḷi name inside English is part of the English line. Automatic language detection and speaker diarization are weak tools here because the script identifies each line and George voices both. Repeated refrains require surrounding unique context.
5. **Treat pacing separately.** Keep the bilingual PCM timeline fixed. For single-language playback, retain natural breath margins and avoid doubling the outgoing and incoming pauses. Prefer a presentation edit list keyed by master, timing map and splitter version. Reuse already verified packets when boundaries match. If different windows are needed, derive them once from PCM and validate playback word offsets, seeking, export and offline reuse.

## What would justify shipping

Start with the five review examples and the flagged cases, then hold out whole performances. Include a random sample of previously clean joins, repeated passages, short replies, long compounds and quiet consonants. Keep the tuning set separate. Count damaged endings, missing onsets, stray speech, clicks and unnatural pauses per language and per switch direction. Track the fraction of transitions the algorithm declines to change. Report results by document as well as by join because neighbouring cuts share the same performance.

For each candidate, compare the cut against the human-marked safe interval. Record which side it missed and by how many milliseconds. Ask listeners for good/bad plus an optional note with a separate way to flag ambiguous source audio. A confirmed missing syllable in a previously clean passage blocks promotion of that edit. Publish only reviewed improvements behind a reversible selector. Keep the current selection for unresolved passages and retain all masters. No new narration is needed to do this review.
