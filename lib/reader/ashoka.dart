import 'dart:convert';
import 'dart:io';
import '../utils/pali_script_converter.dart';

String ashokaText(String source) {
  final roman = source
      .toLowerCase()
      .replaceAll('ṁ', 'ṃ')
      .replaceAll(RegExp(r'[^a-zāīūṭḍṅñṇḷṃ,;:.!?]+'), ' ')
      .replaceFirst(RegExp(r'^[\s,;:.!?]+'), '')
      .trim();
  // Match the audition's long e/o except before a consonant cluster.
  final sinhala =
      TextProcessor.convertFrom(roman, Script.roman).replaceAll('\u200d', '');
  const longVowels = {'ෙ': 'ේ', 'ො': 'ෝ', 'එ': 'ඒ', 'ඔ': 'ඕ'};
  return sinhala.replaceAllMapped(
      RegExp(r'[ෙොඑඔ](?![ක-ෆ]්)'), (m) => longVowels[m[0]]!);
}

const ashokaModel = 'si_LK-ashoka-medium.onnx';

// The upstream Piper model has no ONNX metadata. Sherpa reads these
// ModelProto.metadata_props (field 14) to select the Piper tokenizer.
// All strings and message lengths here fit a single protobuf varint byte.
final _metadata = [
  for (final e in const {
    'model_type': 'vits',
    'comment': 'piper',
    'language': 'Sinhala',
    'voice': 'si',
    'has_espeak': '1',
    'n_speakers': '1',
    'sample_rate': '22050',
  }.entries) ...[
    0x72,
    4 + e.key.length + e.value.length,
    0x0a,
    e.key.length,
    ...e.key.codeUnits,
    0x12,
    e.value.length,
    ...e.value.codeUnits
  ],
];

// Run only on the checksum-verified files in the private staging directory.
Future<void> prepareAshoka(Directory dir) async {
  final model = File('${dir.path}/$ashokaModel');
  final config = jsonDecode(await File('${model.path}.json').readAsString());
  final ids = config['phoneme_id_map'] as Map;
  final tokens = StringBuffer();
  for (final entry in ids.entries) {
    tokens.writeln('${entry.key} ${entry.value.single}');
  }
  await File('${dir.path}/tokens.txt').writeAsString(tokens.toString());
  await model.writeAsBytes(_metadata, mode: FileMode.append);
}

Future<bool> validAshoka(Directory dir) async {
  final model = File('${dir.path}/$ashokaModel');
  final tokens = File('${dir.path}/tokens.txt');
  return await model.exists() &&
      await model.length() == 63516050 + _metadata.length &&
      await tokens.exists() &&
      await tokens.length() > 0;
}

// Generate the Sinhala voice's IPA directly. Preserve the full short a
// from the audition instead of reducing unstressed syllables to schwa.
List<List<int>> ashokaPhones(String source) {
  const consonants = {
    'ක': 'k',
    'ඛ': 'kʰ',
    'ග': 'ɡ',
    'ඝ': 'ɡʰ',
    'ඞ': 'ŋ',
    'ච': 'tʃ',
    'ඡ': 'tʃʰ',
    'ජ': 'dʒ',
    'ඣ': 'dʒʰ',
    'ඤ': 'ɲ',
    'ට': 'ʈ',
    'ඨ': 'ʈʰ',
    'ඩ': 'ɖ',
    'ඪ': 'ɖʰ',
    'ණ': 'ɳ',
    'ත': 't',
    'ථ': 'tʰ',
    'ද': 'd',
    'ධ': 'dʰ',
    'න': 'n',
    'ප': 'p',
    'ඵ': 'pʰ',
    'බ': 'b',
    'භ': 'bʰ',
    'ම': 'm',
    'ය': 'j',
    'ර': 'ɹ',
    'ල': 'l',
    'ව': 'w',
    'ස': 's',
    'හ': 'h',
    'ළ': 'ɭ',
  };
  const vowels = {
    'අ': 'ɐ',
    'ආ': 'aː',
    'ඉ': 'i',
    'ඊ': 'iː',
    'උ': 'u',
    'ඌ': 'uː',
    'එ': 'e',
    'ඒ': 'eː',
    'ඔ': 'o',
    'ඕ': 'oː',
    'ා': 'aː',
    'ි': 'i',
    'ී': 'iː',
    'ු': 'u',
    'ූ': 'uː',
    'ෙ': 'e',
    'ේ': 'eː',
    'ො': 'o',
    'ෝ': 'oː',
  };
  final text = ashokaText(source);
  final sentences = <List<int>>[];
  var phones = StringBuffer();
  var syllable = 0;
  void vowel(String sound) {
    if (syllable == 0) phones.write('ˈ');
    if (syllable > 0 && syllable.isEven) phones.write('ˌ');
    phones.write(sound);
    syllable++;
  }

  void finish() {
    final line = phones.toString().trim();
    if (line.contains('ˈ')) sentences.add(line.runes.toList());
    phones = StringBuffer();
  }

  for (var i = 0; i < text.length; i++) {
    final c = text[i];
    if (consonants.containsKey(c)) {
      phones.write(consonants[c]);
      final next = i + 1 < text.length ? text[i + 1] : '';
      if (next == '්') {
        i++;
      } else if (!vowels.containsKey(next) || 'අආඉඊඋඌඑඒඔඕ'.contains(next)) {
        vowel('ɐ');
      }
    } else if (vowels.containsKey(c)) {
      vowel(vowels[c]!);
    } else if (c == 'ං') {
      phones.write('m');
    } else if (' ,;:.!?'.contains(c)) {
      phones.write(c);
      syllable = 0;
      if ('.!?'.contains(c)) finish();
    } else {
      return [];
    }
  }
  finish();
  return sentences;
}
