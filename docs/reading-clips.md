# Sharing a narrated passage

Try [DHP 189–192](https://palireader.org/c/yEOAoecRJKaUCTFwZiNCAw), [DHP 290](https://palireader.org/c/Mp7JKnr_wJGkR8jfb02Olg), the [two-line card](https://palireader.org/c/In1YoPHDWxPIjm_JoWvkAA) or the [SN 1.1 opening](https://palireader.org/c/pBdyf8wLYHXCPVSJdbCvxw). Follow the Pāḷi and English word by word as the clip plays. Drag the timeline to listen again. The portrait player works in the browser and shares a link without a video attachment. **Read in context** opens the passage in the reader.

1. Select a passage and choose **Clip**. You can also use the clapperboard on a saved highlight. Private note text stays on your device.
2. Use **Start** and **End** to add or remove complete lines. If the clip differs from your selection, open **Compare with my selection** to see both versions. Check the box to use the preview for the clip. Your original highlight stays unchanged. **Share exact quote** keeps only the words you selected.
3. The editor looks up George’s recording. If the passage matches a Pāḷi or English narration plan and audio is missing, opening the editor requests those groups through the reader queue. That can use generation credits even if you close the editor. Other translation languages remain visible. You can make a silent clip while waiting.
4. Choose **Create public link** to publish. Visitors see the passage full screen. Playback starts when the browser allows it. Tap **Play** if needed. Tap the text once to show playback controls, **Read in context** and **Share clip**. Tap again to hide them. Long passages scroll within the player. When you scroll to inspect the text, word tracking leaves your position alone until the next line, seek or playback restart.
5. For a video file, choose **Download video** or **Share video**. Keep the page visible during export. Rendering takes about as long as playback. Tap **Share video** again when the file is ready to open the device share sheet. If file sharing is unavailable, download the file and attach it in your app. Video export stays on the device and doesn’t create a public link.

A link can highlight up to 32 text spans across languages. For example, 16 Pāḷi lines paired with English use all 32 spans. The server can assemble up to 10 MiB of audio per clip, about 3 minutes 38 seconds at the current recording quality. Shorten the passage if it exceeds this size. If audio can’t be prepared, the editor waits for you to retry, adjust the passage or choose **Use silent clip**. Link previews use a 720 × 1280 portrait image. Messaging apps control the crop.

## Recording a video in older versions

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
