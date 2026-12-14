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
