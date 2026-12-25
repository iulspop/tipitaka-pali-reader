import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../observability/operation.dart' show workspaceAction;
import 'corpus.dart';
import 'tpr_design_tokens.dart';

enum Layout { single, interleaved, split }

enum ReaderPage {
  about('About TPR');

  const ReaderPage(this.title);
  final String title;
}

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
  String? entryId;
  DateTime? visited;
  ReaderPage? page;
  Place place;
  String title;
  int resultCount = 0, hitOffset = -1;
  bool following = false;
  String query = '', searchLanguage = '';
  (int, int)? initialSelection;
  bool searching = false, titlesOnly = false, aligned = false, exact = false;
  String scope = '', match = '';
  String searchCollection = '';
  bool passagesOnly = false, paliOnly = false;
  Layout layout = Layout.single;
  String language = '', companionLanguage = '', related = '';
  Place? companion;
  // Opening the companion itself explicitly requests a standalone text.
  bool standalone = false;
  // The discourse whose nested link opened this commentary.
  Place? librarySource;
  // Consumed once on foreground load. Never saved to tab or history state.
  bool pendingLibraryOpen = false;
  double fraction = .5, progress = 0, companionProgress = 0;
  Location(this.place, this.title);
  Location.from(Map m)
      : place = Place.parse(m['at']),
        title = m['title'] {
    entryId = m['entryId'];
    visited = DateTime.tryParse(m['visited'] ?? '');
    if (m['page'] == 'about') page = ReaderPage.about;
    if (m['page'] == 'feedback') title = 'New tab';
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
    searchCollection = m['searchCollection'] ?? '';
    passagesOnly = m['passagesOnly'] ?? false;
    paliOnly = m['paliOnly'] ?? false;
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
        if (entryId != null) 'entryId': entryId,
        if (visited != null) 'visited': visited!.toUtc().toIso8601String(),
        if (page != null) 'page': page!.name,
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
        if (searchCollection.isNotEmpty) 'searchCollection': searchCollection,
        if (passagesOnly) 'passagesOnly': true,
        if (paliOnly) 'paliOnly': true,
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
  Location copy() => Location.from(toJson())..entryId = null;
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

sealed class SavedEntry {
  String parent = '';
  int order = 0;
  String get title;
  set title(String value);
  DbRow toJson();
}

class BookmarkFolder extends SavedEntry {
  final String id;
  @override
  String title;
  BookmarkFolder(this.id, this.title);
  @override
  DbRow toJson() => {'folderId': id, 'title': title, 'parent': parent};
}

// Keep the original and its translations together, even for partial selections.
String formatQuoteRows(Iterable<(String, String)> rows) {
  final result = StringBuffer();
  String? previous;
  for (final (place, text) in rows) {
    if (previous != null) result.write(previous == place ? '\n' : '\n\n');
    result.write(text);
    previous = place;
  }
  return result.toString();
}

class Mark extends SavedEntry {
  final bool document;
  final Place place;
  @override
  String title;
  final String excerpt, kind, note, collection, language;
  final int start;
  // Per-passage source offsets for one saved excerpt spanning lines or languages.
  final Map<String, List<int>> spans;
  (int, int)? rangeFor(Place row, String edition) {
    if (kind == 'Bookmark') return null;
    if (spans.isEmpty) {
      return row.key == place.key && edition == language
          ? (start, start + excerpt.length)
          : null;
    }
    final bounds = spans['${row.key}/$edition'];
    return bounds == null ? null : (bounds.first, bounds.last);
  }

  Mark(this.place, this.title, this.excerpt,
      {this.document = false, this.spans = const {},
      this.kind = 'Bookmark',
      this.language = '',
      this.note = '',
      this.collection = '',
      this.start = 0});
  String get quoteText {
    // Older saved selections used a single newline between all layers.
    if (spans.length < 2 || excerpt.contains('\n\n')) return excerpt;
    final lines = excerpt.split('\n');
    if (lines.length != spans.length) return excerpt;
    return formatQuoteRows(spans.keys.indexed.map(
        (entry) => (entry.$2.split('/').first, lines[entry.$1])));
  }

  String linkedQuote(Uri? link) =>
      link == null ? citation() : '${citation()}\n$link';

  Mark withNote(String value) => Mark(place, title, excerpt,
      kind: value.trim().isEmpty ? 'Highlight' : 'Note',
      language: language, start: start, spans: spans,
      collection: collection, note: value.trim())
    ..parent = parent
    ..order = order;

  bool matchesHighlight(Mark other) =>
      kind != 'Bookmark' && place.key == other.place.key &&
      language == other.language && start == other.start &&
      spans.length == other.spans.length &&
      (spans.isEmpty ? excerpt == other.excerpt : spans.entries.every((entry) {
        final bounds = other.spans[entry.key];
        return bounds != null && bounds.first == entry.value.first &&
            bounds.last == entry.value.last;
      }));

  String citation({bool includeNote = false}) {
    // Branch.title separates the reference and the work name with two spaces.
    final source = title.trim().replaceFirst(RegExp(r' {2,}'), ' · ');
    return [
      if (excerpt.trim().isNotEmpty) quoteText.trim(),
      if (source.isNotEmpty) source,
      if (includeNote && note.isNotEmpty) note,
    ].join('\n\n');
  }

  Mark.from(Map m)
      : this(Place.parse(m['at']), m['title'], m['excerpt'],
            document: m['document'] == true,
            spans: {
              for (final entry in ((m['spans'] as Map?) ?? const {}).entries)
                entry.key as String: List<int>.from(entry.value as List),
            },
            kind: m['kind'],
            language: m['language'] ?? '',
            note: m['note'],
            collection: m['collection'],
            start: m['start']);
  @override
  DbRow toJson() => {
        'at': place.key,
        'title': title,
        'excerpt': excerpt,
        'parent': parent,
        if (document) 'document': true,
        if (spans.isNotEmpty) 'spans': spans,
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
  String get secondaryTranslation => prefs.getString('reader.secondaryTranslation') ?? '';
  set secondaryTranslation(String value) => prefs.setString('reader.secondaryTranslation',value);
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

  // Preserve the alignment of readers who used the old Chanting switch.
  bool get centerText =>
      kIsWeb ? (prefs.getBool('reader.centerText') ?? chant) : chant;
  set centerText(bool value) => prefs.setBool('reader.centerText', value);

  // A browser trail belongs to one tab. Save explicit choices independently
  // so an older trail cannot undo them, even before the next session flush.
  static const variantsKey = 'reader.showTextualVariants';
  bool get variants => prefs.getBool(variantsKey) ?? false;
  set variants(bool value) => prefs.setBool(variantsKey, value);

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
  bool chant = false;
  // A null preference follows the device brightness.
  TprMode? mode;
  Document get tab => tabs[selected];
  Location get current => tab.current;
  bool get canBack => tab.index > 0;
  bool get canForward => tab.index < tab.trail.length - 1;
  Timer? _timer;
  final String? window;
  String get storageKey => window == null ? key : '$key.$window';
  final bool Function(String)? saveTrail;
  Session(this.prefs, {this.window, String? localTrail, this.saveTrail}) {
    final data = localTrail ?? prefs.getString(storageKey);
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
      if (!prefs.containsKey(variantsKey) && m['variants'] is bool) {
        variants = m['variants'] as bool;
      }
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
    folders.clear();
    var order = 0;
    for (final data in jsonDecode(prefs.getString(savedKey) ?? '[]')) {
      final SavedEntry item;
      if (data['folderId'] != null) {
        final folder = BookmarkFolder(data['folderId'], data['title']);
        folders.add(folder);
        item = folder;
      } else {
        final mark = Mark.from(data);
        saved.add(mark);
        item = mark;
      }
      item.parent = data['parent'] ?? '';
      item.order = order++;
      if (data['parent'] == null && item is Mark && item.collection.trim().isNotEmpty) {
        final name = item.collection.trim();
        final folder = folders.where((f) => f.title == name).firstOrNull ??
            addFolder(name, '');
        item.parent = folder.id;
      }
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
    final data = jsonEncode({
          'tabs': tabs,
          'closed': closed,
          'history': history,
          'selected': selected,
          'textSize': textSize,
          'lineSpacing': lineSpacing,
          'marginOffset': marginOffset,
          'speed': speed,
          'variants': variants, // Older releases still read this field.
          'hint': false, // Older readers require this field to restore a session.
          'chant': chant,
          'mode': mode?.name,
          'followSystem': mode == null,
          'folded': folded.toList()
        });
    if (saveTrail != null) return Future.value(saveTrail!(data));
    return prefs.setString(storageKey, data);
  }

  void changed({bool notify = true}) {
    _timer?.cancel();
    _timer = Timer(const Duration(milliseconds: 300), () {
      flush();
    });
    if (notify) notifyListeners();
  }

  final folders = <BookmarkFolder>[];
  bool get showBookmarks => prefs.getBool('reader.bookmarks.bar') ?? true;
  void toggleBookmarks() {
    prefs.setBool('reader.bookmarks.bar', !showBookmarks);
    notifyListeners();
  }

  List<SavedEntry> childrenOf(String parent) =>
      (<SavedEntry>[...folders, ...saved]..removeWhere((e) => e.parent != parent))
        ..sort((a, b) => a.order.compareTo(b.order));

  BookmarkFolder addFolder(String name, String parent) {
    final folder = BookmarkFolder('f${DateTime.now().microsecondsSinceEpoch}-${folders.length}', name)
      ..parent = parent
      ..order = (childrenOf(parent).lastOrNull?.order ?? -1) + 1;
    folders.add(folder);
    return folder;
  }

  BookmarkFolder? folderById(String id) => folders.where((f) => f.id == id).firstOrNull;

  bool canMove(SavedEntry item, String destination) {
    final seen = <String>{};
    while (destination.isNotEmpty) {
      final folder = folderById(destination);
      if (folder == null || folder == item || !seen.add(destination)) return false;
      destination = folder.parent;
    }
    return true;
  }

  void moveEntry(SavedEntry item, String destination, {SavedEntry? before}) {
    if (item == before || !canMove(item, destination)) return;
    final siblings = childrenOf(destination)..remove(item);
    final index = before == null ? siblings.length : siblings.indexOf(before);
    if (index < 0) return;
    siblings.insert(index, item);
    item.parent = destination;
    for (var i = 0; i < siblings.length; i++) {
      siblings[i].order = i;
    }
    markChanged();
  }

  void markChanged() {
    final entries = <SavedEntry>[...folders, ...saved]..sort((a,b) => a.order.compareTo(b.order));
    prefs.setString(savedKey, jsonEncode(entries));
    notifyListeners();
  }

  void open(Location l, {bool newTab = false, bool background = false}) {
    if (newTab || background) {
      tabs.add(Document(l));
      workspaceAction('tab_open');
      if (!background) selected = tabs.length - 1;
    } else {
      tab.push(l);
    }
    if (!l.searching) {
      history.insert(0, l.copy()..visited = DateTime.now());
      if (history.length > 500) history.removeLast();
    }
    changed();
  }

  void openPage(ReaderPage page) {
    for (final doc in tabs) {
      if (doc.current.page == page) {
        select(doc);
        return;
      }
    }
    // Like a new tab, this has no text to load or add to reading history.
    open(
        Location(current.place, page.title)
          ..page = page
          ..searching = true,
        newTab: true);
  }

  void search({bool newTab = false}) {
    if (!newTab && current.searching && current.page == null) return;
    final target = current.copy()
      ..page = null
      ..searching = true;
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
    if (t != tab) workspaceAction('tab_switch');
    _activate(t);
  }

  void _activate(Document t) {
    selected = tabs.indexOf(t);
    folded.remove(t.group);
    changed();
  }

  void close(Document t, {bool remember = true}) {
    final active = tab;
    t.closedIndex = tabs.indexOf(t);
    t.closedAt = DateTime.now();
    if (remember) {
      closed.insert(0, t);
      if (closed.length > 20) closed.removeLast();
    }
    tabs.remove(t);
    if (tabs.isEmpty) {
      tabs.add(Document.newTab());
    }
    workspaceAction('tab_close');
    _activate(t == active ? tabs[selected.clamp(0, tabs.length - 1)] : active);
  }

  void restore(Document t) {
    closed.remove(t);
    t.closedAt = null;
    final pins = tabs.where((d) => d.pinned).length;
    final index = (t.closedIndex ?? tabs.length)
        .clamp(t.pinned ? 0 : pins, t.pinned ? pins : tabs.length);
    t.closedIndex = null;
    tabs.insert(index, t);
    workspaceAction('tab_restore');
    _activate(t);
  }

  void pin(Document t) {
    t.pinned = !t.pinned;
    t.group = '';
    move(t, tabs.where((e) => e != t && e.pinned).length);
  }

  void group(Document t, String group, {bool activate = true}) {
    t.group = group.trim();
    if (t.group.isNotEmpty) t.pinned = false;
    final peer = tabs.lastIndexWhere((n) => n != t && n.group == t.group);
    if (peer >= 0) {
      move(t, peer + (tabs.indexOf(t) > peer ? 1 : 0));
    }
    select(activate ? t : tab);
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
    _activate(active);
  }

  @override
  void dispose() {
    flush();
    super.dispose();
  }
}
