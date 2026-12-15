import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'corpus.dart';
import 'tpr_design_tokens.dart';

enum Layout { single, interleaved, split }

/// Store the kind of companion, never a book ID or a reading position.
class ReadingLayout {
  final Layout mode;
  final String language, second, category;
  final double fraction;
  const ReadingLayout(this.mode,
      {this.language = '',
      this.second = '',
      this.category = '',
      this.fraction = .5});

  ReadingLayout.from(Map m)
      : this(Layout.values.byName(m['mode']),
            language: m['language'],
            second: m['second'],
            category: m['category'],
            fraction: m['fraction']);

  DbRow toJson() => {
        'mode': mode.name,
        'language': language,
        'second': second,
        'category': category,
        'fraction': fraction
      };

  void apply(Location loc, Corpus corpus, List<String> installed) {
    if (loc.searching || loc.standalone) return;
    final target = category.isEmpty
        ? ''
        : corpus
            .related(loc.place.book)
            .where((id) => corpus.records[id]?['category'] == category)
            .firstOrNull;
    final primary = installed.contains(language) ? language : '';
    final available = target != null &&
        (category.isNotEmpty || second.isNotEmpty) &&
        (second.isEmpty || installed.contains(second));
    final next = available ? mode : Layout.single;
    final companion = available ? second : '';
    final book = next == Layout.single ? '' : target!;
    if (loc.layout != next ||
        loc.related != book ||
        loc.companionLanguage != companion ||
        loc.language != primary) {
      loc.companion = null;
      loc.companionProgress = 0;
    }
    loc.layout = next;
    loc.language = primary;
    loc.related = book;
    loc.companionLanguage = companion;
    loc.fraction = fraction;
  }
}

class Location {
  Place place;
  String title;
  int resultCount = 0, hitOffset = -1;
  bool following = false;
  String query = '', searchLanguage = '';
  bool searching = false, titlesOnly = false, aligned = false, exact = false;
  String scope = '', match = '';
  Layout layout = Layout.single;
  String language = '', companionLanguage = '', related = '';
  Place? companion;
  // Opening the companion itself explicitly requests a standalone text.
  bool standalone = false;
  // The discourse whose nested link opened this commentary.
  Place? librarySource;
  double fraction = .5, progress = 0, companionProgress = 0;
  Location(this.place, this.title);
  Location.from(Map m)
      : place = Place.parse(m['at']),
        title = m['title'] {
    standalone = m['standalone'] ?? false;
    query = m['query'];
    hitOffset = m['hitOffset'] ?? -1;
    following = m['following'] ?? false;
    resultCount = m['resultCount'] ?? 0;
    searchLanguage = m['searchLanguage'] ?? '';
    searching = m['searching'];
    titlesOnly = m['titlesOnly'];
    aligned = m['aligned'];
    exact = m['exact'];
    scope = m['scope'];
    match = m['match'];
    layout = Layout.values.byName(m['layout']);
    language = m['language'];
    companionLanguage = m['second'];
    related = m['related'];
    fraction = m['fraction'];
    progress = m['progress'] ?? 0.0;
    companionProgress = m['companionProgress'] ?? 0.0;
    if (m['librarySource'] != null) {
      librarySource = Place.parse(m['librarySource']);
    }
    if (m['companion'] != null) companion = Place.parse(m['companion']);
  }
  DbRow toJson() => {
        if (standalone) 'standalone': true,
        'at': place.key,
        'title': title,
        'query': query,
        'resultCount': resultCount,
        'hitOffset': hitOffset,
        'following': following,
        'searchLanguage': searchLanguage,
        'searching': searching,
        'titlesOnly': titlesOnly,
        'aligned': aligned,
        'exact': exact,
        'scope': scope,
        'match': match,
        'layout': layout.name,
        'language': language,
        'second': companionLanguage,
        'related': related,
        'fraction': fraction,
        'progress': progress,
        'companionProgress': companionProgress,
        if (librarySource != null) 'librarySource': librarySource!.key,
        'companion': companion?.key
      };
  Location copy() => Location.from(toJson());
}

class Document {
  final List<Location> trail;
  int index = 0;
  String group = '';
  bool pinned = false;
  DateTime? closedAt;
  int? closedIndex;
  Document(Location start) : trail = [start];
  Document.newTab()
      : this(Location(const Place('M-i', 312), 'New tab')..searching = true);
  Location get current => trail[index];
  Document.from(Map m)
      : trail = [for (final l in m['trail']) Location.from(l)],
        index = m['index'],
        group = m['group'],
        closedIndex = m['closedIndex'],
        closedAt = DateTime.tryParse(m['closedAt'] ?? ''),
        pinned = m['pinned'] ?? false;
  DbRow toJson() => {
        'trail': trail,
        'index': index,
        'group': group,
        'pinned': pinned,
        if (closedIndex != null) 'closedIndex': closedIndex,
        if (closedAt != null) 'closedAt': closedAt!.toIso8601String()
      };
  void push(Location next) {
    trail.removeRange(index + 1, trail.length);
    trail.add(next);
    if (trail.length > 100) trail.removeAt(0);
    index = trail.length - 1;
  }
}

class Mark {
  final Place place;
  final String title, excerpt, kind, note, collection, language;
  final int start;
  Mark(this.place, this.title, this.excerpt,
      {this.kind = 'Bookmark',
      this.language = '',
      this.note = '',
      this.collection = '',
      this.start = 0});
  String citation({bool includeNote = false}) =>
      '$excerpt\n— $title · ${place.key}${language.isEmpty ? '' : ' · $language'}${includeNote && note.isNotEmpty ? '\n$note' : ''}';

  Mark.from(Map m)
      : this(Place.parse(m['at']), m['title'], m['excerpt'],
            kind: m['kind'],
            language: m['language'] ?? '',
            note: m['note'],
            collection: m['collection'],
            start: m['start']);
  DbRow toJson() => {
        'at': place.key,
        'title': title,
        'excerpt': excerpt,
        'kind': kind,
        'language': language,
        'note': note,
        'collection': collection,
        'start': start
      };
}

class Session extends ChangeNotifier {
  static const key = 'reader.session.v1', savedKey = 'reader.saved.v1';
  static const layoutKey = 'reader.layout.v1';
  final SharedPreferences prefs;
  String get mainTranslation =>
      prefs.getString('reader.mainTranslation') ?? 'en';
  set mainTranslation(String value) =>
      prefs.setString('reader.mainTranslation', value);
  bool get translatedTree => prefs.getBool('reader.library.translated') ?? true;
  set translatedTree(bool value) =>
      prefs.setBool('reader.library.translated', value);
  bool get followPlayback => prefs.getBool('reader.followPlayback') ?? true;
  set followPlayback(bool value) =>
      prefs.setBool('reader.followPlayback', value);

  static const minimapKey = 'reader.showMinimap';
  bool get showMinimap => prefs.getBool(minimapKey) ?? true;
  set showMinimap(bool value) => prefs.setBool(minimapKey, value);

  static const flowKey = 'reader.continuousFlow';
  bool get continuousFlow => prefs.getBool(flowKey) ?? false;
  set continuousFlow(bool enabled) => prefs.setBool(flowKey, enabled);

  ReadingLayout? get readingLayout {
    final raw = prefs.getString(layoutKey);
    return raw == null ? null : ReadingLayout.from(jsonDecode(raw));
  }

  bool needsStandalone(String? language) {
    if (language == null || language.isEmpty) return false;
    final layout = readingLayout;
    return layout?.second != language && layout?.language != language;
  }

  void setReadingLayout(ReadingLayout value) {
    current.standalone = false;
    prefs.setString(layoutKey, jsonEncode(value));
  }

  final tabs = <Document>[], closed = <Document>[];
  final history = <Location>[], saved = <Mark>[];
  final folded = <String>{};
  int selected = 0;
  double textSize = 24, lineSpacing = 1.48, speed = 1, marginOffset = -12;
  bool variants = false, hint = true, chant = false;
  // A null preference follows the device brightness.
  TprMode? mode;
  Document get tab => tabs[selected];
  Location get current => tab.current;
  bool get canBack => tab.index > 0;
  bool get canForward => tab.index < tab.trail.length - 1;
  Timer? _timer;
  final String? window;
  String get storageKey => window == null ? key : '$key.$window';
  Session(this.prefs, {this.window}) {
    final data = prefs.getString(storageKey);
    if (data != null) {
      final m = jsonDecode(data);
      tabs.addAll([for (final t in m['tabs']) Document.from(t)]);
      closed.addAll([for (final t in m['closed']) Document.from(t)]);
      history.addAll([for (final t in m['history']) Location.from(t)]);
      selected =
          tabs.isEmpty ? 0 : (m['selected'] as int).clamp(0, tabs.length - 1);
      if (m.containsKey('scale')) {
        // Legacy sessions saved multipliers even when the controls were
        // untouched. Migrate custom values and adopt the new defaults otherwise.
        final paired = tabs.isNotEmpty && current.layout == Layout.interleaved;
        final base = TprTokens.type[paired ? 'pair/pali' : 'reader/desktop']!;
        if (m['scale'] != 1) textSize = base.fontSize! * m['scale'];
        if (m['leading'] != null && m['leading'] != 1) {
          lineSpacing = base.height! * m['leading'];
        }
        if ((m['marginOffset'] ?? 0) != 0) marginOffset = m['marginOffset'];
      } else {
        textSize = m['textSize'] ?? textSize;
        lineSpacing = m['lineSpacing'] ?? lineSpacing;
        marginOffset = m['marginOffset'] ?? marginOffset;
      }
      speed = m['speed'];
      variants = m['variants'];
      hint = m['hint'];
      chant = m['chant'];
      if (m['mode'] != null) {
        mode = TprMode.values.byName(m['mode']);
      }
      folded.addAll(List<String>.from(m['folded']));
    }
    if (tabs.isEmpty) {
      tabs.add(Document.newTab());
    }
    refreshSaved();
  }

  void refreshSaved() {
    saved.clear();
    for (final mark in jsonDecode(prefs.getString(savedKey) ?? '[]')) {
      saved.add(Mark.from(mark));
    }
  }

  /// Copy legacy anchors once. Keep the original tables and preferences intact.
  Future<void> importLegacy(Corpus corpus, {required bool restoreTabs}) async {
    if (window != null) return;
    if (restoreTabs &&
        !prefs.containsKey(storageKey) &&
        prefs.containsKey('savedTabs')) {
      try {
        final old = jsonDecode(prefs.getString('savedTabs')!) as Map;
        final restored = <Document>[];
        for (final b in old['books'] as List) {
          final at = await corpus.fromPage(b['id'], b['page'] ?? 1);
          if (at == null || !corpus.books.containsKey(at.book)) continue;
          restored.add(Document(Location(at, b['name'] ?? at.book)));
        }
        if (restored.isNotEmpty) {
          tabs
            ..clear()
            ..addAll(restored);
          selected = (old['selected'] as int? ?? 0).clamp(0, tabs.length - 1);
          await flush();
        }
      } on FormatException {
        debugPrint('Could not restore earlier tabs.');
      } on TypeError {
        debugPrint('Unrecognized earlier tab format.');
      }
    }
    if (prefs.containsKey(savedKey)) return;
    final rows = await corpus.db.rawQuery('''
      SELECT b.*, f.name AS collection FROM bookmark b
      LEFT JOIN folder f ON f.id=b.folder_id ORDER BY b.id DESC''');
    for (final row in rows) {
      final place = await corpus.fromPage(
          row['book_id'] as String, row['page_number'] as int);
      if (place == null || !corpus.books.containsKey(place.book)) continue;
      saved.add(Mark(place, row['name'] as String? ?? place.book,
          row['selected_text'] as String? ?? '',
          note: row['note'] as String? ?? '',
          collection: row['collection'] as String? ?? ''));
    }
    await prefs.setString(savedKey, jsonEncode(saved));
  }

  Future<bool> flush() {
    _timer?.cancel();
    return prefs.setString(
        storageKey,
        jsonEncode({
          'tabs': tabs,
          'closed': closed,
          'history': history,
          'selected': selected,
          'textSize': textSize,
          'lineSpacing': lineSpacing,
          'marginOffset': marginOffset,
          'speed': speed,
          'variants': variants,
          'hint': hint,
          'chant': chant,
          'mode': mode?.name,
          'followSystem': mode == null,
          'folded': folded.toList()
        }));
  }

  void changed({bool notify = true}) {
    _timer?.cancel();
    _timer = Timer(const Duration(milliseconds: 300), () {
      flush();
    });
    if (notify) notifyListeners();
  }

  void markChanged() {
    prefs.setString(savedKey, jsonEncode(saved));
    notifyListeners();
  }

  void open(Location l, {bool newTab = false, bool background = false}) {
    if (newTab || background) {
      tabs.add(Document(l));
      if (!background) selected = tabs.length - 1;
    } else {
      tab.push(l);
    }
    if (!l.searching) {
      history.insert(0, l.copy());
      if (history.length > 500) history.removeLast();
    }
    changed();
  }

  void search({bool newTab = false}) {
    if (!newTab && current.searching) return;
    final target = current.copy()..searching = true;
    if (newTab) {
      target.title = 'New tab';
      target.query = '';
      target.match = '';
    }
    open(target, newTab: newTab);
  }

  void back() {
    if (canBack) {
      tab.index--;
      changed();
    }
  }

  void forward() {
    if (canForward) {
      tab.index++;
      changed();
    }
  }

  void select(Document t) {
    selected = tabs.indexOf(t);
    folded.remove(t.group);
    changed();
  }

  void close(Document t) {
    final active = tab;
    t.closedIndex = tabs.indexOf(t);
    t.closedAt = DateTime.now();
    closed.insert(0, t);
    if (closed.length > 20) closed.removeLast();
    tabs.remove(t);
    if (tabs.isEmpty) {
      tabs.add(Document.newTab());
    }
    select(t == active ? tabs[selected.clamp(0, tabs.length - 1)] : active);
  }

  void restore(Document t) {
    closed.remove(t);
    t.closedAt = null;
    final pins = tabs.where((d) => d.pinned).length;
    final index = (t.closedIndex ?? tabs.length)
        .clamp(t.pinned ? 0 : pins, t.pinned ? pins : tabs.length);
    t.closedIndex = null;
    tabs.insert(index, t);
    select(t);
  }

  void pin(Document t) {
    t.pinned = !t.pinned;
    t.group = '';
    move(t, tabs.where((e) => e != t && e.pinned).length);
  }

  void group(Document t, String group) {
    t.group = group.trim();
    if (t.group.isNotEmpty) t.pinned = false;
    final peer = tabs.lastIndexWhere((n) => n != t && n.group == t.group);
    if (peer >= 0) {
      move(t, peer + (tabs.indexOf(t) > peer ? 1 : 0));
    }
    select(t);
  }

  void drop(Document t, Document target) {
    if (t == target) return;
    t.group = target.group;
    t.pinned = target.pinned;
    move(t, tabs.indexOf(target));
  }

  void move(Document t, int index) {
    final active = tab;
    tabs.remove(t);
    final pins = tabs.where((e) => e.pinned).length;
    tabs.insert(
        index.clamp(t.pinned ? 0 : pins, t.pinned ? pins : tabs.length), t);
    select(active);
  }

  @override
  void dispose() {
    flush();
    super.dispose();
  }
}
