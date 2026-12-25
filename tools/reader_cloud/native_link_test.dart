import 'dart:convert';
import 'package:tipitaka_pali/reader/cloud_corpus.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tipitaka_pali/reader/session.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/native_link.dart';
import 'package:tipitaka_pali/reader/reading_address.dart';

void main() {
  test('MN 1 research citations open the exact sentence', () {
    final url = readerLink('https://tipitakapalireader.org/read/mn1?from=p7-2#p7-2');
    expect(ReadingAddress.parse(url!)!.from!.key, 'M-i:7:2');
  });

  test('reader short links preserve the full route on the canonical host', () {
    const path = '/read/mn10?primary=en&secondary=zh&from=p313-1#p313-1';
    expect(readerLink('https://palireader.org$path').toString(),
        'https://tipitakapalireader.org$path');
    expect(readerLink('https://admin.palireader.org$path'), isNull);
    expect(readerLink('http://palireader.org$path'), isNull);
  });

  test('original app page, encoded excerpt and precise newer route', () {
    const rows = [
      ['mula_ma_01', 76, 'M-i', 313, 14],
      ['mula_ma_01', 75, 'M-i', 309, 4],
      ['other', 1, 'M-ii', 313, 1],
    ];
    final page = CloudCorpus.originalPageFor(const Place('M-i', 313), rows);
    expect(page, ('mula_ma_01', 75));
    expect(CloudCorpus.originalPageFor(const Place('M-i', 313, 14), rows),
        ('mula_ma_01', 76));
    expect(CloudCorpus.originalPageFor(const Place('Mp-iv', 323), const [
      ['attha_an_02', 249, 'Mp-iii', 995, 1],
      ['attha_an_02', 250, 'Mp-iv', 1005, 1],
    ]), ('attha_an_02', 249));
    final path = Uri.parse('/read/mn10?primary=en&secondary=zh&from=p313-1#p313-1');
    final link = originalAppLink(path, 'mn10', page, 'Kathañca pana');
    expect(link.scheme, 'tpr.pali.tools');
    expect(link.host, 'open');
    expect(link.queryParameters['book_id'], 'mula_ma_01');
    expect(link.queryParameters['page_number'], '75');
    expect(utf8.decode(base64Decode(link.queryParameters['selected_text']!)),
        'Kathañca pana');
    expect(readerLink(link.toString()).toString(), 'https://tipitakapalireader.org$path');
    expect(readerLink('tpr.pali.tools://open?sutta=mn10&tpr_path=https://example.com/'), isNull);
  });

  test('Duplicate tabs keep distinct history entries across restoration',
      () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    String? trail;
    final s = Session(prefs, saveTrail: (value) {
      trail = value;
      return true;
    });
    s.open(Location(const Place('S-i', 7), 'SN 1.1')..entryId = 'original');
    s.open(s.current.copy(), newTab: true);
    expect(s.current.entryId, isNull);
    s.current.entryId = 'duplicate';
    await s.flush();
    final restored = Session(prefs, localTrail: trail);
    expect(
        restored.tabs.map((t) => t.current.entryId), ['original', 'duplicate']);
    expect(restored.tabs.first.current.place.key, restored.current.place.key);
    expect(restored.selected, 1);
    expect(prefs.containsKey(Session.key), false);
  });
  test('Cold and warm app deliveries resolve once, to a reviewed place', () {
    final links = LinkDeliveries();
    final first = links
        .take(Uri.parse('https://tpr.pali.tools/open/?sutta=MN10&from=p313-1'));
    expect(ReadingAddress.parse(first!)!.from!.key, 'M-i:313:1');
    expect(
        links.take(Uri.parse('tpr.pali.tools://open?sutta=mn10&from=p313-1')),
        isNull);
    final daily = links
        .take(Uri.parse('tpr.pali.tools://read/annya_chant_daily~1#p600-1'));
    expect(ReadingAddress.parse(daily!)!.from!.key, 'annya_chant_daily:600:1');
    expect(readerLink('https://tipitakapalireader.org/?read=sn56.11')!.path,
        '/read/sn56.11');
    expect(
        readerLink('https://tipitakapalireader.org/read/sn1.1/en#p7-1')!
            .fragment,
        'p7-1');
    expect(
        readerLink('tpr.pali.tools://open?book_id=mula_ma_01&page_number=70')!
            .queryParameters['book_id'],
        'mula_ma_01');
    for (final value in [
      'https://fake.tpr.pali.tools/read/mn10',
      'https://tipitakapalireader.org/web/read/mn10',
      'https://tipitakapalireader.org/search?q=a',
      'tpr.pali.tools://open?sutta=x&sutta=y',
      'tpr.pali.tools://open?book_id=x&page_number=0'
    ]) {
      expect(readerLink(value), isNull, reason: value);
    }
  });
}
