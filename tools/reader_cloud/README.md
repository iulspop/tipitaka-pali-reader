# On-demand Flutter reader

For the published reader, set `TPR_EN_DB` to the installed ePitaka `lang_en.db` before exporting. Omitting the English pack produces a Pāḷi-only reader with translated titles.

Use Flutter 3.38.5 and Python 3 from the project root. Keep the normal native
entry point for installations that use the bundled SQLite databases.

```sh
flutter pub get
python3 tools/reader_cloud/library_order.py --check
python3 tools/reader_cloud/export.py --translation "en=$TPR_EN_DB"
flutter test --no-pub test/reader
python3 tools/reader_cloud/build_web.py
python3 -m http.server 8769 --bind 127.0.0.1 --directory build/reader-site
```

After updating the bundled databases, run `python3 tools/reader_cloud/library_order.py`
to regenerate the Flutter and HTML library order. The generator uses the original
TPR `books.sort_order` and the first mapped page of each ePiṭaka volume.
It keeps each collection together and preserves the order of chapters within volumes.

Open http://127.0.0.1:8769/ and allow the first load to finish online.
The site needs localhost or HTTPS for the service worker and browser cache.
Use the generated `build/reader-site` directory. A default Flutter web build
includes native assets. The packaging script stages a separate build and
checks the service worker format before enabling offline root navigation.
The web build uses the Roboto fallback and its license from the Flutter SDK
under `bin/cache/artifacts/material_fonts`. Put the SDK's `bin` directory
on PATH so the build can locate these files alongside the Flutter executable.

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

## Shared narration

Select **George** in the voice menu for Pāḷi, English or both. The published
reader uses the shared audio service. Listeners need no API key. The device
voice is available without waiting for new audio.

George streams audio while online. The reader buffers upcoming audio in memory
during playback. Device speech is available when supported by the device.
Turning on **Offline mode** manually
keeps the reader local even after the browser reconnects.

See [Narration V2](../../docs/narration-v2.md) for service configuration,
cache identity, operator controls and deployment checks.

## Web release with fast reading links

From the repository root, after exporting the current English and Pāḷi corpus, run

```sh
flutter test --no-pub tools/reader_cloud/indexing_pilot_test.dart
python3 tools/reader_cloud/build_web.py --reading-preview
PREVIEW_ROOT=build/reader-preview OPEN=1 KBPS=80000 MODES=request DOCS=sn1.1,sn56.11,mn10,annya_chant_daily~1 node tools/reader_cloud/preview_test.cjs
tools/audio/node_modules/.bin/wrangler deploy --config tools/feedback/wrangler.reader.jsonc --assets "$PWD/build/reader-preview" --dry-run
```

Remove the dry-run flag to publish. This build defers Literata and chanting bodies. It serves four selectable HTML passages under /read/ with indexing disabled. The preview remains readable for saved sessions and explicit passage links. Tap Open reader here to continue in Flutter. For multilingual views and highlighted links run the local publisher described in the [routing plan](../../docs/reader-routing-pilot-plan.md). Keep the asset override on subsequent releases. The default reader-site build omits these optimizations and links.
