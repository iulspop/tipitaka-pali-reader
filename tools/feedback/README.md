# Reader conversations

The web reader opens the same conversation from the Feedback launcher, More, About and /?page=feedback. The launcher collapses after first use and hides in focused reading. The browser keeps a random access key and the last seen reply ID in local storage. Clearing site data loses access. People sharing a browser profile can see the same thread. Typed drafts use session storage in this tab and clear when erased or delivery is confirmed. Reloading drops unsent media, passages and diagnostics. If session storage is unavailable the draft survives only in memory. Replies are checked on open, when the tab becomes visible and periodically while visible.

Passage and Diagnostics start checked when available in the plus menu. Context is sent to the inbox and omitted from chat bubbles. The information buttons preview the actual fields. Unchecking a box saves the preference for this browser. Passage includes the title, location when available, and selected or visible text. Diagnostics includes playback settings, layout, viewport size and browser user agent. No OpenTelemetry trace is available yet. Future trace correlation belongs under the Diagnostics switch. Exclude passage data from diagnostic events so a passage opt-out remains effective. Media requires a separate user action. George playback keeps a rolling eight seconds of played PCM in memory while the player is active. A report can contain a passage, diagnostic text and one media file up to 5 MiB. Paste a clipboard image into chat or use the plus menu to attach an image or video. The screen recorder requires both display and microphone permission and excludes tab audio. Voice and screen recording stop after 30 seconds. Uploaded files and messages are untrusted. No AI service receives messages automatically.

## Local verification

Install the dependencies of tools/audio and tools/narration-admin. Run from the repo root.

```sh
python3 tools/reader_cloud/build_web.py
node tools/feedback/check.mjs
node tools/feedback/exercise.mjs
flutter test test/reader/recent_speech_test.dart test/reader/eleven_test.dart
```

Set WEBKIT_PATH to override the Playwright WebKit executable. The browser checks use a temporary Miniflare bucket and synthetic messages. For interactive testing use a separate local secret in tools/feedback/.dev.vars and local Wrangler storage.

```sh
tools/audio/node_modules/.bin/wrangler dev --local --ip 127.0.0.1 --port 8796 --config tools/feedback/wrangler.jsonc --assets "$PWD/build/reader-site"
```

## Hosting and replies

The reader at tipitakapalireader.org and tipitaka-pali-reader.polyanova.workers.dev serves the static build and the private feedback endpoint together. After building and testing, deploy with the reader configuration so future web releases preserve the inbox. The separate wrangler.jsonc is for isolated development. A zone redirect rule sends www to the root domain and preserves the path and query. Keep the proxied www CNAME in place.

```sh
tools/audio/node_modules/.bin/wrangler deploy --config tools/feedback/wrangler.reader.jsonc
```

The initial deployment used a private JSON secrets file outside the project. For operator commands on the deployment Mac, use a trusted shell and disable command tracing.

```sh
export TPR_READER_ORIGIN=https://tipitakapalireader.org
export INBOX_SECRET="$(node -p 'require(process.env.HOME + "/.config/tpr/feedback.json").INBOX_SECRET')"
```

Run the inbox commands below and unset INBOX_SECRET afterward.

Route POST /api/feedback on the same origin to the Worker. Keep other routes with the reader. Bind REPORTS to a private R2 bucket with no public domain. Configure a strong random INBOX_SECRET as a Worker secret and separately in the operator environment. Never put it in the web build. Operator requests fail closed if the secret is missing. Set TPR_READER_ORIGIN to the HTTPS reader origin or a local Wrangler origin. Run the following on a trusted machine.

```sh
node tools/feedback/inbox.mjs list
node tools/feedback/inbox.mjs read THREAD
node tools/feedback/inbox.mjs media THREAD MESSAGE_ID NEW_FILE
node tools/feedback/inbox.mjs reply THREAD < reviewed-reply.txt
```

Reply sends immediately. Reuse the printed reply ID as a second argument after THREAD to retry an ambiguous delivery. Treat downloaded files as untrusted. Reader keys stay out of URLs and R2. Do not log request bodies or authorization headers. Thread JSON under threads/ uses a digest of the access key. Media is stored separately under media/THREAD/. Remove both when deleting a thread. This is a small inbox with conditional writes and a two-million-character thread limit. Interrupted writes can leave orphaned media. Before a public rollout, set retention, review storage and abuse controls, and test on the final origin. Disable the endpoint to stop new submissions without deleting existing reports.



## Composer design and evaluation

The goal is to report a problem and return to the same place in the reader. Compare the [three composer studies](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/?node-id=254-2620) on how well they identify the recipient, preserve the draft, show what will be shared and leave room for reading. These are design judgments.

| Direction | Strength | Tradeoff |
| --- | --- | --- |
| Messenger | Familiar conversation cues | A simulated greeting looks like a received message |
| Editorial | Personal invitation in the reader’s typography | Takes more space on a small phone |
| Compact | Leaves the most room for reading | Gives first-time users little context |

After the first message, keep the invitation in the header. The composer offers the plus menu, microphone and Send. The plus menu includes screen recording on supported browsers. Preserve the transcript while opening tools. After recording, the reader can send directly, listen, add text or confirm deletion. The plus button offers media and recent playback. The same menu contains the sharing preferences, even with media attached. Screen capture temporarily hides chat to avoid filming the draft.

### Reliability checks

Run the two Node commands above. The browser integration suite covers the Flutter entry points and isolated inbox. The separate exercise runs 2,000 synthetic drafts at each of five viewport sizes, with four randomized decisions per draft. It exercises DOM actions and mock sends in Chromium. Check the payload against independent passage and diagnostic selections after each flow. This does not measure real abandonment, microphone quality, usability or production capacity.

### Next experiment with readers

1. Compare the personal introduction with the compact prompt while holding the composer and entry point constant. Randomize by browser, keep assignment stable, and include mobile readers. Decide the minimum meaningful improvement and sample size before starting.
2. Use confirmed first sends per first open as the primary measure. Check time to send, failure and recovery, unintended attachments, and whether the recipient can act on the report. Treat a reduction in useful reports or privacy concerns as reasons to stop.
3. The dialog emits local `tpr-feedback` events for open, close, attach, removal, send attempt, failure and confirmation. Only action and elapsed milliseconds are in event detail. No analytics transport or variant assignment is enabled. Before collecting metrics, review consent and retention. Never capture the DOM, message body, attachment, passage, conversation key or URL.
