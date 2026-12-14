# Optional desktop voices

Open **More → Voice and speed** or the floating player’s **Voice and playback**
menu. Choose **Compare English** to see the available models. **Download**
installs a voice. **Preview** reads the same excerpt for each new model.
**Use** saves a preference for the English track. The check marks the active
model. **Remove** deletes just that pack. The reader chooses an installed voice
if the preferred one is unavailable. Pause and reopen playback settings to
check which narrator handled the last passage.

| Voice | Download | Notes |
| --- | --- | --- |
| Pratham | 61 MB | Pāḷi |
| Supertonic 3 | 129 MB | First choice for English |
| Qwen3-TTS 1.7B | 3.08 GB plus runtime | Apple silicon Mac with uv, slower startup |
| Pocket TTS | 98 MB | Compact English option, can repeat words |
| Kokoro | 132 MB | Legacy English option, requires full dictionary coverage |

To alternate between languages, open a text with an English translation and
select both languages under **Read aloud**. Each language has its own speed.
The Pāḷi model uses Roman input regardless of the display script.

The reader loads each installed model on first use. Missing voices, words
outside the model’s dictionary, long sentences and playback errors fall back
to system speech for the whole sentence. Word highlighting estimates timings
from sentence duration.

## Reviewing or reusing this change

- The desktop player works independently with the original system voices.
- The optional voice commit depends on that player. The backend files are
  [voice.dart](../lib/reader/voice.dart), [native_voice.dart](../lib/reader/native_voice.dart),
  [voice_install.dart](../lib/reader/voice_install.dart) and [voice_worker.dart](../lib/reader/voice_worker.dart).
  The sentence loop and fallback live in [tools.dart](../lib/reader/tools.dart).
- The ONNX packs come from GitHub on request. The installer
  checks the pinned SHA-256 before using the desktop OS tar utility to unpack
  into application support storage. It needs roughly 140 MB free for Pāḷi or up to 350 MB per ONNX English pack during setup.
  No passage is sent to a remote speech service by this backend.
- Native builds include the sherpa-onnx runtime and audioplayers. The packaged
  web reader omits those dependencies. Web and mobile retain system speech.
- Run `flutter test test/reader` for the routing and playback tests. On a real
  device, try the preview, restart offline, listen to SN 1.1, seek while paused
  and check that removing the pack returns playback to the system voice.

## Model and attribution

The [Dhamma.Gift v2 release](https://github.com/dhammagift/pali-tts/releases/tag/sherpa-pi-pratham-v2)
combines the medium Pratham Hindi voice with a Pāḷi lexicon. Dhamma.Gift
describes the voice weights and its pronunciation rules as MIT licensed.
The [Pratham model card](https://huggingface.co/rhasspy/piper-voices/blob/main/hi/hi_IN/pratham/medium/MODEL_CARD)
lists the training dataset under CC BY-NC-SA 4.0. Review those terms before
redistributing the voice or generated recordings. The download retains the
upstream README and model card. The model is not checked into this repository.

The legacy English option uses the [sherpa-onnx release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models)
of Kokoro v1.0 with quantized weights and the US English lexicon.
The package includes its LICENSE file. [VoicePack](../lib/reader/voice_pack.dart)
records each archive, SHA-256 digest and required files. No voice is
bundled with the app.


## English model sources

- [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) uses the int8
  release from sherpa-onnx with speaker 2 and eight inference steps.
- [Pocket TTS by Kyutai](https://huggingface.co/kyutai/pocket-tts) uses the
  [sherpa-onnx int8 package](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models)
  and its included Bria sample. The archive retains its CC BY 4.0 attribution.
  The English tokenizer receives Romanized names without diacritics.
- [Qwen3-TTS CustomVoice](https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit)
  uses Ryan via MLX. The installer downloads pinned files from Hugging Face
  and verifies each SHA-256. It runs uv to set up a private Python 3.13
  environment with pinned binary wheels. Allow 4 GB plus uv caches. This
  requires a Mac build that can launch uv and Python. Removing the voice
  deletes the private environment and weights. Shared uv caches remain.
  The local worker runs offline and receives passages over standard input.
  It synthesizes an entire row before playing it, so long rows can introduce
  gaps. Pocket and Qwen adjust speed during playback.

### Ashoka on Apple Silicon

Open **Voice and playback → Voice and speed → Pāḷi**, download Ashoka and choose **Use** if another Pāḷi voice is already installed. This selection is independent of English and of the system fallback. The [UNICEF Sinhala Piper model](https://huggingface.co/unicef/piper-si_LK-ashoka-medium) is approximately 64 MB. The first download also uses uv to install Python 3.12 and the pinned Piper runtime in a private environment. Playback then runs locally.

Ashoka reads a Sinhala transcription of Roman Pāḷi. The speech input lengthens e and o outside consonant clusters and replaces reduced schwas with a fuller short a. This is an experimental pronunciation adaptation. The original text and highlighting offsets stay in Roman Pāḷi.
