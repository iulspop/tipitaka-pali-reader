import 'package:tipitaka_pali/reader/speech_map.dart';
import 'package:scrollable_positioned_list/scrollable_positioned_list.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/gestures.dart'
    show PointerScrollEvent, kSecondaryMouseButton;
import 'package:flutter/services.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/eleven.dart';
import 'package:tipitaka_pali/reader/speech_pcm.dart';
import 'package:tipitaka_pali/reader/cloud_audio.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/session.dart';
import 'package:tipitaka_pali/reader/voice.dart';
import 'package:tipitaka_pali/reader/tpr_design_tokens.dart';
import 'package:tipitaka_pali/reader/workspace.dart';
import 'package:tipitaka_pali/services/prefs.dart';
import 'package:tipitaka_pali/services/database/database_helper.dart';

class TestOnlineAudio implements VoiceAudio {
  int plays = 0;
  @override
  Future<void> play(String url, double rate, void Function(double) tick) async {
    plays++;
  }

  @override
  void stop() {}
}

class TestQueue extends TestOnlineAudio implements QueuedAudio {
  final played = <SpeechPcm>[];
  final queued = <SpeechPcm?>[];
  @override
  bool get canQueue => true;
  @override
  Future<void> playQueued(SpeechPcm clip, void Function(double) tick,
      Future<SpeechPcm?> Function() next) async {
    played.add(clip);
    queued.add(await next());
  }

  @override
  void dispose() {}
}

class LoopQueue extends TestQueue {
  final wrapped = Completer<void>();

  @override
  Future<void> playQueued(SpeechPcm clip, void Function(double) tick,
      Future<SpeechPcm?> Function() next) async {
    await super.playQueued(clip, tick, next);
    if (played.length >= 3) await wrapped.future;
  }
}

class TestVoice extends ReaderVoice {
  final attempts = <String>[];
  final prepared = <String>[];
  @override
  Future<bool> prepare(String text, double speed) async {
    prepared.add(text);
    return true;
  }

  @override
  Future<void> download() async {
    installed = true;
    notifyListeners();
  }

  @override
  Future<void> remove() async {
    installed = false;
    notifyListeners();
  }

  @override
  Future<void> preview() async {}
  @override
  Future<void> stop() async {}
  @override
  Future<bool> speak(
      String text, double speed, void Function(int, int) highlight) async {
    attempts.add(text);
    return attempts.length == 1;
  }
}

class ControlledVoice extends TestVoice {
  late Completer<bool> pending;

  @override
  Future<bool> speak(
      String text, double speed, void Function(int, int) highlight) {
    attempts.add(text);
    pending = Completer<bool>();
    return pending.future;
  }
}

class ListeningFixture extends Fixture {
  final bool opening;
  ListeningFixture({this.opening = false});
  late final next = Branch('Next discourse',
      ref: 'MN 11', level: 4, place: const Place('M-i', 315), parent: chapter);
  @override
  Future<List<Branch>> tree(String id) async => [
        volume,
        discourse,
        section,
        Branch('Next division',
            level: 2, place: const Place('M-i', 314), parent: volume),
        next
      ];
  @override
  Future<Branch> at(Place p) async => p.para >= 315 ? next : section;
  @override
  Future<List<Passage>> read(Place p,
      {String language = '',
      bool variants = false,
      int count = 100,
      bool before = false}) async {
    final rows = [
      if (opening) const Passage(Place('M-i', 1), 'Namo tassa'),
      if (opening) const Passage(Place('M-i', 2), 'Majjhimanikāyo'),
      for (final row in await super.read(p))
        if (language == 'en')
          Passage(row.place, row.pali, translation: 'Thus have I heard.')
        else
          row,
      const Passage(Place('M-i', 314), 'Vaggo'),
      const Passage(Place('M-i', 315), 'Evaṃ me sutaṃ')
    ];
    return rows
        .where((r) =>
            (r.place.para < p.para ||
                r.place.para == p.para && r.place.line < p.line) ==
            before)
        .take(count)
        .toList();
  }
}

class SectionFixture extends ListeningFixture {
  late final second = Branch('Second section',
      level: 5, place: const Place('M-i', 314), parent: discourse);
  @override
  Future<List<Branch>> tree(String id) async =>
      [volume, discourse, section, second, next];
  @override
  Future<Branch> at(Place p) async =>
      p.para == 314 ? second : await super.at(p);
}

class MinimapFixture extends SectionFixture {
  MinimapFixture({this.firstLength = 32});
  final int firstLength;

  @override
  Future<List<Passage>> read(Place p,
      {String language = '',
      bool variants = false,
      int count = 100,
      bool before = false}) async {
    if (before) return [];
    return [
      for (final (para, length) in [(312, firstLength), (314, 64)])
        for (var i = 1; i <= length; i++)
          Passage(
              Place(p.book, para, i),
              'Kathañca pana, bhikkhave, bhikkhu vedanāsu vedanānupassī viharati? ' *
                  2),
    ];
  }
}

class FlatMinimapFixture extends MinimapFixture {
  @override
  Future<List<Branch>> tree(String id) async => [volume, discourse, next];
  @override
  Future<Branch> at(Place p) async => discourse;
}

class MarginFixture extends Fixture {
  final bool compound;
  MarginFixture(this.compound);
  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      [Passage(p, compound ? 'vedanānupassī' : 'vedanāsu')];
  @override
  Future<Map<String, Gloss>> quickGlosses(Set<String> words) async => {
        for (final word in words)
          word: compound
              ? const Gloss(
                  'contemplating feeling', 'Nominative singular · masculine')
              : const Gloss('in feelings', 'Locative plural · feminine')
      };
  @override
  Future<List<Entry>> lookup(String word) async => [
        Entry(
            compound ? word : 'vedanā 1',
            'feeling',
            'Digital Pāḷi Dictionary',
            '',
            compound
                ? {
                    'Grammar': 'adj, comp',
                    'Commentary': '(SNa) vedanāsū',
                    'Compound': 'dutiyā tappurisa (vedanaṃ + anupassī)',
                    'Construction': 'vedanā + anupassī'
                  }
                : {
                    'Root': '√vid 8 *e (know, sense, feel)',
                    'Construction': '√vid > ved + *anā'
                  }),
        if (!compound)
          Entry('vedana', 'with feeling', 'Digital Pāḷi Dictionary', '', {}),
      ];
}

class LinkedFixture extends Fixture {
  @override
  Map<String, Branch> get books => {...super.books, 'comm': commentary.parent!};
  late final commentary = Branch('Commentary title',
      place: const Place('comm', 20),
      parent: Branch('Commentary volume', parent: root.group('Aṭṭhakathā')));
  @override
  List<String> related(String id) => id == 'M-i' ? ['comm'] : [];
  @override
  Map<String, DbRow> get records => {
        'comm': {'category': 'Aṭṭhakathā'}
      };
  @override
  Future<List<Passage>> links(Place p, String target, {int? until}) async =>
      [Passage(commentary.place!, 'Explanation')];
  @override
  Future<Branch> at(Place p) async => p.book == 'comm' ? commentary : section;
  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      [Passage(p, 'Example text')];
}

class TabFixture extends Fixture {
  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      [Passage(p, 'Kathañca pana, bhikkhave')];

  @override
  Future<Branch> at(Place p) async {
    if (p.book == 'M-i') return section;
    final dn = p.book == 'D-ii';
    return Branch(dn ? 'Mahāsatipaṭṭhāna' : 'Kāyagatāsatisutta',
        ref: dn ? 'DN 22' : 'MN 119', level: 4, place: p, parent: chapter);
  }
}

class FlowFixture extends Fixture {
  FlowFixture({this.rowCount = 2});
  final int rowCount;
  late final docs = [
    for (int i = 21; i <= 23; i++)
      Branch(['Pasannacittasuttaṃ', 'Mettasuttaṃ', 'Ubhayatthasuttaṃ'][i - 21],
          ref: 'ITI $i',
          level: 4,
          place: Place('M-i', 290 + i),
          parent: chapter)
  ];
  @override
  Future<List<Branch>> tree(String id) async => [volume, ...docs];
  @override
  Future<Branch> at(Place p) async => docs[p.para - 311];
  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      [
        for (final doc in docs)
          for (int line = 1; line <= rowCount; line++)
            if ((doc.place!.para < p.para ||
                    (doc.place!.para == p.para && p.line > line)) ==
                before)
              Passage(Place(p.book, doc.place!.para, line),
                  line == 1 ? 'Body of ${doc.ref}' : 'Last line of ${doc.ref}')
      ];
}

class LongDiscourseFixture extends FlowFixture {
  final int length;
  LongDiscourseFixture({this.length = 150});
  @override
  Future<List<Passage>> read(Place p,
      {String language = '',
      bool variants = false,
      int count = 100,
      bool before = false}) async {
    if (before || p.para != 312) return [];
    return [
      for (int line = p.line; line <= length && line < p.line + count; line++)
        Passage(Place(p.book, 312, line), 'Passage $line'),
    ];
  }
}

class OpeningFixture extends FlowFixture {
  OpeningFixture() {
    docs[1] = Branch('Dhammacakkappavattanasuttaṃ',
        ref: 'SN 56.11',
        level: 4,
        place: const Place('M-i', 312),
        parent: chapter);
  }
  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      [
        const Passage(Place('M-i', 312), '1. Dhammacakkappavattanasuttaṃ',
            heading: true,
            translation:
                'The Discourse on Setting in Motion the Wheel of the Dhamma'),
        const Passage(Place('M-i', 312, 2),
            '1081. Ekaṃ samayaṃ bhagavā bārāṇasiyaṃ viharati isipatane migadāye.',
            translation:
                'On one occasion the Blessed One was dwelling at Benares in the Deer Park at Isipatana.'),
        const Passage(Place('M-i', 313), '3. Ubhayatthasuttaṃ',
            heading: true, translation: 'Both benefits')
      ]
          .where((row) =>
              (row.place.para < p.para ||
                  (row.place.para == p.para && row.place.line < p.line)) ==
              before)
          .toList();
}

class DrawFixture extends Fixture {
  late final extraWork = Branch('Saddanīti',
      place: const Place('extra', 1), parent: root.group('Añña'));
  @override
  Map<String, Branch> get books => {...super.books, 'extra': extraWork};
  @override
  Future<List<Branch>> tree(String id) async =>
      id == 'extra' ? [extraWork] : await super.tree(id);
  @override
  Future<Branch> at(Place p) async => p.book == 'extra' ? extraWork : discourse;
  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      p.book == 'extra'
          ? [Passage(p, 'Saddanīti preview')]
          : await super.read(p);
}

class BasketFixture extends DrawFixture {
  late final volumes = {
    for (final id in ['Vinaya', 'Abhidhamma'])
      id: Branch(id, place: Place(id, 1), parent: root.group('$id Piṭaka')),
  };
  @override
  Map<String, Branch> get books => {...super.books, ...volumes};
  @override
  Future<List<Branch>> tree(String id) async =>
      volumes.containsKey(id) ? [volumes[id]!] : await super.tree(id);
  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      volumes.containsKey(p.book)
          ? [Passage(p, '${p.book} preview')]
          : await super.read(p);
}

class PagedFixture extends Fixture {
  @override
  Future<List<Passage>> read(Place p,
      {String language = '',
      bool variants = false,
      int count = 100,
      bool before = false}) async {
    final start = before ? p.para - 12 : p.para + (p.line > 1 ? 1 : 0);
    return [
      for (int i = start; i < start + 12; i++)
        Passage(Place('M-i', i), 'Passage $i')
    ];
  }
}

class AdjacentHeadings extends Fixture {
  final visits = <int>[];
  late final next = Branch('Next discourse',
      ref: 'MN 11', level: 4, place: const Place('M-i', 313), parent: chapter);

  @override
  Future<Branch> at(Place p) async {
    visits.add(p.para);
    return p.para == 312 ? discourse : next;
  }

  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      [
        Passage(p, discourse.label, heading: true),
        Passage(next.place!, next.label, heading: true),
        for (int i = 314; i < 355; i++)
          Passage(Place('M-i', i), 'Kathañca pana, bhikkhave')
      ];
}

class DhammapadaFixture extends Fixture {
  late final dhp = Branch('Dhammapadapāḷi',
      place: const Place('Dhp', 3),
      parent: root.group('Sutta Piṭaka').group('Khuddaka Nikāya'));
  late final first = Branch('Yamakavaggo',
      ref: 'DHP 1–20', level: 2, place: const Place('Dhp', 4), parent: dhp);
  late final third = Branch('Cittavaggo',
      ref: 'DHP 33–43', level: 2, place: const Place('Dhp', 110), parent: dhp);
  @override
  Future<List<Branch>> tree(String id) async =>
      id == 'Dhp' ? [dhp, first, third] : await super.tree(id);
  @override
  Future<Branch> at(Place p) async => p.book == 'Dhp'
      ? (await tree('Dhp')).lastWhere((n) => n.place!.para <= p.para)
      : await super.at(p);
  @override
  Future<List<Passage>> titles(String q,
          {int limit = 40,
          bool exact = false,
          String scope = '',
          String language = '',
          String? original}) async =>
      [Passage(dhp.place!, dhp.title, heading: true)];
}

class LibraryFixture extends Fixture {
  late final following = Branch('Cūḷasīhanādasutta',
      ref: 'MN 11', level: 4, place: const Place('M-i', 340), parent: chapter);
  LibraryFixture({int earlier = 0}) {
    for (var i = 0; i < earlier; i++) {
      Branch('Title $i', level: 4, place: Place('M-i', i + 1), parent: chapter);
    }
    // Adjacent rows at multiple depths should survive document changes.
    Branch('Earlier discourse',
        ref: 'MN 8', level: 4, place: const Place('M-i', 250), parent: chapter);
    Branch('Sammādiṭṭhisutta',
        ref: 'MN 9', level: 4, place: const Place('M-i', 260), parent: chapter);
    section;
    following;
    Branch('Later discourse',
        ref: 'MN 12',
        level: 4,
        place: const Place('M-i', 360),
        parent: chapter);
    Branch('Another division', level: 2, parent: volume);
    Branch('Another collection', parent: volume.parent!.parent);
  }
  @override
  Future<Branch> at(Place p) async => p.para >= 340 ? following : section;
  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      [Passage(p, 'Kathañca pana, bhikkhave')];
}

class RetryDictionary extends Fixture {
  final attempts = <String>[];
  @override
  Future<List<Entry>> lookup(String word) async {
    attempts.add(word);
    if (attempts.length == 1) throw StateError('Dictionary shard unavailable');
    return super.lookup(word);
  }
}

class Fixture implements Corpus {
  @override
  String activityDocument(Place place) => place.key;

  @override
  final translatedTitles = <String, Map<String, String>>{
    'en': {'M-i:280:1': 'Foundations of Mindfulness'},
    'zh': {'M-i:280:1': '念处经'}
  };
  @override
  Future<void> prepareTitles(String language) async {}

  @override
  final root = Branch('Library');
  late final volume = Branch('Mūlapaṇṇāsa',
      place: const Place('M-i', 3),
      parent: root.group('Sutta Piṭaka').group('Majjhima Nikāya'));
  late final chapter = Branch('1. Mūlapariyāyavaggo',
      level: 2, place: const Place('M-i', 4), parent: volume);
  late final discourse = Branch('Satipaṭṭhānasutta',
      ref: 'MN 10', level: 4, place: const Place('M-i', 280), parent: chapter);
  late final section = Branch('Vedanānupassanā',
      level: 5, place: const Place('M-i', 312), parent: discourse);
  @override
  Map<String, Branch> get books => {'M-i': volume};
  @override
  List<String> related(String id) => [];
  @override
  Future<Branch> at(Place p) async => section;
  @override
  Future<List<Branch>> tree(String id) async => [volume, discourse, section];
  @override
  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) async =>
      const [
        Passage(Place('M-i', 313),
            'Kathañca pana, bhikkhave, bhikkhu vedanāsu vedanānupassī viharati?'),
        Passage(Place('M-i', 313, 2),
            'Idha, bhikkhave, bhikkhu sukhaṃ vā vedanaṃ vedayamāno ‘sukhaṃ vedanaṃ vedayāmī’ti pajānāti;')
      ];
  @override
  Future<Map<String, Gloss>> quickGlosses(Set<String> words) async => {
        for (final w in words)
          w: w == 'bhikkhu'
              ? const Gloss('monk', 'Nominative singular · masculine')
              : const Gloss('and how?', 'Sandhi')
      };
  @override
  Future<List<Entry>> lookup(String word) async => [
        Entry(word, word == 'bhikkhu' ? 'monk' : 'and how?',
            'Digital Pāḷi Dictionary', '', {})
      ];
  @override
  Future<List<Passage>> titles(String q,
          {int limit = 40,
          bool exact = false,
          String scope = "",
          String language = "",
          String? original}) async =>
      [const Passage(Place('M-i', 280), 'MN10', heading: true)];
  @override
  Stream<List<Passage>> passages(String query,
          {String? book, bool exact = false, String language = ""}) =>
      query == 'vedana'
          ? Stream.value([const Passage(Place('M-i', 313), 'vedanā ca vedanā')])
          : const Stream.empty();
  @override
  Future<List<String>> grammar(String word) async => ['masc nom sg'];
  @override
  Future<List<String>> family(String word) async => ['vedanā · feeling'];
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

Future<void> capture(WidgetTester t, GlobalKey boundary, String name) async {
  if (!const bool.fromEnvironment('TPR_CAPTURE')) return;
  await t.runAsync(() async {
    final image = await (boundary.currentContext!.findRenderObject()
            as RenderRepaintBoundary)
        .toImage();
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    await File('/tmp/tpr-$name.png').writeAsBytes(data!.buffer.asUint8List());
    image.dispose();
  });
}

(List<String>, List<Completer<int>>) mockPlayback(WidgetTester t) {
  const channel = MethodChannel('flutter_tts');
  final messenger = t.binding.defaultBinaryMessenger;
  final spoken = <String>[];
  final completions = <Completer<int>>[];
  messenger.setMockMethodCallHandler(channel, (call) async {
    if (call.method == 'speak') {
      spoken.add(call.arguments as String);
      completions.add(Completer<int>());
      return completions.last.future;
    }
    if (call.method == 'stop' &&
        completions.isNotEmpty &&
        !completions.last.isCompleted) {
      completions.last.complete(0);
    }
    return 1;
  });
  addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
  return (spoken, completions);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() async {
    for (final entry in {
      'Gentium Plus': ['GentiumPlus-Regular', 'GentiumPlus-Italic'],
      'Inter': ['Inter'],
      'TPR Serif': ['TPRSerif', 'TPRSerif-Italic'],
      'Literata': ['Literata']
    }.entries) {
      final loader = FontLoader(entry.key);
      for (final f in entry.value) {
        loader.addFont(rootBundle.load('assets/fonts/reader/$f.ttf'));
      }
      await loader.load();
    }
    SharedPreferences.setMockInitialValues({});
    await Prefs.init();
  });
  setUp(() async {
    // No native synthesizer in widget tests. Exercise the direct TTS fallback.
    const system = MethodChannel('tpr/system_audio');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(system, (_) async => null);
    addTearDown(() => messenger.setMockMethodCallHandler(system, null));
    await Prefs.instance.clear();
    // Existing navigation fixtures assert the original Pāḷi labels.
    await Prefs.instance.setBool('reader.library.translated', false);
    Prefs.currentScriptLanguage = 'ro';
    // Most fixtures exercise a restored document at paragraph 312.
    final session = Session(Prefs.instance);
    session.tabs[0] = Document(Location(const Place('M-i', 312), 'MN 10'));
    await session.flush();
    session.dispose();
  });
  testWidgets(
      'ElevenLabs remembers the voice but leaves the key out of preferences',
      (t) async {
    t.view.physicalSize = const Size(1340, 960);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(
        home: Workspace(corpus: Fixture(), voiceFactory: (_) => null)));
    await t.pumpAndSettle();
    Future<void> tap(Finder f) async {
      await t.ensureVisible(f);
      await t.tap(f);
      await t.pumpAndSettle();
    }

    await tap(find.byTooltip('More'));
    await tap(find.text('Voice and speed'));
    await tap(find.text('ElevenLabs'));
    expect(find.text('Anirban'), findsOneWidget);
    expect(find.text('Mali'), findsOneWidget);
    final back = find.byKey(const ValueKey('Voice back'));
    await t.enterText(find.byType(TextField).last, 'mock-secret');
    await tap(find.text('Use ElevenLabs'));
    expect(find.text('Disconnect'), findsOneWidget);
    expect(Prefs.instance.getKeys().map(Prefs.instance.get).join(),
        isNot(contains('mock-secret')));
    await tap(back);
    await tap(find.text('System voice'));
    await tap(find.text('Anirban'));
    expect(Prefs.instance.getString('reader.eleven.voice.en'), 'bengaliMale');
    expect(Prefs.instance.getString('reader.eleven.voice.pali'), isNull);
    await tap(back);
    await tap(find.text('Kannada'));
    await tap(find.text('Sinhala · Female'));
    expect(
        Prefs.instance.getString('reader.eleven.voice.pali'), 'sinhalaFemale');
    expect(Prefs.instance.getString('reader.eleven.voice.en'), 'bengaliMale');
    await tap(find.text('Customize Dilani'));
    expect(find.text('Stock voice · Sarah'), findsOneWidget);
    await tap(find.text('Create from a recording'));
    expect(
        t
            .widget<FilledButton>(
                find.widgetWithText(FilledButton, 'Upload and create'))
            .onPressed,
        isNull);
    await tap(find.text('Cancel'));
    await tap(find.text('System voice'));
    expect(Prefs.instance.getString('reader.eleven.voice.pali'), isNull);
    await tap(back);
    expect(find.text('Anirban'), findsOneWidget);
    await tap(find.text('ElevenLabs'));
    await tap(find.text('Disconnect'));
    expect(find.text('Use ElevenLabs'), findsOneWidget);
    await tap(find.text('Done'));
    await t.pumpWidget(const SizedBox.shrink());
  });

  for (final saved in const <List<String>?>[
    null,
    ['pali'],
    ['en'],
    ['pali', 'en']
  ]) {
    final languages = saved ?? const ['pali', 'en'];
    testWidgets('George queues the next audible sentence for ${saved ?? "default"}',
        (t) async {
      mockPlayback(t);
      final installed = DatabaseHelper.installedLanguages;
      DatabaseHelper.installedLanguages = ['en'];
      addTearDown(() => DatabaseHelper.installedLanguages = installed);
      final session = Session(Prefs.instance);
      session.current
        ..layout = Layout.interleaved
        ..companionLanguage = 'en';
      await session.flush();
      session.dispose();
      if (saved != null) Prefs.ttsLanguages = saved;
      final (rows, _, _) = await narrationRows(
          ListeningFixture(), const Place('M-i', 313), 'en', false, () => true);
      final text = AudioPlan(rows).groups.single.text;
      final header =
          utf8.encode(jsonEncode(List.generate(text.length, (i) => i * .01)));
      final audio = TestQueue();
      final engine = ElevenReader(
          audio,
          MockClient((r) async => http.Response.bytes([
                ...(ByteData(4)..setUint32(0, header.length))
                    .buffer
                    .asUint8List(),
                ...header,
                ...Uint8List(480 * text.length)
              ], 200)));
      await t.pumpWidget(MaterialApp(
          home: Workspace(
              audioUrl: 'https://audio.test',
              corpus: ListeningFixture(),
              voiceFactory: (_) => null,
              elevenFactory: () => engine)));
      await t.pumpAndSettle();
      await t.tap(find.byTooltip('Listen'));
      await t.pumpAndSettle();
      expect(audio.played, hasLength(2 * languages.length));
      expect(audio.queued, [...audio.played.skip(1), null]);
      const key = 'reader.resume.M-i:280:1';
      expect(Prefs.instance.containsKey(key), isFalse);
      await Prefs.instance.setStringList(
          key, [AudioPlan(rows).id, rows.last.place.key, languages.last]);
      for (final finder in [find.byTooltip('More'), find.text('Voice and speed')]) {
        await t.ensureVisible(finder);
        await t.tap(finder);
        await t.pumpAndSettle();
      }
      for (final label in [
        'Resume last passage',
        'Download available audio',
        'Record reading clip',
        'Share playback statistics',
        'Share reader diagnostics',
        'Count reader opens by country',
      ]) {
        expect(find.text(label), findsNothing);
      }
      expect(find.text('Playback mode'), findsOneWidget);
      expect(audio.plays, 0);
      await t.pumpWidget(const SizedBox.shrink());
    });
  }

  testWidgets('Only running synthesis starts the generation timer', (t) async {
    mockPlayback(t);
    Prefs.ttsLanguages = ['pali'];
    final check = Completer<http.Response>();
    final synthesis = Completer<http.Response>();
    final running = Completer<http.Response>();
    final requests = <Uri>[];
    final engine = ElevenReader(TestOnlineAudio(), MockClient((r) {
      requests.add(r.url);
      if (r.url.path == '/v2/wait') return running.future;
      return r.url.hasQuery ? check.future : synthesis.future;
    }));
    await t.pumpWidget(MaterialApp(
        home: Workspace(
            audioUrl: 'https://audio.test',
            corpus: ListeningFixture(),
            voiceFactory: (_) => null,
            elevenFactory: () => engine)));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    expect(requests.single.query, 'check=1');
    expect(find.text('Loading narration…'), findsOneWidget);
    expect(find.textContaining('Generating audio'), findsNothing);
    check.complete(http.Response('', 204));
    await t.pumpAndSettle();
    expect(requests, hasLength(2));
    expect(requests.last.hasQuery, isFalse);
    expect(find.text('Requesting George…'), findsOneWidget);
    expect(find.textContaining('Generating audio'), findsNothing);
    expect(find.text('Loading narration…'), findsNothing);
    synthesis.complete(http.Response(
        '{"state":"waiting","seconds":720,"receipt":"shared"}', 202));
    await t.pumpAndSettle();
    expect(find.textContaining('In queue · about 12 min'), findsOneWidget);
    expect(find.textContaining('Generating audio'), findsNothing);
    expect(find.text('Use device voice'), findsOneWidget);
    await t.pump(const Duration(seconds: 8));
    expect(requests.last.path, '/v2/wait');
    running
        .complete(http.Response('{"state":"running","receipt":"shared"}', 202));
    await t.pumpAndSettle();
    expect(find.textContaining('Generating audio'), findsOneWidget);
    final status = find.textContaining('Generating audio');
    final fallback = find.text('Use device voice');
    expect(t.getCenter(status).dy, lessThan(t.getCenter(fallback).dy));
    expect(t.getCenter(status).dx, closeTo(t.getCenter(fallback).dx, 1));
    expect(t.widget<Text>(status).style!.fontSize, greaterThanOrEqualTo(14));
    expect(find.ancestor(of: status, matching: find.byType(FittedBox)),
        findsNothing);
    expect(find.textContaining('Long texts can take'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
    await t.pump(const Duration(seconds: 1));
  });

  for (final managed in [true, false]) {
    testWidgets(
        managed
            ? 'Managed George records both languages without credentials'
            : 'George generates one bilingual Creative take before starting the movie',
        (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize = const Size(1440, 900);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      mockPlayback(t);
      final installed = DatabaseHelper.installedLanguages;
      DatabaseHelper.installedLanguages = ['en'];
      addTearDown(() => DatabaseHelper.installedLanguages = installed);
      final session = Session(Prefs.instance);
      session.current
        ..layout = Layout.interleaved
        ..companionLanguage = 'en';
      await session.flush();
      session.dispose();
      final audio = TestOnlineAudio();
      final sent = <http.Request>[];
      final reply = Completer<http.Response>();
      final engine = ElevenReader(audio, MockClient((r) {
        sent.add(r);
        return reply.future;
      }));
      if (!managed) engine.connect('personal');
      const channel = MethodChannel('tpr/reading_clip');
      final calls = <String>[];
      final messenger = t.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call.method);
        return call.method == 'frame' ? true : null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      await t.pumpWidget(MaterialApp(
          home: Workspace(enableReadingClips: true,
              audioUrl: managed ? 'https://audio.test' : '',
              corpus: ListeningFixture(),
              voiceFactory: (_) => null,
              elevenFactory: () => engine)));
      await t.pumpAndSettle();
      Future<void> tap(Finder finder) async {
        await t.ensureVisible(finder);
        await t.tap(finder);
        await t.pumpAndSettle();
      }

      await tap(find.byTooltip('More'));
      await tap(find.text('Voice and speed'));
      if (managed) {
        expect(find.text('ElevenLabs'), findsNothing);
        expect(find.text('George'), findsOneWidget);
        await tap(find.text('Device voice'));
        expect(find.text('Record reading clip'), findsNothing);
        await tap(find.text('George'));
        await tap(find.text('Read aloud'));
        await tap(find.text('Pāḷi and English'));
        await tap(find.byKey(const ValueKey('Voice back')));
      } else {
        await tap(find.text('Use George for Pāḷi and English'));
      }
      await tap(find.text('Record reading clip'));
      expect(sent, isEmpty);
      await tap(find.text('Record clip'));
      expect(calls, isEmpty);
      expect(find.textContaining('Generating audio'),
          managed ? findsNothing : findsWidgets);
      if (managed) {
        expect(find.text('Loading narration…'), findsWidgets);
      }
      final request = sent.single;
      if (managed) {
        expect(request.headers.containsKey('xi-api-key'), isFalse);
        expect(request.body, isEmpty);
        expect(request.url.toString(),
            matches(r'^https://audio.test/v1/[a-f0-9]{64}/0\?check=1$'));
        final (rows, _, _) = await narrationRows(ListeningFixture(),
            const Place('M-i', 313), 'en', false, () => true);
        final text = AudioPlan(rows).groups.first.text;
        final header =
            utf8.encode(jsonEncode(List.generate(text.length, (i) => i * .01)));
        reply.complete(http.Response.bytes([
          ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
          ...header,
          ...Uint8List(480 * text.length)
        ], 200));
      } else {
        expect(request.headers['xi-api-key'], 'personal');
        expect(request.url.path, '/v1/text-to-dialogue/with-timestamps');
        final body = jsonDecode(request.body);
        expect(body['settings']['stability'], 0);
        expect(body['model_id'], 'eleven_v4');
        expect(body['seed'], 42);
        expect(body.containsKey('language_code'), isFalse);
        expect(body['inputs'].single['voice_id'], Narrator.george.id);
        final text = body['inputs'].single['text'] as String;
        expect(text.split('\n\n'), [
          startsWith('Kathañca'),
          'Thus have I heard.',
          startsWith('Idha'),
          'Thus have I heard.'
        ]);
        reply.complete(http.Response.bytes(
            utf8.encode(jsonEncode({
              'audio_base64': base64Encode(Uint8List(480 * text.length)),
              'alignment': {
                'characters': text.split(''),
                'character_start_times_seconds':
                    List.generate(text.length, (i) => i * .01)
              }
            })),
            200));
      }
      for (var i = 0; i < 100 && !calls.contains('save'); i++) {
        await t.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 10)));
        await t.pump(const Duration(milliseconds: 50));
      }
      expect(audio.plays, 4);
      expect(sent, hasLength(1));
      expect(calls, containsAllInOrder(['begin', 'frame', 'finish', 'save']));
      await t.pumpWidget(const SizedBox.shrink());
    }, skip: !Platform.isMacOS);
  }
  testWidgets(
      'Portrait clip previews without recording and rejects silent speech',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    mockPlayback(t);
    const channel = MethodChannel('tpr/reading_clip');
    final calls = <String>[];
    final messenger = t.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      if (call.method == 'frame') {
        expect((call.arguments as Uint8List).length, 720 * 1280 * 4);
        return true;
      }
      return null;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await t.pumpWidget(MaterialApp(
        home:
            Workspace(enableReadingClips: true, corpus: ListeningFixture(), voiceFactory: (_) => null)));
    await t.pumpAndSettle();
    Future<void> tap(Finder finder) async {
      await t.tap(finder);
      await t.pumpAndSettle();
    }

    await tap(find.byTooltip('Listen'));
    await tap(find.byTooltip('Voice and playback'));
    await tap(find.text('Record reading clip'));
    final canvas = find
        .ancestor(
            of: find.text('Tipiṭaka Pāḷi Reader'),
            matching: find.byType(RepaintBoundary))
        .first;
    expect(t.getSize(canvas), const Size(360, 640));
    final documentTitle = t.widget<Text>(
        find.descendant(of: canvas, matching: find.textContaining('MN 10')));
    final sectionTitle = t.widget<Text>(
        find.descendant(of: canvas, matching: find.text('Vedanānupassanā')));
    expect(sectionTitle.style, documentTitle.style);
    await capture(t, t.widget(canvas).key! as GlobalKey, 'portrait');
    expect(calls, isEmpty);
    await tap(find.text('Record clip'));
    for (var i = 0; i < 50 && !calls.contains('frame'); i++) {
      await t.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 10)));
      await t.pump();
    }
    await t.pumpAndSettle();
    expect(calls, ['begin', 'frame']);
    expect(find.text('Recording stopped'), findsOneWidget);
    await tap(find.text('Close'));
    expect(calls.last, 'discard');
    expect(find.byTooltip('Play'), findsOneWidget);
  }, skip: !Platform.isMacOS);

  for (final count in [1, 2]) {
    testWidgets(
        'Clip ends after $count spoken sentences before further playback',
        (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize =
          count == 1 ? const Size(1440, 900) : const Size(320, 640);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final installed = DatabaseHelper.installedLanguages;
      DatabaseHelper.installedLanguages = ['en'];
      addTearDown(() => DatabaseHelper.installedLanguages = installed);
      final session = Session(Prefs.instance);
      session.current
        ..layout = Layout.interleaved
        ..companionLanguage = 'en';
      await session.flush();
      session.dispose();
      Prefs.ttsLanguages = ['pali', 'en'];
      await Prefs.instance.setString('reader.voice.en', 'qwen');
      final voices = {
        for (final pack in VoicePack.values)
          pack: ControlledVoice()..installed = true
      };
      final voice = voices[VoicePack.pali]!;
      final english = voices[VoicePack.qwen]!;
      const channel = MethodChannel('tpr/reading_clip');
      final calls = <String>[];
      final messenger = t.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call.method);
        return call.method == 'frame' ? true : null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      await t.pumpWidget(MaterialApp(
          home: Workspace(enableReadingClips: true,
              corpus: ListeningFixture(),
              voiceFactory: (pack) => voices[pack])));
      await t.pumpAndSettle();
      Future<void> tap(Finder finder) async {
        await t.tap(finder);
        await t.pumpAndSettle();
      }

      await tap(find.byTooltip('Listen'));
      await tap(find.byTooltip('Voice and playback'));
      await t.ensureVisible(find.text('Record reading clip'));
      await tap(find.text('Record reading clip'));
      voice.attempts.clear();
      await tap(find.text('Record clip'));
      Future<void> pumpUntil(bool Function() done) async {
        for (var i = 0; i < 60 && !done(); i++) {
          await t.runAsync(
              () => Future<void>.delayed(const Duration(milliseconds: 10)));
          await t.pump(const Duration(milliseconds: 30));
        }
        expect(done(), isTrue);
      }

      await pumpUntil(() => voice.attempts.isNotEmpty);
      await tap(find.text('After this sentence'));
      await tap(find.text('Undo'));
      await tap(find
          .text(count == 1 ? 'After this sentence' : 'After next sentence'));
      expect(calls, isNot(contains('finish')));
      voice.pending.complete(true);
      if (count == 2) {
        await pumpUntil(() => english.attempts.isNotEmpty);
        expect(english.attempts.last, 'Thus have I heard.');
        expect(calls, isNot(contains('finish')));
        english.pending.complete(true);
      }
      await pumpUntil(() => calls.contains('save'));
      expect(voice.attempts, hasLength(1));
      expect(english.attempts, hasLength(count - 1));
      expect(calls.where((c) => c == 'finish'), hasLength(1));
      await tap(find.text('Discard'));
    }, skip: !Platform.isMacOS);
  }

  testWidgets(
      'Mobile read from here shows playback and follows only when requested',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(320, 540);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final (spoken, _) = mockPlayback(t);
    Prefs.ttsLanguages = ['pali'];
    await t.pumpWidget(MaterialApp(
        home:
            Workspace(corpus: ListeningFixture(), voiceFactory: (_) => null)));
    await t.pumpAndSettle();
    Future<void> side(double x) async {
      await t.tapAt(Offset(x, 245));
      await t.pumpAndSettle();
    }

    await side(6);
    expect(find.byTooltip('Listen'), findsNothing);
    await side(314);
    expect(find.byTooltip('Listen'), findsOneWidget);
    await side(6);
    final text = find
        .byWidgetPredicate(
            (w) => w is EditableText && w.controller.text.contains('pana,'))
        .first;
    final render = t.state<EditableTextState>(text).renderEditable;
    final start = t.widget<EditableText>(text).controller.text.indexOf('pana');
    final glyph = render
        .getBoxesForSelection(
            TextSelection(baseOffset: start, extentOffset: start + 4))
        .first;
    await t.longPressAt(render.localToGlobal(glyph.toRect().center));
    await t.pumpAndSettle();
    final touch =
        await t.startGesture(t.getCenter(find.text('Read from here')));
    // Moving beyond tap slop while still inside the button cancels a
    // normal TextButton tap. The selection command should still work once.
    await touch.moveBy(const Offset(24, 0));
    await touch.up();
    await t.pumpAndSettle();
    expect(find.text('Read from here'), findsNothing);
    expect(spoken.single,
        startsWith(SpeechMap('pana,', start: 0, pali: true).text));
    expect(find.byTooltip('Locate playback'), findsOneWidget);
    expect(find.byIcon(Icons.my_location), findsOneWidget);
    await t.dragFrom(const Offset(150, 310), const Offset(0, -175));
    await t.pumpAndSettle();
    expect(find.byIcon(Icons.location_searching), findsOneWidget);
    await t.tap(find.byTooltip('Locate playback'));
    await t.pumpAndSettle();
    expect(find.byIcon(Icons.my_location), findsOneWidget);
    await t.tap(find.byTooltip('Voice and playback'));
    await t.pumpAndSettle();
    await t.tap(find.text('Follow playback'));
    await t.pumpAndSettle();
    expect(Prefs.instance.getBool('reader.followPlayback'), isFalse);
    await t.tap(find.text('Done'));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Locate playback'));
    await t.pumpAndSettle();
    expect(find.byIcon(Icons.location_searching), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  },
      variant:
          TargetPlatformVariant({TargetPlatform.iOS, TargetPlatform.android}));

  for (final layout in [Layout.single, Layout.interleaved]) {
    testWidgets('Holding English opens the menu in $layout', (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize = const Size(390, 844);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final installed = DatabaseHelper.installedLanguages;
      DatabaseHelper.installedLanguages = ['en'];
      addTearDown(() => DatabaseHelper.installedLanguages = installed);
      final session = Session(Prefs.instance);
      session.current
        ..layout = layout
        ..language = layout == Layout.single ? 'en' : ''
        ..companionLanguage = 'en';
      await session.flush();
      session.dispose();
      Prefs.ttsLanguages = ['pali'];
      final (spoken, _) = mockPlayback(t);
      await t.pumpWidget(MaterialApp(
          home: Workspace(
              corpus: ListeningFixture(), voiceFactory: (_) => null)));
      await t.pumpAndSettle();
      final editable = find
          .byWidgetPredicate((w) =>
              w is EditableText && w.controller.text.contains('Thus have'))
          .first;
      final render = t.state<EditableTextState>(editable).renderEditable;
      final box = render
          .getBoxesForSelection(
              const TextSelection(baseOffset: 5, extentOffset: 9))
          .first;
      final point = render.localToGlobal(box.toRect().center);
      final scroll = await t.startGesture(point);
      await scroll.moveBy(const Offset(0, -40));
      await t.pump(const Duration(milliseconds: 450));
      await scroll.cancel();
      await t.pumpAndSettle();
      expect(find.text('Read from here'), findsNothing);
      final touch =
          await t.startGesture(render.localToGlobal(box.toRect().center));
      await t.pump(const Duration(milliseconds: 450));
      await t.pump();
      expect(render.selection,
          const TextSelection(baseOffset: 5, extentOffset: 9));
      expect(find.text('Read from here'), findsNothing);
      await t.pump(const Duration(milliseconds: 500));
      if (layout == Layout.single) {
        await touch.up();
      } else {
        await touch.cancel();
      }
      await t.pumpAndSettle();
      // A narration highlight or a mobile viewport update can rebuild the
      // reader between finger-down and finger-up on the selection menu.
      final action = find.text('Read from here');
      final press = await t.startGesture(t.getCenter(action));
      for (var i = 0; i < 3; i++) {
        t.element(find.byType(Workspace)).markNeedsBuild();
        await t.pump(const Duration(milliseconds: 32));
      }
      await press.up();
      await t.pumpAndSettle();
      expect(action, findsNothing);
      expect(spoken.single, 'have I heard.');
      await t.pumpWidget(const SizedBox.shrink());
    },
        variant: TargetPlatformVariant(
            {TargetPlatform.iOS, TargetPlatform.android}));
  }

  testWidgets('Right click reads from the clicked word in each language',
      (t) async {
    final installed = DatabaseHelper.installedLanguages;
    DatabaseHelper.installedLanguages = ['en'];
    addTearDown(() => DatabaseHelper.installedLanguages = installed);
    final session = Session(Prefs.instance);
    session.current
      ..layout = Layout.interleaved
      ..companionLanguage = 'en';
    await session.flush();
    session.dispose();
    Prefs.ttsLanguages = ['pali', 'en'];
    final voices = {
      for (final pack in VoicePack.values) pack: TestVoice()..installed = true
    };
    await t.pumpWidget(MaterialApp(
        home: Workspace(
            corpus: ListeningFixture(), voiceFactory: (pack) => voices[pack])));
    await t.pumpAndSettle();
    Future<void> read(String word) async {
      final editable = find
          .byWidgetPredicate((w) =>
              w is EditableText && w.controller.text.split(" ").contains(word))
          .first;
      final render = t.state<EditableTextState>(editable).renderEditable;
      final start =
          t.widget<EditableText>(editable).controller.text.indexOf(word);
      final box = render
          .getBoxesForSelection(TextSelection(
              baseOffset: start, extentOffset: start + word.length))
          .first;
      await t.tapAt(render.localToGlobal(box.toRect().center),
          buttons: kSecondaryMouseButton, kind: ui.PointerDeviceKind.mouse);
      await t.pumpAndSettle();
      await t.tap(find.text('Read from here'));
      await t.pumpAndSettle();
    }

    mockPlayback(t);
    await read('pana,');
    expect(voices.values.expand((v) => v.attempts).first, startsWith('pana,'));
    for (final v in voices.values) {
      v.attempts.clear();
    }
    await read('have');
    expect(voices.values.expand((v) => v.attempts).toList(),
        contains('have I heard.'));
    await t.pumpWidget(const SizedBox.shrink());
  },
      variant: TargetPlatformVariant(
          {TargetPlatform.macOS, TargetPlatform.windows}));

  testWidgets(
      'System playback prepares the translation and following Pāḷi before completion',
      (t) async {
    final installed = DatabaseHelper.installedLanguages;
    DatabaseHelper.installedLanguages = ['en'];
    addTearDown(() => DatabaseHelper.installedLanguages = installed);
    final session = Session(Prefs.instance);
    session.current
      ..layout = Layout.interleaved
      ..companionLanguage = 'en';
    await session.flush();
    session.dispose();
    Prefs.ttsLanguages = ['pali', 'en'];
    final requests = <String>[];
    t.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        const MethodChannel('tpr/system_audio'), (call) async {
      if (call.method == 'render') {
        requests.add(call.arguments['language'] as String);
      }
      return null;
    });
    final english = TestVoice()..installed = true;
    final (spoken, completions) = mockPlayback(t);
    await t.pumpWidget(MaterialApp(
        home: Workspace(
            corpus: ListeningFixture(),
            voiceFactory: (pack) =>
                pack == VoicePack.english ? english : null)));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    expect(spoken, hasLength(1));
    expect(completions.single.isCompleted, isFalse);
    expect(english.prepared, ['Thus have I heard.']);
    expect(english.attempts, isEmpty);
    expect(requests, ['kn-IN', 'kn-IN']);
    await t.pumpWidget(const SizedBox.shrink());
  }, skip: !Platform.isMacOS);

  testWidgets(
      'Local Pāḷi is preferred and only unsupported sentences reach system TTS',
      (t) async {
    final voice = TestVoice();
    await voice.download();
    const channel = MethodChannel('flutter_tts');
    final messenger = t.binding.defaultBinaryMessenger;
    final calls = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'speak') calls.add(call.arguments as String);
      return 1;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await t.pumpWidget(MaterialApp(
        home: Workspace(
            corpus: ListeningFixture(),
            voiceFactory: (pack) => pack == VoicePack.pali ? voice : null)));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    expect(voice.attempts, hasLength(2));
    expect(voice.attempts.first, startsWith('Kathañca'));
    expect(calls, hasLength(1));
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Ashoka stays local while only English is preloaded and played by Anirban',
      (t) async {
    final session = Session(Prefs.instance);
    final installed = DatabaseHelper.installedLanguages;
    DatabaseHelper.installedLanguages = ['en'];
    addTearDown(() => DatabaseHelper.installedLanguages = installed);
    session.current
      ..layout = Layout.interleaved
      ..companionLanguage = 'en';
    await session.flush();
    session.dispose();
    Prefs.ttsLanguages = ['pali', 'en'];
    final audio = TestOnlineAudio();
    final sent = <http.Request>[];
    final engine = ElevenReader(audio, MockClient((request) async {
      sent.add(request);
      return http.Response('{"audio_base64":"YQA="}', 200);
    }))
      ..connect('test');
    final ashoka = TestVoice()..installed = true;
    final localEnglish = TestVoice()..installed = true;
    await Prefs.instance.setString('reader.voice.pali', 'ashoka');
    await Prefs.instance.setString('reader.eleven.voice.en', 'bengaliMale');
    await Prefs.instance.setString('reader.eleven.voice', 'thaiFemale');
    const channel = MethodChannel('flutter_tts');
    final messenger = t.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (_) async => 1);
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await t.pumpWidget(MaterialApp(
        home: Workspace(
            corpus: ListeningFixture(),
            elevenFactory: () => engine,
            voiceFactory: (pack) => switch (pack) {
                  VoicePack.ashoka => ashoka,
                  VoicePack.qwen => localEnglish,
                  _ => null
                })));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    expect(ashoka.attempts, hasLength(2));
    expect(localEnglish.attempts, isEmpty);
    expect(localEnglish.prepared, isEmpty);
    expect(audio.plays, 2);
    expect(sent, hasLength(1)); // Both English lines are identical.
    expect(sent.single.url.path, contains(Narrator.bengaliMale.id));
    expect(jsonDecode(sent.single.body)['text'], 'Thus have I heard.');
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Bilingual listening routes each language to its installed model',
      (t) async {
    final session = Session(Prefs.instance);
    final installed = DatabaseHelper.installedLanguages;
    DatabaseHelper.installedLanguages = ['en'];
    addTearDown(() => DatabaseHelper.installedLanguages = installed);
    session.current
      ..layout = Layout.interleaved
      ..companionLanguage = 'en';
    await session.flush();
    session.dispose();
    Prefs.ttsLanguages = ['pali', 'en'];
    await Prefs.instance.setString('reader.voice.en', 'qwen');
    final voices = {
      for (final pack in VoicePack.values) pack: TestVoice()..installed = true
    };
    const channel = MethodChannel('flutter_tts');
    final messenger = t.binding.defaultBinaryMessenger;
    final calls = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'speak') calls.add(call.arguments as String);
      return 1;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await t.pumpWidget(MaterialApp(
        home: Workspace(
            corpus: ListeningFixture(), voiceFactory: (pack) => voices[pack])));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    expect(voices[VoicePack.pali]!.attempts, hasLength(2));
    expect(voices[VoicePack.qwen]!.attempts,
        ['Thus have I heard.', 'Thus have I heard.']);
    // Both fakes decline the second sentence.
    expect(calls, hasLength(2));
    expect(calls.last, 'Thus have I heard.');
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Listen from the invocation before the first catalog heading',
      (t) async {
    final session = Session(Prefs.instance);
    session.current.place = const Place('M-i', 1);
    await session.flush();
    session.dispose();
    const channel = MethodChannel('flutter_tts');
    final messenger = t.binding.defaultBinaryMessenger;
    final spoken = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'speak') spoken.add(call.arguments as String);
      return 1;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await t.pumpWidget(
        MaterialApp(home: Workspace(corpus: ListeningFixture(opening: true))));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    // Two opening lines, then two sentences, stopping before the next division.
    expect(spoken, hasLength(4));
    expect(find.byType(SnackBar), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Space still pauses and resumes after right-clicking a passage',
      (t) async {
    mockPlayback(t);
    Prefs.ttsLanguages = ['pali'];
    await t.pumpWidget(MaterialApp(
        home:
            Workspace(corpus: ListeningFixture(), voiceFactory: (_) => null)));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    final text = find
        .byWidgetPredicate(
            (w) => w is EditableText && w.controller.text.contains('bhikkhave'))
        .first;
    final state = t.state<EditableTextState>(text);
    final render = state.renderEditable;
    final box = render
        .getBoxesForSelection(
            const TextSelection(baseOffset: 1, extentOffset: 3))
        .first;
    await t.tapAt(render.localToGlobal(box.toRect().center),
        buttons: kSecondaryMouseButton, kind: ui.PointerDeviceKind.mouse);
    await t.pumpAndSettle();
    expect(state.widget.focusNode.hasFocus, isTrue);
    state.hideToolbar();
    await t.pumpAndSettle();
    for (final action in ['Play', 'Pause']) {
      await t.sendKeyEvent(LogicalKeyboardKey.space);
      await t.pumpAndSettle();
      expect(find.byTooltip(action), findsOneWidget);
    }
    await t.pumpWidget(const SizedBox.shrink());
  },
      variant: TargetPlatformVariant(
          {TargetPlatform.macOS, TargetPlatform.windows}));

  testWidgets(
      'Space toggles playback and arrows seek without changing pause state',
      (t) async {
    final (spoken, _) = mockPlayback(t);
    Prefs.ttsLanguages = ['pali'];
    await t.pumpWidget(MaterialApp(
        home:
            Workspace(corpus: ListeningFixture(), voiceFactory: (_) => null)));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    Future<void> press(LogicalKeyboardKey key) async {
      await t.sendKeyEvent(key);
      await t.pumpAndSettle();
    }

    final first = spoken.single;
    // Dismissing a popover can leave focus on the route's focus scope.
    FocusManager.instance.primaryFocus!.unfocus();
    await t.pumpAndSettle();
    await press(LogicalKeyboardKey.space);
    expect(find.byTooltip('Play'), findsOneWidget);
    await press(LogicalKeyboardKey.arrowRight);
    expect(spoken, hasLength(1));
    await press(LogicalKeyboardKey.space);
    expect(spoken.last, isNot(first));
    expect(find.byTooltip('Pause'), findsOneWidget);
    await press(LogicalKeyboardKey.arrowLeft);
    expect(spoken.last, first);
    await press(LogicalKeyboardKey.arrowLeft);
    expect(spoken, hasLength(3));
    await press(LogicalKeyboardKey.arrowRight);
    expect(spoken.last, spoken[1]);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Listening continues while unfocused and minimized', (t) async {
    final (spoken, completions) = mockPlayback(t);
    Prefs.ttsLanguages = ['pali'];
    await t.pumpWidget(MaterialApp(
        home:
            Workspace(corpus: ListeningFixture(), voiceFactory: (_) => null)));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    expect(spoken, hasLength(1));
    final lifecycle = t.binding.handleAppLifecycleStateChanged;
    try {
      lifecycle(AppLifecycleState.inactive);
      lifecycle(AppLifecycleState.hidden);
      await t.pump();
      expect(completions.first.isCompleted, isFalse);
      completions.first.complete(1);
      await t.pump();
      expect(spoken, hasLength(2));
    } finally {
      lifecycle(AppLifecycleState.inactive);
      lifecycle(AppLifecycleState.resumed);
    }
    await t.pumpAndSettle();
    expect(completions.last.isCompleted, isFalse);
    await t.tap(find.byTooltip('Pause'));
    await t.pumpAndSettle();
    expect(completions.last.isCompleted, isTrue);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Desktop listening seeks while paused and separates speed from playback',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final (spoken, completions) = mockPlayback(t);
    final session = Session(Prefs.instance)..mode = TprMode.night;
    final installed = DatabaseHelper.installedLanguages;
    DatabaseHelper.installedLanguages = ['en'];
    addTearDown(() => DatabaseHelper.installedLanguages = installed);
    session.current
      ..layout = Layout.interleaved
      ..companionLanguage = 'en';
    await session.flush();
    session.dispose();
    Prefs.ttsLanguages = ['pali'];
    final boundary = GlobalKey();
    final packs = {for (final pack in VoicePack.values) pack: TestVoice()};
    await t.pumpWidget(RepaintBoundary(
        key: boundary,
        child: MaterialApp(
            home: Workspace(
                corpus: ListeningFixture(),
                voiceFactory: (pack) => packs[pack]))));
    await t.pumpAndSettle();
    Future<void> tap(Finder f) async {
      await t.tap(f);
      await t.pumpAndSettle();
    }

    await tap(find.byTooltip('Listen'));
    expect(spoken, hasLength(1));
    expect(t.getSize(find.byKey(const ValueKey('Floating player'))),
        const Size(582, 56));

    await capture(t, boundary, 'player');
    t.view.physicalSize = const Size(632, 757);
    await t.pumpAndSettle();
    final playerRect = t.getRect(find.byKey(const ValueKey('Floating player')));
    final readingRect = t.getRect(find.byKey(const ValueKey('Reading area')));
    expect(playerRect.top, greaterThanOrEqualTo(readingRect.bottom));
    expect(find.byKey(const ValueKey('floating-contents')), findsNothing);
    t.view.physicalSize = const Size(1440, 900);
    await t.pumpAndSettle();
    final paliSpeed = find.byKey(const ValueKey('Pāḷi speed'));
    final englishSpeed = find.byKey(const ValueKey('English speed'));
    await tap(find.text('1.0×'));
    await tap(englishSpeed);
    expect(Prefs.ttsSpeed, 1.75);
    expect(spoken, hasLength(1));
    await tap(find.text('Reset both to 1×'));
    await tap(find.text('Done'));
    await tap(find.byTooltip('Pause'));
    await tap(find.text('1.0×'));
    for (final slider in [englishSpeed, paliSpeed]) {
      expect(t.widget<Slider>(slider).max, 3);
      await t.tapAt(t.getRect(slider).centerRight - const Offset(1, 0));
      await t.pumpAndSettle();
    }
    expect(Prefs.ttsPaliSpeed, 3);
    expect(Prefs.ttsSpeed, 3);
    await tap(find.text('Reset both to 1×'));
    await tap(find.text('Done'));
    await tap(find.byKey(const ValueKey('Seek waveform')));
    expect(find.byTooltip('Play'), findsOneWidget);
    await tap(find.text('1.0×'));
    expect(find.text('Repeat this sutta'), findsNothing);
    await capture(t, boundary, 'speed');
    await tap(paliSpeed);
    expect(Prefs.ttsPaliSpeed, 1.75);
    expect(Prefs.ttsSpeed, 1);
    await t.drag(englishSpeed, const Offset(80, 0));
    await t.pumpAndSettle();
    final englishRate = Prefs.ttsSpeed;
    expect(englishRate, greaterThan(1.75));
    expect(Prefs.ttsPaliSpeed, 1.75);
    await tap(find.text('Done'));
    await t.pump(const Duration(milliseconds: 500));
    final restored = Session(Prefs.instance);
    expect(restored.speed, 1.75);
    restored.dispose();
    await tap(find.text('1.75×'));
    expect(t.widget<Slider>(englishSpeed).value, englishRate);
    await tap(find.text('Reset both to 1×'));
    expect(Prefs.ttsPaliSpeed, 1);
    expect(Prefs.ttsSpeed, 1);
    await tap(find.text('Done'));
    await tap(find.byTooltip('Voice and playback'));
    final back = find.byKey(const ValueKey('Voice back'));
    await capture(t, boundary, 'playback');
    expect(find.text('System fallback'), findsNothing);
    expect(find.text('Download'), findsNothing);
    await tap(find.text('Read aloud'));
    await tap(find.text('Pāḷi and English'));
    expect(Prefs.ttsLanguages, ['pali', 'en']);
    await tap(back);
    await tap(find.text('Voice and speed'));
    await tap(find.text('1.0×').last);
    expect(paliSpeed, findsOneWidget);
    expect(englishSpeed, findsOneWidget);
    await tap(back);
    await tap(find.text('System voice'));
    expect(find.text('3.08 GB'), findsOneWidget);
    await tap(find.text('Download').first);
    await tap(find.text('Download').at(1));
    await tap(find.text('Use'));
    expect(Prefs.instance.getString('reader.voice.en'), 'pocket');
    await tap(back);
    expect(packs[VoicePack.pocket]!.installed, isTrue);
    expect(packs[VoicePack.pali]!.installed, isFalse);
    await tap(find.text('Kannada'));
    expect(find.text('61 MB'), findsOneWidget);
    await tap(find.text('Download').last);
    await tap(find.byTooltip('Preview Pratham'));
    expect(find.text('Voice preview'), findsOneWidget);
    await tap(back);
    await tap(find.text('System fallback'));
    await tap(find.text('Hindi'));
    expect(Prefs.ttsPaliVoice, 'hi');
    await tap(find.text('Kannada'));
    await tap(back);
    await tap(back);
    await capture(t, boundary, 'voices');
    await tap(back);
    await capture(t, boundary, 'playback-installed');
    await tap(find.text('Voice and speed'));
    await tap(find.text('Pāḷi').first);
    expect(Prefs.ttsLanguages, ['pali']);
    await tap(find.text('Pratham'));
    await tap(find.text('Download'));
    await tap(find.text('Use'));
    expect(Prefs.instance.getString('reader.voice.pali'), 'ashoka');
    expect(Prefs.instance.getString('reader.voice.en'), 'pocket');
    await tap(find.byTooltip('Preview Ashoka'));
    expect(find.text('Voice preview'), findsOneWidget);
    await tap(back);
    await tap(find.byTooltip('Manage Ashoka'));
    await tap(find.text('Remove Ashoka'));
    await tap(find.byTooltip('Manage Pratham'));
    await tap(find.text('Remove Pratham'));
    expect(packs[VoicePack.pali]!.installed, isFalse);
    expect(packs[VoicePack.pocket]!.installed, isTrue);
    await tap(back);
    await tap(back);
    await tap(find.text('Playback mode'));
    await tap(find.text('Repeat this sutta'));
    await tap(find.text('Done'));
    expect(spoken, hasLength(1));
    await tap(find.byTooltip('Play'));
    expect(spoken.last, isNot(spoken.first));
    completions.last.complete(1);
    await t.pumpAndSettle();
    expect(spoken, hasLength(3));
    expect(spoken.last, spoken.first);
    await tap(find.byTooltip('Voice and playback'));
    await tap(find.text('Playback mode'));
    await tap(find.text('Continue to next sutta'));
    await tap(find.text('Done'));
    await tap(find.byTooltip('Next sentence'));
    await tap(find.byTooltip('Play'));
    expect(spoken.last, spoken[1]);
    completions.last.complete(1);
    await t.pumpAndSettle();
    expect(find.textContaining('Next discourse'), findsWidgets);
    expect(spoken, hasLength(5));
    await tap(find.text('Stop'));
    expect(find.byKey(const ValueKey('Floating player')), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  for (final continuous in [false, true]) {
    testWidgets(
        'Interleaved opening promotes a numbered heading and its translation once continuous=$continuous',
        (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize = const Size(1504, 920);
      final installed = DatabaseHelper.installedLanguages;
      DatabaseHelper.installedLanguages = ['en'];
      addTearDown(() => DatabaseHelper.installedLanguages = installed);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final session = Session(Prefs.instance)..mode = TprMode.night;
      session.continuousFlow = continuous;
      session.current
        ..layout = Layout.interleaved
        ..companionLanguage = 'en';
      await session.flush();
      session.dispose();
      final boundary = GlobalKey();
      await t.pumpWidget(RepaintBoundary(
          key: boundary,
          child: MaterialApp(home: Workspace(corpus: OpeningFixture()))));
      await t.pumpAndSettle();
      final title = find.byKey(const ValueKey('Document title'));
      expect(title, findsNWidgets(continuous ? 2 : 1));
      if (continuous) {
        expect(find.text('Both benefits'), findsOneWidget);
        expect(find.textContaining('3. Ubhayatthasuttaṃ', findRichText: true),
            findsNothing);
        expect(t.widget<Text>(title.last).style!.fontSize, 52);
      }
      final style = t.widget<Text>(title.first).style!;
      expect(style.fontSize, 52);
      expect(style.color, const Color(0xffebc484));
      expect(
          find.textContaining('1. Dhammacakkappavattanasuttaṃ',
              findRichText: true),
          findsNothing);
      expect(find.textContaining('Setting in Motion', findRichText: true),
          findsOneWidget);
      await capture(t, boundary, continuous ? 'continuous' : 'illuminated');
      final citations = find.text('ITI 23').evaluate().length;
      await t.tap(title.last);
      await t.pumpAndSettle();
      if (continuous) expect(find.text('ITI 23'), findsNWidgets(citations + 1));
      expect(find.text('No sections in this text.'), findsOneWidget);
      await t.pumpWidget(const SizedBox.shrink());
    });
  }
  for (final narrow in [true, false]) {
    testWidgets('Document links fit the reading column narrow=$narrow',
        (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize =
          narrow ? const Size(390, 844) : const Size(1340, 900);
      addTearDown(t.view.resetDevicePixelRatio);
      addTearDown(t.view.resetPhysicalSize);
      final session = Session(Prefs.instance)
        ..mode = narrow ? TprMode.paper : TprMode.night
        ..marginOffset = narrow ? 7 : -26;
      await session.flush();
      session.dispose();
      final corpus = FlowFixture();
      if (narrow) {
        corpus.docs[0] = Branch(
            'An exceptionally long discourse title with several words in it',
            ref: 'ITI 21',
            level: 4,
            place: const Place('M-i', 311),
            parent: corpus.chapter);
      }
      final boundary = GlobalKey();
      await t.pumpWidget(RepaintBoundary(
          key: boundary, child: MaterialApp(home: Workspace(corpus: corpus))));
      await t.pumpAndSettle();

      await capture(t, boundary, 'links-$narrow');
      final opening =
          t.getRect(find.byKey(const ValueKey('Previous document')));
      final closing = t.getRect(find.byKey(const ValueKey('Next document')));
      final area = t.getRect(find.byKey(const ValueKey('Reading area')));
      final title = find.byKey(const ValueKey('Document title'));
      expect(t.getCenter(title).dx, closeTo(area.center.dx, 1));
      expect(opening.left - area.left, closeTo(area.right - closing.right, 1));
      expect(opening.left - area.left, narrow ? 18 : 40);
      final body = t.getRect(find.byType(SelectableText).first);
      final rules = find.byKey(const ValueKey('Bodhi divider'));
      expect(rules, findsNWidgets(2));
      for (final rule in [rules.first, rules.last]) {
        expect(t.getTopLeft(rule).dx, closeTo(body.left, 1));
        expect(t.getTopRight(rule).dx, closeTo(body.right, 1));
      }
      for (final direction in ['Previous', 'Next']) {
        final link = find.byKey(ValueKey('$direction document'));
        expect(t.getRect(link).left, greaterThanOrEqualTo(0));
        expect(t.getRect(link).right,
            lessThanOrEqualTo(t.view.physicalSize.width));
      }
      await t.pumpWidget(const SizedBox.shrink());
    });
  }

  for (final size in const [Size(390, 844), Size(1340, 900)]) {
    for (final continuous in [false, true]) {
      for (final ending in [
        'Stop',
        'Repeat this sutta',
        'Continue to next sutta'
      ]) {
        testWidgets(
            'Voice ending $ending with continuous scrolling $continuous at $size',
            (t) async {
          t.view.devicePixelRatio = 1;
          t.view.physicalSize = size;
          addTearDown(t.view.resetDevicePixelRatio);
          addTearDown(t.view.resetPhysicalSize);
          await Prefs.instance.setBool(Session.flowKey, continuous);
          Prefs.ttsLanguages = ['pali'];
          final (spoken, completions) = mockPlayback(t);
          await t.pumpWidget(
              MaterialApp(home: Workspace(corpus: ListeningFixture())));
          await t.pumpAndSettle();
          Future<void> tap(Finder f) async {
            await t.tap(f);
            await t.pumpAndSettle();
          }

          await tap(find.byTooltip('Listen'));
          if (ending != 'Stop') {
            await tap(find.byTooltip('Voice and playback'));
            await tap(find.text('Playback mode'));
            await tap(find.text(ending));
            await tap(find.text('Done'));
            await tap(find.byTooltip('Play'));
          }
          final initial = spoken.length;
          for (var i = 0; i < 2; i++) {
            completions.last.complete(1);
            await t.pumpAndSettle();
          }
          expect(spoken.length, initial + (ending == 'Stop' ? 1 : 2));
          if (ending == 'Stop') {
            expect(find.byTooltip('Voice and playback'), findsNothing);
          } else {
            expect(spoken.last == spoken.first, ending == 'Repeat this sutta');
            await tap(
                size.width < 600 ? find.byTooltip('Stop') : find.text('Stop'));
          }
          expect(Prefs.instance.getBool(Session.flowKey), continuous);
          await t.pumpWidget(const SizedBox.shrink());
        });
      }
    }
  }
  testWidgets(
      'One at a time bounds scrolling and supports both buttons and shortcuts',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 900);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: FlowFixture())));
    await t.pumpAndSettle();
    Finder body(int number) =>
        find.textContaining('Body of ITI $number', findRichText: true);
    Future<void> tap(Finder f) async {
      await t.tap(f);
      await t.pumpAndSettle();
    }

    Future<void> move(LogicalKeyboardKey key) async {
      await t.sendKeyDownEvent(LogicalKeyboardKey.altLeft);
      await t.sendKeyEvent(key);
      await t.sendKeyUpEvent(LogicalKeyboardKey.altLeft);
      await t.pumpAndSettle();
    }

    final prev = find.byKey(const ValueKey('Previous document'));
    final next = find.byKey(const ValueKey('Next document'));
    for (final (link, number) in [(prev, 21), (next, 23)]) {
      final shortcut = Platform.isMacOS ? '⌥' : 'Alt+';
      final hint = number == 21
          ? 'Previous document  $shortcut↑'
          : 'Next document  $shortcut↓';
      final mouse = await t.createGesture(kind: ui.PointerDeviceKind.mouse);
      await mouse.addPointer(location: t.getCenter(link));
      await t.pump(const Duration(seconds: 1));
      await t.pumpAndSettle();
      expect(find.text(hint), findsOneWidget);
      await mouse.removePointer();
      await t.pumpAndSettle();
      final title = find.descendant(
          of: link,
          matching: find
              .text(number == 21 ? 'Pasannacittasuttaṃ' : 'Ubhayatthasuttaṃ'));
      final citation =
          find.descendant(of: link, matching: find.text('ITI $number'));
      expect(t.getCenter(title).dy, closeTo(t.getCenter(citation).dy, 1));
      expect(t.getTopLeft(title).dx, greaterThan(t.getTopRight(citation).dx));
    }
    expect(body(22), findsWidgets);
    expect(body(23), findsNothing);
    await tap(prev);
    expect(body(21), findsWidgets);
    expect(prev, findsNothing);
    await tap(next);
    expect(body(22), findsWidgets);
    final passage = find
        .byWidgetPredicate((w) =>
            w is EditableText && w.controller.text.contains('Body of ITI 22'))
        .first;
    final state = t.state<EditableTextState>(passage);
    state.widget.focusNode.requestFocus();
    await t.pumpAndSettle();
    expect(state.widget.focusNode.hasFocus, isTrue);
    await move(LogicalKeyboardKey.arrowDown);
    expect(body(23), findsWidgets);
    expect(next, findsNothing);
    await move(LogicalKeyboardKey.arrowUp);
    expect(body(22), findsWidgets);
    await tap(find.byTooltip('Reading layout'));
    await tap(find.text('Continuous'));
    await tap(find.text('Return to reading'));
    expect(Prefs.instance.getBool(Session.flowKey), isTrue);
    expect(body(23), findsWidgets);
    expect(prev, findsNothing);
    expect(next, findsNothing);
    await tap(find.byTooltip('Reading layout'));
    await tap(find.text('One at a time'));
    await tap(find.text('Return to reading'));
    expect(body(23), findsNothing);
    expect(next, findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Document shortcuts follow the visible text in continuous mode',
      (t) async {
    await Prefs.instance.setBool(Session.flowKey, true);
    await t.pumpWidget(
        MaterialApp(home: Workspace(corpus: FlowFixture(rowCount: 18))));
    await t.pumpAndSettle();
    Finder body(int number) =>
        find.textContaining('Body of ITI $number', findRichText: true);
    expect(body(22), findsWidgets);
    for (final (key, number) in [
      (LogicalKeyboardKey.arrowDown, 23),
      (LogicalKeyboardKey.arrowUp, 22),
    ]) {
      await t.sendKeyDownEvent(LogicalKeyboardKey.altLeft);
      await t.sendKeyEvent(key);
      await t.sendKeyUpEvent(LogicalKeyboardKey.altLeft);
      await t.pumpAndSettle();
      expect(body(number), findsWidgets);
      expect(body(number - 1), findsNothing);
    }
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Whole document scrollbar opens at a bookmark and reaches both ends',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1390, 760);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    final corpus = Corpus(null);
    await t.runAsync(() => corpus.loadChanting());
    const book = 'annya_sbs_chants';
    final rows = corpus.chantPassages(book)!.toList();
    final middle = rows.length ~/ 2;
    final session = Session(Prefs.instance);
    session.tabs[0] = Document(Location(rows[middle].place, 'SBS Chants'));
    await session.flush();
    session.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: corpus)));
    await t.pumpAndSettle();
    final body = find.byType(ScrollablePositionedList).last;
    final list = t.widget<ScrollablePositionedList>(body);
    expect(list.initialScrollIndex, middle + 1);
    expect(list.itemCount, rows.length + 2);
    final scrollable =
        find.descendant(of: body, matching: find.byType(Scrollable)).first;
    final position = t.state<ScrollableState>(scrollable).position;
    expect(position.extentBefore, greaterThan(10000));
    expect(position.extentAfter, greaterThan(10000));
    for (final top in [true, false]) {
      final track = find.byKey(const ValueKey('document-scrollbar-false'));
      final drag = await t.startGesture(t.getCenter(track),
          kind: ui.PointerDeviceKind.mouse);
      await drag.moveBy(Offset(0, top ? -30 : 30));
      await t.pump();
      final rect = t.getRect(track);
      await drag.moveTo(
          top ? rect.topCenter : rect.bottomCenter + const Offset(0, 250));
      await t.pump();
      await drag.up();
      await t.pumpAndSettle();
      final current = t.state<ScrollableState>(scrollable).position;
      expect(top ? current.extentBefore : current.extentAfter, lessThan(1));
      if (!top) {
        final visible = list.itemPositionsNotifier!.itemPositions.value;
        final last = visible.singleWhere((item) => item.index == rows.length);
        expect(
            last.itemTrailingEdge * rect.height, closeTo(rect.height - 12, 1));
        expect(visible.any((item) => item.itemLeadingEdge <= 0), isTrue);
      }
      expect(
          t.widget<ScrollablePositionedList>(body).itemCount, rows.length + 2);
    }
    await t.pumpWidget(const SizedBox.shrink());
  }, variant: TargetPlatformVariant.only(TargetPlatform.macOS));

  testWidgets(
      'Dragging beyond the track pins the next document link to the bottom',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1512, 950);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(
        MaterialApp(home: Workspace(corpus: LongDiscourseFixture())));
    await t.pumpAndSettle();
    final track =
        t.getRect(find.byKey(const ValueKey('document-scrollbar-false')));
    final link = find.byKey(const ValueKey('Next document'));
    final drag =
        await t.startGesture(track.center, kind: ui.PointerDeviceKind.mouse);
    await drag.moveBy(const Offset(0, 30));
    await t.pump();
    await drag.moveTo(track.bottomCenter + const Offset(0, 400));
    await t.pump();
    expect(t.getBottomLeft(link).dy, closeTo(track.bottom - 9, 1));
    await drag.up();
    await t.pumpAndSettle();
    expect(t.getBottomLeft(link).dy, closeTo(track.bottom - 9, 1));
    expect(
        find.textContaining('Passage 150', findRichText: true), findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  }, variant: TargetPlatformVariant.only(TargetPlatform.macOS));

  testWidgets('Short suttas only need a minimap when the viewport shrinks',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1512, 950);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(
        MaterialApp(home: Workspace(corpus: LongDiscourseFixture(length: 14))));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Close library'));
    await t.pumpAndSettle();
    final rail = find.byKey(const ValueKey('floating-contents'));
    expect(rail, findsNothing);
    t.view.physicalSize = const Size(1512, 500);
    await t.pumpAndSettle();
    expect(rail, findsOneWidget);
    t.view.physicalSize = const Size(1512, 950);
    await t.pumpAndSettle();
    expect(rail, findsNothing);
  });

  testWidgets('Hard minimap drags keep short discourse navigation at the edges',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1512, 950);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(
        MaterialApp(home: Workspace(corpus: LongDiscourseFixture(length: 34))));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Close library'));
    await t.pumpAndSettle();
    final rail = find.byKey(const ValueKey('minimap-seek'));
    final viewport = t.getRect(find.byType(ScrollablePositionedList).first);
    expect(t.getSize(rail).height, lessThan(viewport.height));
    for (final top in [false, true]) {
      final drag = await t.startGesture(t.getCenter(rail),
          kind: ui.PointerDeviceKind.mouse);
      await drag.moveTo(t.getCenter(rail) + Offset(0, top ? -1500 : 1500));
      await t.pump();
      void checkEdge() {
        if (top) {
          expect(
              t.getTopLeft(find.byKey(const ValueKey('Previous document'))).dy,
              closeTo(viewport.top + 9, 1));
        } else {
          expect(
              t.getBottomLeft(find.byKey(const ValueKey('Next document'))).dy,
              closeTo(viewport.bottom - 9, 1));
        }
      }

      checkEdge();
      await drag.up();
      await t.pumpAndSettle();
      checkEdge();
    }
    await t.pumpWidget(const SizedBox.shrink());
  }, variant: TargetPlatformVariant.only(TargetPlatform.macOS));

  testWidgets('Reader stops at both edges during a drag on macOS', (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 440);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(MaterialApp(
      home: Workspace(corpus: FlowFixture()),
    ));
    await t.pumpAndSettle();
    final opening = find.byKey(const ValueKey('Previous document'));
    final position = Scrollable.of(t.element(opening)).position;
    expect(position.maxScrollExtent, greaterThan(position.minScrollExtent));
    for (final top in [true, false]) {
      final edge = top ? position.minScrollExtent : position.maxScrollExtent;
      position.jumpTo(edge);
      await t.pumpAndSettle();
      final drag = await t.startGesture(const Offset(440, 260));
      final delta = Offset(0, top ? 60 : -60);
      await drag.moveBy(delta);
      await drag.moveBy(delta);
      await t.pump();
      expect(position.pixels, closeTo(edge, .01));
      await drag.up();
      await t.pumpAndSettle();
      expect(position.pixels, closeTo(edge, .01));
    }
    await t.pumpWidget(const SizedBox.shrink());
  }, variant: TargetPlatformVariant.only(TargetPlatform.macOS));

  testWidgets(
      'Opening the last line still allows scrolling back within the same text',
      (t) async {
    final session = Session(Prefs.instance);
    session.current.place = const Place('M-i', 312, 2);
    await session.flush();
    session.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: FlowFixture())));
    await t.pumpAndSettle();
    expect(find.textContaining('Last line of ITI 22', findRichText: true),
        findsWidgets);
    await t.dragFrom(const Offset(400, 330), const Offset(0, 250));
    await t.pumpAndSettle();
    expect(find.textContaining('Body of ITI 22', findRichText: true),
        findsWidgets);
    expect(find.textContaining('Last line of ITI 21', findRichText: true),
        findsNothing);
    expect(find.textContaining('Body of ITI 23', findRichText: true),
        findsNothing);
    expect(find.byKey(const ValueKey('Previous document')).hitTestable(),
        findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Dictionary hover follows the word during a wheel scroll',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 680);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: PagedFixture())));
    await t.pumpAndSettle();
    final line = find.byType(SelectableText).at(2);
    final mouse = await t.createGesture(kind: ui.PointerDeviceKind.mouse);
    await mouse.addPointer(location: Offset.zero);
    addTearDown(mouse.removePointer);
    final start = t.getTopLeft(line);
    final pointer = start + const Offset(26, 16);
    await mouse.moveTo(pointer);
    await t.pumpAndSettle();
    final gloss = find.text('Sandhi');
    final underline = find.descendant(
        of: find.ancestor(
            of: gloss, matching: find.byType(CompositedTransformFollower)),
        matching: find.byType(ColoredBox));
    final mark = t.getTopLeft(underline);
    final before = t.getTopLeft(gloss);
    await t.sendEventToBinding(
        PointerScrollEvent(position: pointer, scrollDelta: const Offset(0, 8)));
    await t.pump();
    final delta = t.getTopLeft(line) - start;
    expect(delta.dy, closeTo(-8, 0.1));
    expect(t.getTopLeft(gloss), before + delta);
    expect(t.getTopLeft(underline), mark + delta);
    await mouse.moveTo(Offset.zero);
    await t.pumpAndSettle();
    expect(gloss, findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Scroll across reader batches without navigation buttons',
      (t) async {
    await Prefs.instance.setBool(Session.flowKey, true);
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1200, 580);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: PagedFixture())));
    await t.pumpAndSettle();
    expect(find.text('↑ Previous'), findsNothing);
    expect(find.text('Continue ↓'), findsNothing);
    final first = (t
        .widget<SelectableText>(find.byType(SelectableText).first)
        .textSpan!
        .toPlainText());
    final start = int.parse(RegExp(r'\d+').firstMatch(first)![0]!);
    Future<void> drag(double dy) async {
      await t.dragFrom(const Offset(810, 365), Offset(0, dy));
      await t.pumpAndSettle();
    }

    await drag(130);
    await drag(150);
    expect(find.textContaining('Passage ${start - 1}', findRichText: true),
        findsWidgets);
    for (int i = 0; i < 5; i++) {
      await drag(-200);
    }
    expect(find.textContaining('Passage ${start + 12}', findRichText: true),
        findsWidgets);
  });

  for (final compound in [false, true]) {
    testWidgets(
        'Desktop margin follows the 03A ${compound ? 'compound' : 'inflection'} frame',
        (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize = const Size(1440, 920);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      // This frame measures the dictionary without the optional bookmarks bar.
      await Prefs.instance.setBool('reader.bookmarks.bar', false);
      final boundary = GlobalKey();
      await t.pumpWidget(RepaintBoundary(
          key: boundary,
          child:
              MaterialApp(home: Workspace(corpus: MarginFixture(compound)))));
      await t.pumpAndSettle();
      await t.tapAt(t.getTopLeft(find.byType(SelectableText).first) +
          const Offset(26, 14));
      await t.pumpAndSettle();
      final panel = find.byKey(const ValueKey('Dictionary margin'));
      expect(t.getRect(panel), const Rect.fromLTWH(1106, 108, 334, 812));
      void position(String text, double y) {
        final offset = t.getTopLeft(
                find.descendant(of: panel, matching: find.text(text))) -
            t.getTopLeft(panel);
        expect(offset.dx, closeTo(23, 1), reason: text);
        expect(offset.dy, closeTo(y, 1), reason: text);
      }

      position('DICTIONARY', 35);
      position(compound ? 'vedanānupassī' : 'vedanāsu', 81);
      position(compound ? 'contemplating feeling' : 'in feelings', 128);
      if (!compound) {
        position('HEADWORD', 205);
        position('vedanā', 229);
        position('√vid · know, sense, feel', 377);
      } else {
        position('Adjective · nominative singular', 244);
        position('vedanā + anupassī', 315);
      }
      position('FORM IN THIS PASSAGE', compound ? 220 : 282);
      position('READING NOTE', compound ? 362 : 424);
      position('View entry', 736);
      position('Digital Pāḷi Dictionary', 772);
      if (const bool.fromEnvironment('TPR_CAPTURE')) {
        await t.runAsync(() async {
          final image = await (boundary.currentContext!.findRenderObject()
                  as RenderRepaintBoundary)
              .toImage();
          final data = await image.toByteData(format: ui.ImageByteFormat.png);
          await File('${Directory.systemTemp.path}/tpr-margin-$compound.png')
              .writeAsBytes(data!.buffer.asUint8List());
          image.dispose();
        });
      }
      Future<void> tap(String text) async {
        await t.tap(find.text(text).first);
        await t.pumpAndSettle();
      }

      await tap('View entry');
      final study = find.byKey(const ValueKey('Dictionary entry'));
      expect(t.getRect(study), const Rect.fromLTWH(1029, 108, 411, 812));
      expect(find.byKey(const ValueKey('Reader toolbar')), findsOneWidget);
      expect(find.byType(SelectableText), findsWidgets);
      expect(find.text('In this passage'), findsOneWidget);
      if (const bool.fromEnvironment('TPR_CAPTURE')) {
        await t.runAsync(() async {
          final image = await (boundary.currentContext!.findRenderObject()
                  as RenderRepaintBoundary)
              .toImage();
          final data = await image.toByteData(format: ui.ImageByteFormat.png);
          await File('${Directory.systemTemp.path}/tpr-entry-$compound.png')
              .writeAsBytes(data!.buffer.asUint8List());
          image.dispose();
        });
      }
      if (compound) {
        await tap('Commentary excerpt');
        expect(find.text('(SNa) vedanāsū'), findsOneWidget);
        await tap('Return to the passage note');
        await tap('anupassī');
        expect(find.text('feeling'), findsOneWidget);
        await tap('Nominative singular · masculine');
        expect(find.text('Possible readings'), findsOneWidget);
      } else {
        await tap('su');
        expect(find.text('Ending −su'), findsOneWidget);
      }
      await tap('Family');
      expect(find.text('Related words'), findsOneWidget);
      await tap('Senses');
      expect(find.text('Senses and usage'), findsOneWidget);
      await t.sendKeyEvent(LogicalKeyboardKey.escape);
      await t.pumpAndSettle();
      expect(panel, findsOneWidget);
      expect(study, findsNothing);
      await t.pumpWidget(const SizedBox.shrink());
    });
  }
  testWidgets('Toolbar menus stay beside the reader and save changes',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary,
        child: MaterialApp(home: Workspace(corpus: LinkedFixture()))));
    await t.pumpAndSettle();
    Future<void> tap(Finder f) async {
      await t.tap(f.last);
      await t.pumpAndSettle();
    }

    Future<void> inspect(String title) async {
      final menu = find.byKey(ValueKey('Reader menu $title'));
      final rect = t.getRect(menu);
      expect(rect.top, greaterThanOrEqualTo(108));
      expect(rect.right, lessThanOrEqualTo(1440));
      expect(rect.width, title == 'Bookmark' ? 480 : 390);
      if (const bool.fromEnvironment('TPR_CAPTURE')) {
        await t.runAsync(() async {
          final image = await (boundary.currentContext!.findRenderObject()
                  as RenderRepaintBoundary)
              .toImage();
          final data = await image.toByteData(format: ui.ImageByteFormat.png);
          await File('${Directory.systemTemp.path}/tpr-menu-$title.png')
              .writeAsBytes(data!.buffer.asUint8List());
          image.dispose();
        });
      }
    }

    const actions = [
      'Reading layout',
      'Appearance',
      'Listen',
      'Bookmark',
      'More'
    ];
    final centers = actions.map((a) => t.getCenter(find.byTooltip(a))).toList();
    for (var i = 1; i < centers.length; i++) {
      expect(centers[i] - centers[i - 1], const Offset(57, 0));
    }
    for (final title in actions.where((a) => a != 'Listen')) {
      await tap(find.byTooltip(title));
      await inspect(title);
      if (title == 'More') {
        expect(find.text('Reading layout'), findsNothing);
        expect(find.text('Appearance'), findsNothing);
        await tap(find.text('Settings'));
        await inspect('Settings');
        await tap(find.text('Chanting'));
      }
      if (title == 'Appearance') {
        t.view.physicalSize = const Size(1920, 900);
        await t.pumpAndSettle();
        final body = find.byType(SelectableText).first;
        final before = t.getRect(body);
        await tap(find.byTooltip('Increase Margins'));
        expect(t.getRect(body).left, before.left + 4);
        expect(t.getRect(body).right, before.right - 4);
        t.view.physicalSize = const Size(1440, 900);
        await t.pumpAndSettle();
        await tap(find.text('Night'));
        await tap(find.text('Paper'));
      }
      if (title == 'Bookmark') {
        await t.enterText(find.byType(TextFormField), 'Test bookmark');
        await tap(find.text('Save'));
      } else {
        await tap(find.byTooltip('Close'));
      }
    }
    await t.pumpWidget(const SizedBox.shrink());
    final restored = Session(Prefs.instance);
    expect(restored.saved.first.title, 'Test bookmark');
    expect(restored.mode, TprMode.paper);
    expect(restored.marginOffset, -8);
    expect(restored.chant, isTrue);
    restored.dispose();
  });
  test(
      'Global companion resolves by category and preserves independent positions',
      () {
    final corpus = LinkedFixture();
    final s = Session(Prefs.instance);
    s.setReadingLayout(const ReadingLayout(Layout.split,
        category: 'Aṭṭhakathā', fraction: .62));
    final other = Session(Prefs.instance, window: 'other');
    final layout = other.readingLayout!;
    final doc = Location(const Place('M-i', 312), 'MN 10')
      ..related = 'previous'
      ..companion = const Place('previous', 1)
      ..companionProgress = .7;
    layout.apply(doc, corpus, []);
    expect(doc.layout, Layout.split);
    expect(doc.related, 'comm');
    expect(doc.fraction, .62);
    expect(doc.companion, isNull);
    expect(doc.companionProgress, 0);
    doc.companion = const Place('comm', 20);
    layout.apply(doc, corpus, []);
    expect(doc.companion?.para, 20);
    final unpaired = Location(const Place('comm', 20), 'Commentary');
    layout.apply(unpaired, corpus, []);
    expect(unpaired.layout, Layout.single);
    expect(other.readingLayout!.mode, Layout.split);
    other.dispose();
    s.dispose();
  });

  test('Legacy defaults upgrade without replacing the restored document',
      () async {
    final prefs = Prefs.instance;
    final saved =
        jsonDecode(prefs.getString(Session.key)!) as Map<String, dynamic>;
    saved
      ..remove('textSize')
      ..remove('lineSpacing')
      ..addAll({'scale': 1.0, 'leading': 1.0, 'marginOffset': 0.0});
    await prefs.setString(Session.key, jsonEncode(saved));
    final migrated = Session(prefs);
    expect(migrated.current.title, 'MN 10');
    expect(migrated.current.searching, isFalse);
    expect(migrated.textSize, 24);
    expect(migrated.lineSpacing, 1.48);
    expect(migrated.marginOffset, -12);
    migrated.dispose();
    saved.addAll({'scale': 1.25, 'leading': 1.1, 'marginOffset': 8.0});
    await prefs.setString(Session.key, jsonEncode(saved));
    final custom = Session(prefs);
    expect(custom.textSize, 35);
    expect(custom.lineSpacing, closeTo(43 / 28 * 1.1, .001));
    expect(custom.marginOffset, 8);
    custom.dispose();
  });

  testWidgets(
      'Fresh reader pairs Roman Pāḷi and English one document at a time',
      (t) async {
    await Prefs.instance.clear();
    final installed = DatabaseHelper.installedLanguages;
    DatabaseHelper.installedLanguages = ['en'];
    addTearDown(() => DatabaseHelper.installedLanguages = installed);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: OpeningFixture())));
    await t.pumpAndSettle();
    final session = Session(Prefs.instance);
    expect(Prefs.currentScriptLanguage, 'ro');
    expect(session.mainTranslation, 'en');
    expect(session.translatedTree, isTrue);
    expect(session.continuousFlow, isFalse);
    expect(session.readingLayout!.language, isEmpty);
    expect(session.readingLayout!.second, 'en');
    expect(session.readingLayout!.mode, Layout.interleaved);
    expect(find.text('Tipiṭaka'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    expect(session.mode, isNull);
    expect(session.textSize, 24);
    expect(session.lineSpacing, 1.48);
    expect(session.marginOffset, -12);
    await t.tap(find.text('Reading room'));
    await t.pumpAndSettle();
    await t.ensureVisible(find.text('SN 56.11'));
    await t.tap(find.text('SN 56.11'));
    await t.pumpAndSettle();
    final body = t.widget<SelectableText>(find.byType(SelectableText).first);
    expect(body.textSpan!.style!.fontSize, 24);
    expect(body.textSpan!.style!.height, 1.48);
    expect(find.textContaining('On one occasion', findRichText: true),
        findsOneWidget);
    expect(find.text('Both benefits'), findsNothing);
    session.dispose();
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Reading layout survives navigation, restart and removing a companion',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 850);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final installed = DatabaseHelper.installedLanguages;
    DatabaseHelper.installedLanguages = ['en'];
    addTearDown(() => DatabaseHelper.installedLanguages = installed);
    Future<void> launch() async {
      await t
          .pumpWidget(MaterialApp(home: Workspace(corpus: LibraryFixture())));
      await t.pumpAndSettle();
    }

    Future<void> tap(Finder item) async {
      await t.tap(item.first);
      await t.pumpAndSettle();
    }

    await launch();
    await tap(find.byTooltip('Reading layout'));
    await tap(find.text('English'));
    await tap(find.text('Split'));
    await tap(find.text('Return to reading'));
    expect(find.byTooltip('Companion options'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
    final session = Session(Prefs.instance);
    session.open(Location(const Place('M-i', 340), 'MN 11'), newTab: true);
    await session.flush();
    session.dispose();
    await launch();
    expect(find.byTooltip('Companion options'), findsOneWidget);
    await tap(find.byTooltip('Companion options'));
    await tap(find.text('Remove companion'));
    expect(find.byTooltip('Companion options'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
    final restored = Session(Prefs.instance);
    expect(restored.readingLayout!.mode, Layout.single);
    restored.dispose();
  });
  test(
      'A translated note keeps its edition and sharing always defaults to private',
      () {
    final mark = Mark(const Place('M-i', 313), 'MN 10', 'feeling',
        kind: 'Note', language: 'en', note: 'Private');
    final restored = Mark.from(mark.toJson());
    expect(restored.language, 'en');
    expect(restored.citation(includeNote: true), contains('Private'));
    expect(restored.citation(), isNot(contains('Private')));
    expect(restored.citation(), 'feeling\n\nMN 10');
  });
  test('Bilingual highlights restore each source range and legacy marks', () {
    const a = Place('S-i', 7), b = Place('S-i', 8);
    final mark = Mark(a, 'SN 1.1', 'me sutaṃ\nThus have I heard.\nAtha',
        kind: 'Highlight',
        spans: {
          '${a.key}/': [5, 13],
          '${a.key}/en': [0, 18],
          '${b.key}/': [0, 4],
        });
    final restored = Mark.from(jsonDecode(jsonEncode(mark)));
    expect(restored.excerpt, mark.excerpt);
    expect(restored.rangeFor(a, ''), (5, 13));
    expect(restored.rangeFor(a, 'en'), (0, 18));
    expect(restored.rangeFor(b, ''), (0, 4));
    expect(restored.rangeFor(b, 'en'), isNull);
    final legacy = Mark.from(Mark(a, 'SN 1.1', 'heard',
        kind: 'Note', start: 12, language: 'en').toJson());
    expect(legacy.rangeFor(a, 'en'), (12, 17));
    expect(legacy.rangeFor(a, ''), isNull);
  });
  test('tab history, restart, close and restore', () {
    final s = Session(Prefs.instance);
    s.search();
    s.current.query = 'mettā';
    s.current.aligned = true;
    s.open(Location(const Place('D-i', 20), 'DN 1'));
    s.back();
    expect(s.current.query, 'mettā');
    s.forward();
    s.open(Location(const Place('D-i', 30), 'DN 2'), newTab: true);
    s.close(s.tab);
    s.dispose();
    final restored = Session(Prefs.instance);
    expect(restored.current.title, 'DN 1');
    restored.back();
    expect(restored.current.aligned, true);
    restored.restore(restored.closed.first);
    expect(restored.current.place.para, 30);
    restored.dispose();
  });
  test('window histories, pinning, groups and reorder survive restart',
      () async {
    final session = Session(Prefs.instance);
    final a = session.tab;
    session.search(newTab: true);
    final b = session.tab;
    session.group(a, 'Study');
    session.drop(b, a);
    expect(b.group, 'Study');
    session.pin(b);
    expect(session.tabs.first, b);
    final second = Session(Prefs.instance, window: 'second');
    second.open(Location(const Place('D-i', 4), 'DN 1'));
    await second.flush();
    await session.flush();
    final first = Session(Prefs.instance);
    expect(first.tabs.first.pinned, true);
    expect(first.tabs.last.group, 'Study');
    final copy = Session(Prefs.instance, window: 'second');
    expect(copy.current.title, 'DN 1');
    for (final item in [session, second, first, copy]) {
      item.dispose();
    }
  });
  test('Background opening and restoring preserve the tab order', () {
    final session = Session(Prefs.instance);
    final original = session.tab;
    session.open(Location(const Place('M-i', 100), 'Second'), background: true);
    expect(session.tab, original);
    session.open(Location(const Place('M-i', 200), 'Third'), newTab: true);
    final middle = session.tabs[1];
    session.close(middle);
    expect(session.current.title, 'Third');
    session.restore(session.closed.first);
    expect(session.tab, middle);
    expect(session.selected, 1);
    expect(session.tabs.last.current.title, 'Third');
    session.dispose();
  });

  testWidgets(
      'Floating contents follows chant headings and yields to the library',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 960);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final corpus = Corpus(null);
    await t.runAsync(() => corpus.loadChanting());
    final session = Session(Prefs.instance);
    session.tabs[0] =
        Document(Location(const Place('annya_sbs_chants', 5), 'SBS Chants'));
    await session.flush();
    session.dispose();
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary, child: MaterialApp(home: Workspace(corpus: corpus))));
    await t.pumpAndSettle();
    final rail = find.byKey(const ValueKey('floating-contents'));
    expect(rail, findsNothing);
    await t.tap(find.byTooltip('Close library'));
    await t.pumpAndSettle();
    expect(rail, findsOneWidget);
    final mouse = await t.createGesture(kind: ui.PointerDeviceKind.mouse);
    await mouse.addPointer();
    await mouse.moveTo(t.getTopLeft(rail) + const Offset(6, 12));
    await t.pumpAndSettle();
    Finder item(String name) =>
        find.descendant(of: rail, matching: find.text(name));
    expect(item('Dedication of Offerings'), findsOneWidget);
    expect(item('Buddh’ādi-āmisa-pūjā'), findsNothing);
    await capture(t, boundary, 'chant-outline');
    final outline = find.byKey(const ValueKey('outline-scroll'));
    final body = find.byType(ScrollablePositionedList).first;
    final offset = t.getTopLeft(item('Dedication of Offerings'));
    final positions =
        t.widget<ScrollablePositionedList>(body).itemPositionsNotifier!;
    final before = positions.itemPositions.value.first;
    final seek = find.byKey(const ValueKey('minimap-seek'));
    final start = t.getTopLeft(outline) + const Offset(28, 185);
    expect(t.getRect(seek).contains(start), isTrue);
    await t.sendEventToBinding(
        PointerScrollEvent(position: start, scrollDelta: const Offset(0, 820)));
    await t.pumpAndSettle();
    expect(t.getTopLeft(item('Dedication of Offerings')).dy,
        lessThan(offset.dy - 700));
    expect(positions.itemPositions.value.first.index, before.index);
    expect(positions.itemPositions.value.first.itemLeadingEdge,
        before.itemLeadingEdge);
    await mouse.moveTo(const Offset(1230, 400));
    await t.pump(const Duration(milliseconds: 150));
    await t.pumpAndSettle();
    await mouse.moveTo(t.getTopLeft(rail) + const Offset(6, 12));
    await t.pumpAndSettle();
    expect(t.getTopLeft(item('Dedication of Offerings')), offset);
    double location() {
      final visible = positions.itemPositions.value
          .where((row) => row.itemTrailingEdge > 0);
      final first = visible.reduce((a, b) => a.index < b.index ? a : b);
      return first.index - first.itemLeadingEdge;
    }

    final initial = location();
    await mouse.moveTo(start);
    await mouse.down(start);
    await t.pumpAndSettle();
    expect(location(), greaterThan(initial));
    final pressed = location();
    await mouse.moveTo(start + const Offset(0, 280));
    await t.pumpAndSettle();
    expect(location(), greaterThan(pressed));
    await mouse.moveTo(start);
    await t.pumpAndSettle();
    expect(location(), closeTo(pressed, .01));
    await mouse.up();
    await t.pumpAndSettle();
    expect(location(), closeTo(pressed, .01));
    // Re-grab without moving the page, then hold at the edge to pan the TOC.
    await mouse.down(start);
    await t.pumpAndSettle();
    expect(location(), closeTo(pressed, .01));
    final edge = t.getBottomLeft(outline) + const Offset(28, -2);
    await mouse.moveTo(edge);
    await t.pump(const Duration(milliseconds: 96));
    expect(t.getTopLeft(seek).dy, lessThan(t.getTopLeft(outline).dy));
    await mouse.up();
    await t.pumpAndSettle();
    final released = t.getTopLeft(seek);
    await t.pump(const Duration(milliseconds: 100));
    expect(t.getTopLeft(seek), released);
    await t.sendEventToBinding(PointerScrollEvent(
        position: start, scrollDelta: const Offset(0, -820)));
    await t.pumpAndSettle();
    await t.tap(item('Homage to the Buddha'));
    await mouse.moveTo(const Offset(1230, 400));
    await t.pumpAndSettle();
    expect(item('Dedication of Offerings'), findsNothing);
    await mouse.moveTo(t.getTopLeft(rail) + const Offset(6, 12));
    await t.pumpAndSettle();
    expect(
        find.ancestor(
            of: item('Homage to the Buddha'),
            matching: find.byWidgetPredicate(
                (w) => w is Semantics && w.properties.selected == true)),
        findsOneWidget);
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    expect(item('Homage to the Buddha'), findsNothing);
    await t.tapAt(const Offset(1300, 530));
    await t.pumpAndSettle();
    expect(rail, findsNothing);
    await mouse.removePointer();
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Daily Chanting keeps its title fixed while browsing Tuesday',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1512, 949);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final corpus = Corpus(null);
    await t.runAsync(() => corpus.loadChanting());
    final session = Session(Prefs.instance)..mode = TprMode.night;
    session.tabs[0] = Document(
        Location(const Place('annya_chant_daily', 206), 'Daily Chanting'));
    await session.flush();
    session.dispose();
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary,
        child: MaterialApp(
            debugShowCheckedModeBanner: false,
            home: Workspace(corpus: corpus))));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Close library'));
    await t.pumpAndSettle();
    final rail = find.byKey(const ValueKey('floating-contents'));
    Finder item(String title) =>
        find.descendant(of: rail, matching: find.text(title));
    final mouse = await t.createGesture(kind: ui.PointerDeviceKind.mouse);
    await mouse.addPointer();
    final origin = t.getTopLeft(rail);
    await capture(t, boundary, 'daily-rest');
    await mouse.moveTo(origin + const Offset(8, 42));
    await t.pump(const Duration(milliseconds: 80));
    await t.pump(const Duration(milliseconds: 65));
    final title = item('Daily Chanting');
    final list = find.byKey(const ValueKey('outline-scroll'));
    final top = t.getTopLeft(title).dy;
    void checkTitle() {
      expect(t.getTopLeft(title).dy, top);
      expect(t.getTopLeft(list).dy, greaterThan(t.getBottomLeft(title).dy));
    }

    checkTitle();
    await t.pumpAndSettle();
    checkTitle();
    expect(
        t.getTopLeft(item('Protective Meditations')).dy -
            t.getBottomLeft(item('Tuesday')).dy,
        lessThan(26));
    await capture(t, boundary, 'daily-open');
    final reader = find.byType(ScrollablePositionedList).first;
    final readerState = t.state(reader);
    final controller =
        t.widget<ScrollablePositionedList>(reader).itemScrollController;
    final destination = t.getCenter(item('Recollection of the Buddha'));
    await mouse.moveTo(destination);
    await mouse.down(destination);
    await mouse.up();
    await t.pump();
    checkTitle();
    expect(t.state(reader), same(readerState));
    expect(find.byType(CircularProgressIndicator), findsNothing);
    await t.pumpAndSettle();
    checkTitle();
    expect(t.widget<ScrollablePositionedList>(reader).itemScrollController,
        same(controller));
    expect(find.byTooltip('Back'), findsOneWidget);
    expect(t.getCenter(item('Recollection of the Buddha')).dy, destination.dy);
    await mouse.moveTo(origin + const Offset(20, 25));
    t.view.physicalSize = const Size(1512, 590);
    await t.pumpAndSettle();
    final beforeScroll = t.getTopLeft(item('Worship')).dy;
    await t.drag(list, const Offset(0, -230));
    await t.pumpAndSettle();
    checkTitle();
    expect(t.getTopLeft(item('Worship')).dy, lessThan(beforeScroll));
    await capture(t, boundary, 'daily-short');
    await mouse.moveTo(const Offset(1250, 540));
    await t.pump(const Duration(milliseconds: 150));
    await t.pumpAndSettle();
    expect(title, findsNothing);
    await mouse.removePointer();
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Heading-free minimap seeks and accelerates at both window edges',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 650);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final corpus = FlatMinimapFixture();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: corpus)));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Close library'));
    await t.pumpAndSettle();
    expect(corpus.discourse.children, isEmpty);
    final rail = find.byKey(const ValueKey('minimap-seek'));
    final viewport = t.getRect(find.byKey(const ValueKey('outline-scroll')));
    expect(t.getSize(rail).height, greaterThan(viewport.height + 150));
    final reader = t.widget<ScrollablePositionedList>(
        find.byType(ScrollablePositionedList).first);
    int first() => reader.itemPositionsNotifier!.itemPositions.value
        .where((item) => item.itemTrailingEdge > 0)
        .map((item) => item.index)
        .reduce((a, b) => a < b ? a : b);
    final mouse = await t.createGesture(kind: ui.PointerDeviceKind.mouse);
    await mouse.addPointer();
    final initial = first();
    await mouse.moveTo(viewport.center);
    await mouse.down(viewport.center);
    await t.pumpAndSettle();
    expect(first(), greaterThan(initial));
    final pressed = first();
    Future<double> travel(double y) async {
      final before = t.getTopLeft(rail).dy;
      await mouse.moveTo(Offset(viewport.center.dx, y));
      await t.pump(const Duration(milliseconds: 48));
      await t.pump();
      return before - t.getTopLeft(rail).dy;
    }

    final down = await travel(viewport.bottom - 2);
    expect(down, greaterThan(0));
    expect(await travel(649), greaterThan(down * 2));
    expect(first(), greaterThan(pressed));
    final up = await travel(viewport.top + 2);
    expect(up, lessThan(0));
    expect(await travel(1), lessThan(up * 2));
    await mouse.up();
    await t.pumpAndSettle();
    await mouse.removePointer();
    await t.pumpWidget(const SizedBox.shrink());
  });

  test('Textual variants survive stale browser trails and new tabs', () async {
    final prefs = Prefs.instance;
    final stale = prefs.getString(Session.key)!;
    String? trail;
    Session browser([String? data]) =>
        Session(prefs, localTrail: data, saveTrail: (value) {
          trail = value;
          return true;
        });

    final first = browser();
    expect(first.variants, isFalse);
    first.variants = true;
    await first.flush();
    final enabled = trail!;
    expect(browser(stale).variants, isTrue);
    expect(browser().variants, isTrue);

    // Leave immediately, before the debounced session write.
    first.variants = false;
    expect(browser(enabled).variants, isFalse);
    await prefs.reload();
    expect(browser().variants, isFalse);
    expect(browser(enabled).variants, isFalse);
    first.dispose();
  });

  test('Textual variants migrate once from an older session', () async {
    final prefs = Prefs.instance;
    final old = jsonDecode(prefs.getString(Session.key)!)..['variants'] = true;
    await prefs.setString(Session.key, jsonEncode(old));
    final restored = Session(prefs);
    expect(restored.variants, isTrue);
    restored.variants = false;
    expect(Session(prefs).variants, isFalse);
    restored.dispose();
  });

  testWidgets('Appearance saves textual variants when toggled', (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1512, 950);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Appearance'));
    await t.pumpAndSettle();
    final toggle = find.text('Show textual variants');
    for (final enabled in [true, false]) {
      await t.ensureVisible(toggle);
      await t.tap(toggle);
      await t.pump();
      expect(Session(Prefs.instance).variants, enabled);
      await t.pumpAndSettle();
    }
  });

  testWidgets(
      'Reading layout remembers the minimap without reloading the reader',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1512, 950);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    Future<void> tap(Finder button) async {
      await t.tap(button);
      await t.pumpAndSettle();
    }

    Future<void> open() async {
      await t
          .pumpWidget(MaterialApp(home: Workspace(corpus: MinimapFixture())));
      await t.pumpAndSettle();
      final close = find.byTooltip('Close library');
      if (close.evaluate().isNotEmpty) await tap(close);
    }

    Future<void> toggle() async {
      await tap(find.byTooltip('Reading layout'));
      await tap(find.text('Minimap'));
      await tap(find.text('Return to reading'));
    }

    final rail = find.byKey(const ValueKey('floating-contents'));
    await open();
    expect(rail, findsOneWidget);
    for (final width in [656.0, 1024.0, 1099.0, 1100.0, 1512.0]) {
      t.view.physicalSize = Size(width, 950);
      await t.pumpAndSettle();
      expect(find.byTooltip('Dismiss hint'), findsNothing);
      expect(rail, width < 1100 ? findsNothing : findsOneWidget,
          reason: 'Viewport width $width');
    }
    final reader = find.byType(ScrollablePositionedList).first;
    final state = t.state(reader);
    await toggle();
    expect(rail, findsNothing);
    expect(find.byKey(const ValueKey('minimap-seek')), findsNothing);
    expect(t.state(reader), same(state));
    await t.pumpWidget(const SizedBox.shrink());
    await open();
    expect(rail, findsNothing);
    await toggle();
    expect(rail, findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Minimap keeps the same scale after 56 passages and follows text reflow',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: MinimapFixture())));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Close library'));
    await t.pumpAndSettle();
    final rows = find.descendant(
        of: find.byKey(const ValueKey('floating-contents')),
        matching: find.byWidgetPredicate(
            (w) => w is Semantics && w.properties.selected != null));
    double height(int index) => t.getSize(rows.at(index)).height - 12;
    final initial = height(0);
    expect(height(1), closeTo(initial * 2, .1));
    // Reflow with larger type while the minimap is still visible.
    t.platformDispatcher.textScaleFactorTestValue = 1.25;
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    await t.pumpAndSettle();
    expect(height(0), greaterThan(initial));
    expect(height(1), closeTo(height(0) * 2, .1));
    t.view.physicalSize = const Size(1000, 900);
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('floating-contents')), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Minimap selection follows speech across section boundaries',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    Prefs.ttsLanguages = ['pali'];
    mockPlayback(t);
    await t.pumpWidget(
        MaterialApp(home: Workspace(corpus: MinimapFixture(firstLength: 2))));
    await t.pumpAndSettle();
    Future<void> tap(String tooltip) async {
      await t.tap(find.byTooltip(tooltip));
      await t.pumpAndSettle();
    }

    await tap('Close library');
    await tap('Listen');
    final selected = find.descendant(
        of: find.byKey(const ValueKey('floating-contents')),
        matching: find.byWidgetPredicate((w) =>
            w is Semantics &&
            w.properties.selected == true &&
            w.properties.label?.contains('Second section') == true));
    expect(selected, findsNothing);
    await tap('Next sentence');
    await tap('Next sentence');
    expect(selected, findsOneWidget);
    await t.tap(find.text('Stop'));
    await t.pumpAndSettle();
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Playback mode survives reopening and unsupported documents',
      (t) async {
    Prefs.ttsLanguages = ['pali'];
    mockPlayback(t);
    Future<void> tap(Finder f) async {
      await t.tap(f);
      await t.pumpAndSettle();
    }

    Future<void> openMenu(Corpus corpus) async {
      await t.pumpWidget(const SizedBox.shrink());
      await t.pumpWidget(MaterialApp(home: Workspace(corpus: corpus)));
      await t.pumpAndSettle();
      await tap(find.byTooltip('Listen'));
      await tap(find.byTooltip('Voice and playback'));
    }

    await openMenu(SectionFixture());
    await tap(find.text('Playback mode'));
    await tap(find.text('Repeat this section'));
    await tap(find.text('Done'));
    await openMenu(FlatMinimapFixture());
    expect(find.text('Repeat section'), findsNothing);
    await openMenu(SectionFixture());
    expect(find.text('Repeat section'), findsOneWidget);
    await tap(find.text('Playback mode'));
    await tap(find.text('Stop').last);
    await tap(find.text('Done'));
    await openMenu(SectionFixture());
    expect(find.text('Repeat section'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('George repeats the first section without requesting the second',
      (t) async {
    mockPlayback(t);
    Prefs.ttsLanguages = ['pali'];
    await Prefs.instance.setString('reader.playbackMode', 'section');
    final corpus = MinimapFixture(firstLength: 2);
    final (rows, _, _) = await narrationRows(
        corpus, const Place('M-i', 312), 'en', false, () => true);
    final plan = AudioPlan(rows);
    expect(plan.index[4], 1);
    final text = plan.groups.first.text;
    final header =
        utf8.encode(jsonEncode(List.generate(text.length, (i) => i * .01)));
    final requests = <String>[];
    final output = LoopQueue();
    final engine = ElevenReader(output, MockClient((r) async {
      requests.add(r.url.pathSegments.last);
      return http.Response.bytes([
        ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
        ...header,
        ...Uint8List(480 * text.length)
      ], 200);
    }));
    await t.pumpWidget(MaterialApp(
        home: Workspace(
            audioUrl: 'https://audio.test',
            corpus: corpus,
            voiceFactory: (_) => null,
            elevenFactory: () => engine)));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    expect(output.played, hasLength(3));
    expect(output.played.last, same(output.played.first));
    expect(output.queued[1], isNull);
    expect(requests, ['0']);
    await t.pumpWidget(const SizedBox.shrink());
    output.wrapped.complete();
  });

  testWidgets('Repeat this section wraps before the next heading', (t) async {
    Prefs.ttsLanguages = ['pali'];
    final (spoken, completions) = mockPlayback(t);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: SectionFixture())));
    await t.pumpAndSettle();
    Future<void> tap(Finder f) async {
      await t.tap(f);
      await t.pumpAndSettle();
    }

    await tap(find.byTooltip('Listen'));
    await tap(find.byTooltip('Voice and playback'));
    await tap(find.text('Playback mode'));
    await tap(find.text('Repeat this section'));
    await tap(find.text('Done'));
    await tap(find.byTooltip('Play'));
    final first = spoken.last;
    for (var i = 0; i < 2; i++) {
      completions.last.complete(1);
      await t.pumpAndSettle();
    }
    expect(spoken[spoken.length - 2], isNot(first));
    expect(spoken.last, first);
    await tap(find.byTooltip('Next sentence'));
    await tap(find.byTooltip('Next sentence'));
    final last = spoken.last;
    expect(last, isNot(first));
    completions.last.complete(1);
    await t.pumpAndSettle();
    expect(spoken.last, last);
    await tap(find.text('Stop'));
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('SBS sends the Three Refuges to separate voices', (t) async {
    final corpus = Corpus(null);
    await t.runAsync(() => corpus.loadChanting());
    final session = Session(Prefs.instance);
    session.tabs[0] =
        Document(Location(const Place('annya_sbs_chants', 3026), 'SBS Chants'));
    await session.flush();
    session.dispose();
    Prefs.ttsLanguages = ['pali', 'en'];
    await Prefs.instance.setString('reader.voice.en', 'qwen');
    final voices = {
      for (final pack in VoicePack.values) pack: TestVoice()..installed = true
    };
    const channel = MethodChannel('flutter_tts');
    final messenger = t.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async => 1);
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await t.pumpWidget(MaterialApp(
        home: Workspace(corpus: corpus, voiceFactory: (pack) => voices[pack])));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    final pali = voices[VoicePack.pali]!.attempts;
    final english = voices[VoicePack.qwen]!.attempts;
    expect(
        pali,
        containsAllInOrder([
          'Buddhaṃ saraṇaṃ gacchāmi',
          'Dhammaṃ saraṇaṃ gacchāmi',
          'Saṅghaṃ saraṇaṃ gacchāmi'
        ]));
    expect(
        english,
        containsAllInOrder([
          'To the Buddha I go for refuge.',
          'To the Dhamma I go for refuge.',
          'To the Saṅgha I go for refuge.'
        ]));
    expect(pali.join(' '), isNot(contains('refuge')));
    expect(english.length, pali.length);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Dhammayut morning chant shows tone marks and translation',
      (t) async {
    final corpus = Corpus(null);
    await t.runAsync(() => corpus.loadChanting());
    final session = Session(Prefs.instance);
    session.tabs[0] = Document(Location(
        (await corpus.fromPage('annya_chant_dhammayut', 4))!,
        'A Chanting Guide'));
    await session.flush();
    session.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: corpus)));
    await t.pumpAndSettle();
    final spans = t
        .widgetList<SelectableText>(find.byType(SelectableText))
        .map((w) => w.textSpan)
        .whereType<TextSpan>();
    final first = spans.firstWhere((s) => s.toPlainText().startsWith('Arahaṁ'));
    expect(
        first.children!.whereType<TextSpan>().any((s) =>
            s.text == 'haṁ' && s.style?.decoration == TextDecoration.underline),
        isTrue);
    expect(find.textContaining('The Blessed One is Worthy', findRichText: true),
        findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Open a bilingual chanting guide from the new tab', (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 1000);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await Prefs.instance.clear();
    final corpus = Corpus(null);
    await t.runAsync(() => corpus.loadChanting());
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: corpus)));
    await t.pumpAndSettle();
    await t.tap(find.text('Chanting').last);
    await t.pumpAndSettle();
    expect(find.text('SBS Chants'), findsWidgets);
    expect(find.text('A Chanting Guide (Dhammayut Order)'), findsWidgets);
    await t.tap(find.text('Daily Chanting').last);
    await t.pumpAndSettle();
    expect(find.textContaining('Namo tassa', findRichText: true), findsWidgets);
    expect(find.textContaining('the Fortunate One', findRichText: true),
        findsWidgets);
    expect(find.textContaining('Translation unavailable'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'New tab views remember the last choice and open collection entries',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 920);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await Prefs.instance.clear();
    final boundary = GlobalKey();
    Future<void> launch() async {
      await t.pumpWidget(RepaintBoundary(
          key: boundary,
          child: MaterialApp(
              debugShowCheckedModeBanner: false,
              home: Workspace(corpus: LibraryFixture()))));
      await t.pumpAndSettle();
    }

    Future<void> tap(Finder f) async {
      await t.tap(f);
      await t.pumpAndSettle();
    }

    await launch();
    await capture(t, boundary, 'canon-paper');
    await tap(find.text('Reading room'));
    final original = t.getRect(find.text('Na hi verena verāni,'));
    final translation = t.getRect(find.text('For enmities are never appeased'));
    expect(original.right, t.getRect(find.text('Another passage')).right);
    expect(translation.left, t.getRect(find.text('Read in context')).left);
    expect(original.center.dy, closeTo(translation.center.dy, 1));
    await tap(find.text('Another passage'));
    expect(find.text('Dhammapada  ·  183'), findsOneWidget);
    expect(find.text('Suggested readings'), findsOneWidget);
    await tap(find.byTooltip('New tab').last);
    expect(find.text('Read in context'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
    final session = Session(Prefs.instance)..mode = TprMode.night;
    await session.flush();
    session.dispose();
    await launch();
    expect(find.text('Read in context'), findsOneWidget);
    await capture(t, boundary, 'room-night');
    final citation = find.textContaining('Dhammapada  ·  ');
    final initial = t.widget<Text>(citation).data;
    await tap(find.text('Another passage'));
    final second = t.widget<Text>(citation).data;
    expect(second, isNot(initial));
    expect(t.getCenter(find.text('Another passage')).dx,
        lessThan(t.getCenter(find.text('Read in context')).dx));
    t.view.physicalSize = const Size(390, 844);
    await t.pumpAndSettle();
    await capture(t, boundary, 'room-phone');
    expect(t.getCenter(find.text('Another passage')).dx,
        lessThan(t.getCenter(find.text('Read in context')).dx));
    t.view.physicalSize = const Size(1440, 920);
    await t.pumpAndSettle();
    await tap(find.text('Another passage'));
    expect(t.widget<Text>(citation).data, isNot(isIn([initial, second])));
    await tap(find.text('Tipiṭaka'));
    await tap(find.byTooltip('New tab').last);
    expect(find.text('The Three Baskets'), findsOneWidget);
    await capture(t, boundary, 'canon-night');
    await tap(find.text('Middle-Length Discourses'));
    await tap(find.text('MN 10'));
    expect(find.byType(SelectableText), findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Choose for me keeps the selected basket across draws and tabs',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: BasketFixture())));
    await t.pumpAndSettle();
    Future<void> tap(Finder f) async {
      await t.tap(f);
      await t.pumpAndSettle();
    }

    await tap(find.byTooltip('New tab'));
    await tap(find.text('Choose for me'));
    t.view.physicalSize = const Size(320, 812);
    await t.pumpAndSettle();
    expect(find.text('Tipiṭaka only'), findsNothing);
    for (final basket in ['Vinaya', 'Abhidhamma']) {
      await tap(find.byTooltip('Choose for me settings'));
      await tap(find.text(basket).last);
      expect(find.text('$basket preview'), findsOneWidget);
      await tap(find.text('Another text'));
      expect(find.text('$basket preview'), findsOneWidget);
      expect(find.text('Tipiṭaka only'), findsNothing);
    }
    t.view.physicalSize = const Size(1340, 900);
    await t.pumpAndSettle();
    await tap(find.byTooltip('New tab').last);
    await tap(find.text('Choose for me'));
    expect(find.text('Abhidhamma preview'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Choose for me defaults to Suttanta and can include the whole library',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary,
        child: MaterialApp(home: Workspace(corpus: DrawFixture()))));
    await t.pumpAndSettle();
    Future<void> tap(Finder f) async {
      await t.tap(f);
      await t.pumpAndSettle();
    }

    await tap(find.byTooltip('New tab'));
    await capture(t, boundary, 'new-tab');
    t.view.physicalSize = const Size(390, 844);
    await t.pumpAndSettle();
    await capture(t, boundary, 'new-tab-mobile');
    expect(find.byType(TextField), findsNothing);
    expect(find.text('Tipiṭaka'), findsOneWidget);
    await tap(find.text('Choose for me'));
    expect(find.text('Open text').hitTestable(), findsOneWidget);
    t.view.physicalSize = const Size(1340, 900);
    await t.pumpAndSettle();
    await capture(t, boundary, 'new-tab-preview');
    final extra = find.text('Saddanīti preview');
    final menu = find.byTooltip('Choose for me settings');
    expect(find.text('Tipiṭaka only'), findsNothing);
    expect(extra, findsNothing);
    await tap(find.text('Another text'));
    expect(extra, findsNothing);
    await tap(menu);
    expect(find.text('Suttanta').hitTestable(), findsOneWidget);
    await tap(find.text('All three').last);
    expect(extra, findsNothing);
    await tap(menu);
    await tap(find.text('Tipiṭaka only'));
    expect(extra, findsOneWidget);
    await tap(menu);
    expect(find.text('All three'), findsNothing);
    await tap(find.text('Tipiṭaka only'));
    expect(Prefs.instance.getString('reader.newTab.basket'), 'all');
    expect(extra, findsNothing);
    await tap(menu);
    await tap(find.text('Tipiṭaka only'));
    expect(extra, findsOneWidget);
    expect(find.text('New tab'), findsOneWidget);
    await tap(find.text('Open text'));
    expect(find.text('Another text'), findsNothing);
    expect(find.textContaining('Saddanīti preview', findRichText: true),
        findsWidgets);
    await tap(find.byTooltip('Back'));
    expect(extra, findsOneWidget);
    await tap(find.text('Back'));
    await tap(find.text('Reading room'));
    await capture(t, boundary, 'reading-room');
    await tap(find.text('Another passage'));
    expect(find.textContaining('183'), findsWidgets);
    await tap(find.text('Meditation'));
    await tap(find.text('Foundations of mindfulness'));
    expect(find.byType(SelectableText), findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Crowded desktop tabs keep references and the new tab button visible', (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1280, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final session = Session(Prefs.instance);
    for (var i = 1; i <= 12; i++) {
      session.tabs.add(Document(Location(const Place('M-i', 312), 'SN 1.$i  Example discourse')));
    }
    await session.flush();
    session.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: Fixture())));
    await t.pumpAndSettle();
    expect(find.text('SN 1.1').hitTestable(), findsOneWidget);
    expect(find.text('SN 1.12').hitTestable(), findsOneWidget);
    expect(find.byTooltip('New tab').hitTestable(), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Tab commands work with address and tab search focused',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: Fixture())));
    await t.pumpAndSettle();
    Future<void> press(LogicalKeyboardKey key,
        {bool shift = false, bool ctrl = false, bool alt = false}) async {
      final modifier = ctrl || !Platform.isMacOS
          ? LogicalKeyboardKey.controlLeft
          : LogicalKeyboardKey.metaLeft;
      await t.sendKeyDownEvent(modifier);
      if (shift) await t.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
      if (alt) await t.sendKeyDownEvent(LogicalKeyboardKey.altLeft);
      await t.sendKeyEvent(key);
      if (alt) await t.sendKeyUpEvent(LogicalKeyboardKey.altLeft);
      if (shift) await t.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
      await t.sendKeyUpEvent(modifier);
      await t.pumpAndSettle();
    }

    expect(
        find.byTooltip(Platform.isMacOS ? 'Library (⌘B)' : 'Library (Ctrl+B)'),
        findsOneWidget);
    await press(LogicalKeyboardKey.keyB);
    expect(find.byTooltip('Filter library'), findsNothing);
    await press(LogicalKeyboardKey.keyB);
    expect(find.byTooltip('Filter library'), findsOneWidget);
    await press(LogicalKeyboardKey.keyL);
    await press(LogicalKeyboardKey.keyT);
    expect(find.text('New tab'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    expect(find.text('Choose for me'), findsOneWidget);
    await press(LogicalKeyboardKey.keyL);
    expect(t.widget<TextField>(find.byType(TextField).last).focusNode!.hasFocus,
        isTrue);
    await press(LogicalKeyboardKey.keyT);
    expect(find.text('New tab'), findsNWidgets(2));
    await press(LogicalKeyboardKey.keyW);
    expect(find.text('New tab'), findsOneWidget);
    await press(LogicalKeyboardKey.keyT, shift: true);
    expect(find.text('New tab'), findsNWidgets(2));
    await press(LogicalKeyboardKey.digit1);
    expect(find.byType(SelectableText), findsWidgets);
    await press(LogicalKeyboardKey.digit9);
    expect(find.byType(SelectableText), findsNothing);
    await press(LogicalKeyboardKey.tab, ctrl: true);
    expect(find.byType(SelectableText), findsWidgets);
    await press(LogicalKeyboardKey.tab, ctrl: true, shift: true);
    expect(find.byType(SelectableText), findsNothing);
    await press(LogicalKeyboardKey.keyA, shift: true);
    expect(find.text('OPEN TABS'), findsOneWidget);
    await press(LogicalKeyboardKey.digit1);
    expect(find.text('OPEN TABS'), findsNothing);
    expect(find.byType(SelectableText), findsWidgets);
    if (Platform.isMacOS) {
      await press(LogicalKeyboardKey.arrowRight, alt: true);
      expect(find.byType(SelectableText), findsNothing);
      await press(LogicalKeyboardKey.arrowLeft, alt: true);
      expect(find.byType(SelectableText), findsWidgets);
    }
    await press(LogicalKeyboardKey.pageDown, ctrl: true, shift: true);
    await press(LogicalKeyboardKey.digit2);
    expect(find.byType(SelectableText), findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  });

  for (final width in [1440.0, 320.0]) {
    testWidgets('Grouped library citations stay intact at $width', (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize = Size(width, 900);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final f = Fixture();
      Branch('3. Manussacutipettivisayasuttaṃ',
          ref: 'SN 56.104',
          level: 4,
          place: const Place('M-i', 2819),
          parent: f.chapter);
      Branch('4-5-6. Manussacutidevanirayādisuttaṃ',
          ref: 'SN 56.105–107',
          level: 4,
          place: const Place('M-i', 2821),
          parent: f.chapter);
      Branch('(11) 1. Āsāduppajahavaggo',
          ref: 'AN 2.118–129',
          level: 4,
          place: const Place('M-i', 2823),
          parent: f.chapter);
      await t.pumpWidget(MaterialApp(home: Workspace(corpus: f)));
      await t.pumpAndSettle();
      if (width < 600) {
        await t.tap(find.byTooltip('Library'));
        await t.pumpAndSettle();
      }
      final citation = find.text('SN 56.105–107');
      expect(t.widget<Text>(citation).softWrap, isFalse);
      expect(t.getSize(citation).height, lessThan(24));
      final title = find.text('Manussacutidevanirayādisuttaṃ');
      expect(title, findsOneWidget);
      expect(t.widget<Text>(title).maxLines, 1);
      expect(t.widget<Text>(title).style?.fontFamily,
          width > 600 ? 'TPR Serif' : 'Inter');
      expect(t.getCenter(title).dy, closeTo(t.getCenter(citation).dy, 1));
      expect(t.widget<Text>(find.text('Satipaṭṭhānasutta').first).maxLines, 1);
      expect(find.text('Āsāduppajahavaggo'), findsOneWidget);
      if (width > 600) {
        expect(t.getTopLeft(title).dx,
            t.getTopLeft(find.text('Manussacutipettivisayasuttaṃ')).dx);
      }
      expect(t.takeException(), isNull);
    });
  }

  testWidgets('Library language follows settings across the tree and address',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await Prefs.instance.remove('reader.library.translated');
    final installed = DatabaseHelper.installedLanguages;
    DatabaseHelper.installedLanguages = ['en', 'zh'];
    addTearDown(() => DatabaseHelper.installedLanguages = installed);
    Future<void> tap(Finder target) async {
      await t.tap(target);
      await t.pumpAndSettle();
    }

    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    final menu = find.byTooltip('Library settings');
    expect(find.text('Middle-Length Discourses'), findsWidgets);
    expect(find.text('Foundations of Mindfulness'), findsOneWidget);
    expect(find.text('MN 10  Foundations of Mindfulness'), findsOneWidget);
    expect(find.widgetWithText(ListTile, 'Commentary'), findsOneWidget);
    expect(Session(Prefs.instance).translatedTree, isTrue);
    await t.pumpWidget(const SizedBox.shrink());
    final prefs = Session(Prefs.instance)..mainTranslation = 'zh';
    prefs.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    expect(find.text('MN 10  念处经'), findsOneWidget);
    expect(find.text('中部'), findsWidgets);
    await tap(menu);
    await tap(find.text('Titles in Chinese'));
    expect(find.text('MN 10  Satipaṭṭhānasutta'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    expect(find.text('MN 10  Satipaṭṭhānasutta'), findsOneWidget);
  });

  testWidgets('Simplify tree keeps discourse links and restores the full path',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    Future<void> load() async {
      await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
      await t.pumpAndSettle();
    }

    Future<void> toggle() async {
      await t.tap(find.byTooltip('Library settings'));
      await t.pumpAndSettle();
      await t.tap(find.text('Simplify tree'));
      await t.pumpAndSettle();
    }

    final chapter = find.bySemanticsLabel('Collapse 1. Mūlapariyāyavaggo');
    final nikaya = find.bySemanticsLabel('Collapse Majjhima Nikāya');
    final link = find.widgetWithText(ListTile, 'Aṭṭhakathā');
    await load();
    expect(chapter, findsNothing);
    expect(nikaya, findsOneWidget);
    expect(link, findsOneWidget);
    final companion =
        find.descendant(of: link, matching: find.text('Aṭṭhakathā'));
    final title = find.text('Satipaṭṭhānasutta').last;
    expect(t.getTopLeft(companion).dx, closeTo(t.getTopLeft(title).dx, 0.5));
    expect(t.getCenter(companion).dy - t.getCenter(title).dy, closeTo(39, 1));
    expect(t.widget<ListTile>(link).leading, isNull);
    await t.tap(link);
    await t.pumpAndSettle();
    expect(t.widget<ListTile>(link).selected, isTrue);
    final source = find.descendant(
        of: find.byKey(const ValueKey('Canonical address')),
        matching: find.text('MN 10  Satipaṭṭhānasutta'));
    await t.tap(source);
    await t.pumpAndSettle();
    expect(find.widgetWithText(MenuItemButton, 'MN 10  Satipaṭṭhānasutta'),
        findsOneWidget);
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    await toggle();
    expect(chapter, findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
    await load();
    expect(chapter, findsOneWidget);
    expect(t.widget<ListTile>(link).selected, isTrue);
    await toggle();
    expect(chapter, findsNothing);
    expect(t.widget<ListTile>(link).selected, isTrue);
  });

  for (final width in [390.0, 1440.0]) {
    testWidgets('Title opens a standalone outline on $width', (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize = Size(width, 900);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final fixture = LibraryFixture();
      Branch('3. Cittānupassanā',
          level: 5, place: const Place('M-i', 315), parent: fixture.discourse);
      await t.pumpWidget(MaterialApp(home: Workspace(corpus: fixture)));
      await t.pumpAndSettle();
      if (width > 1100) {
        await t.tap(find.byTooltip('Close library'));
        await t.pumpAndSettle();
      }
      await t.tap(find.text('Vedanānupassanā').last);
      await t.pumpAndSettle();
      expect(find.text('Cittānupassanā').hitTestable(), findsOneWidget);
      expect(find.text('Collection'), findsNothing);
      expect(find.byType(Dialog), findsNothing);
      await t.pumpWidget(const SizedBox.shrink());
    });
  }

  Future<void> findShortcut(WidgetTester t) async {
    final modifier = Platform.isMacOS
        ? LogicalKeyboardKey.metaLeft
        : LogicalKeyboardKey.controlLeft;
    await t.sendKeyDownEvent(modifier);
    await t.sendKeyEvent(LogicalKeyboardKey.keyF);
    await t.sendKeyUpEvent(modifier);
    await t.pumpAndSettle();
  }

  test('Bookmarks preserve legacy collections and nested ordering', () async {
    const at = Place('M-i', 312);
    final legacy = Mark(at, 'Saved passage', 'Test', collection: 'Studies').toJson()
      ..remove('parent');
    await Prefs.instance.setString(Session.savedKey, jsonEncode([legacy]));
    final session = Session(Prefs.instance);
    final folder = session.folders.single;
    expect(session.childrenOf(folder.id).single.title, 'Saved passage');
    final child = session.addFolder('Nested', folder.id);
    session.moveEntry(folder, child.id);
    expect(folder.parent, '');
    final mark = Mark(at, 'Whole', '', document: true);
    session.saved.add(mark);
    session.moveEntry(mark, '', before: folder);
    session.dispose();
    final next = Session(Prefs.instance);
    expect(next.childrenOf('').map((m) => m.title), ['Whole', 'Studies']);
    expect((next.childrenOf('').first as Mark).document, isTrue);
    expect(next.childrenOf(folder.id).map((m) => m.title), ['Saved passage', 'Nested']);
    next.dispose();
  });

  testWidgets('Bookmarks bar stays compact when empty', (t) async {
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    final bar = find.byKey(const ValueKey('Bookmarks bar'));
    expect(t.getSize(bar).height, 48);
    expect(find.descendant(of: bar, matching: find.byType(IconButton)), findsOneWidget);
    expect(find.text('Bookmarks'), findsNothing);
    await t.tap(bar, buttons: kSecondaryMouseButton);
    await t.pumpAndSettle();
    expect(find.text('New folder'), findsOneWidget);
    await t.tapAt(const Offset(2, 2));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Manage bookmarks'));
    await t.pumpAndSettle();
    expect(find.text('Bookmarks'), findsOneWidget);
    expect(t.getSize(find.byKey(const ValueKey('Personal panel'))).height, 296);
    expect(find.text('Search bookmarks and notes'), findsNothing);
    final setting = find.widgetWithText(SwitchListTile, 'Show bookmarks bar');
    expect(t.widget<SwitchListTile>(setting).value, isTrue);
    await t.tap(setting);
    await t.pumpAndSettle();
    expect(t.widget<SwitchListTile>(setting).value, isFalse);
    expect(bar, findsNothing);
    expect(Prefs.instance.getBool('reader.bookmarks.bar'), isFalse);
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('More').last);
    await t.pumpAndSettle();
    expect(find.text('Show bookmarks bar'), findsNothing);
    await t.tap(find.text('Bookmarks'));
    await t.pumpAndSettle();
    expect(t.widget<SwitchListTile>(setting).value, isFalse);
    await t.tap(setting);
    await t.pumpAndSettle();
    expect(bar, findsOneWidget);
    expect(Prefs.instance.getBool('reader.bookmarks.bar'), isTrue);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Highlight removal offers Undo and times out after five seconds',
      (t) async {
    final session = Session(Prefs.instance);
    session.saved.add(Mark(const Place('M-i', 313), 'MN 10', 'Kathañca',
        kind: 'Note', note: 'Remember this'));
    session.markChanged();
    session.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: ListeningFixture())));
    await t.pumpAndSettle();

    Future<void> remove() async {
      await t.tap(find.text('Note'));
      await t.pumpAndSettle();
      await t.tap(find.text('Remove highlight'));
      await t.pumpAndSettle();
      expect(find.text('Highlight removed'), findsOneWidget);
      expect(find.text('Note'), findsNothing);
    }

    await remove();
    await t.pump(const Duration(seconds: 3));
    await t.tap(find.text('Undo'));
    await t.pumpAndSettle();
    expect(find.byTooltip('Remember this'), findsOneWidget);
    await remove();
    await t.pump(const Duration(seconds: 4));
    expect(find.text('Undo'), findsOneWidget);
    await t.pump(const Duration(seconds: 1));
    await t.pumpAndSettle();
    expect(find.text('Highlight removed'), findsNothing);
    expect(find.text('Undo'), findsNothing);
    expect(find.text('Note'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Bookmarks bar shows compact references without repeating titles', (t) async {
    final session = Session(Prefs.instance);
    session.saved.addAll([
      Mark(const Place('annya_chant_daily', 1), 'Daily Chanting', ''),
      Mark(session.current.place, 'MN 10  Satipaṭṭhānasutta', '')..order = 1,
      Mark(session.current.place, 'My passage', 'Text')..order = 2,
    ]);
    session.markChanged();
    session.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    final bar = find.byKey(const ValueKey('Bookmarks bar'));
    expect(t.getSize(bar).height, 48);
    expect(find.descendant(of: bar, matching: find.text('DC')), findsOneWidget);
    expect(find.descendant(of: bar, matching: find.text('MN 10')), findsNWidgets(2));
    expect(find.descendant(of: bar, matching: find.text('Satipaṭṭhānasutta')), findsOneWidget);
    expect(find.descendant(of: bar, matching: find.text('My passage')), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Bookmarks bar toggles, reorders and edits entries', (t) async {
    final s = Session(Prefs.instance);
    for (final name in ['First saved', 'Second saved']) {
      final mark = Mark(s.current.place, name, 'Text');
      s.saved.add(mark);
      s.moveEntry(mark, '');
    }
    s.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    final bar = find.byKey(const ValueKey('Bookmarks bar'));
    expect(bar, findsOneWidget);
    for (final visible in [false,true]) {
      await t.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
      await t.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
      await t.sendKeyEvent(LogicalKeyboardKey.keyB);
      await t.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
      await t.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
      await t.pumpAndSettle();
      expect(bar,visible?findsOneWidget:findsNothing);
      expect(Prefs.instance.getBool('reader.bookmarks.bar'),visible);
    }
    final first=find.text('First saved'), second=find.text('Second saved');
    await t.drag(second,t.getCenter(first)-t.getCenter(second));
    await t.pumpAndSettle();
    expect(t.getCenter(second).dx,lessThan(t.getCenter(first).dx));
    await t.tap(first,buttons:kSecondaryMouseButton);
    await t.pumpAndSettle();
    await t.tap(find.text('Rename'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextFormField),'Edited');
    await t.tap(find.text('Save'));
    await t.pumpAndSettle();
    expect(find.text('Edited'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Browser history groups visits and removes individual rows on mobile',(t)async{
    t.view.devicePixelRatio=1;
    t.view.physicalSize=const Size(390,820);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final s=Session(Prefs.instance);
    s.history.add(Location(const Place('M-i',310),'A past visit')..visited=DateTime.now());
    await s.flush();
    s.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('Bookmarks bar')),findsNothing);
    await t.tap(find.byTooltip('More').last);
    await t.pumpAndSettle();
    await t.tap(find.text('History'));
    await t.pumpAndSettle();
    expect(find.text('Today'), findsOneWidget);
    await t.tap(find.byTooltip('Remove from history'));
    await t.pumpAndSettle();
    expect(find.text('A past visit'),findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Bookmarks on mobile save a passage in a new folder', (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(390, 820);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    Future<void> tap(Finder target) async {
      await t.tap(target.last);
      await t.pumpAndSettle();
    }
    await tap(find.byTooltip('More'));
    await tap(find.text('Bookmarks'));
    expect(find.text('Show bookmarks bar'), findsNothing);
    await tap(find.byTooltip('New folder'));
    await t.enterText(find.byType(TextFormField), 'Chants');
    await tap(find.text('Save'));
    await tap(find.text('Chants'));
    await tap(find.byTooltip('Add bookmark'));
    await tap(find.text('Passage'));
    await t.enterText(find.byType(TextFormField), 'Resume here');
    await tap(find.text('Save'));
    final restored = Session(Prefs.instance);
    final mark = restored.childrenOf(restored.folders.single.id).single as Mark;
    expect(mark.document, isFalse);
    expect(mark.excerpt, isNotEmpty);
    expect(mark.title, 'Resume here');
    restored.dispose();
    await t.longPress(find.text('Resume here'));
    await t.pumpAndSettle();
    expect(find.text('Move to folder'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Document find accepts Ctrl+F on a narrow desktop', (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(520, 800);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LibraryFixture())));
    await t.pumpAndSettle();
    await t.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
    await t.sendKeyEvent(LogicalKeyboardKey.keyF);
    await t.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
    await t.pumpAndSettle();
    final field = find.byKey(const ValueKey('document-find'));
    expect(t.widget<TextField>(field).focusNode!.hasFocus, isTrue);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Document find highlights each occurrence, wraps and closes',
      (t) async {
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LibraryFixture())));
    await t.pumpAndSettle();
    await findShortcut(t);
    final field = find.byKey(const ValueKey('document-find'));
    expect(find.byKey(const ValueKey('document-find-panel')), findsNothing);
    expect(t.getCenter(field).dx, greaterThan(400));
    expect(t.widget<TextField>(field).focusNode!.hasFocus, isTrue);
    await t.enterText(field, 'a');
    await t.pumpAndSettle();
    expect(find.text('1 of 6'), findsOneWidget);
    await t.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await t.sendKeyEvent(LogicalKeyboardKey.enter);
    await t.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    await t.pumpAndSettle();
    expect(find.text('6 of 6'), findsOneWidget);
    await t.sendKeyEvent(LogicalKeyboardKey.enter);
    await t.pumpAndSettle();
    expect(find.text('1 of 6'), findsOneWidget);
    await findShortcut(t);
    expect(field, findsOneWidget);
    expect(
        t
            .widget<TextField>(field)
            .controller!
            .selection
            .textInside('a'),
        'a');
    await t.enterText(field, 'kathanca');
    await t.pumpAndSettle();
    expect(find.text('1 of 1'), findsOneWidget);
    await t.enterText(field, '');
    await t.pumpAndSettle();
    expect(find.text('1 of 1'), findsNothing);
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    expect(field, findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Document find searches beyond the continuous window and opens the passage',
      (t) async {
    await Prefs.instance.setBool(Session.flowKey, true);
    await t.pumpWidget(MaterialApp(
        home: Workspace(corpus: LongDiscourseFixture(length: 310))));
    await t.pumpAndSettle();
    await findShortcut(t);
    final field = find.byKey(const ValueKey('document-find'));
    await t.enterText(field, 'Passage 309');
    await t.pumpAndSettle();
    expect(find.text('1 of 1'), findsOneWidget);
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    expect(field, findsNothing);
    expect(
        find.textContaining('Passage 309', findRichText: true), findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Document find excludes adjacent discourses in continuous reading',
      (t) async {
    await Prefs.instance.setBool(Session.flowKey, true);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: FlowFixture())));
    await t.pumpAndSettle();
    await findShortcut(t);
    final field = find.byKey(const ValueKey('document-find'));
    await t.enterText(field, 'ITI 23');
    await t.pumpAndSettle();
    expect(find.text('0 of 0'), findsOneWidget);
    await t.enterText(field, 'ITI 22');
    await t.pumpAndSettle();
    expect(find.text('1 of 2'), findsOneWidget);

    await t.pumpAndSettle();
    await t.sendKeyEvent(LogicalKeyboardKey.enter);
    await t.pumpAndSettle();
    expect(find.text('2 of 2'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Document find searches English and Pāḷi in a real chanting guide',
      (t) async {
    final corpus = Corpus(null);
    await t.runAsync(() => corpus.loadChanting());
    final session = Session(Prefs.instance);
    session.tabs[0] = Document(
        Location(const Place('annya_chant_daily', 1), 'Daily Chanting'));
    await session.flush();
    session.dispose();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: corpus)));
    await t.pumpAndSettle();
    await findShortcut(t);
    final field = find.byKey(const ValueKey('document-find'));
    for (final query in ['Reverence to him', 'namo tassa', 'arahato']) {
      await t.enterText(field, query);
      await t.pumpAndSettle();
      expect(
          find.textContaining(RegExp(r'^1 of [0-9]+$')), findsOneWidget);
    }
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Chant hierarchy opens the current chapter and searches folded chapters',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1512, 950);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final corpus = Corpus(null);
    await t.runAsync(() => corpus.loadChanting());
    const book = 'annya_chant_dhammayut';
    final heading = (await corpus.tree(book))
        .firstWhere((b) => b.label.startsWith('Dhamma-cakkappavattana Sutta'));
    final session = Session(Prefs.instance)..mode = TprMode.night;
    session.tabs[0] = Document(Location(heading.place!, heading.label));
    await session.flush();
    session.dispose();
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary, child: MaterialApp(home: Workspace(corpus: corpus))));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Close library'));
    await t.pumpAndSettle();
    await t.tap(find.text(heading.label, findRichText: true).last);
    await t.pumpAndSettle();
    final panel = find.byKey(const ValueKey('document-find-panel'));
    Finder text(String label) =>
        find.descendant(of: panel, matching: find.text(label));
    expect(text('Discourses'), findsOneWidget);
    expect(text('Dhamma-cakkappavattana Sutta'), findsOneWidget);
    expect(text('The Discourse on Setting the Wheel of Dhamma in Motion'),
        findsOneWidget);
    final mouse = await t.createGesture(kind: ui.PointerDeviceKind.mouse);
    await mouse.addPointer();
    await mouse.moveTo(t.getCenter(text('Dhamma-cakkappavattana Sutta')));
    await t.pumpAndSettle();
    InkWell row(String title) => t.widget<InkWell>(
        find.ancestor(of: text(title), matching: find.byType(InkWell)).first);
    expect(row('39'), same(row('Dhamma-cakkappavattana Sutta')));
    expect(row('40'), same(row('Anatta-lakkhaṇa Sutta')));
    expect(row('39').hoverColor, Colors.transparent);
    expect(row('Anatta-lakkhaṇa Sutta').hoverColor, isNot(Colors.transparent));
    await capture(t, boundary, 'toc-guide');
    await mouse.removePointer();
    await t.tap(find.byTooltip('Collapse Discourses'));
    await t.pumpAndSettle();
    expect(text('Dhamma-cakkappavattana Sutta'), findsNothing);
    await t.enterText(
        find.byKey(const ValueKey('document-find')), 'cakkappavattana');
    await t.pumpAndSettle();
    expect(text('Section'), findsWidgets);
    await t.tap(find.byTooltip('Clear search'));
    await t.pumpAndSettle();
    await t.tap(text('Expand all'));
    await t.pumpAndSettle();
    expect(text('Collapse all'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Contents separates headings and jumps within the document',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final fixture = LibraryFixture();
    Branch('Cittānupassanā',
        level: 5, place: const Place('M-i', 315), parent: fixture.discourse);
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary, child: MaterialApp(home: Workspace(corpus: fixture))));
    await t.pumpAndSettle();
    expect(find.text('Cittānupassanā'), findsNothing);
    final sibling = t.getTopLeft(find.text('Sammādiṭṭhisutta'));
    await t.tap(find.text('Vedanānupassanā').last);
    await t.pumpAndSettle();
    expect(t.getCenter(find.byKey(const ValueKey('document-find-panel'))),
        const Offset(720, 450));
    expect(find.byType(Dialog), findsNothing);
    expect(find.byKey(const ValueKey('document-find')), findsOneWidget);
    expect(find.text('Contents'), findsNothing);
    expect(find.text('01'), findsOneWidget);
    expect(find.text('Sammādiṭṭhisutta'), findsOneWidget);
    expect(find.text('Cittānupassanā'), findsOneWidget);
    if (const bool.fromEnvironment('TPR_CAPTURE')) {
      await t.runAsync(() async {
        final image = await (boundary.currentContext!.findRenderObject()
                as RenderRepaintBoundary)
            .toImage();
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        await File('${Directory.systemTemp.path}/tpr-outline.png')
            .writeAsBytes(data!.buffer.asUint8List());
        image.dispose();
      });
    }
    await t.tap(find.text('Cittānupassanā'));
    await t.pumpAndSettle();
    expect(find.byTooltip('Back'), findsWidgets);
    expect(find.text('Cittānupassanā'), findsNothing);
    expect(t.getTopLeft(find.text('Sammādiṭṭhisutta')), sibling);
  });

  testWidgets('Show commentaries persists without changing the open work',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    Future<void> load() async {
      await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
      await t.pumpAndSettle();
    }

    Future<void> toggle() async {
      await t.tap(find.byTooltip('Library settings'));
      await t.pumpAndSettle();
      await t.tap(find.text('Show commentaries'));
      await t.pumpAndSettle();
    }

    await load();
    final link = find.widgetWithText(ListTile, 'Aṭṭhakathā');
    await t.tap(link);
    await t.pumpAndSettle();
    await toggle();
    expect(link, findsNothing);
    expect(find.text('Aṭṭhakathā · Commentary title'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
    await load();
    expect(link, findsNothing);
    await toggle();
    expect(t.widget<ListTile>(link).selected, isTrue);
  });

  testWidgets(
      'Nested commentary stays under its source across history and restart',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    Future<void> load() async {
      await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
      await t.pumpAndSettle();
    }

    await load();
    final link = find.widgetWithText(ListTile, 'Aṭṭhakathā');
    await t.tap(link);
    await t.pumpAndSettle();
    void verify() {
      expect(t.widget<ListTile>(link).selected, isTrue);
      expect(find.text('Aṭṭhakathā · Commentary title'), findsOneWidget);
      expect(find.text('Commentary volume'), findsNothing);
      expect(find.text('Satipaṭṭhānasutta'), findsWidgets);
    }

    verify();
    await t.tap(find.byTooltip('Library settings'));
    await t.pumpAndSettle();
    await t.tap(find.text('Reveal in library'));
    await t.pumpAndSettle();
    verify();
    await t.tap(find.byTooltip('Back'));
    await t.pumpAndSettle();
    expect(t.widget<ListTile>(link).selected, isFalse);
    await t.tap(find.byTooltip('Forward'));
    await t.pumpAndSettle();
    verify();
    await t.pumpWidget(const SizedBox.shrink());
    await load();
    verify();
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Opening adjacent headings settles on the requested document',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 850);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final corpus = AdjacentHeadings();
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: corpus)));
    for (int i = 0; i < 18; i++) {
      await t.pump(const Duration(milliseconds: 16));
    }
    expect(corpus.visits, [312]);
    expect(find.text('MN 10'), findsWidgets);
    ScrollPosition position() =>
        Scrollable.of(t.element(find.byType(SelectableText).first)).position;
    final top = position().pixels;
    position().jumpTo(top + 28);
    await t.pumpAndSettle(const Duration(milliseconds: 16),
        EnginePhase.sendSemanticsUpdate, const Duration(seconds: 1));
    expect(find.text('MN 11'), findsWidgets);
    position().jumpTo(top);
    await t.pumpAndSettle(const Duration(milliseconds: 16),
        EnginePhase.sendSemanticsUpdate, const Duration(seconds: 1));
    expect(corpus.visits, [312, 313, 312]);
    expect(find.text('MN 10'), findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Listening replaces the mobile address until stopped', (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(390, 844);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    const channel = MethodChannel('flutter_tts');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    final utterances = <Completer<int>>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'speak') {
        final response = Completer<int>();
        utterances.add(response);
        return response.future;
      }
      if (call.method == 'stop' &&
          utterances.isNotEmpty &&
          !utterances.last.isCompleted) {
        utterances.last.complete(0);
      }
      return 1;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: Fixture())));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Listen'));
    await t.pumpAndSettle();
    expect(utterances, hasLength(1));
    expect(find.byTooltip('Listen'), findsNothing);
    await t.tap(find.byTooltip('Pause'));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Play'));
    await t.pumpAndSettle();
    expect(utterances, hasLength(2));
    await t.tap(find.byTooltip('Stop'));
    await t.pumpAndSettle();
    expect(find.byTooltip('Listen'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Tab actions anchor under the tab and edit groups separately',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: Fixture())));
    await t.pumpAndSettle();
    final tab = find.text('Satipaṭṭhānasutta').first;
    await t.tap(tab);
    await t.pumpAndSettle();
    final menu = find.byKey(const ValueKey('Tab actions'));
    expect(t.getSize(menu).width, 310);
    expect(t.getTopLeft(menu).dy, closeTo(46, 2));
    expect(find.text('MN 10   /   TAB ACTIONS'), findsOneWidget);
    expect(find.byType(TextFormField), findsNothing);
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    expect(menu, findsNothing);
    await t.tap(tab);
    await t.pumpAndSettle();
    await t.tap(find.text('Name this group'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextFormField), 'Study');
    await t.tap(find.text('Done'));
    await t.pumpAndSettle();
    expect(menu, findsNothing);
    expect(find.text('Study'), findsOneWidget);
    await t.tap(tab);
    await t.pumpAndSettle();
    await t.tap(find.text('Read side by side'));
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('Reader menu Reading layout')),
        findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'phone tab sheet toggles quick and full and restores a closed tab',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(390, 844);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: Fixture())));
    await t.pumpAndSettle();
    await t.tap(find.text('1'));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Full overview'));
    await t.pumpAndSettle();
    expect(find.text('Tab options'), findsOneWidget);
    await t.tap(find.byTooltip('Close tab').first);
    await t.pumpAndSettle();
    await t.tap(find.text('Tab closed · Undo'));
    await t.pumpAndSettle();
    expect(find.text('Tab options'), findsWidgets);
    await t.tap(find.byTooltip('Quick list'));
    await t.pumpAndSettle();
    expect(find.text('Tab options'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Simplified address goes directly from Nikāya to documents',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final corpus = LibraryFixture(earlier: 24);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: corpus)));
    await t.pumpAndSettle();
    final address = find.byKey(const ValueKey('Canonical address'));
    Finder crumb(String label) =>
        find.descendant(of: address, matching: find.text(label));
    expect(crumb('Mūlapaṇṇāsa'), findsNothing);
    expect(crumb('Mūlapariyāyavaggo'), findsNothing);
    await t.tap(crumb('Majjhima Nikāya'));
    await t.pumpAndSettle();
    await t.tap(find.widgetWithText(MenuItemButton, 'Majjhima Nikāya'));
    await t.pumpAndSettle();
    expect(find.widgetWithText(MenuItemButton, 'Mūlapaṇṇāsa'), findsNothing);
    expect(find.widgetWithText(MenuItemButton, 'Title 0'), findsOneWidget);
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Library settings'));
    await t.pumpAndSettle();
    await t.tap(find.text('Simplify tree'));
    await t.pumpAndSettle();
    expect(crumb('Mūlapaṇṇāsa'), findsOneWidget);
    expect(crumb('Mūlapariyāyavaggo'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Address levels stay anchored while descending to a discourse',
      (t) async {
    await Prefs.instance.setBool('reader.library.simplify', false);
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 810);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final boundary = GlobalKey();
    final corpus = Fixture();
    final collection = corpus.chapter.parent!.parent!;
    for (final label in [
      '2. Sīhanādavaggo',
      '3. Opammavaggo',
      '4. Mahāyamakavaggo',
      '5. Cūḷayamakavaggo'
    ]) {
      Branch(label, level: 2, parent: corpus.volume);
    }
    collection.parent!.group('Dīgha Nikāya');
    collection.parent!.group('Saṃyutta Nikāya');
    await t.pumpWidget(RepaintBoundary(
        key: boundary, child: MaterialApp(home: Workspace(corpus: corpus))));
    await t.pumpAndSettle();
    final trigger = find.text('Majjhima Nikāya').first;
    final x = t.getTopLeft(trigger).dx;
    await t.tap(trigger);
    await t.pumpAndSettle();
    expect(find.byType(Dialog), findsNothing);
    expect(find.text('Nikāya'), findsOneWidget);
    expect(t.getTopLeft(find.text('Nikāya')).dx, closeTo(x, 22));
    expect(find.byType(MenuItemButton), findsNWidgets(3));
    await t.tap(find.widgetWithText(MenuItemButton, 'Majjhima Nikāya'));
    await t.pumpAndSettle();
    await t.tap(find.widgetWithText(MenuItemButton, 'Mūlapaṇṇāsa'));
    await t.pumpAndSettle();
    expect(find.byType(MenuItemButton), findsNWidgets(5));
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    expect(find.byType(MenuItemButton), findsNothing);
    await t.tap(find.text('Mūlapariyāyavaggo').first);
    await t.pumpAndSettle();
    expect(find.byType(MenuItemButton), findsNWidgets(5));
    expect(t.getSize(find.byType(MenuItemButton).first).width, 367);
    if (const bool.fromEnvironment('TPR_CAPTURE')) {
      await t.runAsync(() async {
        final image = await (boundary.currentContext!.findRenderObject()
                as RenderRepaintBoundary)
            .toImage();
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        await File('${Directory.systemTemp.path}/tpr-menu.png')
            .writeAsBytes(data!.buffer.asUint8List());
        image.dispose();
      });
    }
    await t.tap(find.widgetWithText(MenuItemButton, 'Mūlapariyāyavaggo'));
    await t.pumpAndSettle();
    expect(find.byType(MenuItemButton), findsOneWidget);
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    expect(find.byType(MenuItemButton), findsNothing);
    expect(find.byType(SelectableText), findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'Address opens quick search over the reader and dismisses without a history jump',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 810);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final session = Session(Prefs.instance);
    session.history.add(
        Location(const Place('annya_chant_daily', 1), 'Daily Chanting'));
    await session.flush();
    session.dispose();
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary, child: MaterialApp(home: Workspace(corpus: Fixture()))));
    await t.pumpAndSettle();
    expect(t.getRect(find.byKey(const ValueKey('Reader toolbar'))),
        const Rect.fromLTWH(0, 46, 1440, 62));
    final field = t.getRect(find.byKey(const ValueKey('Canonical address')));
    expect(field, const Rect.fromLTWH(180, 57, 924, 40));
    expect(find.text(Platform.isMacOS ? '⌘ L' : 'Ctrl L'), findsOneWidget);
    final address = find.text('MN 10  Satipaṭṭhānasutta').last;
    await t.tap(address);
    await t.pumpAndSettle();
    expect(t.getRect(find.byType(TextField).last), field);
    expect(find.text('Recently opened'), findsOneWidget);
    expect(find.text('annya_chant_daily'), findsNothing);
    expect(find.text('DC'), findsOneWidget);
    expect(t.getTopRight(find.text('DC')).dx + 16,
        lessThanOrEqualTo(t.getTopLeft(find.text('Daily Chanting')).dx));
    expect(find.byType(Discovery), findsNothing);
    if (const bool.fromEnvironment('TPR_CAPTURE')) {
      await t.runAsync(() async {
        final image = await (boundary.currentContext!.findRenderObject()
                as RenderRepaintBoundary)
            .toImage();
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        await File('${Directory.systemTemp.path}/tpr-quick.png')
            .writeAsBytes(data!.buffer.asUint8List());
        image.dispose();
      });
    }
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    expect(find.text('Recently opened'), findsNothing);
    expect(find.byType(SelectableText), findsWidgets);
    final modifier = Platform.isMacOS
        ? LogicalKeyboardKey.metaLeft
        : LogicalKeyboardKey.controlLeft;
    await t.sendKeyDownEvent(modifier);
    await t.sendKeyEvent(LogicalKeyboardKey.keyL);
    await t.sendKeyUpEvent(modifier);
    await t.pumpAndSettle();
    expect(find.text('Recently opened'), findsOneWidget);
    expect(t.widget<TextField>(find.byType(TextField).last).focusNode!.hasFocus,
        isTrue);
    await t.enterText(find.byType(TextField).last, 'mn10');
    await t.pump(const Duration(milliseconds: 300));
    await t.pumpAndSettle();
    await t.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await t.sendKeyEvent(LogicalKeyboardKey.enter);
    await t.pumpAndSettle();
    expect(find.text('Advanced search'), findsNothing);
    expect(find.byType(SelectableText), findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Desktop tab search filters, switches and reopens documents',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 840);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final session = Session(Prefs.instance);
    final active = session.tab..group = 'Study';
    session.tabs.insertAll(0, [
      Document(Location(const Place('Dhp', 183), 'Dhp 183  Buddhavagga'))
        ..group = 'Verses',
      Document(Location(const Place('D-ii', 22), 'DN 22  Mahāsatipaṭṭhāna'))
        ..group = 'Study',
    ]);
    session.select(active);
    session.closed.add(Document(
        Location(const Place('M-iii', 119), 'MN 119  Kāyagatāsatisutta'))
      ..closedAt = DateTime.now());
    await session.flush();
    session.dispose();
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary,
        child: MaterialApp(home: Workspace(corpus: TabFixture()))));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Search tabs'));
    await t.pumpAndSettle();
    expect(find.text('OPEN TABS'), findsOneWidget);
    expect(find.text('RECENTLY CLOSED'), findsOneWidget);
    expect(t.getTopLeft(find.text('OPEN TABS')).dx, closeTo(34, 2));
    if (const bool.fromEnvironment('TPR_CAPTURE')) {
      await t.runAsync(() async {
        final image = await (boundary.currentContext!.findRenderObject()
                as RenderRepaintBoundary)
            .toImage();
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        await File('${Directory.systemTemp.path}/tpr-tab-search.png')
            .writeAsBytes(data!.buffer.asUint8List());
        image.dispose();
      });
    }
    await t.enterText(find.byType(TextField).last, 'dn22');
    await t.pumpAndSettle();
    expect(find.text('RECENTLY CLOSED'), findsNothing);
    await t.sendKeyEvent(LogicalKeyboardKey.enter);
    await t.pumpAndSettle();
    expect(find.text('OPEN TABS'), findsNothing);
    expect(t.widget<Text>(find.text('DN 22').first).style!.color,
        const Color(0xff8a4319));
    await t.tap(find.byTooltip('Search tabs'));
    await t.pumpAndSettle();
    await t.tap(find.text('Kāyagatāsatisutta'));
    await t.pumpAndSettle();
    expect(find.text('MN 119'), findsNWidgets(3));
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'Lacquer group headings collapse their tabs and keep the current tab visible',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 840);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final session = Session(Prefs.instance);
    final active = session.tab..group = 'Study';
    session.tabs.insertAll(0, [
      Document(Location(const Place('Dhp', 183), 'Dhp 183  Buddhavagga'))
        ..group = 'Verses',
      Document(Location(const Place('D-ii', 22), 'DN 22  Mahāsatipaṭṭhāna'))
        ..group = 'Study',
    ]);
    session.select(active);
    await session.flush();
    session.dispose();
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary, child: MaterialApp(home: Workspace(corpus: Fixture()))));
    await t.pumpAndSettle();
    expect(find.text('Dhp 183'), findsOneWidget);
    expect(find.text('DN 22'), findsOneWidget);
    expect(find.text('MN 10'), findsNWidgets(2));
    expect(
        t.widget<Text>(find.text('Study')).style!.fontStyle, FontStyle.italic);
    expect(find.byTooltip('Search tabs'), findsOneWidget);
    if (const bool.fromEnvironment('TPR_CAPTURE')) {
      await t.runAsync(() async {
        final image = await (boundary.currentContext!.findRenderObject()
                as RenderRepaintBoundary)
            .toImage();
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        await File('${Directory.systemTemp.path}/tpr-tabs.png')
            .writeAsBytes(data!.buffer.asUint8List());
        image.dispose();
      });
    }
    await t.tap(find.text('Study'));
    await t.pumpAndSettle();
    expect(find.text('DN 22'), findsNothing);
    expect(find.text('MN 10'), findsNWidgets(2));
    await t.tap(find.text('Study'));
    await t.pumpAndSettle();
    expect(find.text('DN 22'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Escape never consumes the current tab history', (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LibraryFixture())));
    await t.pumpAndSettle();
    await t.tap(find.text('Cūḷasīhanādasutta'));
    await t.pumpAndSettle();
    expect(find.text('MN 11'), findsNWidgets(3));
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    expect(find.text('MN 11'), findsNWidgets(3));
    await t.tap(find.byTooltip('Back').first);
    await t.pumpAndSettle();
    expect(find.text('MN 10'), findsNWidgets(2));
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('A book filter includes the chapters hidden behind its volume',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t
        .pumpWidget(MaterialApp(home: Workspace(corpus: DhammapadaFixture())));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Filter library'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField), 'dhp');
    await t.pumpAndSettle(const Duration(milliseconds: 250));
    expect(find.text('Dhammapadapāḷi'), findsNothing);
    expect(find.text('Yamakavaggo'), findsOneWidget);
    expect(find.text('Cittavaggo'), findsOneWidget);
    await t.tap(find.bySemanticsLabel('Collapse Khuddaka Nikāya'));
    await t.pumpAndSettle();
    expect(find.text('Cittavaggo'), findsNothing);
    expect(find.text('dhp'), findsOneWidget);
    await t.tap(find.bySemanticsLabel('Expand Khuddaka Nikāya'));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Library settings'));
    await t.pumpAndSettle();
    await t.tap(find.text('Simplify tree'));
    await t.pumpAndSettle();
    expect(find.text('Dhammapadapāḷi'), findsOneWidget);
    expect(find.text('Yamakavaggo'), findsOneWidget);
    await t.tap(find.byTooltip('Clear filter'));
    await t.pumpAndSettle();
    expect(find.text('Cittavaggo'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Collapse all and Reveal reset a long and filtered tree',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(
        MaterialApp(home: Workspace(corpus: LibraryFixture(earlier: 100))));
    await t.pumpAndSettle();
    Future<void> menu(String item) async {
      await t.tap(find.byTooltip('Library settings'));
      await t.pumpAndSettle();
      await t.tap(find.text(item));
      await t.pumpAndSettle();
    }

    final current = find.text('Sammādiṭṭhisutta').hitTestable();
    expect(current, findsOneWidget);
    await menu('Collapse all');
    expect(current, findsNothing);
    expect(find.bySemanticsLabel('Expand Sutta Piṭaka'), findsOneWidget);
    await menu('Reveal in library');
    expect(current, findsOneWidget);
    await t.dragFrom(const Offset(164, 500), const Offset(0, 630));
    await t.pumpAndSettle();
    expect(current, findsNothing);
    await menu('Reveal in library');
    expect(current, findsOneWidget);
    await t.tap(find.byTooltip('Filter library'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).first, 'MN 10');
    await t.pumpAndSettle(const Duration(milliseconds: 250));
    await menu('Reveal in library');
    expect(find.byType(TextField), findsNothing);
    expect(current, findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Library right-click opens a text without replacing the first tab',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 1000);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await Prefs.instance.setBool('reader.library.simplify', false);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LibraryFixture())));
    await t.pumpAndSettle();
    Future<void> rightClick(String label) async {
      await t.tap(find.text(label),
          kind: ui.PointerDeviceKind.mouse, buttons: kSecondaryMouseButton);
      await t.pumpAndSettle();
    }

    final action = find.text('Open in new tab');
    await rightClick('Another collection');
    expect(action, findsNothing);
    await rightClick('MN 11');
    expect(action, findsOneWidget);
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    await t.pumpAndSettle();
    expect(action, findsNothing);
    await rightClick('Cūḷasīhanādasutta');
    await t.tap(action);
    await t.pumpAndSettle();
    await t.pump(const Duration(milliseconds: 400));
    final saved = Session(Prefs.instance);
    addTearDown(saved.dispose);
    expect(saved.tabs, hasLength(2));
    expect(saved.tabs.first.current.place.para, 312);
    expect(saved.selected, 1);
    expect(saved.current.place.para, 340);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Library right-click keeps the source of a nested commentary',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LinkedFixture())));
    await t.pumpAndSettle();
    final link = find.widgetWithText(ListTile, 'Aṭṭhakathā');
    await t.tap(link,
        kind: ui.PointerDeviceKind.mouse, buttons: kSecondaryMouseButton);
    await t.pumpAndSettle();
    expect(t.widget<ListTile>(link).selected, isFalse);
    await t.tap(find.text('Open in new tab'));
    await t.pumpAndSettle();
    expect(t.widget<ListTile>(link).selected, isTrue);
    await t.pump(const Duration(milliseconds: 400));
    final saved = Session(Prefs.instance);
    addTearDown(saved.dispose);
    expect(saved.tabs, hasLength(2));
    expect(saved.tabs.first.current.place.book, 'M-i');
    expect(saved.current.place.book, 'comm');
    expect(saved.current.librarySource?.book, 'M-i');
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Library hover spans the chevron, citation and title', (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final fixture = LinkedFixture();
    final boundary = GlobalKey();
    await t.pumpWidget(RepaintBoundary(
        key: boundary, child: MaterialApp(home: Workspace(corpus: fixture))));
    await t.pumpAndSettle();
    final title = find.text('Satipaṭṭhānasutta').last;
    final chevron = find.bySemanticsLabel('Collapse MN 10  Satipaṭṭhānasutta');
    final left = t.getCenter(chevron);
    final right = t.getCenter(title);
    final mouse = await t.createGesture(kind: ui.PointerDeviceKind.mouse);
    await mouse.addPointer(location: Offset.zero);
    addTearDown(mouse.removePointer);
    Future<int> background() async {
      final image = await (boundary.currentContext!.findRenderObject()
              as RenderRepaintBoundary)
          .toImage();
      final data = await image.toByteData(format: ui.ImageByteFormat.rawRgba);
      int sample(Offset point) => data!.getUint32(
          4 * ((point.dy - 14).round() * image.width + point.dx.round()));
      final color = sample(left);
      expect(sample(right), color);
      image.dispose();
      return color;
    }

    final idle = await t.runAsync(background);
    for (final point in [left, right]) {
      await mouse.moveTo(point);
      await t.pumpAndSettle();
      expect(await t.runAsync(background), isNot(idle));
    }
    await t.tap(chevron);
    await t.pumpAndSettle();
    expect(find.widgetWithText(ListTile, 'Aṭṭhakathā'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Closing all collections aligns the roots under the tabs',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 900);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final fixture = LibraryFixture();
    for (final label in [
      'Vinaya Piṭaka',
      'Abhidhamma Piṭaka',
      'Aṭṭhakathā',
      'Ṭīkā',
      'Añña'
    ]) {
      fixture.root.group(label);
    }
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: fixture)));
    await t.pumpAndSettle();
    final chevron = find.bySemanticsLabel('Collapse Sutta Piṭaka');
    final button = t.widget<IconButton>(
        find.ancestor(of: chevron, matching: find.byType(IconButton)));
    expect(button.tooltip, isNull);
    expect(button.style!.overlayColor!.resolve({WidgetState.hovered}),
        Colors.transparent);
    await t.tap(chevron);
    await t.pumpAndSettle();
    final top = t.getTopLeft(find.bySemanticsLabel('Expand Sutta Piṭaka')).dy;
    expect(top - t.getBottomLeft(find.text('Library')).dy,
        inInclusiveRange(0, 45));
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('A long library reveals the open document with its neighbors',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 850);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(
        MaterialApp(home: Workspace(corpus: LibraryFixture(earlier: 80))));
    await t.pumpAndSettle();
    expect(find.text('Sammādiṭṭhisutta').hitTestable(), findsOneWidget);
    expect(find.text('Cūḷasīhanādasutta').hitTestable(), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Resize library by dragging, remember width and reset',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 900);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    final edge = find.byKey(const ValueKey('Resize library'));
    double width() =>
        t.getTopLeft(find.byKey(const ValueKey('Reading area'))).dx;
    Future<void> show() async {
      await t
          .pumpWidget(MaterialApp(home: Workspace(corpus: LibraryFixture())));
      await t.pumpAndSettle();
    }

    Future<void> drag(double amount) async {
      await t.drag(edge, Offset(amount, 0));
      await t.pumpAndSettle();
    }

    await show();
    expect(width(), 384);
    await drag(120);
    expect(width(), 504);
    await t.pumpWidget(const SizedBox.shrink());
    await show();
    expect(width(), 504);
    await drag(-400);
    expect(width(), 280);
    await drag(680);
    expect(width(), 860);
    t.view.physicalSize = const Size(1100, 900);
    await t.pumpAndSettle();
    expect(width(), 620);
    t.view.physicalSize = const Size(1340, 900);
    await t.pumpAndSettle();
    expect(width(), 860);
    await t.tap(edge);
    await t.pump(const Duration(milliseconds: 80));
    await t.tap(edge);
    await t.pumpAndSettle();
    expect(width(), 384);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Library keeps sibling rows when selecting and revealing a document',
      (t) async {
    await Prefs.instance.setBool('reader.library.simplify', false);
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1440, 1000);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: LibraryFixture())));
    await t.pumpAndSettle();
    void checkSiblings() {
      for (final title in [
        'Earlier discourse',
        'Sammādiṭṭhisutta',
        'Later discourse',
        'Another division',
        'Another collection'
      ]) {
        expect(find.text(title), findsOneWidget);
      }
    }

    checkSiblings();
    final before = t.getTopLeft(find.text('Sammādiṭṭhisutta'));
    await t.tap(find.text('Cūḷasīhanādasutta'));
    await t.pumpAndSettle();
    expect(find.text('MN 11'), findsNWidgets(3));
    checkSiblings();
    expect(t.getTopLeft(find.text('Sammādiṭṭhisutta')), before);
    await t.tap(find.bySemanticsLabel('Collapse 1. Mūlapariyāyavaggo'));
    await t.pumpAndSettle();
    expect(find.text('Earlier discourse'), findsNothing);
    expect(find.text('Another division'), findsOneWidget);
    await t.tap(find.byTooltip('Library settings'));
    await t.pumpAndSettle();
    await t.tap(find.text('Reveal in library'));
    await t.pumpAndSettle();
    checkSiblings();
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Filter, reveal and collapse the library without changing the reader',
      (t) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(1340, 850);
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: Workspace(corpus: Fixture())));
    await t.pumpAndSettle();
    expect(find.byTooltip('Filter library'), findsOneWidget);
    expect(
        find.text('Tap a word for its meaning. Hold to select.'), findsNothing);
    final heading = find.text('Vedanānupassanā').last;
    expect(t.getTopLeft(heading).dx,
        t.getTopLeft(find.byType(SelectableText).first).dx);
    expect(t.widget<Text>(heading).style!.fontSize, 33);
    await t.tap(find.byTooltip('Filter library'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).first, 'MN 10');
    await t.pump(const Duration(milliseconds: 300));
    await t.pumpAndSettle();
    expect(find.byType(Discovery), findsNothing);
    await t.tap(find.byTooltip('Library settings'));
    await t.pumpAndSettle();
    await t.tap(find.text('Reveal in library'));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Close library'));
    await t.pumpAndSettle();
    expect(find.text('Filter library'), findsNothing);
    await t.tap(
        find.byTooltip(Platform.isMacOS ? 'Library (⌘B)' : 'Library (Ctrl+B)'));
    await t.pumpAndSettle();
    expect(find.byTooltip('Filter library'), findsOneWidget);
    expect(find.byType(SelectableText), findsWidgets);
    await t.pumpWidget(const SizedBox.shrink());
  });
  for (final width in [320, 768, 1340]) {
    testWidgets('large type, split, dictionary and controls at $width',
        (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize = Size(width.toDouble(), 740);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final s = Session(Prefs.instance);
      final installed = DatabaseHelper.installedLanguages;
      DatabaseHelper.installedLanguages = ['en'];
      addTearDown(() => DatabaseHelper.installedLanguages = installed);
      s.current.layout = Layout.split;
      s.current.companionLanguage = 'en';
      await s.flush();
      s.dispose();
      await t.pumpWidget(MaterialApp(
          home: MediaQuery(
              data: MediaQueryData(
                  size: Size(width.toDouble(), 740),
                  textScaler: TextScaler.linear(2)),
              child: Workspace(corpus: Fixture()))));
      await t.pumpAndSettle();
      expect(find.byTooltip('Companion options'), findsOneWidget);
      await t.tap(find.text('Aa'));
      await t.pumpAndSettle();
      expect(find.text('Appearance'), findsOneWidget);
      expect(find.text('Reading layout'), width < 600 ? findsOneWidget : findsNothing);
      if (width >= 1100) expect(find.byTooltip('Reading layout'), findsOneWidget);
      await t.tap(find.text('Typeface'));
      await t.pumpAndSettle();
      await t.ensureVisible(find.text('Literata'));
      await t.tap(find.text('Literata'));
      await t.pumpAndSettle();
      expect(Prefs.romanFontName, 'Literata');
      await t.ensureVisible(find.byTooltip('Close').last);
      await t.tap(find.byTooltip('Close').last);
      await t.pumpAndSettle();
      await t.pumpWidget(const SizedBox.shrink());
    });
  }
  for (final width in [390, 1340]) {
    testWidgets('dictionary retry after an unavailable shard at $width', (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize = Size(width.toDouble(), 844);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final source = RetryDictionary();
      await t.pumpWidget(MaterialApp(home: Workspace(corpus: source)));
      await t.pumpAndSettle();
      final editable = t
          .state<EditableTextState>(find.byType(EditableText).first)
          .renderEditable;
      final offset = editable.text!.toPlainText().indexOf('Kathañca');
      final box = editable.getBoxesForSelection(TextSelection(
          baseOffset: offset, extentOffset: offset + 8)).first;
      await t.tapAt(editable.localToGlobal(box.toRect().center));
      await t.pumpAndSettle();
      expect(find.text('No entry found'), findsNothing);
      final error = find.textContaining('Dictionary unavailable');
      expect(error, findsOneWidget);
      await t.tap(width == 390 ? error : find.text('Retry'));
      await t.pumpAndSettle();
      expect(error, findsNothing);
      expect(source.attempts, ['Kathañca', 'Kathañca']);
      expect(find.text('and how?'), findsOneWidget);
    });
  }
  for (final width in [320, 390, 768, 1340]) {
    testWidgets('read, define and search at $width', (t) async {
      t.view.devicePixelRatio = 1;
      t.view.physicalSize = Size(width.toDouble(), 844);
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final boundary = GlobalKey();
      await t.pumpWidget(RepaintBoundary(
          key: boundary,
          child: MaterialApp(home: Workspace(corpus: Fixture()))));
      await t.pumpAndSettle();
      expect(find.byType(SelectableText), findsWidgets);
      if (const bool.fromEnvironment('TPR_CAPTURE')) {
        await t.runAsync(() async {
          final image = await (boundary.currentContext!.findRenderObject()
                  as RenderRepaintBoundary)
              .toImage();
          final data = await image.toByteData(format: ui.ImageByteFormat.png);
          await File('${Directory.systemTemp.path}/tpr-$width.png')
              .writeAsBytes(data!.buffer.asUint8List());
          image.dispose();
        });
      }
      if (width == 1340) {
        final mouse = await t.createGesture(kind: ui.PointerDeviceKind.mouse);
        await mouse.addPointer(location: Offset.zero);
        final start = t.getTopLeft(find.byType(SelectableText).first);
        await mouse.moveTo(start + const Offset(26, 16));
        await t.pump();
        expect(find.text('and how?'), findsOneWidget);
        expect(find.text('Sandhi'), findsOneWidget);
        expect(t.getTopLeft(find.text('Sandhi')).dy, lessThan(start.dy));
        if (const bool.fromEnvironment('TPR_CAPTURE')) {
          await t.runAsync(() async {
            final image = await (boundary.currentContext!.findRenderObject()
                    as RenderRepaintBoundary)
                .toImage();
            final data = await image.toByteData(format: ui.ImageByteFormat.png);
            await File('${Directory.systemTemp.path}/tpr-hover.png')
                .writeAsBytes(data!.buffer.asUint8List());
            image.dispose();
          });
        }
        await mouse.moveTo(Offset.zero);
        await t.pump();
        expect(find.text('and how?'), findsNothing);
        await mouse.removePointer();
      }
      final editable = t
          .state<EditableTextState>(find.byType(EditableText).first)
          .renderEditable;
      final word = width == 1340 ? 'bhikkhu' : 'Kathañca';
      final offset = editable.text!.toPlainText().indexOf(word);
      final box = editable
          .getBoxesForSelection(TextSelection(
              baseOffset: offset, extentOffset: offset + word.length))
          .first;
      await t.tapAt(editable.localToGlobal(box.toRect().center));
      await t.pumpAndSettle();
      expect(find.text(width == 1340 ? 'monk' : 'and how?'), findsOneWidget);
      if (width == 1340) {
        final surface = find.byKey(const ValueKey('Dictionary margin'));
        final address = find.byTooltip('Reading layout');
        expect(t.getTopLeft(surface).dy - t.getBottomLeft(address).dy,
            closeTo(9 + 48, 2)); // Address inset plus the bookmarks bar.
        expect(t.getSize(surface).width, 334);
        expect(t.getBottomRight(surface).dx, 1340);
        expect(find.text('DICTIONARY'), findsOneWidget);
        final mouse = await t.createGesture(kind: ui.PointerDeviceKind.mouse);
        await mouse.addPointer(location: Offset.zero);
        await mouse.moveTo(t.getTopLeft(find.byType(SelectableText).first) +
            const Offset(26, 16));
        await t.pump();
        expect(find.text('Sandhi'), findsOneWidget);
        expect(find.text('and how?'), findsOneWidget);
        expect(find.text('monk'), findsOneWidget);
        await mouse.moveTo(Offset.zero);
        await t.pump();
        expect(find.text('monk'), findsOneWidget);
        expect(find.text('and how?'), findsNothing);
        await mouse.removePointer();
      }
      if (width == 1340 && const bool.fromEnvironment('TPR_CAPTURE')) {
        await t.runAsync(() async {
          final image = await (boundary.currentContext!.findRenderObject()
                  as RenderRepaintBoundary)
              .toImage();
          final data = await image.toByteData(format: ui.ImageByteFormat.png);
          await File('${Directory.systemTemp.path}/tpr-definition.png')
              .writeAsBytes(data!.buffer.asUint8List());
          image.dispose();
        });
      }
      await t
          .tap(width < 1100 ? find.text('and how?') : find.text('View entry'));
      await t.pumpAndSettle();
      await t.tap(find.text('Forms'));
      await t.pumpAndSettle();
      expect(find.text('masc nom sg'), findsOneWidget);
      await t.tap(find.byTooltip('Return to passage'));
      await t.pumpAndSettle();
      await t.tap(find.byTooltip('Close definition'));
      await t.pumpAndSettle();
      if (width < 600) {
        await t.tap(find.text('Satipaṭṭhānasutta').first);
      } else {
        await t.tap(find.byTooltip('New tab'));
        await t.pumpAndSettle();
        await t.tap(find.text('Search or enter address'));
      }
      await t.pumpAndSettle();
      await t.enterText(find.byType(TextField).last, 'MN 10');
      await t.pump(const Duration(milliseconds: 350));
      await t.pumpAndSettle();
      expect(find.text('MN10', findRichText: true), findsWidgets);
      await t.enterText(find.byType(TextField).last, 'vedana');
      await t.pump(const Duration(milliseconds: 350));
      await t.pumpAndSettle();
      expect(find.byType(Discovery), findsNothing);
      expect(find.textContaining('vedanā ca vedanā', findRichText: true),
          findsOneWidget);
      await t.tap(find.text('Advanced search'));
      await t.pumpAndSettle();
      expect(find.byType(Discovery), findsOneWidget);
      expect(t.widget<TextField>(find.byType(TextField).last).controller!.text,
          'vedana');
      await t.tap(find.text('Concordance'));
      await t.pumpAndSettle();
      expect(find.byTooltip('Preview passage'), findsNWidgets(3));
      expect(find.text('vedanā', findRichText: true), findsNWidgets(2));
      await t.pumpWidget(const SizedBox.shrink());
    });
  }
}
