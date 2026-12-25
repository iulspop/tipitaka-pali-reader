part of 'workspace.dart';

class _MobileSearch extends StatefulWidget {
  const _MobileSearch(this.workspace, {super.key});
  final _WorkspaceState workspace;
  @override
  State<_MobileSearch> createState() => _MobileSearchState();
}

class _MobileSearchState extends State<_MobileSearch> {
  _WorkspaceState get w => widget.workspace;
  Paper get p => context.paper;
  late final loc = w.loc;
  late final input = _searchInput(loc);
  final focus = FocusNode();
  int initialRow = 0;
  bool restoring = false;
  Timer? debounce;
  ReaderOperation? submitted;
  final observation = SearchObservation();
  StreamIterator<List<Passage>>? stream;
  int generation = 0;
  bool busy = false, failed = false;
  late bool full = loc.query.isNotEmpty;
  final titles = <Passage>[], hits = <Passage>[];
  final refs = <String, Future<String>>{};
  final matches = <(Passage, int)>[];
  static const historyKey = 'reader.mobileSearches';
  List<String> get recent => w.s.prefs.getStringList(historyKey) ?? [];
  String get q => loc.query.trim();
  String norm(String s) => loc.exact ? s.toLowerCase() : fold(s);
  String needle(Passage hit) =>
      hit.matchLanguage.isEmpty ? romanQuery(q, w.names.script) : q;
  List<String> get languages => readerLanguages(w.corpus);
  String language(Location l) => l.paliOnly
      ? 'Pāḷi'
      : l.searchLanguage.isEmpty
          ? 'All languages'
          : languageName(l.searchLanguage);
  String collection(Location l) => l.scope.isNotEmpty
      ? 'This volume'
      : l.searchCollection.isEmpty
          ? 'Whole library'
          : w.names.label(l.searchCollection);
  bool get canScope =>
      w.s.tab.index > 0 && !w.s.tab.trail[w.s.tab.index - 1].searching;
  TextStyle serif(double size, [Color? color]) =>
      p.style('pair/pali', color).copyWith(fontSize: size, height: 1.25);
  TextStyle get small => p.style('ui/body', p.muted).copyWith(fontSize: 13);
  @override
  void initState() {
    super.initState();
    if (full) schedule(restore: true);
  }

  @override
  void dispose() {
    generation++;
    submitted?.end('cancel');
    submitted = null;
    debounce?.cancel();
    stream?.cancel();
    input.dispose();
    focus.dispose();
    super.dispose();
  }

  void remember() {
    if (q.isEmpty) return;
    w.s.prefs.setStringList(
        historyKey, [q, ...recent.where((v) => v != q)].take(10).toList());
  }

  void schedule({bool restore = false, bool submit = false, bool explicit = false}) {
    observation.clearResults();
    final id = ++generation;
    submitted?.end('cancel');
    submitted = null;
    debounce?.cancel();
    stream?.cancel();
    stream = null;
    if (!restore) loc.match = '';
    restoring = restore && loc.match.isNotEmpty;
    initialRow = 0;
    loc.query = input.text;
    if (full) w.syncHistory(cursor: true);
    loc.title = q.isEmpty ? 'Search' : 'Search · $q';
    setState(() {
      titles.clear();
      hits.clear();
      matches.clear();
      refs.clear();
      busy = q.isNotEmpty;
      failed = false;
    });
    w.s.changed(notify: false);
    if (!busy) return;
    final attempt = explicit
        ? observation.submit(
            advanced: hasFilters || loc.aligned || loc.following,
            scope: loc.scope.isNotEmpty
                ? 'volume'
                : loc.searchCollection.isNotEmpty ? 'collection' : 'library')
        : null;
    submitted = attempt;
    debounce = Timer(Duration(milliseconds: full ? 0 : 200), () async {
      try {
        final group = loc.searchCollection;
        final books = group.isEmpty
            ? null
            : <String>{
                for (final e in w.corpus.books.entries)
                  if (e.value.path[1].label == group) e.key
              };
        var groupMatch = false;
        if (!loc.passagesOnly) {
          final list =
              await w.corpus.scopedTitles(romanQuery(q, w.names.script),
                  original: q,
                  language: loc.paliOnly
                      ? ''
                      : loc.searchLanguage.isEmpty
                          ? w.names.language
                          : loc.searchLanguage,
                  exact: loc.exact,
                  translationOnly: loc.searchLanguage.isNotEmpty,
                  limit: full ? 100 : 5,
                  scope: loc.scope,
                  booksInScope: books);
          if (!mounted || id != generation) return;
          groupMatch = list.isNotEmpty && referenceGroup(q, list.first);
          titles.addAll(groupMatch ? list : list.take(loc.titlesOnly ? 100 : full ? 2 : 1));
          if (submit && titles.isNotEmpty && direct(titles.first)) {
            attempt?.end('success', {
              'search_mode': 'direct',
              'result_bucket': resultBucket(titles.length),
            });
            open(titles.first);
            return;
          }
          setState(() {});
        }
        if (!loc.titlesOnly && !groupMatch &&
            (full || titles.isEmpty || !direct(titles.first))) {
          final batches = StreamIterator(w.names.passages(q, languages,
              book: loc.scope.isEmpty ? null : loc.scope,
              booksInScope: books,
              only: loc.searchLanguage,
              paliOnly: loc.paliOnly,
              exact: loc.exact,
              preview: !full));
          stream = batches;
          await consume(batches, id, restore ? loc.resultCount : 0);
        }
        if (!mounted || id != generation) return;
        setState(() => busy = false);
        if (restore && loc.match.isNotEmpty) {
          final index = matches.indexWhere(
              (r) => r.$1.place.key == loc.match && r.$2 == loc.hitOffset);
          final title = titles.indexWhere((r) => r.place.key == loc.match);
          final target = index < 0 ? title : index + titles.length;
          initialRow = target < 2 ? 0 : target;
        }
        setState(() => restoring = false);
      } catch (_) {
        if (mounted && id == generation) {
          setState(() {
            restoring = false;
            failed = true;
            busy = false;
          });
        }
      }
      finally {
        final count=hits.length+titles.length;
        if (attempt!=null) {
          if(!mounted || id!=generation) {
            attempt.end('cancel');
          } else {
            WidgetsBinding.instance.addPostFrameCallback((_){
              attempt.end(!mounted||id!=generation?'cancel':failed?'failure':'success',
                  {'result_bucket':resultBucket(count)});
            });
          }
        }
      }
    });
  }

  Future<void> consume(
      StreamIterator<List<Passage>> source, int id, int restoreCount) async {
    setState(() => busy = true);
    final goal = math.max(hits.length + 6, restoreCount);
    try {
      while (await source.moveNext()) {
        if (!mounted || id != generation) return;
        hits.addAll(full ? source.current : source.current.take(2));
        rebuildMatches();
        setState(() {});
        if (full && hits.length >= goal) return;
      }
      if (mounted && id == generation) stream = null;
    } catch (_) {
      if (mounted && id == generation) setState(() => failed = true);
    } finally {
      if (mounted && id == generation) setState(() => busy = false);
    }
  }

  void rebuildMatches() {
    matches.clear();
    for (final h in hits) {
      final text = norm(h.pali), term = norm(needle(h));
      if (term.isEmpty) continue;
      var at = text.indexOf(term);
      matches.add((h, at));
      if (loc.aligned && at >= 0) {
        while ((at = text.indexOf(term, at + term.length)) >= 0) {
          matches.add((h, at));
        }
      }
    }
    if (loc.aligned && loc.following) {
      String suffix((Passage, int) r) => norm(r.$1.pali
          .substring(r.$2 < 0 ? 0 : r.$2 + needle(r.$1).length)
          .trimLeft());
      matches.sort((a, b) => suffix(a).compareTo(suffix(b)));
    }
  }

  bool direct(Passage h) => directReference(q, h);

  void open(Passage h, {int offset = -1, bool newTab = false}) {
    focus.unfocus();
    remember();
    loc.match = h.place.key;
    final rank = offset < 0 ? titles.indexOf(h) : matches.indexOf((h, offset));
    observation.open(rank < 0 || offset < 0 ? rank : titles.length + rank);
    loc.hitOffset = offset;
    loc.resultCount = hits.length;
    final index = matches.indexOf((h, offset));
    if (index < 0) {
      w.open(h.place, newTab: newTab);
      return;
    }
    final trail =
        _SearchTrail(newTab ? loc.copy() : loc, List.of(matches), index);
    final dest = trail.destination(w.s);
    w.searchTrails[dest] = trail;
    w.s.open(dest, newTab: newTab);
  }

  void search({bool submit = false}) {
    focus.unfocus();
    full = true;
    schedule(submit: submit, explicit: true);
    remember();
  }

  void close() {
    focus.unfocus();
    if (w.s.canBack) {
      w.s.back();
    } else {
      loc.title = 'New tab';
      loc.query = '';
      w.s.changed();
    }
  }

  void reset(Location l) {
    l.scope = l.searchCollection = l.searchLanguage = '';
    l.paliOnly = l.aligned =
        l.exact = l.following = l.passagesOnly = l.titlesOnly = false;
  }

  void mode(Location l, int i) {
    l.titlesOnly = i == 1;
    l.passagesOnly = i == 2;
    if (!l.passagesOnly) l.aligned = false;
  }

  Widget segments(Location l, VoidCallback changed) {
    const labels = ['All', 'Titles', 'Passages'];
    final current = l.titlesOnly
        ? 1
        : l.passagesOnly
            ? 2
            : 0;
    return Material(
        color: p.note,
        borderRadius: BorderRadius.circular(14),
        child: Padding(
            padding: const EdgeInsets.all(3),
            child: Row(children: [
              for (int i = 0; i < labels.length; i++)
                Expanded(
                    child: Semantics(
                        selected: i == current,
                        button: true,
                        child: InkWell(
                            onTap: () {
                              mode(l, i);
                              changed();
                            },
                            borderRadius: BorderRadius.circular(11),
                            child: Ink(
                                decoration: BoxDecoration(
                                    color: i == current ? p.selected : null,
                                    borderRadius: BorderRadius.circular(11)),
                                padding: const EdgeInsets.symmetric(
                                    vertical: 11, horizontal: 2),
                                child: Text(labels[i],
                                    textAlign: TextAlign.center,
                                    style: small.copyWith(
                                        color: i == current ? p.action : p.ink,
                                        fontWeight: FontWeight.w500))))))
            ])));
  }

  Widget field(TextEditingController controller, {bool main = false}) {
    return TextField(
        controller: controller,
        focusNode: main ? focus : null,
        autofocus: main && !full,
        textInputAction: TextInputAction.search,
        style: p.style('ui/body').copyWith(fontSize: 16),
        onChanged: main
            ? (_) {
                full = false;
                schedule();
              }
            : null,
        onSubmitted: main ? (_) => search(submit: true) : null,
        decoration: InputDecoration(
            filled: true,
            fillColor: p.note,
            isDense: true,
            border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(15),
                borderSide: BorderSide(color: p.rule)),
            prefixIcon: const Padding(
                padding: EdgeInsets.all(14), child: Glyph('Search')),
            hintText: MediaQuery.sizeOf(context).width < 360
                ? 'Title or phrase'
                : 'Title, reference or phrase',
            hintStyle: small.copyWith(fontSize: 15),
            suffixIcon: main && controller.text.isEmpty
                ? null
                : Tool('Close', 'Clear', () {
                    controller.clear();
                    if (main) {
                      full = false;
                      reset(loc);
                      schedule();
                      focus.requestFocus();
                    }
                  })));
  }

  Widget primary(String label, VoidCallback action) => FilledButton(
      style: FilledButton.styleFrom(
          backgroundColor: p.action,
          foregroundColor: p.page,
          minimumSize: const Size(0, 48)),
      onPressed: action,
      child: Text(label));
  Widget filtersButton([String label = 'Filters']) => TextButton.icon(
      onPressed: advanced,
      icon: const Icon(Icons.tune, size: 19),
      label: Text(label));
  Future<void> advanced() async {
    focus.unfocus();
    final draft = loc.copy();
    final edit = TextEditingController(text: input.text);
    final theme = p.theme;
    final route = MaterialPageRoute<bool>(
        fullscreenDialog: true,
        builder: (ctx) => Theme(
            data: theme,
            child: StatefulBuilder(builder: (c, change) {
              Widget choice(String title, String value,
                      Map<String, String> options, ValueChanged<String> pick) =>
                  ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(title),
                      trailing: const Icon(Icons.chevron_right),
                      subtitle:
                          Text(value, style: small.copyWith(color: p.action)),
                      onTap: () async {
                        final result = await showModalBottomSheet<String>(
                            context: c,
                            backgroundColor: p.note,
                            useSafeArea: true,
                            isScrollControlled: true,
                            builder: (sheet) => SafeArea(
                                child: ConstrainedBox(
                                    constraints: BoxConstraints(
                                        maxHeight:
                                            MediaQuery.sizeOf(sheet).height *
                                                .75),
                                    child:
                                        ListView(shrinkWrap: true, children: [
                                      ListTile(
                                          title: Text(title,
                                              style: serif(24, p.action)),
                                          trailing: Tool('Close', 'Close',
                                              () => Navigator.pop(sheet))),
                                      for (final e in options.entries)
                                        ListTile(
                                            title:
                                                Text(e.value, style: serif(20)),
                                            trailing: e.value == value
                                                ? Icon(Icons.check,
                                                    color: p.action)
                                                : null,
                                            onTap: () =>
                                                Navigator.pop(sheet, e.key))
                                    ]))));
                        if (c.mounted && result != null) {
                          change(() => pick(result));
                        }
                      });
              return Scaffold(
                  backgroundColor: p.page,
                  body: SafeArea(
                      child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 18),
                          child: Column(children: [
                            Row(children: [
                              Tool('Back', 'Back', () => Navigator.pop(c)),
                              Expanded(
                                  child: Text('Advanced search',
                                      style: serif(24, p.action).copyWith(
                                          fontStyle: FontStyle.italic))),
                              Tool('Close', 'Close', () => Navigator.pop(c))
                            ]),
                            Expanded(
                                child: ListView(
                                    padding: const EdgeInsets.symmetric(
                                        vertical: 12),
                                    children: [
                                  field(edit),
                                  const SizedBox(height: 21),
                                  const Text('Search in'),
                                  const SizedBox(height: 10),
                                  segments(draft, () => change(() {})),
                                  choice('Language', language(draft), {
                                    '': 'All languages',
                                    'pli': 'Pāḷi',
                                    for (final lang in languages)
                                      lang: languageName(lang)
                                  }, (v) {
                                    draft.paliOnly = v == 'pli';
                                    draft.searchLanguage =
                                        draft.paliOnly ? '' : v;
                                  }),
                                  Divider(color: p.rule, height: 1),
                                  choice('Collection', collection(draft), {
                                    '': 'Whole library',
                                    if (canScope || draft.scope.isNotEmpty)
                                      'volume': 'This volume',
                                    for (final b in w.corpus.root.children)
                                      b.label: w.names.branch(b)
                                  }, (v) {
                                    draft.scope =
                                        v == 'volume' ? loc.place.book : '';
                                    draft.searchCollection =
                                        v == 'volume' ? '' : v;
                                  }),
                                  Divider(color: p.rule, height: 1),
                                  SwitchListTile.adaptive(
                                      contentPadding: EdgeInsets.zero,
                                      title: const Text('Exact marks'),
                                      subtitle: Text(
                                          'Match vowel length and diacritics.',
                                          style: small),
                                      value: draft.exact,
                                      onChanged: (v) =>
                                          change(() => draft.exact = v)),
                                  SwitchListTile.adaptive(
                                      contentPadding: EdgeInsets.zero,
                                      title: const Text('Concordance'),
                                      subtitle: Text(
                                          'Line up matches to compare the words around them.',
                                          style: small),
                                      value: draft.aligned,
                                      onChanged: (v) => change(() {
                                            draft.aligned = v;
                                            if (v) mode(draft, 2);
                                          })),
                                  if (draft.aligned)
                                    choice(
                                        'Sort by',
                                        draft.following
                                            ? 'Following text'
                                            : 'Text order',
                                        {
                                          'text': 'Text order',
                                          'next': 'Following text'
                                        },
                                        (v) => draft.following = v == 'next'),
                                ])),
                            Padding(
                                padding:
                                    const EdgeInsets.symmetric(vertical: 10),
                                child: Row(children: [
                                  TextButton(
                                      onPressed: () =>
                                          change(() => reset(draft)),
                                      child: const Text('Reset')),
                                  const SizedBox(width: 24),
                                  Expanded(
                                      child: primary('Show results',
                                          () => Navigator.pop(c, true)))
                                ]))
                          ]))));
            })));
    final apply = await Navigator.of(context).push(route);
    if (mounted && apply == true) {
      input.text = edit.text;
      loc.searchLanguage = draft.searchLanguage;
      loc.paliOnly = draft.paliOnly;
      loc.searchCollection = draft.searchCollection;
      loc.scope = draft.scope;
      loc.exact = draft.exact;
      loc.aligned = draft.aligned;
      loc.following = draft.following;
      loc.passagesOnly = draft.passagesOnly;
      loc.titlesOnly = draft.titlesOnly;
      search();
      if (q.isEmpty) focus.requestFocus();
    }
    // The modal still owns its input during the closing animation.
    await route.completed;
    edit.dispose();
  }

  Widget highlight(String text, String term, TextStyle style,
      {int? offset, bool aligned = false}) {
    final at = offset ?? norm(text).indexOf(norm(term));
    if (at < 0 || term.isEmpty || at + term.length > text.length) {
      return Text(text, style: style);
    }
    final before = text.substring(0, at),
        after = text.substring(at + term.length);
    final match = TextSpan(
        text: text.substring(at, at + term.length),
        style: style.copyWith(
            color: p.action, decoration: TextDecoration.underline));
    if (aligned) {
      return Row(children: [
        Expanded(
            flex: 4,
            child: ClipRect(
                child: Align(
                    alignment: Alignment.centerRight,
                    child: SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        reverse: true,
                        physics: const NeverScrollableScrollPhysics(),
                        child: Text(before, style: style, maxLines: 1))))),
        Expanded(
            flex: 6,
            child: Text.rich(
                TextSpan(
                    style: style, children: [match, TextSpan(text: after)]),
                maxLines: 1,
                overflow: TextOverflow.ellipsis))
      ]);
    }
    return Text.rich(TextSpan(
        style: style,
        children: [TextSpan(text: before), match, TextSpan(text: after)]));
  }

  Widget header(String title) => Padding(
      padding: const EdgeInsets.fromLTRB(18, 12, 16, 5),
      child: Text(title,
          style: serif(21, p.action).copyWith(fontStyle: FontStyle.italic)));
  Widget titleRow(Passage hit) {
    final label = w.names.displayHit(hit.pali, hit.place);
    final ref = RegExp(r'^(.+?)\s{2,}').firstMatch(label);
    return InkWell(
        onTap: () => open(hit),
        child: Container(
            margin: const EdgeInsets.symmetric(horizontal: 14),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
                color: direct(hit) || loc.match == hit.place.key
                    ? p.selected
                    : null,
                borderRadius: BorderRadius.circular(14)),
            child: Row(children: [
              Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                    Text(ref?[1] ?? hit.place.book, style: small),
                    highlight(label.substring(ref?.end ?? 0), q, serif(19)),
                    if (label != hit.pali && (full || direct(hit)))
                      Text(hit.pali.replaceFirst(RegExp(r'^.+?\s{2,}'), ''),
                          style: serif(16, p.muted)
                              .copyWith(fontStyle: FontStyle.italic)),
                  ])),
              const Icon(Icons.arrow_forward, size: 18)
            ])));
  }

  Widget passageRow((Passage, int) r) {
    final (hit, at) = r;
    final ref = refs.putIfAbsent(hit.place.key, () async {
      final doc = (await w.corpus.at(hit.place)).libraryEntry;
      return doc.ref.isEmpty
          ? _compactReference('', hit.place.book, doc.label)
          : doc.ref;
    });
    return InkWell(
        onTap: () => preview(hit, at),
        child: Container(
            color: loc.match == hit.place.key &&
                    (!loc.aligned || loc.hitOffset == at)
                ? p.selected
                : null,
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(children: [
                    Expanded(
                        child: FutureBuilder<String>(
                            future: ref,
                            builder: (_, snapshot) => Text(
                                '${snapshot.data ?? '…'}   ·   ${hit.matchLanguage.isEmpty ? 'Pāḷi' : languageName(hit.matchLanguage)}',
                                style: small))),
                    Icon(Icons.more_horiz, size: 19, color: p.muted)
                  ]),
                  const SizedBox(height: 5),
                  highlight(hit.pali, needle(hit), serif(loc.aligned ? 17 : 19),
                      offset: at, aligned: loc.aligned),
                  Divider(height: 14, color: p.rule)
                ])));
  }

  Future<void> preview(Passage h, int at) async {
    focus.unfocus();
    final lang = h.matchLanguage.isNotEmpty
        ? h.matchLanguage
        : languages.contains(w.mainTranslation)
            ? w.mainTranslation
            : '';
    final rows =
        w.corpus.read(h.place, count: 4, language: lang, variants: w.s.variants);
    final doc = w.corpus.at(h.place).then((n) => w.names.title(n.libraryEntry));
    final choice = await showModalBottomSheet<bool>(
        context: context,
        backgroundColor: p.note,
        useSafeArea: true,
        isScrollControlled: true,
        shape: const RoundedRectangleBorder(
            borderRadius: BorderRadius.vertical(top: Radius.circular(25))),
        builder: (ctx) => SafeArea(
            child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 18),
                child: SizedBox(
                    height: MediaQuery.sizeOf(ctx).height * .74,
                    child: Column(children: [
                      Row(children: [
                        Expanded(
                            child: FutureBuilder<String>(
                                future: doc,
                                builder: (_, s) => Text(s.data ?? h.place.book,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: serif(20, p.action)))),
                        Tool('Close', 'Close preview', () => Navigator.pop(ctx))
                      ]),
                      Divider(color: p.rule),
                      Expanded(
                          child: FutureBuilder(
                              future: rows,
                              builder: (_, s) {
                                if (s.hasError || s.data?.isEmpty == true) {
                                  return const Center(
                                      child: Text('Preview unavailable'));
                                }
                                if (!s.hasData) {
                                  return const Center(
                                      child: CircularProgressIndicator());
                                }
                                return ListView(children: [
                                  for (final line in s.data!) ...[
                                    highlight(
                                        line.pali,
                                        romanQuery(q, w.names.script),
                                        serif(21)),
                                    if (line.translation.isNotEmpty)
                                      highlight(
                                          line.translation,
                                          q,
                                          serif(19, p.muted).copyWith(
                                              fontStyle: FontStyle.italic)),
                                    const SizedBox(height: 18)
                                  ]
                                ]);
                              })),
                      SizedBox(
                          width: double.infinity,
                          child: primary(
                              'Open passage', () => Navigator.pop(ctx, false))),
                      TextButton(
                          onPressed: () => Navigator.pop(ctx, true),
                          child: const Text('Open in new tab'))
                    ])))));
    if (mounted && choice != null) open(h, offset: at, newTab: choice);
  }

  Widget controls() {
    Widget chip(String label, VoidCallback remove) => InputChip(
        label: Text(label, style: small.copyWith(color: p.action)),
        backgroundColor: p.selected,
        onDeleted: () {
          remove();
          search();
        });
    final chips = [
      if (loc.paliOnly || loc.searchLanguage.isNotEmpty)
        chip(language(loc), () {
          loc.searchLanguage = '';
          loc.paliOnly = false;
        }),
      if (loc.searchCollection.isNotEmpty || loc.scope.isNotEmpty)
        chip(collection(loc), () {
          loc.searchCollection = loc.scope = '';
        }),
      if (loc.exact) chip('Exact marks', () => loc.exact = false)
    ];
    return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14),
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (full && q.isNotEmpty) segments(loc, search),
          const SizedBox(height: 6),
          Row(children: [
            Expanded(
                child: chips.isEmpty
                    ? Text('Whole library', style: small)
                    : Wrap(spacing: 5, children: chips)),
            filtersButton(
                chips.isEmpty ? 'Filters' : 'Filters  ${chips.length}')
          ]),
          if (loc.passagesOnly)
            Row(children: [
              TextButton(
                  onPressed: () {
                    setState(() {
                      loc.aligned = !loc.aligned;
                      rebuildMatches();
                    });
                    w.s.changed(notify: false);
                  },
                  child: Text(loc.aligned ? 'Passage view' : 'Concordance')),
              if (loc.aligned)
                Expanded(
                    child: TextButton(
                        onPressed: () {
                          setState(() {
                            loc.following = !loc.following;
                            rebuildMatches();
                          });
                          w.s.changed(notify: false);
                        },
                        child: Text(loc.following
                            ? 'Following text ↓'
                            : 'Text order ↓')))
            ])
        ]));
  }

  Widget tail() {
    if (failed) {
      return TextButton(
          onPressed: () => schedule(explicit: true),
          child: const Text('Search failed · Retry'));
    }
    if (busy) return const SizedBox.shrink();
    if (full && stream != null) {
      return TextButton(
          onPressed: () => consume(stream!, generation, 0),
          child: const Text('More passages'));
    }
    if (titles.isNotEmpty || hits.isNotEmpty) return const SizedBox(height: 12);
    return Padding(
        padding: const EdgeInsets.all(22),
        child: Column(children: [
          Icon(Icons.search, size: 30, color: p.action),
          const SizedBox(height: 12),
          Text('No matches for “$q”',
              style: serif(23), textAlign: TextAlign.center),
          const SizedBox(height: 12),
          if (loc.paliOnly && languages.contains('en'))
            primary('Search in English', () {
              loc.paliOnly = false;
              loc.searchLanguage = 'en';
              search();
            }),
          if (loc.paliOnly ||
              loc.exact ||
              loc.searchLanguage.isNotEmpty ||
              loc.searchCollection.isNotEmpty ||
              loc.scope.isNotEmpty ||
              loc.titlesOnly ||
              loc.passagesOnly)
            TextButton(
                onPressed: () {
                  reset(loc);
                  search();
                },
                child: const Text('Clear all filters'))
          else
            Text('Try fewer words or a reference like SN 1.1.', style: small)
        ]));
  }

  Widget body() {
    if (q.isEmpty) {
      return ListView(children: [
        if (recent.isNotEmpty) ...[
          Row(children: [
            Expanded(child: header('Recent searches')),
            TextButton(
                onPressed: () {
                  w.s.prefs.remove(historyKey);
                  setState(() {});
                },
                child: const Text('Clear'))
          ]),
          for (final text in recent)
            ListTile(
                leading: const Icon(Icons.history),
                title: Text(text,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: serif(19)),
                trailing: const Icon(Icons.north_west, size: 16),
                onTap: () {
                  input.text = text;
                  search(submit: true);
                })
        ],
        if (recent.isEmpty) header('Find a text'),
        Padding(
            padding: const EdgeInsets.all(18),
            child: Text(
                'Try a reference like SN 1.1, a title, or a few words from a passage.',
                style: small))
      ]);
    }
    if (!full) {
      return ListView(children: [
        if (titles.isNotEmpty) ...[
          header(direct(titles.first) ? 'Exact match' : 'Titles'),
          for (final title in titles) titleRow(title)
        ],
        if (matches.isNotEmpty) ...[
          header('Passages'),
          for (final r in matches) passageRow(r)
        ],
        tail()
      ]);
    }
    if (restoring) return const SizedBox.shrink();
    return ScrollablePositionedList.builder(
        key: ValueKey(generation),
        initialScrollIndex: initialRow,
        initialAlignment: 0,
        itemCount: titles.length + matches.length + 1,
        itemBuilder: (_, i) {
          final j = i - titles.length;
          if (j == matches.length) return tail();
          return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (i == 0 && j < 0) header('Titles'),
                if (j == 0 && !loc.aligned) header('Passages'),
                if (j < 0) titleRow(titles[i]) else passageRow(matches[j])
              ]);
        });
  }

  bool get hasFilters => loc.paliOnly ||
        loc.scope.isNotEmpty ||
        loc.searchCollection.isNotEmpty ||
        loc.exact ||
        loc.searchLanguage.isNotEmpty ||
        loc.passagesOnly ||
        loc.titlesOnly;

  @override
  Widget build(BuildContext context) {
    final filters = hasFilters;
    return Material(
        color: p.page,
        child: Column(children: [
          Padding(
              padding: const EdgeInsets.fromLTRB(14, 8, 3, 10),
              child: Row(children: [
                Expanded(child: field(input, main: true)),
                TextButton(onPressed: close, child: const Text('Cancel'))
              ])),
          if (full && q.isNotEmpty || filters)
            ConstrainedBox(
                constraints: BoxConstraints(
                    maxHeight: MediaQuery.sizeOf(context).height * .24),
                child: SingleChildScrollView(child: controls())),
          SizedBox(
              height: 2,
              child: busy
                  ? const LinearProgressIndicator()
                  : Divider(height: 1, color: p.rule)),
          Expanded(child: body()),
          if (!full && q.isNotEmpty || q.isEmpty && !filters)
            Padding(
                padding: const EdgeInsets.fromLTRB(12, 6, 14, 8),
                child: Row(children: [
                  if (!filters)
                    filtersButton(q.isEmpty ? 'Advanced search' : 'Filters'),
                  const Spacer(),
                  if (q.isNotEmpty) primary('All results', search)
                ]))
        ]));
  }
}

// Hold only the loaded matches, without serializing passage text in tab history.
class _SearchTrail {
  _SearchTrail(this.source, this.rows, this.index);
  final Location source;
  final List<(Passage, int)> rows;
  int index;
  (Passage, int) get current => rows[index];
  Location destination(Session session) {
    final (hit, at) = current;
    source.match = hit.place.key;
    source.hitOffset = at;
    return Location(hit.place, hit.place.book)
      ..language = hit.matchLanguage
      ..standalone = session.needsStandalone(hit.matchLanguage) ||
          (hit.matchLanguage.isEmpty &&
              session.readingLayout?.language.isNotEmpty == true);
  }
}

extension _SearchNavigation on _WorkspaceState {
  _SearchTrail? get searchTrail => kIsWeb && phone ? searchTrails[loc] : null;
  Iterable<(int, int)> readerMarks(Passage line, String edition) sync* {
    if (study case final view?) yield* view.marks(line,edition);
    yield* s.saved.map((mark) => mark.rangeFor(line.place, edition)).nonNulls;
    final trail = searchTrail;
    if (trail == null) return;
    final (hit, at) = trail.current;
    if (at < 0 ||
        line.place.key != hit.place.key ||
        edition != hit.matchLanguage) {
      return;
    }
    final query = trail.source.query.trim();
    final term = edition.isEmpty ? romanQuery(query, names.script) : query;
    yield (at, at + term.length);
  }

  Widget searchDock(_SearchTrail trail) {
    void move(int delta) {
      trail.index += delta;
      final dest = trail.destination(s);
      final row = lines.indexWhere((line) => line.place.key == dest.place.key);
      final lang = trail.current.$1.matchLanguage;
      if (row >= 0 &&
          scroll.isAttached &&
          loc.layout != Layout.split &&
          (loc.language == lang ||
              (loc.layout == Layout.interleaved &&
                  loc.companionLanguage == lang))) {
        final visible = positions.itemPositions.value.any((item) =>
            item.index == row + 1 &&
            item.itemLeadingEdge >= 0 &&
            item.itemTrailingEdge <= 1);
        if (!visible) {
          unawaited(scroll.scrollTo(
              index: row + 1,
              alignment: .2,
              duration: const Duration(milliseconds: 230),
              curve: Curves.easeOut));
        }
        refresh();
        s.changed(notify: false);
        return;
      }
      searchTrails[loc] = null;
      searchTrails[dest] = trail;
      s.tab.trail[s.tab.index] = dest;
      s.changed();
    }

    return Material(
        color: p.bar,
        borderRadius: BorderRadius.circular(28),
        child: Row(children: [
          Expanded(
              child: TextButton.icon(
                  style: TextButton.styleFrom(foregroundColor: p.inverse),
                  onPressed: () => s.tab.index > 0 &&
                          s.tab.trail[s.tab.index - 1] == trail.source
                      ? s.back()
                      : s.open(trail.source.copy()),
                  icon: const Icon(Icons.chevron_left),
                  label: Text(trail.source.query,
                      maxLines: 1, overflow: TextOverflow.ellipsis))),
          Text('${trail.index + 1}/${trail.rows.length}',
              style: p.style('ui/label', p.gold)),
          IconButton(
              tooltip: 'Previous match',
              color: p.inverse,
              disabledColor: p.gold.withValues(alpha: .45),
              onPressed: trail.index > 0 ? () => move(-1) : null,
              icon: const Icon(Icons.keyboard_arrow_up)),
          IconButton(
              tooltip: 'Next match',
              color: p.inverse,
              disabledColor: p.gold.withValues(alpha: .45),
              onPressed:
                  trail.index + 1 < trail.rows.length ? () => move(1) : null,
              icon: const Icon(Icons.keyboard_arrow_down)),
          Tool('Close', 'Close matches', () {
            searchTrails[loc] = null;
            refresh();
          }, color: p.inverse)
        ]));
  }
}
