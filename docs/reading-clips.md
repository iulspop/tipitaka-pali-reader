# Recording a reading clip

Start listening at the desired passage. Open **Voice and playback** with the
player’s **…** button, or tap the speed on a phone. Choose **Record reading
clip**, check the portrait preview and select **Record clip**.

* **After this sentence** ends when the current narration finishes.
* **After next sentence** includes one more spoken passage. In bilingual
  playback, choosing this during Pāḷi includes the following translation.
* **Undo** cancels a scheduled ending. **Finish now** cuts immediately.

The two scheduled endings leave a brief pause on the last passage. A sentence
is one unit in the reader’s playback queue. Some verses and paragraphs
contain multiple punctuation marks. Silent headings are skipped.

Select **Save MP4** in a browser. Native builds open a save dialog automatically.
The 720 × 1280 portrait view includes the title, passage and synchronized word
highlight. Video generation stays on the device. Normal ElevenLabs requests
and credit usage still apply. TPR never needs screen or microphone access.

## Platform requirements

| Target | Narration and encoding |
| --- | --- |
| Web | Select ElevenLabs for each spoken language. Browser speech synthesis does not expose its audio. Use a browser with MP4 MediaRecorder support, such as Chrome or Safari. Keep the tab visible while recording. |
| macOS, iOS | AVFoundation combines the portrait frames with rendered device speech or ElevenLabs. macOS also supports downloaded voices. |
| Android | FFmpegKit combines device speech or ElevenLabs with the portrait frames. The encoder tries hardware H.264 first, with MPEG-4 Part 2 as a fallback. |
| Windows, Linux | Choose a downloaded voice or ElevenLabs. Provide FFmpeg with libx264 and AAC beside the executable or on PATH. |

Device voices must support rendering speech to a file. Direct system speech
without a renderable audio buffer cannot be exported.

## Verification

Run the reader widget tests and the optional FFmpeg integration test on a
machine with both ffmpeg and ffprobe on PATH.

```sh
flutter test --dart-define=TPR_TEST_FFMPEG=true test/reader/clip_encoder_test.dart test/reader/workspace_test.dart
```

For a browser smoke test, serve the Flutter reader with its bundled
`reading_clip.js` and use a short bilingual passage. Check that the downloaded
file has audio in both languages, a moving highlight, and no third sentence.
Repeat after discarding a recording to check that ordinary playback resumes.
