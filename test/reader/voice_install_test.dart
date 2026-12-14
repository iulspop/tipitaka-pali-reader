import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/voice_install.dart';
import 'package:tipitaka_pali/reader/ashoka.dart';
import 'package:tipitaka_pali/reader/voice_pack.dart';

void main() {
  test('Ashoka uses the Sinhala reading from the audition', () {
    expect(ashokaText(VoicePack.ashoka.sample),
        'නමෝ තස්ස භගවතෝ අරහතෝ සම්මාසම්බුද්ධස්ස. කථඤ්ච පන භික්ඛවේ, භික්ඛු වේදනාසු වේදනානුපස්සී විහරති?');
    expect(ashokaText('27. mettā'), 'මෙත්තා');
    expect(ashokaText('evaṁ'), ashokaText('evaṃ'));
  });

  test('Ashoka uses native synthesis and keeps Sinhala phonemes', () {
    expect(VoicePack.ashoka.usesPython, isFalse);
    final sentences = ashokaPhones(VoicePack.ashoka.sample)
        .map((s) => String.fromCharCodes(s))
        .toList();
    expect(sentences, hasLength(2));
    expect(sentences.first,
        'nˈɐmoː tˈɐssɐ bʰˈɐɡɐwˌɐtoː ˈɐɹɐhˌɐtoː sˈɐmmaːsˌɐmbuddʰˌɐssɐ.');
    expect(sentences.last, contains('bʰˈikkʰu'));
    expect(ashokaPhones('27.'), isEmpty);
    expect(ashokaPhones('evaṁ'), ashokaPhones('evaṃ'));
  });

  test('verification leaves UI state behind and rejects a corrupt download',
      () async {
    final home = await Directory.systemTemp.createTemp('voice-test-');
    addTearDown(() => home.delete(recursive: true));
    const pack = VoicePack.pali;
    final installer = VoiceInstall(home, pack);
    final chunk = Uint8List(1024 * 1024);
    final client = MockClient.streaming((request, body) async {
      final bytes = Stream.fromIterable([
        ...List.filled(pack.bytes ~/ chunk.length, chunk),
        Uint8List(pack.bytes % chunk.length),
      ]);
      return http.StreamedResponse(bytes, 200);
    });
    addTearDown(client.close);
    // Like an open HTTP client, a ReceivePort cannot cross isolate boundaries.
    final port = ReceivePort();
    addTearDown(port.close);
    var last = 0.0;
    await expectLater(
        installer.download(client, (progress) {
          port.sendPort.send(progress);
          last = progress;
        }),
        throwsA(isA<FormatException>()
            .having((e) => e.message, 'reason', 'Voice checksum mismatch')));
    expect(last, 1);
    expect(await home.list().isEmpty, isTrue);
  });
}
