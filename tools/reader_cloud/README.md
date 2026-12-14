# On-demand Flutter reader

For the published reader, set `TPR_EN_DB` to the installed ePitaka `lang_en.db` before exporting. Omitting the English pack produces a Pāḷi-only reader with translated titles.

Use Flutter 3.38.5 and Python 3 from the project root. Keep the normal native
entry point for installations that use the bundled SQLite databases.

```sh
flutter pub get
python3 tools/reader_cloud/export.py --translation "en=$TPR_EN_DB"
flutter test --no-pub test/reader
python3 tools/reader_cloud/build_web.py
python3 -m http.server 8769 --bind 127.0.0.1 --directory build/reader-site
```

Open http://127.0.0.1:8769/ and allow the first load to finish online.
The site needs localhost or HTTPS for the service worker and browser cache.
Use the generated `build/reader-site` directory. A default Flutter web build
includes native assets. The packaging script stages a separate build and
checks the service worker format before enabling offline root navigation.

The exporter writes a manifest and immutable compressed packs to
`build/content`. Supply `--translation en=path/to/lang_en.db` to the exporter
to include an optional translation. Serve the hash-named files as raw bytes
without a Content-Encoding header. The reader verifies and decompresses them.

The browser loads the catalog, fetches the Pāḷi index in the background and
caches text and dictionary packs as needed. Searches run on the device.
The server receives pack identifiers, which can reveal what was read.
Download the search index and desired volumes or the entire library before
enabling offline mode. Offline passage results cover downloaded text only.
Clearing site data or browser storage eviction can remove these downloads.

## Library languages

The bundled English heading index supports title search even without a full
English translation. Regenerate it from the ePitaka English translation pack
with `python3 tools/reader_cloud/title_index.py /path/to/lang_en.db`.
It uses only first lines at release heading coordinates and skips entries
over 220 characters to avoid showing passage text as a title.

For translated passage search, include the translation when exporting content.
For example, use `python3 tools/reader_cloud/export.py --translation en=/path/to/lang_en.db --translation zh=/path/to/lang_zh.db`. Each language gets
a separate heading pack so switching titles does not fetch the volume text.

## Chanting guides

The reader bundles nine guides. Five are original TPR guides from
[bksubhuti/tpr_downloads at a63b5ba](https://github.com/bksubhuti/tpr_downloads/tree/a63b5ba/release_zips).

The three additional guides come from the [TPR database packages](https://github.com/bksubhuti/tpr_downloads/releases/tag/packages).
Use Python 3.11+ with SQLite deserialization support. To regenerate offline,
set `TPR_CHANT_PACKAGES` to a directory containing `chant_nissarana.pkg.zip`,
`chant_nauyana.pkg.zip` and `chant_bhavana.pkg.zip` and supply the EPUB below.
The importer verifies each database before reading it. It supplies English
for Nissarana’s opening homage and closing Sādhu, keeps Nā-Uyana’s Sinhala
lines as silent notes, and restores the two columns on Bhāvanā’s final page,
completing the truncated sixth wish from the repeated English formula.

Run `python3 tools/reader_cloud/chanting.py` with that repository next to
this one to regenerate `assets/chanting.json.gz`. The importer reads page
markup without executing the extension SQL. It keeps the release book IDs
and page offsets. The importer first pairs adjacent marked lines, then applies
`chanting_alignment.json` to those stable, one-based paragraph numbers.
The SHA-256 covers the intermediate JSON before editorial corrections.

Each override contains a Pāḷi and an English selector. Positive numbers use
the original text slot, negative numbers use the translation slot, and lists
join fragments. A book and rows object reuses a parallel reading, including
the two complementary versions of the SBS Wheel discourse. Literal strings
are generated English translations or adaptations, primarily for IIT and
SBS. These additions have not been checked by a Pāḷi editor.

An omitted row keeps its original pair or heading. A null row redirects
old bookmarks to the joined chant. A note becomes a display-only row with
level −1. Headings and notes stay outside both speech channels.

The web service worker caches the supplement with the app. No separate
English download is required for these guides. When updating the source,
check existing paragraph addresses before replacing the asset because
bookmarks use the order of the imported rows.

### A Chanting Guide (Dhammayut Order)

The sixth guide is [A Chanting Guide](https://www.dhammatalks.org/books/ChantingGuide/),
© 1994 The Dhammayut Order in the United States of America, fourth edition
revised 2017. The text is distributed under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).
The publisher considers any sale commercial. Retain these terms and the
in-book credit when redistributing the data.

The importer downloads the [official EPUB](https://www.dhammatalks.org/Archive/Writings/Ebooks/ChantingGuide210709.epub)
once per rebuild and checks its SHA-256. To rebuild offline, run
`python3 tools/reader_cloud/chanting.py ../tpr_downloads/release_zips /path/to/ChantingGuide210709.epub`.
The app only needs the bundled asset. The 95 numbered EPUB sections
serve as page targets. Artwork and embedded fonts are excluded.

TPR groups verse lines with their translations, adds English for four
leader prompts and reuses the preceding English for a repeated invitation.
The optional fourth row field contains pairs of UTF-16 offsets for syllable
marks in Roman Pāḷi or emphasis in explanatory notes. The English meditation
appendix uses an empty Pāḷi field. No recordings are included.

## Optional ElevenLabs playback

Open **More → Voice and speed → ElevenLabs** in the web or native reader.
Stock demos load directly from ElevenLabs and its audio hosts. No key is
needed for those demos. Use a personal key with text-to-speech and text-to-dialogue access
and a credit limit. Never put a key in the application build or Worker.

After connecting, return to **Voice and speed** and choose each language
independently. The language lists include on-device and ElevenLabs voices.
Only languages assigned to ElevenLabs send their passages to the service.
The previous shared preset does not opt either language into online playback.
Disconnecting restores local or system playback until you reconnect.
Playback can send up to two upcoming speech segments ahead of the playhead.
These requests can use credits even if you stop before hearing the audio.
Connected ElevenLabs previews use credits and play only the selected language.
English uses the underlying stock or custom voice. The preset's accent
and script apply only to Pāḷi.
Chanting books and Chanting mode use slower speech with higher stability.
Pāḷi uses Eleven v4 with character timing and the selected preset's Bengali,
Sinhala or Thai script and language code to approximate pronunciation.

To use a custom voice, connect and choose Customize in the language list.
Paste a voice ID or use a permitted solo recording. The latter requires
Instant Voice Cloning access and permission to create voices. Only the
explicit upload action sends the recording. Complete any required verification
in ElevenLabs. A clone remains in the ElevenLabs account after disconnect.
The preset override lasts for this session. The generated delivery can
differ from the original tune and timing.

Only the preset choices persist locally. Disconnect, reload the web page or close the
reader to clear the session key and in-memory replay cache. Native playback
uses a temporary MP3 removed after playback. With offline reading enabled,
TPR skips ElevenLabs. On a synthesis error, playback pauses so the listener
can retry or disconnect and continue with the local or system voice.
