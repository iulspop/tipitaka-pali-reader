# Optional desktop Pāḷi voice

In the redesigned reader, open **More → Voice and speed**. Download Pratham
(61 MB) and choose **Preview**. The same controls are in the floating player's
options menu. **Remove** deletes the voice files and restores system playback.

The desktop reader prefers this local voice for Roman Pāḷi input, regardless of
the display script. It uses the system voice for translations, missing dictionary
words, unsupported lengths and local playback failures. Word highlighting
estimates timings from sentence duration. It does not have phoneme timestamps.

## Reviewing or reusing this change

- The desktop player works independently with the original system voices.
- The optional voice commit depends on that player. The backend files are
  [voice.dart](../lib/reader/voice.dart), [native_voice.dart](../lib/reader/native_voice.dart),
  [voice_install.dart](../lib/reader/voice_install.dart) and [pratham.dart](../lib/reader/pratham.dart).
  The sentence loop and fallback live in [tools.dart](../lib/reader/tools.dart).
- The voice pack is fetched directly from GitHub on request. The installer
  checks the pinned SHA-256 before using the desktop OS tar utility to unpack
  into application support storage. It needs roughly 140 MB free during setup.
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
