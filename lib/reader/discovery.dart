part of 'workspace.dart';

extension _LibraryBranch on Branch {
  bool get simplifiesChildren =>
      parent?.parent?.parent == null &&
      !isDocument &&
      ((parent?.label == 'Sutta Piṭaka' && label.endsWith('Nikāya')) ||
          (place != null &&
              const {'Vinaya Piṭaka', 'Abhidhamma Piṭaka'}
                  .contains(parent?.label)));
}

enum _LibraryAction { translated, simplify, commentaries, reveal, collapse }

extension _Library on _WorkspaceState {
  static const _simpleKey = 'reader.library.simplify';
  static const _commentariesKey = 'reader.library.commentaries';

  bool get simpleTree => s.prefs.getBool(_simpleKey) ?? true;

  Future<List<Branch>> simplifiedRows(Branch n) async {
    final cached = nikayaRows[n];
    if (cached != null) return cached;
    final pending =
        loadingNikayas.putIfAbsent(n, () => nikayaDocuments(corpus, n));
    try {
      return nikayaRows[n] = await pending;
    } finally {
      loadingNikayas.remove(n);
    }
  }

  Future<void> loadNikaya(Branch nikaya) async {
    if (loadingNikayas.containsKey(nikaya)) return;
    try {
      await simplifiedRows(nikaya);
    } catch (_) {
      // Keep the ordinary volume tree usable if an index is unavailable.
      nikayaRows[nikaya] = nikaya.children;
      if (mounted) message('Could not simplify ${nikaya.label}.');
    }
    if (!mounted || !simpleTree) return;
    refresh();
    if (filtered == null &&
        (linkedFrom ?? section)?.path.contains(nikaya) == true) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted &&
            filtered == null &&
            indexScroll.isAttached &&
            branches.contains(nikaya) &&
            (linkedFrom ?? section)?.path.contains(nikaya) == true) {
          indexScroll.jumpTo(index: libraryStart);
        }
      });
    }
  }

  void filterLibrary(String text) {
    final id = ++filterRequest;
    if (text.isNotEmpty) refresh();
    treeFilter?.cancel();
    if (text.trim().isEmpty) {
      filtered = null;
      filterExpanded.clear();
      final index = savedTreeIndex;
      savedTreeIndex = null;
      refresh();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (indexScroll.isAttached && index != null) {
          indexScroll.jumpTo(index: index);
        }
      });
      return;
    }
    savedTreeIndex ??= treePositions.itemPositions.value
            .where((p) => p.itemTrailingEdge > 0)
            .map((i) => i.index)
            .fold<int?>(null, (a, b) => a == null ? b : math.min(a, b)) ??
        0;
    treeFilter = Timer(const Duration(milliseconds: 180), () async {
      final hits = await names.titles(text, limit: 60);
      final paths = <Branch>{};
      // A matching volume or division can itself be hidden by Simplify
      // tree. Keep its documents in the result, stopping before their TOC.
      void include(Branch entry) {
        if (!paths.add(entry) || entry.isLibraryDocument) return;
        for (final child in entry.children) {
          include(child);
        }
      }

      final ancestors = <Branch>{};
      void matchCollections(Branch node) {
        if (node.place != null) return;
        if (node != corpus.root && names.matchesGroup(node, text)) {
          ancestors.addAll(node.path.skip(1));
          include(node);
          return;
        }
        for (final child in node.children) {
          matchCollections(child);
        }
      }

      if (text.trim().length >= 3 || RegExp(r'[一-鿿]').hasMatch(text)) {
        matchCollections(corpus.root);
      }
      for (final hit in hits) {
        if (!mounted || filterRequest != id) return;
        final entry = (await corpus.at(hit.place)).libraryEntry;
        ancestors.addAll(entry.path.skip(1));
        include(entry);
      }
      if (!mounted || filterRequest != id) return;
      filtered = paths..addAll(ancestors);
      filterExpanded
        ..clear()
        ..addAll(paths.where((n) => !n.isLibraryDocument));
      refresh();
    });
  }

  void openLibraryLink(Place place, String title, _TabTarget target,
      {Place? source}) {
    scaffold.currentState?.closeDrawer();
    s.open(Location(place, title)..librarySource = source,
        newTab: target == _TabTarget.foreground,
        background: target == _TabTarget.background);
  }

  Widget documentContents(BuildContext popup, {Branch? target}) {
    final current = target ?? section;
    if (current == null) {
      return Center(
          child: Text('Open a text to see its contents.',
              style: p.style('ui/body', p.muted)));
    }
    final document =
        current.path.where((n) => n.isLibraryDocument).lastOrNull ??
            (linkedFrom != null
                ? current
                : current.parent?.place != null
                    ? current.parent!
                    : current);
    final entries = <(Branch, int)>[];
    void append(Branch n, int depth) {
      if (n.isLibraryDocument) return;
      if (n.place != null) entries.add((n, depth));
      for (final child in n.children) {
        append(child, depth + 1);
      }
    }

    for (final child in document.children) {
      append(child, 0);
    }
    final ref = linkedFrom?.ref ?? document.ref;
    final category = linkedFrom == null
        ? null
        : corpus.records[current.place?.book]?['category'];
    final caption = [if (ref.isNotEmpty) ref, if (category != null) category]
        .join('   /   ');
    void visit(Branch item) {
      Navigator.pop(popup);
      openLibraryLink(item.place!, item.title, _linkTarget(),
          source: loc.librarySource);
    }

    final activeIndex = entries.indexWhere((e) => e.$1 == current);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
          padding: const EdgeInsets.fromLTRB(23, 30, 23, 0),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (caption.isNotEmpty)
              Text(caption,
                  style: p
                      .style('ui/label', p.action)
                      .copyWith(fontSize: 10.5, letterSpacing: 1.2)),
            InkWell(
                onTap: document.place == null ? null : () => visit(document),
                child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 9),
                    child: Text(document.label,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: p.style('library/title').copyWith(
                            fontFamily: 'TPR Serif',
                            fontSize: 25,
                            height: 1.35,
                            fontWeight: FontWeight.w400)))),
            Divider(color: p.rule, height: 16),
            const SizedBox(height: 8),
            if (entries.isEmpty)
              Text('No sections in this text.',
                  style: p.style('ui/body', p.muted))
          ])),
      if (entries.isNotEmpty)
        Expanded(
            child: ScrollablePositionedList.builder(
                key: ValueKey('contents-${current.place?.key}'),
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                initialScrollIndex: math.max(0, activeIndex - 2),
                itemCount: entries.length,
                itemBuilder: (context, index) {
                  final (entry, depth) = entries[index];
                  final active = entry == current;
                  return Semantics(
                      selected: active,
                      child: InkWell(
                          onTap: () => visit(entry),
                          child: Padding(
                              padding:
                                  const EdgeInsets.symmetric(vertical: 13.5),
                              child: Row(children: [
                                Container(
                                    width: 2,
                                    height: 22,
                                    color: active
                                        ? p('mark/current')
                                        : Colors.transparent),
                                const SizedBox(width: 12),
                                SizedBox(
                                    width: 34,
                                    child: Text(
                                        (index + 1).toString().padLeft(2, '0'),
                                        style: p
                                            .style('ui/body',
                                                active ? p.action : p.muted)
                                            .copyWith(fontSize: 12))),
                                SizedBox(width: depth * 12.0),
                                Expanded(
                                    child: Text(libraryLabel(entry.label),
                                        style: p
                                            .style('library/branch',
                                                active ? p.action : p.ink)
                                            .copyWith(
                                                fontFamily: 'TPR Serif',
                                                fontSize: 17,
                                                fontWeight: FontWeight.w400,
                                                height: 1.4,
                                                fontStyle: active
                                                    ? FontStyle.italic
                                                    : FontStyle.normal)))
                              ]))));
                }))
    ]);
  }

  // Share the title column with each companion, including narrow drawers
  // and longer references such as SN 56.105–107.
  double _citationInset(String ref, double available) {
    if (ref.isEmpty) return 0;
    final width = ref.startsWith('SN ') || ref.startsWith('AN ')
        ? 100.0
        : ref.startsWith('MN ') ||
                ref.startsWith('DN ') ||
                !ref.contains(RegExp(r'\d'))
            ? 48.0
            : 86.0;
    return math.min(width, available * .48) + 10;
  }

  Widget _citationRow(String ref, Widget title, bool current) {
    final citation = Text(ref,
        maxLines: 1,
        softWrap: false,
        style: p
            .style('ui/body', current ? p.action : p.muted)
            .copyWith(fontSize: 13, height: 1.4, fontWeight: FontWeight.w500));
    return LayoutBuilder(builder: (context, box) {
      // Keep the title and citation together even in a narrow drawer.
      return Row(children: [
        SizedBox(
            width: _citationInset(ref, box.maxWidth) - 10,
            child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: citation)),
        const SizedBox(width: 10),
        Expanded(child: title)
      ]);
    });
  }

  Widget workspacePanes(List<Widget> panes) {
    void save(double value) {
      preferredLibraryWidth = value;
      libraryDragOffset = null;
      s.prefs.setDouble(_WorkspaceState._libraryWidthKey, value);
      refresh();
    }

    final wider = constrainedLibraryWidth(libraryWidth + 24);
    final narrower = constrainedLibraryWidth(libraryWidth - 24);
    return Stack(fit: StackFit.expand, children: [
      Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: panes),
      if (pinned && !immersive)
        Positioned(
          left: libraryWidth - 6,
          width: 12,
          top: 0,
          bottom: 0,
          child: Semantics(
            label: 'Resize library',
            value: '${libraryWidth.round()} pixels',
            increasedValue: '${wider.round()} pixels',
            decreasedValue: '${narrower.round()} pixels',
            onIncrease: () => save(wider),
            onDecrease: () => save(narrower),
            child: MouseRegion(
              cursor: SystemMouseCursors.resizeColumn,
              onEnter: (_) {
                overLibraryEdge = true;
                refresh();
              },
              onExit: (_) {
                overLibraryEdge = false;
                refresh();
              },
              child: GestureDetector(
                key: const ValueKey('Resize library'),
                behavior: HitTestBehavior.opaque,
                dragStartBehavior: DragStartBehavior.down,
                onHorizontalDragStart: (event) {
                  libraryDragOffset = event.globalPosition.dx - libraryWidth;
                  refresh();
                },
                onHorizontalDragUpdate: (event) {
                  preferredLibraryWidth = constrainedLibraryWidth(
                      event.globalPosition.dx - libraryDragOffset!);
                  refresh();
                },
                onHorizontalDragEnd: (_) => save(preferredLibraryWidth),
                onHorizontalDragCancel: () {
                  libraryDragOffset = null;
                  refresh();
                },
                onDoubleTap: () => save(_WorkspaceState._defaultLibraryWidth),
                child: Center(
                    child: Container(
                  width: 2,
                  color: overLibraryEdge || libraryDragOffset != null
                      ? p.action
                      : Colors.transparent,
                )),
              ),
            ),
          ),
        ),
    ]);
  }

  Widget libraryView() {
    final showCommentaries = s.prefs.getBool(_commentariesKey) ?? true;
    final simplify = simpleTree;
    final disclosureStyle = ButtonStyle(
      splashFactory: NoSplash.splashFactory,
      overlayColor: WidgetStateProperty.resolveWith((states) =>
          states.contains(WidgetState.focused)
              ? p.action.withValues(alpha: .14)
              : Colors.transparent),
      shape: const WidgetStatePropertyAll(RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(6)))),
    );
    final nodes = <Branch>[];
    final depths = <int>[];
    final matches = filtered;
    final expandedNodes = matches == null ? branches : filterExpanded;
    final anchor = (linkedFrom ?? section)?.libraryEntry;
    void collect(Branch n, int depth) {
      if (matches != null && !matches.contains(n)) return;
      nodes.add(n);
      depths.add(depth);
      if (n.isLibraryDocument || !expandedNodes.contains(n)) {
        return;
      }
      var children = n.children;
      if (simplify && n.simplifiesChildren) {
        final rows = nikayaRows[n];
        if (rows == null) {
          unawaited(loadNikaya(n));
          return;
        }
        children = rows;
      }
      for (final child in children) {
        collect(child, depth + 1);
      }
    }

    for (final node in corpus.root.children) {
      collect(node, 0);
    }
    final collapsed =
        matches == null && !corpus.root.children.any(branches.contains);
    // Discard the positioned list's previous centre anchor when its
    // expanded descendants disappear, even if the reader stays open.
    libraryPosition =
        collapsed ? 0 : math.max(0, nodes.indexOf(anchor ?? corpus.root));
    void resetTree({required bool collapse}) {
      // Cancel outstanding searches and discard the old list's scroll anchor.
      treeFilter?.cancel();
      filterRequest++;
      filtered = null;
      filterExpanded.clear();
      libraryFiltering = false;
      savedTreeIndex = null;
      treeInput.clear();
      if (collapse) {
        branches.clear();
      } else if (anchor != null) {
        branches.addAll(anchor.path);
      }
      treeReset++;
      refresh();
    }

    void close() {
      if (pinned) {
        toggleLibrary();
      } else {
        scaffold.currentState?.closeDrawer();
      }
    }

    void toggleFilter() {
      if (libraryFiltering) {
        treeInput.clear();
        filterLibrary('');
        libraryFiltering = false;
      } else {
        libraryFiltering = true;
      }
      refresh();
    }

    PopupMenuItem<_LibraryAction> setting(
            _LibraryAction action, String label, bool enabled) =>
        PopupMenuItem(
            value: action,
            child: Semantics(
                toggled: enabled,
                child: Row(children: [
                  Expanded(child: Text(label, style: p.style('ui/body'))),
                  ExcludeSemantics(
                      child: IgnorePointer(
                          child: Switch.adaptive(
                              value: enabled,
                              activeTrackColor: p.action,
                              onChanged: (_) {})))
                ])));

    final menu = PopupMenuButton<_LibraryAction>(
        tooltip: 'Library settings',
        position: PopupMenuPosition.under,
        icon: Glyph('More', color: p.action),
        color: p.page,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
            side: BorderSide(color: p.rule),
            borderRadius: BorderRadius.circular(10)),
        onSelected: (action) {
          switch (action) {
            case _LibraryAction.reveal:
              resetTree(collapse: false);
              return;
            case _LibraryAction.collapse:
              resetTree(collapse: true);
              return;
            case _LibraryAction.translated:
              s.translatedTree = !s.translatedTree;
            case _LibraryAction.simplify:
              s.prefs.setBool(_simpleKey, !simplify);
              savedTreeIndex = null;
            case _LibraryAction.commentaries:
              s.prefs.setBool(_commentariesKey, !showCommentaries);
          }
          refresh();
        },
        itemBuilder: (_) => [
              setting(
                  _LibraryAction.translated,
                  'Titles in ${languageName(mainTranslation)}',
                  s.translatedTree),
              setting(_LibraryAction.simplify, 'Simplify tree', simplify),
              setting(_LibraryAction.commentaries, 'Show commentaries',
                  showCommentaries),
              PopupMenuItem(
                  value: _LibraryAction.reveal,
                  enabled: anchor != null,
                  child: Text('Reveal in library', style: p.style('ui/body'))),
              PopupMenuItem(
                  value: _LibraryAction.collapse,
                  child: Text('Collapse all', style: p.style('ui/body')))
            ]);
    return Material(
        color: p.page,
        shape: Border(right: BorderSide(color: p.rule)),
        child: Column(children: [
          Padding(
              padding: const EdgeInsets.fromLTRB(21, 9, 7, 9),
              child: Row(children: [
                Expanded(
                    child: Text(readerLabel(context, 'Library'),
                        style: p.style('library/title', p.action).copyWith(
                            fontFamily: 'TPR Serif',
                            fontSize: 25,
                            fontStyle: FontStyle.italic,
                            fontWeight: FontWeight.w400))),
                Tool('Search', 'Filter library', toggleFilter, color: p.muted),
                menu,
                Tool('Close', 'Close library', close, color: p.muted)
              ])),
          Divider(indent: 20, endIndent: 20, height: 1, color: p.rule),
          if (libraryFiltering)
            Padding(
                padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
                child: TextField(
                    autofocus: true,
                    controller: treeInput,
                    onChanged: filterLibrary,
                    style: p.style('ui/body').copyWith(fontSize: 14),
                    decoration: InputDecoration(
                        hintText: 'Filter library',
                        hintStyle:
                            p.style('ui/body', p.muted).copyWith(fontSize: 14),
                        isDense: true,
                        filled: false,
                        contentPadding: const EdgeInsets.symmetric(
                            vertical: 13, horizontal: 2),
                        enabledBorder: UnderlineInputBorder(
                            borderSide: BorderSide(color: p.rule)),
                        focusedBorder: UnderlineInputBorder(
                            borderSide: BorderSide(color: p('mark/current'))),
                        suffixIconConstraints: const BoxConstraints.tightFor(
                            width: 36, height: 40),
                        suffixIcon: Tool('Close', 'Clear filter', () {
                          treeInput.clear();
                          filterLibrary('');
                        }, color: p.muted)))),
          Expanded(
              child: Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: nodes.isEmpty
                      ? const Center(child: Text('No matching titles'))
                      : ScrollablePositionedList.builder(
                          itemPositionsListener: treePositions,
                          key: ValueKey((
                            treeReset,
                            simplify,
                            collapsed,
                            filtered == null ? null : treeInput.text
                          )),
                          initialScrollIndex:
                              matches == null ? libraryStart : 0,
                          itemScrollController: indexScroll,
                          itemCount: nodes.length,
                          itemBuilder: (context, index) {
                            final n = nodes[index], place = n.place;
                            final refs = showCommentaries &&
                                    place != null &&
                                    n.isDocument
                                ? corpus.related(place.book)
                                : <String>[];
                            final expanded = expandedNodes.contains(n);
                            final current = n == anchor &&
                                (linkedFrom == null || !showCommentaries);
                            final folder = (!n.isLibraryDocument &&
                                    n.children.isNotEmpty) ||
                                refs.isNotEmpty ||
                                place != null && n.level == 0 && !n.isDocument;
                            Future<void> toggle() async {
                              if (expanded) {
                                expandedNodes.remove(n);
                              } else {
                                if (place != null && n.level == 0) {
                                  await corpus.tree(place.book);
                                }
                                expandedNodes.add(n);
                              }
                              refresh();
                            }

                            final depth = depths[index];
                            final indent = wide
                                ? math.min(16.0 * depth, 80.0)
                                : math.min(15.0 * depth, 85.0);
                            final gutter = wide ? 34.0 : 44.0;
                            final label = libraryLabel(names.branch(n));
                            final textColor = current ? p.action : p.ink;
                            final style = wide
                                ? p.style('library/branch', textColor).copyWith(
                                    fontFamily: 'TPR Serif',
                                    fontSize: depth == 0
                                        ? 19
                                        : depth == 1
                                            ? 17
                                            : 16,
                                    fontWeight: FontWeight.w400,
                                    height: 1.35,
                                    fontStyle: depth == 2 && n.ref.isEmpty
                                        ? FontStyle.italic
                                        : FontStyle.normal)
                                : p.style(
                                    n.level >= 5
                                        ? 'library/section'
                                        : 'library/branch',
                                    textColor);
                            final title = Text(label,
                                maxLines: 1,
                                softWrap: false,
                                overflow: TextOverflow.ellipsis,
                                style: style);
                            final row = Material(
                                borderRadius: BorderRadius.circular(7),
                                clipBehavior: Clip.antiAlias,
                                color:
                                    current ? p.selected : Colors.transparent,
                                child: InkWell(
                                    hoverColor: current
                                        ? Color.alphaBlend(
                                            p.action.withValues(alpha: .05),
                                            p.selected)
                                        : p('surface/hover'),
                                    splashFactory: NoSplash.splashFactory,
                                    onTap: place == null
                                        ? toggle
                                        : () => openLibraryLink(
                                            place, n.title, _linkTarget()),
                                    child: Row(children: [
                                      SizedBox(
                                          width: gutter,
                                          height: wide ? 36 : 44,
                                          child: folder
                                              ? IconButton(
                                                  style: disclosureStyle,
                                                  onPressed: toggle,
                                                  padding: EdgeInsets.zero,
                                                  icon: Semantics(
                                                      expanded: expanded,
                                                      label: expanded
                                                          ? 'Collapse ${names.title(n)}'
                                                          : 'Expand ${names.title(n)}',
                                                      child: simplify &&
                                                              loadingNikayas
                                                                  .containsKey(
                                                                      n)
                                                          ? SizedBox.square(
                                                              dimension: 14,
                                                              child: CircularProgressIndicator(
                                                                  strokeWidth:
                                                                      1.5,
                                                                  color:
                                                                      p.action))
                                                          : Glyph(
                                                              expanded
                                                                  ? 'Expand'
                                                                  : 'Forward',
                                                              size: 16,
                                                              color: wide ||
                                                                      current
                                                                  ? p.action
                                                                  : p.muted)))
                                              : null),
                                      Expanded(
                                          child: Semantics(
                                              selected: current,
                                              child: Padding(
                                                  padding: EdgeInsets.fromLTRB(
                                                      wide ? 0 : 4,
                                                      wide ? 7 : 10,
                                                      6,
                                                      wide ? 7 : 10),
                                                  child: n.ref.isEmpty
                                                      ? title
                                                      : _citationRow(n.ref,
                                                          title, current))))
                                    ])));
                            return Padding(
                                padding: EdgeInsets.fromLTRB(
                                    (wide ? 12 : 8) + indent,
                                    wide ? 3 : 0,
                                    wide ? 16 : 8,
                                    wide ? 4 : 0),
                                child: Column(children: [
                                  row,
                                  if (expanded && refs.isNotEmpty)
                                    LayoutBuilder(builder: (context, box) {
                                      final start = gutter + (wide ? 0 : 4);
                                      final titleX = start +
                                          _citationInset(
                                              n.ref, box.maxWidth - start - 6);
                                      return Padding(
                                          padding: EdgeInsets.only(
                                              left: titleX - 11,
                                              top: wide ? 2.5 : 0,
                                              bottom: wide ? 1.5 : 0),
                                          child: Column(children: [
                                            for (final ref in refs)
                                              Material(
                                                  type:
                                                      MaterialType.transparency,
                                                  child: ListTile(
                                                      selected: n == linkedFrom &&
                                                          ref == loc.place.book,
                                                      selectedTileColor:
                                                          p.selected,
                                                      shape: RoundedRectangleBorder(
                                                          borderRadius:
                                                              BorderRadius.circular(
                                                                  7)),
                                                      dense: true,
                                                      minTileHeight:
                                                          wide ? 37 : 44,
                                                      minVerticalPadding: 0,
                                                      contentPadding:
                                                          const EdgeInsets.symmetric(
                                                              horizontal: 11),
                                                      title: Text(names.label(corpus.records[ref]!['category'] as String),
                                                          maxLines: 1,
                                                          softWrap: false,
                                                          overflow: TextOverflow
                                                              .ellipsis,
                                                          style: style.copyWith(
                                                              fontStyle: FontStyle
                                                                  .italic,
                                                              color: n == linkedFrom &&
                                                                      ref == loc.place.book
                                                                  ? p.action
                                                                  : p.muted)),
                                                      onTap: () async {
                                                        final target =
                                                            _linkTarget();
                                                        final ticket = revision;
                                                        final destination =
                                                            await corpus
                                                                .libraryCompanion(
                                                                    n, ref);
                                                        if (!mounted ||
                                                            ticket !=
                                                                revision) {
                                                          return;
                                                        }
                                                        if (destination ==
                                                            null) {
                                                          message(
                                                              'No direct link. Opening the volume.');
                                                        }
                                                        openLibraryLink(
                                                            destination ??
                                                                corpus
                                                                    .books[ref]!
                                                                    .place!,
                                                            corpus.books[ref]!
                                                                .label,
                                                            target,
                                                            source: place);
                                                      }))
                                          ]));
                                    })
                                ]));
                          })))
        ]));
  }
}

class Discovery extends StatefulWidget {
  final LibraryNames names;
  final Corpus corpus;
  final Session session;
  final void Function(Place, {String? language}) onOpen;
  const Discovery(
      {required this.names,
      required this.corpus,
      required this.session,
      required this.onOpen,
      super.key});
  @override
  State<Discovery> createState() => _DiscoveryState();
}

class _DiscoveryState extends State<Discovery> {
  late final loc = widget.session.current;
  late final input = TextEditingController(text: loc.query);
  Timer? timer;
  StreamIterator<List<Passage>>? stream;
  final hits = <Passage>[];
  int generation = 0;
  final results = <(Passage, int)>[];
  void rebuildResults() {
    results.clear();
    String normalize(String text) =>
        loc.exact ? text.toLowerCase() : fold(text);
    final needle = normalize(loc.query.trim());
    if (needle.isEmpty) return;
    for (final hit in hits) {
      final normalized = normalize(hit.pali);
      final start = normalized.indexOf(needle);
      results.add((hit, start));
      if (loc.aligned && !hit.heading && start >= 0) {
        for (var i = normalized.indexOf(needle, start + needle.length);
            i >= 0;
            i = normalized.indexOf(needle, i + needle.length)) {
          results.add((hit, i));
        }
      }
    }
    if (loc.aligned && loc.following) {
      String suffix((Passage, int) item) => normalize(item.$1.pali
          .substring(item.$2 < 0 ? 0 : item.$2 + needle.length)
          .trimLeft());
      results.sort((a, b) => a.$1.heading == b.$1.heading
          ? suffix(a).compareTo(suffix(b))
          : a.$1.heading
              ? -1
              : 1);
    }
  }

  final resultScroll = ItemScrollController();
  void restoreMatch() {
    final index = results.indexWhere((r) =>
        r.$1.place.key == loc.match && (!loc.aligned || r.$2 == loc.hitOffset));
    if (index < 0) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && resultScroll.isAttached) {
        resultScroll.jumpTo(index: index, alignment: .25);
      }
    });
  }

  bool busy = false, failed = false;
  @override
  void initState() {
    super.initState();
    schedule();
  }

  @override
  void dispose() {
    timer?.cancel();
    stream?.cancel();
    input.dispose();
    super.dispose();
  }

  bool submit = false;
  void schedule() {
    final id = ++generation;
    timer?.cancel();
    stream?.cancel();
    stream = null;
    if (loc.query != input.text) loc.match = "";
    loc.query = input.text;
    widget.session.changed(notify: false);
    setState(() {
      hits.clear();
      results.clear();
      submit = false;
      busy = loc.query.trim().isNotEmpty;
      failed = false;
    });
    if (!busy) return;
    timer = Timer(const Duration(milliseconds: 160), () async {
      try {
        final list = await widget.names
            .titles(loc.query, exact: loc.exact, scope: loc.scope);
        if (!mounted || generation != id) return;
        hits.addAll(
            list.where((h) => loc.scope.isEmpty || h.place.book == loc.scope));
        rebuildResults();
        if (submit && hits.isNotEmpty) {
          choose(hits.first);
          return;
        }
        if (!loc.titlesOnly) {
          stream = StreamIterator(widget.names.passages(
              loc.query, readerLanguages(widget.corpus),
              book: loc.scope.isEmpty ? null : loc.scope,
              exact: loc.exact,
              only: loc.searchLanguage));
          setState(() {});
          await more(id);
          while (mounted &&
              id == generation &&
              !failed &&
              stream != null &&
              loc.match.isNotEmpty &&
              hits.length < loc.resultCount &&
              !hits.any((h) => h.place.key == loc.match)) {
            await more(id);
          }
          if (mounted && id == generation) restoreMatch();
        } else {
          setState(() => busy = false);
          restoreMatch();
        }
      } catch (_) {
        if (mounted && generation == id) {
          setState(() {
            failed = true;
            busy = false;
          });
        }
      }
    });
  }

  Future<void> more(int id) async {
    final batch = stream!;
    setState(() => busy = true);
    try {
      final available = await batch.moveNext();
      if (!mounted || id != generation) return;
      if (available) {
        hits.addAll(batch.current);
        rebuildResults();
        if (submit && hits.isNotEmpty) {
          choose(hits.first);
          return;
        }
      } else {
        stream = null;
      }
    } catch (_) {
      if (mounted && generation == id) failed = true;
    }
    if (mounted && generation == id) setState(() => busy = false);
  }

  void preview(Passage h, int start) {
    final p = context.paper;
    final future =
        widget.corpus.read(h.place, count: 5, language: h.matchLanguage);
    showModalBottomSheet(
        context: context,
        showDragHandle: true,
        useSafeArea: true,
        isScrollControlled: true,
        builder: (c) => SafeArea(
            child: ConstrainedBox(
                constraints: BoxConstraints(
                    maxHeight: MediaQuery.sizeOf(c).height * .7, maxWidth: 680),
                child: Column(children: [
                  Text(h.place.key, style: p.style('ui/address', p.action)),
                  Expanded(
                      child: FutureBuilder(
                          future: future,
                          builder: (c, result) {
                            if (result.hasError) {
                              return const Center(
                                  child: Text('Preview unavailable'));
                            }
                            if (!result.hasData) {
                              return const Center(
                                  child: CircularProgressIndicator());
                            }
                            return ListView(
                                padding: const EdgeInsets.all(24),
                                children: [
                                  for (final line in result.data!)
                                    Padding(
                                        padding:
                                            const EdgeInsets.only(bottom: 16),
                                        child: Text(
                                            line.translation.isEmpty
                                                ? line.pali
                                                : line.translation,
                                            style: p.style('pair/pali')))
                                ]);
                          })),
                  Wrap(children: [
                    TextButton(
                        onPressed: () {
                          Navigator.pop(c);
                          choose(h, start);
                        },
                        child: const Text('Open passage')),
                    TextButton(
                        onPressed: () {
                          Navigator.pop(c);
                          widget.session.open(
                              Location(h.place, h.place.book)
                                ..standalone = widget.session
                                    .needsStandalone(h.matchLanguage)
                                ..language = h.matchLanguage,
                              newTab: true);
                        },
                        child: const Text('Open in new tab'))
                  ])
                ]))));
  }

  void choose(Passage h, [int start = -1]) {
    loc.hitOffset = start;
    loc.resultCount = hits.length;
    loc.match = h.place.key;
    widget.onOpen(h.place, language: h.heading ? null : h.matchLanguage);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    Widget chip(String label, bool on, VoidCallback tap) => FilterChip(
        label: Text(label),
        selected: on,
        selectedColor: p.selected,
        onSelected: (_) => tap());
    return Center(
        child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 840),
            child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(children: [
                  TextField(
                      controller: input,
                      autofocus: true,
                      onChanged: (_) => schedule(),
                      onSubmitted: (_) {
                        if (hits.isNotEmpty) {
                          choose(hits.first);
                        } else if (busy) {
                          submit = true;
                        }
                      },
                      decoration: InputDecoration(
                          hintText: 'Address or full text',
                          prefixIcon: const Padding(
                              padding: EdgeInsets.all(13),
                              child: Glyph('Search')),
                          suffixIcon: Tool('Close', 'Clear', () {
                            input.clear();
                            schedule();
                          }))),
                  SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(children: [
                        chip('Titles only', loc.titlesOnly, () {
                          loc.titlesOnly = !loc.titlesOnly;
                          schedule();
                        }),
                        chip(
                            'Concordance',
                            loc.aligned,
                            () => setState(() {
                                  loc.aligned = !loc.aligned;
                                  rebuildResults();
                                  widget.session.changed(notify: false);
                                })),
                        if (loc.aligned)
                          chip(
                              'Sort by following text',
                              loc.following,
                              () => setState(() {
                                    loc.following = !loc.following;
                                    rebuildResults();
                                    widget.session.changed(notify: false);
                                  })),
                        chip('Exact marks', loc.exact, () {
                          loc.exact = !loc.exact;
                          schedule();
                        }),
                        for (final lang in readerLanguages(widget.corpus))
                          chip(languageName(lang), loc.searchLanguage == lang,
                              () {
                            loc.searchLanguage =
                                loc.searchLanguage == lang ? '' : lang;
                            schedule();
                          }),
                        chip('This volume', loc.scope.isNotEmpty, () {
                          loc.scope = loc.scope.isEmpty ? loc.place.book : '';
                          schedule();
                        })
                      ])),
                  if (busy) const LinearProgressIndicator(),
                  Expanded(
                      child: loc.query.trim().isEmpty
                          ? ListView(children: [
                              Text('Recent destinations',
                                  style: p.style('ui/label', p.muted)),
                              for (final item
                                  in widget.session.history.take(12))
                                ListTile(
                                    title: Text(item.title),
                                    onTap: () => widget.onOpen(item.place)),
                              if (widget.session.history.isEmpty)
                                ListTile(
                                    title: const Text('Return to reading'),
                                    onTap: () => widget.onOpen(loc.place))
                            ])
                          : ScrollablePositionedList.builder(
                              itemScrollController: resultScroll,
                              itemCount: results.length + 1,
                              itemBuilder: (context, i) {
                                if (i == results.length) {
                                  if (failed) {
                                    return TextButton(
                                        onPressed: schedule,
                                        child: const Text(
                                            'Search failed · Retry'));
                                  }
                                  if (busy) return const SizedBox.shrink();
                                  if (stream != null) {
                                    return TextButton(
                                        onPressed: () => more(generation),
                                        child: const Text('More passages'));
                                  }
                                  return Semantics(
                                      liveRegion: true,
                                      child: Center(
                                          child: Text(hits.isEmpty
                                              ? 'No matches. Try fewer words.'
                                              : '${results.length} matches')));
                                }
                                final (h, start) = results[i];
                                final q = loc.query.trim();

                                final style = p.style(
                                    h.heading ? 'ui/address' : 'pair/pali');
                                Widget excerpt = Text(
                                    h.heading
                                        ? widget.names
                                            .displayHit(h.pali, h.place)
                                        : h.pali,
                                    style: style);
                                if (!h.heading &&
                                    start >= 0 &&
                                    start + q.length <= h.pali.length) {
                                  final left = h.pali.substring(0, start),
                                      right =
                                          h.pali.substring(start + q.length);
                                  final center = TextSpan(
                                      text: h.pali
                                          .substring(start, start + q.length),
                                      style: style.copyWith(
                                          color: p.action,
                                          decoration:
                                              TextDecoration.underline));
                                  excerpt = loc.aligned && !h.heading
                                      ? Row(children: [
                                          Expanded(
                                              child: Text(left,
                                                  textDirection:
                                                      TextDirection.rtl,
                                                  textAlign: TextAlign.left,
                                                  maxLines: 1,
                                                  style: style)),
                                          Flexible(child: Text.rich(center)),
                                          Expanded(
                                              child: Text(right,
                                                  maxLines: 1, style: style))
                                        ])
                                      : Text.rich(TextSpan(
                                          style: style,
                                          children: [
                                              TextSpan(text: left),
                                              center,
                                              TextSpan(text: right)
                                            ]));
                                }
                                return ListTile(
                                    selected: loc.match == h.place.key &&
                                        (!loc.aligned ||
                                            start == loc.hitOffset),
                                    selectedTileColor: p.selected,
                                    title: Text(
                                        '${h.place.book}   ·   ${h.place.para}.${h.place.line}',
                                        style: p.style('ui/label', p.muted)),
                                    subtitle: excerpt,
                                    onLongPress: () => preview(h, start),
                                    trailing: Tool('More', 'Preview passage',
                                        () => preview(h, start)),
                                    onTap: () => choose(h, start));
                              }))
                ]))));
  }
}
