part of 'workspace.dart';

extension _QuickAddress on _WorkspaceState {
  Future<void> showPalette() async {
    if (paletteOpen || !mounted) return;
    hidePreview();
    if (kIsWeb && phone) {
      if (!mobileSearch) {
        s.open(Location(loc.place, 'Search')..searching = true);
      }
      return;
    }
    paletteOpen = true;
    final initial = loc;
    final seen = <String>{};
    final recent = <Location>[
      for (final item in [loc, ...s.history, ...s.tabs.map((t) => t.current)])
        if (!item.searching && seen.add('${item.place.book}/${item.title}'))
          item.copy()
    ].take(5).toList();
    var target = _TabTarget.current;
    final selected = await showDialog<Location>(
        context: scaffold.currentContext!,
        barrierColor: Colors.transparent,
        useSafeArea: false,
        builder: (c) => selectable(_QuickPalette(
            onTarget: (value) => target = value,
            anchor: addressAnchor,
            corpus: corpus,
            simplify: simpleTree,
            names: names,
            recent: recent,
            source: initial,
            query: initial.searching ? initial.query : '')));
    paletteOpen = false;
    if (!mounted || selected == null || initial != loc) return;
    s.open(selected,
        newTab: target == _TabTarget.foreground,
        background: target == _TabTarget.background);
  }
}

class _QuickPalette extends StatefulWidget {
  const _QuickPalette(
      {required this.onTarget,
      required this.anchor,
      required this.corpus,
      required this.names,
      required this.simplify,
      required this.recent,
      required this.source,
      required this.query});
  final ValueChanged<_TabTarget> onTarget;
  final LibraryNames names;
  final bool simplify;
  final GlobalKey anchor;
  final Corpus corpus;
  final List<Location> recent;
  final Location source;
  final String query;
  @override
  State<_QuickPalette> createState() => _QuickPaletteState();
}

class _QuickPaletteState extends State<_QuickPalette> {
  late final input = TextEditingController(text: widget.query);
  final focus = FocusNode();
  final keys = List.generate(9, (_) => GlobalKey());
  Timer? timer;
  StreamIterator<List<Passage>>? batches;
  int generation = 0, selected = -1;
  bool pending = false, failed = false, submit = false;
  List<Location> rows = [];
  final recentTitles = <Location, Place>{};
  Future<void> resolveRecent(Location item) async {
    try {
      final node = await widget.corpus.at(item.place);
      final doc = node.libraryEntry;
      if (mounted && doc.place != null) {
        setState(() => recentTitles[item] = doc.place!);
      }
    } catch (_) {
      // A recent volume might not be cached on this device.
    }
  }

  final excerpts = <Location, String>{};
  String get query => input.text.trim();
  @override
  void initState() {
    super.initState();
    if (widget.names.translated) {
      for (final item in widget.recent) {
        unawaited(resolveRecent(item));
      }
    }
    focus.onKeyEvent = (_, event) {
      if (event is KeyUpEvent) return KeyEventResult.ignored;
      switch (event.logicalKey) {
        case LogicalKeyboardKey.arrowDown:
          move(1);
        case LogicalKeyboardKey.arrowUp:
          move(-1);
        case LogicalKeyboardKey.enter:
        case LogicalKeyboardKey.numpadEnter:
          if (!input.value.composing.isCollapsed) return KeyEventResult.ignored;
          if (event is KeyDownEvent) {
            widget.onTarget(_linkTarget(address: true));
            accept();
          }
        case LogicalKeyboardKey.escape:
          Navigator.pop(context);
        default:
          return KeyEventResult.ignored;
      }
      return KeyEventResult.handled;
    };
    input.selection =
        TextSelection(baseOffset: 0, extentOffset: input.text.length);
    change(input.text);
  }

  @override
  void dispose() {
    generation++;
    timer?.cancel();
    batches?.cancel();
    input.dispose();
    focus.dispose();
    super.dispose();
  }

  void change(String value) {
    final id = ++generation;
    timer?.cancel();
    batches?.cancel();
    batches = null;
    final q = value.trim();
    setState(() {
      rows = q.isEmpty ? widget.recent : [];
      selected = -1;
      excerpts.clear();
      failed = submit = false;
      pending = q.isNotEmpty;
    });
    if (q.isEmpty) return;
    timer = Timer(const Duration(milliseconds: 140), () async {
      try {
        final titles = await widget.names.titles(q, limit: 5);
        if (!mounted || id != generation) return;
        for (final h in titles.take(5)) {
          rows.add(Location(h.place, h.pali));
        }
        if (submit && rows.isNotEmpty) {
          accept();
          return;
        }
        if (titles.isNotEmpty &&
            (directReference(q, titles.first) || referenceGroup(q, titles.first))) {
          setState(() => pending = false);
          return;
        }
        setState(() {});
        final stream = StreamIterator(widget.names
            .passages(q, readerLanguages(widget.corpus), preview: true));
        batches = stream;
        // Let each available language contribute a preview, even when
        // another index returns its first batch earlier.
        final previews = <List<Passage>>[];
        while (await stream.moveNext() && mounted && generation == id) {
          previews.add(stream.current);
          final hits = [
            for (int i = 0; i < 3; i++)
              for (final batch in previews)
                if (batch.length > i) batch[i]
          ];
          rows.removeWhere(excerpts.containsKey);
          excerpts.clear();
          for (final hit in hits.take(3)) {
            final item = Location(hit.place, hit.place.key)
              ..language = hit.matchLanguage
              ..standalone = hit.matchLanguage.isNotEmpty &&
                  widget.source.companionLanguage != hit.matchLanguage &&
                  widget.source.language != hit.matchLanguage;
            rows.add(item);
            excerpts[item] = hit.pali;
          }
          setState(() {});
          if (submit && rows.isNotEmpty) {
            accept();
            return;
          }
        }
        unawaited(stream.cancel());
      } catch (_) {
        if (mounted && generation == id) failed = true;
      }
      if (!mounted || generation != id) return;
      setState(() => pending = false);
      if (submit) accept();
    });
  }

  void advanced() {
    final next = Location(widget.source.place, 'Advanced search')
      ..searching = true
      ..query = query;
    Navigator.pop(context, next);
  }

  void accept() {
    if (ModalRoute.of(context)?.isCurrent != true) return;
    if (rows.isEmpty) {
      if (pending) setState(() => submit = true);
      return;
    }
    Navigator.pop(context, rows[selected < 0 ? 0 : selected].copy());
  }

  void move(int delta) {
    if (rows.isEmpty) return;
    setState(() => selected = selected < 0
        ? (delta > 0 ? 0 : rows.length - 1)
        : (selected + delta) % rows.length);
    final c = keys[selected].currentContext;
    if (c != null) Scrollable.ensureVisible(c, alignment: .5);
  }

  Widget result(int index, bool narrow) {
    final item = rows[index], p = context.paper;
    final match = RegExp(
            r'^((?:(?:BU|BI) )?[A-ZṬ]+)\s*(\d+(?:\.\d+)*(?:[-–]\d+)?)(?:\s+|$)')
        .firstMatch(item.title);
    final ref = match == null
        ? _compactReference('', item.place.book, item.title)
        : '${match[1]} ${match[2]}';
    final title = match == null || match.end == item.title.length
        ? item.title
        : libraryLabel(item.title.substring(match.end));
    final book = widget.corpus.books[item.place.book];
    final path = book?.path
            .skip(2)
            .where((n) =>
                !widget.simplify ||
                n.parent?.simplifiesChildren != true ||
                n.isDocument)
            .map(widget.names.branch)
            .join('   ·   ') ??
        '';
    final snippet = excerpts[item];
    final position = '${item.place.para}.${item.place.line}';
    final style = p
        .style('library/section')
        .copyWith(fontSize: narrow ? 20 : 23, height: 1.35);
    final label = widget.names.label(title, recentTitles[item] ?? item.place);
    Widget line = Text(label,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: style);
    if (snippet != null) {
      final start = fold(snippet).indexOf(fold(query));
      if (start >= 0 && start + query.length <= snippet.length) {
        final end = start + query.length;
        final prefix = snippet.substring(0, start).characters;
        line = Text.rich(
            TextSpan(style: style, children: [
              TextSpan(
                  text: prefix.length > 34
                      ? '…${prefix.skip(prefix.length - 34)}'
                      : prefix.toString()),
              TextSpan(
                  text: snippet.substring(start, end),
                  style: TextStyle(
                      color: p.action, decoration: TextDecoration.underline)),
              TextSpan(text: snippet.substring(end)),
            ]),
            maxLines: 2,
            overflow: TextOverflow.ellipsis);
      } else {
        line = Text(snippet,
            style: style, maxLines: 2, overflow: TextOverflow.ellipsis);
      }
    }
    final code = Text(ref,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style:
            p.style('ui/body', p.action).copyWith(fontSize: narrow ? 13 : 15));
    return Material(
        key: keys[index],
        color: selected == index ? p.selected : Colors.transparent,
        child: InkWell(
            onTap: () {
              widget.onTarget(_linkTarget());
              Navigator.pop(context, item.copy());
            },
            child: Padding(
                padding: EdgeInsets.symmetric(
                    vertical: narrow ? 10 : 15, horizontal: 2),
                child: Row(children: [
                  if (!narrow)
                    SizedBox(
                        width: 114,
                        child: FittedBox(
                            fit: BoxFit.scaleDown,
                            alignment: Alignment.centerLeft,
                            child: code)),
                  if (!narrow) const SizedBox(width: 16),
                  Expanded(
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                        if (narrow) code,
                        line,
                        if (snippet != null || (path.isNotEmpty && path != label))
                          Text(
                              snippet == null
                                  ? path
                                  : '$position${path.isEmpty ? '' : '   ·   $path'}',
                              style: p.style('ui/body', p.muted),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis)
                      ])),
                  const SizedBox(width: 8),
                  Glyph('Forward', size: 16, color: p.action),
                  if (!narrow) const SizedBox(width: 12)
                ]))));
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    final media = MediaQuery.of(context);
    final box = widget.anchor.currentContext?.findRenderObject() as RenderBox?;
    final narrow = media.size.width < 600;
    final origin =
        box?.localToGlobal(Offset.zero) ?? Offset(12, media.padding.top + 10);
    final available =
        media.size.height - media.viewInsets.bottom - media.padding.bottom;
    final top = available - origin.dy < 165 ? media.padding.top + 4 : origin.dy;
    final fieldSize =
        box == null ? null : BoxConstraints.tightFor(height: box.size.height);
    final iconSize = box == null
        ? null
        : BoxConstraints.tightFor(height: box.size.height, width: 48);
    final width = box?.size.width ?? media.size.width - 24;
    final gutter = narrow ? 14.0 : 30.0;
    final border = OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: BorderSide(color: p('mark/current'), width: 1.4));
    return Stack(children: [
      Positioned(
          left: origin.dx,
          top: top,
          width: width,
          child: CallbackShortcuts(
              bindings: {
                const SingleActivator(LogicalKeyboardKey.arrowDown): () =>
                    move(1),
                const SingleActivator(LogicalKeyboardKey.arrowUp): () =>
                    move(-1),
                const SingleActivator(LogicalKeyboardKey.escape): () =>
                    Navigator.pop(context),
              },
              child: ConstrainedBox(
                  constraints: BoxConstraints(
                      maxHeight: math.max(60, available - top - 12)),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    Material(
                        color: p.page,
                        borderRadius: BorderRadius.circular(10),
                        child: TextField(
                            autofocus: true,
                            focusNode: focus,
                            controller: input,
                            onChanged: change,
                            onSubmitted: (_) {
                              accept();
                              focus.requestFocus();
                            },
                            style: p.style('ui/body').copyWith(fontSize: 17),
                            decoration: InputDecoration(
                                constraints: fieldSize,
                                prefixIconConstraints: iconSize,
                                suffixIconConstraints: iconSize,
                                hintText: 'Find a text, reference or passage',
                                hintStyle: p
                                    .style('ui/body', p.muted)
                                    .copyWith(fontSize: 17),
                                prefixIcon: Padding(
                                    padding: const EdgeInsets.symmetric(
                                        horizontal: 13, vertical: 9),
                                    child: Glyph('Search', color: p.action)),
                                suffixIcon: Tool('Close', 'Close search',
                                    () => Navigator.pop(context),
                                    color: p.muted),
                                filled: true,
                                fillColor: p.page,
                                enabledBorder: border,
                                focusedBorder: border,
                                contentPadding:
                                    const EdgeInsets.symmetric(vertical: 10),
                                isDense: true))),
                    const SizedBox(height: 6),
                    Flexible(
                        child: Material(
                            color: p.page,
                            surfaceTintColor: Colors.transparent,
                            elevation: 8,
                            shadowColor: const Color(0x55332211),
                            shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(13),
                                side: BorderSide(color: p.rule)),
                            clipBehavior: Clip.antiAlias,
                            child: SingleChildScrollView(
                                padding: EdgeInsets.fromLTRB(
                                    gutter, narrow ? 8 : 15, gutter, 16),
                                child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      Wrap(
                                          alignment: WrapAlignment.spaceBetween,
                                          crossAxisAlignment:
                                              WrapCrossAlignment.center,
                                          children: [
                                            Text(
                                                query.isEmpty
                                                    ? 'Recently opened'
                                                    : 'Matches',
                                                style: p
                                                    .style('ui/tab', p.action)
                                                    .copyWith(
                                                        fontSize:
                                                            narrow ? 18 : 21)),
                                            TextButton(
                                                onPressed: advanced,
                                                child: Text('Advanced search',
                                                    style: p.style(
                                                        'ui/label', p.muted)))
                                          ]),
                                      const SizedBox(height: 6),
                                      if (pending)
                                        LinearProgressIndicator(
                                            minHeight: 1, color: p.action),
                                      for (int i = 0; i < rows.length; i++) ...[
                                        Divider(height: 1, color: p.rule),
                                        result(i, narrow || width < 500)
                                      ],
                                      if (rows.isEmpty && !pending)
                                        Padding(
                                            padding: const EdgeInsets.symmetric(
                                                vertical: 12),
                                            child: Text(
                                                failed
                                                    ? 'Search unavailable. Try again.'
                                                    : query.isEmpty
                                                        ? 'Type a title, reference or phrase.'
                                                        : 'No matches. Try a shorter phrase.',
                                                style: p.style(
                                                    'ui/body', p.muted)))
                                    ]))))
                  ]))))
    ]);
  }
}
