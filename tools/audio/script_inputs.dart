// Run from the repository root. These are private, frozen study inputs.
// Only derived digests and counts belong in the scheduler allowlist.
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:tipitaka_pali/utils/pali_script.dart';
import 'package:tipitaka_pali/utils/pali_script_converter.dart';

void main() {
  final out = Directory('build/narration/pronunciation')
    ..createSync(recursive: true);
  final cases = <String, Object>{};
  for (final (name, id, start, end) in [
    (
      'ceto',
      '53bb511ac0e315dc24ae864e1a7c065c722e98d5c43e143691a530f1823a9e11',
      9,
      11
    ),
    (
      'flood',
      '7c92c9f0d5c1cba2dc78dfde76d8b7ba6f78a7b89f794700aeb81fdf9d560b9b',
      0,
      1
    ),
  ]) {
    final raw = File('tools/audio/catalog/$id').readAsBytesSync();
    if (sha256.convert(raw).toString() != id) {
      throw StateError('Edition changed');
    }
    final groups = (jsonDecode(utf8.decode(raw)) as List)
        .cast<String>()
        .sublist(start, end);
    final lines = groups.join('\n\n').split('\n\n');
    if (lines.length.isOdd ||
        (name == 'ceto' && !lines[6].startsWith('“Cetopadosahetu pana'))) {
      throw StateError('Review bilingual pairing');
    }
    for (final script in [
      Script.roman,
      Script.kannada,
      Script.sinhala,
      Script.devanagari
    ]) {
      final translated = List.of(lines);
      for (var i = 0; i < lines.length; i += 2) {
        if (script == Script.roman) continue;
        translated[i] = lines[i].replaceAllMapped(
            RegExp(r'[\p{L}\p{M}]+', unicode: true),
            (m) => PaliScript.getScriptOf(
                script: script, romanText: m[0]!.toLowerCase()));
        if (RegExp(r'[a-z]', caseSensitive: false).hasMatch(translated[i])) {
          throw StateError('Unconverted Pāḷi');
        }
      }
      final text = translated.join('\n\n');
      final key = '$name-${script.name}';
      final bytes = utf8.encode(text);
      final digest = sha256.convert(bytes).toString();
      File('${out.path}/$key.txt').writeAsBytesSync(bytes);
      cases[key] = [id, start, end, text.length, digest];
      stdout.writeln(
          '$key ${text.length} ${translated[name == "ceto" ? 6 : 0].split(" ").first}');
    }
  }
  File('${out.path}/cases.json').writeAsStringSync(jsonEncode(cases));
}
