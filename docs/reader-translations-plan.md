# Pāḷi with one or two translations

1. Verify the source language packs and their passage alignment, including missing translations. Keep fixtures out of the release.
2. Allow a primary and optional distinct secondary translation, with English first by default. Persist choices and support a direct link that overrides preferences for one reading.
3. Show Pāḷi, English and Chinese in order on mobile and desktop, preserving script selection, a readable fallback and the same passage through startup.
4. Test real passages and missing coverage. Build and deploy the web reader, verify the public link and provide it for sharing. Leave narration and the admin dashboard unchanged.

## All translation languages

Both selectors use the 22 languages published for the TPR installer. These include Bengali, Chinese, Czech, English, French, German, Hindi, Indonesian, Japanese, Khmer, Korean, Lao, Marathi, Myanmar, Nepali, Portuguese, Russian, Sinhala, Spanish, Tamil, Thai and Vietnamese.

Each language uses the same book, paragraph and line identifiers as the Pāḷi. Missing rows leave the original readable. Coverage varies by language. All 22 cover every row in [SN 56.11](https://tipitakapalireader.org/read/sn56.11?primary=de&secondary=ja#p2475-1). The other multilingual HTML previews are SN 1.1 and MN 10. Other supported books use the language selectors in Flutter.

The upstream translations can contain mixed scripts within a word. Examples include Japanese SN 1.1 at p7-1 and Bengali SN 56.11 at p2475-5. Preserve the source wording for review when refreshing the archives.

The reader requests translation packs on demand. Each pack contains up to 16 consecutive blocks in manifest order. Rebuild all languages after changing the base Pāḷi text or block order. Static previews request separate files for the selected languages beyond English. Only Pāḷi and English are available for audio.

## Initial Chinese release

The production reader uses the same Chinese source as the TPR language installer. Its ePitaka AI translation is for reference. Matching identifiers verify alignment, not translation quality. SN 56.11 has Chinese in 46 of 46 rows, MN 10 in 329 of 329 and SN 1.1 in 17 of 18. Daily Chanting remains Pāḷi and English. Across the export 1,271,307 rows matched nonempty Chinese text.

Choose **Settings → Primary translation** and **Secondary translation**. The second language defaults to Off. Changing to the current secondary swaps languages. The shared view takes precedence on the linked document. The initial static HTML is bilingual without JavaScript. With JavaScript it applies the language order before Flutter takes over.

[SN 56.11 in Pāḷi, English and Chinese](https://tipitakapalireader.org/read/sn56.11?primary=en&secondary=zh#p2475-1) · [MN 10 in Pāḷi, Chinese and English](https://tipitakapalireader.org/read/mn10?primary=zh&secondary=en#p281-1)

Following the additional audio request, playback accepts only Pāḷi and English. A separate narration track prevents a displayed Chinese passage from being passed to the English voice. Browser testing replaces speech with a silent mock. No narration was purchased.

## Rebuilding

Use the existing English export. Extract epitaka_zh.db from the [ePitaka Chinese archive](https://github.com/dhammanana/epitaka_app/releases/download/latest/epitaka_zh.zip) in build/translation-source. The archive used here has SHA-256 69884ad59a4081ceb7ff36b7572af35d0e2727c38946f1da0f182d5f9d219e15. Chinese.ttf is a regular-weight subset of Noto Serif SC covering characters in this database, with the OFL included alongside it. Recheck glyph coverage for new revisions.

```sh
# Start with build/content from the English export.
mkdir -p build/translation-source
(
  set -e
  cd build/translation-source
  hashes=../../tools/reader_cloud/translation-archives.sha256
  while read -r hash archive; do
    curl -fSL "https://github.com/dhammanana/epitaka_app/releases/download/latest/epitaka_${archive}" -o "$archive"
  done < "$hashes"
  shasum -a 256 -c "$hashes"
  while read -r hash archive; do
    unzip -o "$archive" "epitaka_${archive%.zip}.db"
  done < "$hashes"
)
python3 tools/reader_cloud/translation_catalog.py build/translation-source
flutter test --no-pub tools/reader_cloud/indexing_pilot_test.dart
TPR_AUDIO_URL=https://tpr-audio.polyanova.workers.dev python3 tools/reader_cloud/build_web.py --production-candidate --observability --country-counts --reading-preview
node tools/reader_cloud/translation_test.cjs
PUBLIC_TEST=1 node tools/reader_cloud/translation_test.cjs
```
