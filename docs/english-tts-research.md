# English narration for Tipiṭaka Pāḷi Reader

Research snapshot · 15 December 2026 · USD · English prose first

## What would make a listener trust TPR?

A listener should be able to close their eyes for an hour, hear the entire translation faithfully, learn how names sound, and reopen the reader at the exact phrase. A beautiful voice that drops “not” or compresses deliberate repetitions fails the first requirement.

**Decision to test** — audition Eleven v4 Turbo and Fish S3 Pro against TPR’s existing English voice, with Phonon as the local alternative. Reserve Qwen Audio 3.1 Plus for a third hosted take if the first two struggle with register. Spend the first editorial hour on pronunciation and listening. Training a new model can wait until the problems are measurable.

## What we know about this collection

Run `python3 tools/reader_cloud/english_audio_audit.py` after the English export. Add `--glossary path/to/new.tsv` to create a review sheet that won't overwrite existing work. Manifest SHA-256 `825256071ad9d953477d4efd21f2b1b248fb36abbd077f8993b944d3cad8bc69`.

| English source | Nonempty rows | Characters | UTF-8 bytes | Whitespace words | Hours at 135 wpm | GB at 48 kbps |
|---|---:|---:|---:|---:|---:|---:|
| DN, MN, SN, AN together | 107,289 | 10,974,320 | 11,212,901 | 1,846,347 | 227.94 | 4.92 |
| All 289 exported volumes | 1,279,115 | 151,996,713 | 155,652,452 | 24,505,480 | 3,025.37 | 65.35 |
| Nine chant guides, English text only | 10,891 | 921,456 | 933,081 | 157,433 | 19.44 | 0.42 |

The four collections occupy 22 volumes within the 289. The nine guides are separate. The audit collapses whitespace, ignores empty rows, skips chant headings, notes and integer aliases, and removes the reader’s chant rubrics. It includes exported headings, numbers, notes and possible untranslated fragments in ordinary volumes. This measures English fields, not verified English sentences. Timing is a planning assumption. Chant performance, expanded abbreviations, pauses and repeats will change it. At 120–150 wpm the four collections take 205–256 hours.

**An inexpensive pronunciation experiment.** In the four collections 19,866 rows (18.5%) contain at least one of ā ī ū ṅ ñ ṭ ḍ ṇ ḷ ṃ ṁ, ignoring case. Among 26,837 occurrences of words with those marks, the top 50 cover 64.44%, 100 cover 74.45%, and 250 cover 86.72%. Ānanda appears 3,036 times. Fixing one reading can improve thousands of passages. Across all volumes the top 250 cover just 29.99%. This is a proxy for review volume. It misses bhikkhu, Dhamma, unaccented spellings and punctuation, and counts some non-Pāḷi words. Check possessives, plural forms and compounds in context.

Only 9,276,849 characters remain after exact normalized row deduplication in the four collections, a possible 15.5% reduction. Reuse audio only where phrasing, meaning, voice and adjacent pauses agree. Always play every intended occurrence.

## What the evidence changes

TPR already supports multiple desktop voices and personal ElevenLabs playback. In [the English request](../lib/reader/eleven.dart), English still uses Multilingual v2. The v4 path serves Pāḷi. [The player](../lib/reader/tools.dart) already understands languages, seeking and highlighting. A blind comparison can happen outside Flutter before touching any of this.

[Artificial Analysis provider voices](https://artificialanalysis.ai/text-to-speech/leaderboard/provider-voice) showed Qwen Audio 3.1 Plus, Eleven v4 Turbo, Eleven v4 and Fish S3 Pro occupying the first four places, with overlapping rank ranges. Multilingual v2 appeared at 56. Voices differ between providers. Use this to select auditions only. The [methodology](https://artificialanalysis.ai/methodology/text-to-speech) tests general English challenges separately from listener preference. Neither establishes Buddhist pronunciation quality. [LFSBench](https://aclanthology.org/2026.findings-acl.112/) separates content accuracy, acoustic consistency and expressiveness. [Taming Long-form Text-to-Speech](https://arxiv.org/abs/2609.16989) documents severe worst-run errors on long prompts in one model family. We should test multiple takes and complete chapters.

### Audition order

| Priority | Candidate | Reason to test | What could disqualify it |
|---|---|---|---|
| 1 | [Eleven v4 Turbo](https://elevenlabs.io/v4) | Existing provider, [phoneme dictionaries](https://elevenlabs.io/docs/eleven-api/guides/how-to/text-to-speech/pronunciation-dictionaries), [timestamp endpoint](https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert-with-timestamps) and continuity tools. Test the exact voice and endpoint together. | English phoneme inventory may only approximate Pāḷi. Confirm saved dictionaries affect rendered audio. Multilingual v2 needs aliases for these entries. |
| 2 | [Fish S3 Pro](https://fish.audio/text-to-speech-api/) | Low published byte price, inline direction and advertised word timing. Try a restrained voice, then a slightly warmer one. | Prove repeatable pronunciation fixes and timestamp behavior on the actual API. Confirm public offline redistribution for the selected voice and plan. |
| 3 | [Phonon 31M English](https://huggingface.co/gradium/phonon-31m-en) | 64.5 MB q8 weights, Apache 2.0 model and [voice catalog](https://huggingface.co/gradium/phonon-voices), browser runtime available. Tested locally below. | Sentence splitting loses cross-sentence prosody. Pāḷi names and fast default pace need listening tests. |
| 4 | [Qwen Audio 3.1 TTS Plus](https://www.alibabacloud.com/help/en/model-studio/qwen-audio-3-1-tts-plus) | Strong preference results and detailed style control. Budget using Singapore pricing. | Verify regional access, timing and lexicon support. The existing [local Qwen3 1.7B MLX pack](https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit) is a different model. |
| Controls | Current Multilingual v2, [Supertonic 3](https://huggingface.co/Supertone/supertonic-3), [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) | Measure the improvement over familiar voices. Kokoro’s phoneme input is useful for a controlled pronunciation test. | Check TPR’s existing lexicon fallback and model-specific licensing. Record backend changes during evaluation. |
| Specialist | [Azure SSML](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-synthesis-markup-pronunciation) | Test an explicit lexicon and phonemes if generative voices cannot repeat the same name consistently. | Check supported phones, voice and locale before assuming phonetic control. |

[Gemini](https://cloud.google.com/text-to-speech/pricing) is a useful direction and cost comparison. Avoid depending on temporary preview pricing. [Polly Neural](https://aws.amazon.com/polly/pricing/) costs $16 per million characters for synthesis, with speech marks billed separately. [Fish Drama 3](https://huggingface.co/fishaudio/drama-3/blob/main/LICENSE) is worth a later self-hosting trial after checking the community license. Its [open-weight arena](https://artificialanalysis.ai/text-to-speech/leaderboard/provider-voice/open-weights) position does not confer distribution rights. Avoid starting a new integration with the [retiring OpenAI TTS endpoints](https://developers.openai.com/api/docs/deprecations).

## Generating one finished edition

These are **first-pass synthesis estimates** for one voice, rounded to the nearest dollar. No subscriptions, taxes, instructions, separate alignment calls, review, rerecording or free allowances are counted. Provider billable units may differ from the normalized export.

| Engine and rate | Guide prose | Four Nikāyas | All 289 volumes |
|---|---:|---:|---:|
| [Fish S3 Pro](https://fish.audio/text-to-speech-api/), $15/M UTF-8 bytes | $14 | $168 | $2,335 |
| [Gemini 2.5 Flash TTS](https://cloud.google.com/text-to-speech/pricing), $10/M audio tokens and $0.50/M text tokens | $18 | $207 | $2,742 |
| [Qwen Plus Singapore](https://www.alibabacloud.com/help/en/model-studio/qwen-audio-3-1-tts-plus), $30/M characters | $28 | $329 | $4,560 |
| [Eleven v4 Turbo](https://elevenlabs.io/pricing/api), $40/M characters | $37 | $439 | $6,080 |
| [Eleven v4 or Multilingual v2](https://elevenlabs.io/pricing/api), $80/M characters | $74 | $878 | $12,160 |

Gemini uses 25 audio tokens per second and an assumed four English characters per input token. A 20% regeneration allowance puts the four collections at $202 for Fish or $527 for Turbo. The difference buys roughly 13 hours of editing at a hypothetical $25/hour. If Turbo saves even four minutes of corrections per finished hour, it could be cheaper overall. Log retries and human minutes for every candidate.

At [Runpod’s displayed $0.89/hour for an RTX 4090](https://www.runpod.io/pricing), a hypothetical model sustaining 5× real time costs about $41 for the four collections or $539 for 289 volumes, excluding startup, storage and idle time. No GPU throughput was measured. Local costs depend on wall power, electricity rate and machine availability. At 48 kbps the entire 289-volume audio set fits in roughly 65 GB. Even at $0.0185/GB-month that is around $1.21/month before free allowances, requests, replicas, timing data and masters. See [R2 pricing and scheduled changes](https://developers.cloudflare.com/r2/pricing/). Store compressed delivery segments separately from archival masters.

## Local experiment

Run `uv run --with ptts==0.8.2 python tools/reader_cloud/english_audio_trial.py build/voice-trial`. The first run downloads the model and voices. The [original 116-word script](../tools/reader_cloud/english_audio_trial.py) includes dialogue, Pāḷi names and repeated negations. It is not a passage from scripture.

Apple M4 Pro, 48 GB, Phonon 31M English q8, model revision 92741c5, three seeds per voice. Timings include WAV writing and exclude initial model construction. The first use of a voice may involve loading.

| Voice | Duration | Actual pace | Generation speed |
|---|---:|---:|---:|
| Easton | 37.36–37.92 seconds | 184–186 wpm | 36.9–39.1× real time |
| Hadley | 42.96–43.20 seconds | 161–162 wpm | 21.6–49.9× real time |

A local faster-whisper base.en check recovered both “not restless” phrases in all six takes. It rendered Sāriputta several ways. This flags a listening task, not a pronunciation verdict. Review the original and time-stretched samples separately. The latter use FFmpeg atempo, which changes pacing without adding intentional pauses. No hosted calls, paid inference, model training or human quality ratings were used.

## How to choose a winner

1. **Calibrate.** Have Bhante approve audible examples for 50 frequent terms plus bhikkhu, Dhamma and difficult compounds. Keep a canonical spelling, acceptable variants, reviewer, voice-specific input and version. Preserve the displayed translation. Map substitutions back to its character offsets.
2. **Blind screen.** Use two stock voices per engine, volume-match, randomize order, and allow “neither”. Use short passages from SN 1.1 for dialogue, DN 1 for nested quotations, MN 10 for repeated clauses, verse and an English chanting-guide passage read as prose. Include a human reading with permission. Compare default and corrected names separately. Hold out unseen names.
3. **Endurance.** Give each finalist an uninterrupted 20-minute trial, then one hour. Compare paragraph and sentence generation on the same voice. Listen at normal speed on a phone speaker and headphones. Rate desire to continue, dignity, cadence, clarity, tiring emphasis and joins.
4. **Reject critical errors.** Check every omitted negation, insertion, changed number, lost repetition and unexpected voice change. Require zero unresolved meaning changes for release. Use independent transcription for triage and human review for flagged passages. Forced alignment takes a supplied transcript and cannot establish that every word was spoken.
5. **Score passing candidates.** Suggested weights are 35% sustained listening, 25% reviewed terminology, 15% continuity, 15% correction effort and 10% delivered cost. Keep raw votes and note disagreements. No provider has earned a TPR score yet.
6. **Pilot one reviewed discourse.** Render by paragraph with stable sentence boundaries. Compare provider timing with [Qwen forced alignment](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B). Test resume, word highlighting, bilingual switching, offline playback and MP4 exports. Cache by text, translation edition, voice/model revision, lexicon and direction. Retain approved audio and neighboring context so a correction doesn't require an entire new recording.
7. **Publication check.** Record translator and edition permissions, provider and voice terms, offline downloads, sharing and required attribution for each release. A paid API quote alone doesn't answer these questions. Use stock voices for initial comparisons. Keep private reader text and keys out of the production generator. Label synthetic narration.

The next decision is whether either hosted finalist delivers a meaningful listening or editing advantage over the local baseline. If neither does, publish a reviewed local render and keep the same player architecture. English chanting should receive a separate evaluation of rhythm, breath and group participation.
