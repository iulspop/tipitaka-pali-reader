part of 'workspace.dart';

// Compact display labels only. Navigation and history use the original IDs.
String _compactReference(String ref, String book, String title) {
  if (ref.isNotEmpty) return ref.length > 7 ? ref.replaceAll(' ', '') : ref;
  const guides = {
    'annya_chant_daily': 'DC',
    'annya_chant_meditators': 'CM',
    'annya_chant_safeguards': 'SR',
    'annya_iit_chants': 'IIT',
    'annya_sbs_chants': 'SBS',
    'annya_chant_dhammayut': 'DhG',
    'annya_chant_nissarana': 'NV',
    'annya_chant_nauyana': 'NU',
    'annya_chant_bhavana': 'BV',
  };
  if (guides[book] case final code?) return code;
  if (book.length <= 7 && !book.contains('_')) return book;
  final words = title.split(RegExp(r'[\s_-]+')).where((w) => w.isNotEmpty);
  if (words.length > 1) {
    return words.take(4).map((w) => w.characters.first).join().toUpperCase();
  }
  return (words.firstOrNull ?? book).characters.take(4).join();
}

extension _Navigation on _WorkspaceState {
  void toggleLibrary() {
    if (scaffold.currentState?.isDrawerOpen == true) {
      scaffold.currentState!.closeDrawer();
      return;
    }
    if (wide && loc.layout != Layout.split && fitsLibrary) {
      if (blankTab) {
        newTabLibrary = !newTabLibrary;
      } else {
        library = !library;
      }
      refresh();
    } else {
      scaffold.currentState?.openDrawer();
    }
  }

  Future<T?> panel<T>(String title, WidgetBuilder builder,
      {bool floating = false}) {
    final ctx = scaffold.currentContext!;
    Widget content(BuildContext context) => SafeArea(
        child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Row(children: [
                Expanded(
                    child: Text(readerLabel(context, title),
                        style: p.style('reader/section-mobile', p.action))),
                Tool('Close', 'Close', () => Navigator.pop(context))
              ]),
              const SizedBox(height: 8),
              builder(context)
            ])));
    if (!phone || floating) {
      return showDialog<T>(
          context: ctx,
          builder: (c) => Dialog(
              alignment: floating && phone ? Alignment.bottomCenter : null,
              insetPadding: const EdgeInsets.all(12),
              child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 480),
                  child: selectable(content(c)))));
    }
    return showModalBottomSheet<T>(
        context: ctx,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (c) => Padding(
            padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(c).bottom),
            child: selectable(content(c))));
  }

  Widget option(BuildContext c, String title, VoidCallback action,
          {String? icon, String? detail}) =>
      ListTile(
          leading: icon == null ? null : Glyph(icon),
          title: Text(readerLabel(c, title)),
          subtitle: detail == null ? null : Text(detail),
          onTap: () {
            Navigator.pop(c);
            action();
          });
  void nearby() {
    final current = section!.path.where((b) => b.ref.isNotEmpty).lastOrNull;
    if (current == null) {
      sections();
      return;
    }
    final all = current.parent!.children.where((b) => b.place != null).toList();
    final start =
        (all.indexOf(current) - 1).clamp(0, math.max(0, all.length - 4));
    final control = DraggableScrollableController();
    showModalBottomSheet(
        context: scaffold.currentContext!,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (c) => DraggableScrollableSheet(
            controller: control,
            expand: false,
            initialChildSize: .51,
            maxChildSize: .94,
            snap: true,
            builder: (c, scroll) => LayoutBuilder(builder: (c, box) {
                  final full =
                      box.maxHeight > MediaQuery.sizeOf(c).height * .65;
                  return ListView(controller: scroll, children: [
                    const Center(child: Icon(Icons.drag_handle)),
                    for (final n
                        in full ? all : all.skip(start.toInt()).take(4))
                      option(c, names.title(n), () => open(n.place!),
                          icon: n == current ? 'Check' : null),
                    if (!full && all.length > 4)
                      TextButton(
                          onPressed: () => MediaQuery.disableAnimationsOf(c)
                              ? control.jumpTo(.94)
                              : control.animateTo(.94,
                                  duration: const Duration(milliseconds: 220),
                                  curve: Curves.easeOut),
                          child: Text('All ${all.length}')),
                    option(c, 'Library', toggleLibrary, icon: 'Library')
                  ]);
                }))).whenComplete(control.dispose);
  }

  // 03A · Monastery (89:208025). Preserve the outer gutters at desktop
  // widths and let the path give way to the current document first.
  Widget header() {
    final path = (linkedFrom ?? section)?.path.skip(1).toList() ?? <Branch>[];
    final discourse = path.lastIndexWhere((b) => b.isDocument);
    if (discourse >= 0) path.length = discourse + 1;
    if (simpleTree &&
        path.length > 3 &&
        path[1].simplifiesChildren &&
        path.last.isDocument) {
      path.removeRange(2, path.length - 1);
    }
    if (linkedFrom != null && section != null) path.add(section!);
    final title = loc.searching
        ? loc.page?.title ?? 'Search or enter address'
        : linkedFrom != null
            ? "${names.label(corpus.records[loc.place.book]!['category'] as String)} · ${names.title(path.last)}"
            : path.isEmpty
                ? loc.title
                : names.title(path.last);
    final paper = p.mode == TprMode.paper;
    final scaler = MediaQuery.textScalerOf(context);
    final fieldHeight = math.max(40.0, scaler.scale(16) * 1.25 + 12);
    final roomy = wide && width >= 1240;
    final actionGap = SizedBox(width: roomy ? 13 : 2);
    final disabled = paper ? const Color(0xffd6c9af) : p.muted;
    final canBack = s.canBack || word != null;
    Widget button(String label, VoidCallback? action, Widget icon,
            {double size = 44}) =>
        SizedBox.square(
            key: menuAnchors[label],
            dimension: size,
            child: IconButton(
                tooltip: label == 'Library'
                    ? "${readerLabel(context, label)} (${_isMacOS ? '⌘B' : 'Ctrl+B'})"
                    : readerLabel(context, label),
                onPressed: action,
                style: IconButton.styleFrom(
                    padding: EdgeInsets.zero,
                    minimumSize: Size.zero,
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8))),
                icon: icon));
    Widget panelIcon(bool split) => _ToolbarIcon(
        'M${split ? 12 : 9} 4v16 M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3Z',
        color: split ? p.ink : p.action);
    return Column(children: [
      _LacquerStrip(
          searchKey: tabSearchKey,
          session: s,
          findTabs: tabs,
          options: tabMenu,
          wide: wide),
      selectable(Container(
          key: const ValueKey('Reader toolbar'),
          height: fieldHeight + 22,
          color: p.page,
          foregroundDecoration: BoxDecoration(
              border: Border(
                  bottom: BorderSide(
                      color: paper ? const Color(0xffeae0d0) : p.rule))),
          child: Row(children: [
            SizedBox(width: roomy ? 16 : 6),
            button(
                'Library',
                toggleLibrary,
                Container(
                    width: 38,
                    height: 34,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                        color: pinned && !immersive ? p.selected : null,
                        borderRadius: BorderRadius.circular(8)),
                    child: panelIcon(false))),
            if (roomy) ...[
              const SizedBox(width: 15),
              Container(
                  width: 1,
                  height: 22,
                  color: paper ? const Color(0xffddcfbb) : p.rule),
              const SizedBox(width: 13)
            ],
            button(
                'Back',
                canBack ? back : null,
                _ToolbarIcon('M15.5 5l-7 7 7 7',
                    color: canBack ? p.ink : disabled, stroke: 1.8),
                size: 40),
            button(
                'Forward',
                s.canForward ? s.forward : null,
                _ToolbarIcon('M8.5 5l7 7-7 7',
                    color: s.canForward ? p.ink : disabled, stroke: 1.8),
                size: 40),
            SizedBox(width: roomy ? 11 : 6),
            Expanded(
                child: SizedBox(
                    key: const ValueKey("Canonical address"),
                    height: fieldHeight,
                    child: Material(
                        key: addressAnchor,
                        color: paper ? const Color(0xfff5f0e6) : p.note,
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10),
                            side: BorderSide(
                                color:
                                    paper ? const Color(0xffe4d9c5) : p.rule)),
                        clipBehavior: Clip.antiAlias,
                        child: LayoutBuilder(
                            builder: (context, bounds) => Row(children: [
                                  const SizedBox(width: 7),
                                  if (width >= 740 &&
                                      path.length > 1 &&
                                      !loc.searching)
                                    ConstrainedBox(
                                        constraints: BoxConstraints(
                                            maxWidth: math.max(
                                                bounds.maxWidth * .45,
                                                bounds.maxWidth - 300)),
                                        child: SingleChildScrollView(
                                            scrollDirection: Axis.horizontal,
                                            reverse: true,
                                            child: Row(children: [
                                              for (final b in path
                                                  .take(path.length - 1)) ...[
                                                _AddressLevel(
                                                    key: ObjectKey(b),
                                                    names: names,
                                                    simplifiedRows: simpleTree
                                                        ? simplifiedRows
                                                        : null,
                                                    segment: b,
                                                    corpus: corpus,
                                                    path: path,
                                                    onOpen: open),
                                                _ToolbarIcon('M10 8l4 4-4 4',
                                                    color: p.muted, width: 14),
                                              ]
                                            ]))),
                                  Expanded(
                                      child: InkWell(
                                          onTap: showPalette,
                                          child: Padding(
                                              padding: EdgeInsets.only(
                                                  left: 11,
                                                  right: roomy ? 25 : 14),
                                              child: Row(children: [
                                                Expanded(
                                                    child: Text(title,
                                                        style: p
                                                            .style(
                                                                'ui/address',
                                                                loc.searching
                                                                    ? p.muted
                                                                    : p.ink)
                                                            .copyWith(
                                                                fontSize: 16,
                                                                height: 1.25),
                                                        maxLines: 1,
                                                        overflow: TextOverflow
                                                            .ellipsis)),
                                                if (wide &&
                                                    scaler.scale(13) <= 19) ...[
                                                  const SizedBox(width: 12),
                                                  Text(
                                                      _isMacOS
                                                          ? '⌘ L'
                                                          : 'Ctrl L',
                                                      style: p
                                                          .style('ui/label',
                                                              p.muted)
                                                          .copyWith(
                                                              height: 16 / 13))
                                                ]
                                              ])))),
                                ]))))),
            if (wide) ...[
              SizedBox(width: roomy ? 15 : 5),
              button('Reading layout', layoutMenu, panelIcon(true)),
            ],
            actionGap,
            button(
                'Appearance',
                appearance,
                FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text('Aa',
                        style: p.style('ui/address').copyWith(
                            fontSize: 19,
                            height: 24 / 19,
                            fontWeight: FontWeight.w500)))),
            actionGap,
            button(
                'Listen',
                lines.isEmpty
                    ? null
                    : playing
                        ? pause
                        : play,
                Container(
                    width: 38,
                    height: 34,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                        color: player ? p.selected : null,
                        borderRadius: BorderRadius.circular(8)),
                    child: Glyph('Listen', color: player ? p.action : p.ink))),
            if (wide) ...[
              actionGap,
              button(
                  'Bookmark',
                  () => save('Bookmark'),
                  _ToolbarIcon('M5 3h14v18l-7-5-7 5Z',
                      color: p.ink, stroke: 1.6))
            ],
            actionGap,
            button('More', more, Glyph('More', color: p.muted, size: 18)),
            SizedBox(width: roomy ? 49 : 6)
          ])))
    ]);
  }

  Widget aa({Color? color}) => TextButton(
      style: TextButton.styleFrom(
          minimumSize: const Size.square(44), padding: EdgeInsets.zero),
      onPressed: appearance,
      child: Text('Aa', style: p.style('ui/address', color ?? p.action)));
  Widget footer() {
    final ref = section?.path.lastWhere((b) => b.ref.isNotEmpty,
            orElse: () => section!).ref ?? '';
    String address() {
      if (loc.searching) return loc.page?.title ?? 'Search';
      final title = section == null ? loc.title : names.title(section!.libraryEntry);
      if (kIsWeb && ref.isNotEmpty) {
        final prefix = RegExp('^${RegExp.escape(ref)}' r'\s+');
        return title.replaceFirst(prefix, '');
      }
      return title.replaceFirst(RegExp(r'^[A-Z]+ \d+  '), '');
    }

    return Column(children: [
        if (!player && searchTrail != null)
          Padding(padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 5),
              child: searchDock(searchTrail!))
        else if (!player)
          Container(
              margin: const EdgeInsets.symmetric(horizontal: 14, vertical: 5),
              decoration: BoxDecoration(
                  color: p.bar,
                  borderRadius: BorderRadius.circular(28),
                  boxShadow: const [
                    BoxShadow(
                        blurRadius: 9,
                        color: Color(0x22000000),
                        offset: Offset(0, 3))
                  ]),
              child: Row(children: [
                if (section != null)
                  ConstrainedBox(
                      constraints: BoxConstraints(maxWidth: math.min(94, width * .25)),
                      child: TextButton(
                          onPressed: nearby,
                          style: kIsWeb
                              ? TextButton.styleFrom(
                                  padding: const EdgeInsets.fromLTRB(14, 8, 0, 8))
                              : null,
                          child: Row(mainAxisSize: MainAxisSize.min, children: [
                            Flexible(
                                child: Text(
                                    _compactReference(ref, loc.place.book,
                                        corpus.books[loc.place.book]?.label ?? address()),
                                    semanticsLabel: ref.isEmpty ? 'Sections for ${address()}' : ref,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: p.style('ui/label', p.gold))),
                            Icon(Icons.keyboard_arrow_down,
                                size: 16, color: p.gold)
                          ]))),
                Expanded(
                    child: InkWell(
                        onTap: showPalette,
                        child: Padding(
                            padding: kIsWeb && section == null
                                ? const EdgeInsets.fromLTRB(20, 8, 8, 8)
                                : const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
                            child: Text(
                                address(),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: p.style('ui/address', p.inverse))))),
                Tool('Listen', 'Listen', play, color: p.gold),
                aa(color: p.inverse),
                const SizedBox(width: 6)
              ])),
        Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
          Tool('Back', 'Back', s.canBack || word != null ? back : null),
          Tool('Forward', 'Forward', s.canForward ? s.forward : null),
          Tool('Library', 'Library', toggleLibrary),
          TextButton(
              onPressed: tabs,
              child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(5),
                      border: Border.all(color: p.action)),
                  child: Text('${s.tabs.length}'))),
          if (kIsWeb) chatButton(compact: true),
          Tool('More', 'More', more)
        ])
      ]);
  }

  void sections({Branch? target}) {
    if (section == null) return;
    final ctx = scaffold.currentContext!;
    Widget outline(BuildContext c) => Material(
        color: p.page,
        elevation: 8,
        shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: BorderSide(color: p.rule)),
        clipBehavior: Clip.antiAlias,
        child: documentContents(c, target: target));
    if (phone) {
      showModalBottomSheet<void>(
          context: ctx,
          isScrollControlled: true,
          useSafeArea: true,
          backgroundColor: Colors.transparent,
          builder: (c) => FractionallySizedBox(
              heightFactor: .82,
              child: Padding(
                  padding: EdgeInsets.only(
                      bottom: MediaQuery.viewInsetsOf(c).bottom),
                  child: SafeArea(child: selectable(outline(c))))));
      return;
    }
    showDialog<void>(
        context: ctx,
        barrierColor: Colors.transparent,
        useSafeArea: false,
        builder: (c) => Padding(
            padding: const EdgeInsets.all(12),
            child: Center(
                child: SizedBox(
                    key: const ValueKey('document-find-panel'),
                    width: 480,
                    height: 600,
                    child: selectable(outline(c))))));
  }

  // 01C · Tab actions and group name (43:14850, 43:14822).
  void tabMenu(Document t, [Rect? anchor]) {
    final ctx = scaffold.currentContext!;
    final box = tabSearchKey.currentContext?.findRenderObject() as RenderBox?;
    final bounds = anchor ??
        (box == null ? null : box.localToGlobal(Offset.zero) & box.size);
    final mobile = phone;
    final ref =
        _documentTitle.firstMatch(t.current.title)?[1] ?? t.current.title;
    final index = s.tabs.indexOf(t);
    var editing = false;
    var name = t.group;

    Widget surface(BuildContext context) =>
        StatefulBuilder(builder: (c, change) {
          void apply(VoidCallback action) {
            Navigator.pop(c);
            if (mounted && s.tabs.contains(t)) action();
          }

          void save() => apply(() => s.group(t, name));
          Widget action(String label, VoidCallback callback) => InkWell(
              onTap: callback,
              child: Container(
                  constraints: const BoxConstraints(minHeight: 46),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 21, vertical: 8),
                  child: Row(children: [
                    Expanded(
                        child: Text(label,
                            style: p
                                .style('ui/body')
                                .copyWith(fontSize: 16, height: 1.4))),
                    Glyph('Forward', size: 14, color: p.muted)
                  ])));
          return Material(
              key: const ValueKey('Tab actions'),
              color: p.page,
              shape: RoundedRectangleBorder(
                  side: BorderSide(color: p.rule),
                  borderRadius: BorderRadius.circular(14)),
              clipBehavior: Clip.antiAlias,
              elevation: 10,
              shadowColor: const Color(0x55352a20),
              child: SingleChildScrollView(
                  padding: const EdgeInsets.only(top: 19, bottom: 20),
                  child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Padding(
                            padding: const EdgeInsets.fromLTRB(21, 0, 21, 10),
                            child: Text(
                                editing
                                    ? 'GROUP NAME'
                                    : '${ref.toUpperCase()}   /   TAB ACTIONS',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: p.style('ui/label', p.action).copyWith(
                                    fontSize: 12,
                                    letterSpacing: 1.2,
                                    height: 1.4))),
                        if (editing) ...[
                          Padding(
                              padding:
                                  const EdgeInsets.symmetric(horizontal: 20),
                              child: TextFormField(
                                  autofocus: true,
                                  initialValue: name,
                                  style: p
                                      .style('ui/tab', p.action)
                                      .copyWith(fontSize: 18),
                                  decoration: InputDecoration(
                                      hintText: 'Group name',
                                      filled: true,
                                      fillColor: p.note,
                                      border: OutlineInputBorder(
                                          borderRadius:
                                              BorderRadius.circular(6),
                                          borderSide: BorderSide.none)),
                                  onChanged: (value) => name = value,
                                  onFieldSubmitted: (_) => save())),
                          Padding(
                              padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
                              child: Row(
                                  mainAxisAlignment: MainAxisAlignment.end,
                                  children: [
                                    TextButton(
                                        onPressed: () =>
                                            change(() => editing = false),
                                        child: const Text('Cancel')),
                                    TextButton(
                                        onPressed: save,
                                        child: const Text('Done'))
                                  ]))
                        ] else ...[
                          action(t.pinned ? 'Unpin tab' : 'Pin tab',
                              () => apply(() => s.pin(t))),
                          if (!mobile &&
                              index > 0 &&
                              s.tabs[index - 1].pinned == t.pinned)
                            action('Move left',
                                () => apply(() => s.move(t, index - 1))),
                          if (!mobile &&
                              index + 1 < s.tabs.length &&
                              s.tabs[index + 1].pinned == t.pinned)
                            action('Move right',
                                () => apply(() => s.move(t, index + 1))),
                          action(
                              t.group.isEmpty
                                  ? 'Name this group'
                                  : 'Change group',
                              () => change(() => editing = true)),
                          if (t.group.isNotEmpty)
                            action('Remove from group',
                                () => apply(() => s.group(t, ''))),
                          if (!mobile && !t.current.searching)
                            action(
                                'Read side by side',
                                () => apply(() {
                                      if (t != s.tab) s.select(t);
                                      layoutMenu(preferSplit: true);
                                    })),
                          if (ReaderWindows.enabled)
                            action(
                                'Move to new window',
                                () => apply(() async {
                                      try {
                                        await ReaderWindows.detach(t, s);
                                      } catch (_) {
                                        message(
                                            'Unable to open another window.');
                                      }
                                    })),
                          action(
                              'Duplicate tab',
                              () => apply(() =>
                                  s.open(t.current.copy(), newTab: true))),
                          action('Close tab', () => apply(() => s.close(t))),
                        ]
                      ])));
        });
    if (mobile) {
      showModalBottomSheet<void>(
          context: ctx,
          isScrollControlled: true,
          useSafeArea: true,
          backgroundColor: Colors.transparent,
          builder: (c) => SafeArea(
              top: false,
              child: Padding(
                  padding: EdgeInsets.fromLTRB(
                      12, 8, 12, 12 + MediaQuery.viewInsetsOf(c).bottom),
                  child: selectable(surface(c)))));
      return;
    }
    showDialog<void>(
        context: ctx,
        barrierColor: Colors.transparent,
        useSafeArea: false,
        builder: (c) {
          final size = MediaQuery.sizeOf(c);
          final left = ((bounds?.left ?? 0.0) + 9)
              .clamp(8.0, math.max(8.0, size.width - 318));
          return Padding(
              padding: EdgeInsets.fromLTRB(
                  left.toDouble(), bounds?.bottom ?? 46, 8, 12),
              child: Align(
                  alignment: Alignment.topLeft,
                  child: SizedBox(width: 310, child: selectable(surface(c)))));
        });
  }

  void tabs() {
    if (!phone) {
      final box = tabSearchKey.currentContext?.findRenderObject();
      if (box is! RenderBox || tabSearchOpen) return;
      tabSearchOpen = true;
      final anchor = box.localToGlobal(Offset(8, box.size.height - 3));
      showDialog<void>(
              context: scaffold.currentContext!,
              barrierColor: Colors.transparent,
              useSafeArea: false,
              builder: (c) => Padding(
                  padding: EdgeInsets.fromLTRB(anchor.dx, anchor.dy, 8, 12),
                  child: Align(
                      alignment: Alignment.topLeft,
                      child: _TabSearch(s, tabMenu))))
          .whenComplete(() => tabSearchOpen = false);
      return;
    }
    if (kIsWeb) {
      showModalBottomSheet<void>(
          context: scaffold.currentContext!,
          isScrollControlled: true,
          useSafeArea: true,
          backgroundColor: Colors.transparent,
          builder: (_) => MobileTabs(s, recentTabs: recentTabs, names: names));
      return;
    }
    var query = '';
    final sheet = DraggableScrollableController();
    Document? pending;
    final excerpts = <Document, Future<List<Passage>>>{};
    Widget content(BuildContext c, ScrollController? controller, bool full,
        StateSetter change) {
      final list = s.tabs
          .where((t) =>
              fold('${t.group} ${t.current.title}').contains(fold(query)))
          .toList();
      Widget tile(Document t) => ListTile(
          selected: t == s.tab,
          selectedTileColor: p.selected,
          title: Text(t.current.title,
              maxLines: 2, overflow: TextOverflow.ellipsis),
          subtitle: t.group.isEmpty ? null : Text(t.group),
          onTap: () {
            Navigator.pop(c);
            s.select(t);
          },
          onLongPress: () {
            Navigator.pop(c);
            tabMenu(t);
          },
          trailing: Tool('Close', 'Close tab', () {
            pending = t;
            s.close(t);
            change(() {});
          }));
      final groups = <String, List<Document>>{};
      for (final t in list) {
        groups.putIfAbsent(t.pinned ? 'Pinned' : t.group, () => []).add(t);
      }
      Widget card(Document t) => DragTarget<Document>(
          onAcceptWithDetails: (d) {
            s.drop(d.data, t);
            change(() {});
          },
          builder: (ctx, over, _) => LongPressDraggable<Document>(
              data: t,
              feedback: Material(child: Text(t.current.title)),
              child: Card(
                  color: over.isNotEmpty || s.tab == t ? p.selected : p.note,
                  child: InkWell(
                      onTap: () {
                        Navigator.pop(c);
                        s.select(t);
                      },
                      child: Padding(
                          padding: const EdgeInsets.only(left: 12, bottom: 8),
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(children: [
                                  Expanded(
                                      child: Text(t.current.title,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style:
                                              p.style('ui/label', p.action))),
                                  Tool('Close', 'Close tab', () {
                                    pending = t;
                                    s.close(t);
                                    change(() {});
                                  })
                                ]),
                                Expanded(
                                    child: FutureBuilder(
                                        future: excerpts.putIfAbsent(
                                            t,
                                            () => corpus.read(t.current.place,
                                                count: 2)),
                                        builder: (context, snapshot) => Text(
                                            snapshot.data
                                                    ?.map((line) => line.pali)
                                                    .join(' ') ??
                                                '',
                                            maxLines: 4,
                                            overflow: TextOverflow.ellipsis,
                                            style:
                                                p.style('dictionary/note')))),
                                InkWell(
                                    onTap: () {
                                      Navigator.pop(c);
                                      tabMenu(t);
                                    },
                                    child: Text('Tab options',
                                        style: p.style('ui/label', p.action)))
                              ]))))));
      return ListView(
          controller: controller,
          padding: const EdgeInsets.all(14),
          children: [
            if (phone)
              Center(child: Container(width: 44, height: 4, color: p.rule)),
            Row(children: [
              Expanded(
                  child: TextField(
                      decoration:
                          const InputDecoration(hintText: 'Search tabs'),
                      onChanged: (v) => change(() => query = v))),
              if (phone)
                Tool(full ? 'Minus' : 'Tabs',
                    full ? 'Quick list' : 'Full overview', () {
                  if (MediaQuery.disableAnimationsOf(c)) {
                    sheet.jumpTo(full ? .46 : .96);
                    return;
                  }
                  sheet.animateTo(full ? .46 : .96,
                      duration: const Duration(milliseconds: 220),
                      curve: Curves.easeOut);
                }),
              Tool('Add', 'New tab', () {
                Navigator.pop(c);
                s.search(newTab: true);
              })
            ]),
            if (pending != null)
              TextButton(
                  onPressed: () {
                    s.restore(pending!);
                    change(() => pending = null);
                  },
                  child: const Text('Tab closed · Undo')),
            for (final g in groups.entries) ...[
              if (g.key.isNotEmpty)
                Text(g.key, style: p.style('ui/tab', p.action)),
              if (full)
                GridView(
                    gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                        crossAxisCount:
                            MediaQuery.textScalerOf(c).scale(16) > 20 ? 1 : 2,
                        mainAxisExtent: 206),
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    children: g.value.map(card).toList())
              else
                for (final t in g.value) tile(t)
            ],
            if (s.closed.isNotEmpty)
              Text('Recently closed', style: p.style('ui/label', p.muted)),
            for (final t in s.closed
                .where((t) => fold(t.current.title).contains(fold(query))))
              option(c, t.current.title, () => s.restore(t), icon: 'History')
          ]);
    }

    final ctx = scaffold.currentContext!;

    showModalBottomSheet(
        context: ctx,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (c) => DraggableScrollableSheet(
            controller: sheet,
            expand: false,
            snap: true,
            initialChildSize: .46,
            maxChildSize: .96,
            builder: (c, ctrl) => LayoutBuilder(
                builder: (c, box) => StatefulBuilder(
                    builder: (c, change) => content(
                        c,
                        ctrl,
                        box.maxHeight > MediaQuery.sizeOf(c).height * .68,
                        change))))).whenComplete(sheet.dispose);
  }
}

/// Browse a temporary path without changing the library or the reading tab.
class _AddressLevel extends StatefulWidget {
  final LibraryNames names;
  final Future<List<Branch>> Function(Branch)? simplifiedRows;
  final Branch segment;
  final List<Branch> path;
  final Corpus corpus;
  final ValueChanged<Place> onOpen;
  const _AddressLevel(
      {super.key,
      required this.names,
      required this.simplifiedRows,
      required this.segment,
      required this.path,
      required this.corpus,
      required this.onOpen});
  @override
  State<_AddressLevel> createState() => _AddressLevelState();
}

class _AddressLevelState extends State<_AddressLevel> {
  final controller = MenuController();
  late final trigger = FocusNode(onKeyEvent: (node, event) {
    if (controller.isOpen &&
        event.logicalKey == LogicalKeyboardKey.escape &&
        event is KeyDownEvent) {
      controller.close();
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  });
  @override
  void dispose() {
    trigger.dispose();
    super.dispose();
  }

  final trail = <Branch>[];
  final projected = <Branch, List<Branch>>{};
  Branch get parent {
    if (trail.isNotEmpty) return trail.last;
    final index = widget.path.indexOf(widget.segment);
    return index > 0 ? widget.path[index - 1] : widget.corpus.root;
  }

  String label(Branch n) =>
      widget.names.title(n).replaceFirst(RegExp(r'^\d+\.\s*'), '');
  String get heading {
    if (trail.isEmpty && widget.segment.label.endsWith(' Nikāya')) {
      return widget.names.label('Nikāya');
    }
    if (parent == widget.corpus.root) return widget.names.label('Piṭaka');
    return label(parent);
  }

  int generation = 0;
  bool waiting = false;
  Future<void> choose(Branch n, {bool initial = false}) async {
    final id = ++generation;
    final flatten = widget.simplifiedRows != null && n.simplifiesChildren;
    if (flatten || (n.level == 0 && n.place != null && !n.isDocument)) {
      setState(() => waiting = true);
      try {
        if (flatten) {
          final items = await widget.simplifiedRows!(n);
          if (!mounted || id != generation) return;
          projected[n] = items;
        } else {
          await widget.corpus.tree(n.place!.book);
        }
      } catch (_) {
        if (mounted && id == generation) {
          setState(() => waiting = false);
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
              content: Text('Could not load this volume. Try again.')));
        }
        return;
      }
    }
    if (!mounted || id != generation || !controller.isOpen) return;
    if (n.place != null && (n.children.isEmpty || n.isDocument)) {
      controller.close();
      widget.onOpen(n.place!);
    } else {
      setState(() {
        waiting = false;
        if (!initial) trail.add(n);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    final rows = controller.isOpen
        ? projected[parent] ??
            (widget.simplifiedRows != null && parent.simplifiesChildren
                ? const <Branch>[]
                : parent.children)
        : const <Branch>[];
    Widget item(Branch n) => MenuItemButton(
        key: ObjectKey(n),
        closeOnActivate: false,
        style: ButtonStyle(
            padding: const WidgetStatePropertyAll(
                EdgeInsets.symmetric(horizontal: 26)),
            minimumSize: const WidgetStatePropertyAll(Size(0, 50)),
            overlayColor: WidgetStatePropertyAll(p.selected)),
        onPressed: () => choose(n),
        trailingIcon: Row(mainAxisSize: MainAxisSize.min, children: [
          if (widget.path.contains(n))
            Glyph('Check', size: 16, color: p.action),
          if (n.ref.isEmpty && (n.level == 0 || n.children.isNotEmpty)) ...[
            const SizedBox(width: 8),
            Glyph('Forward', size: 16, color: p.muted)
          ]
        ]),
        child: Semantics(
            selected: widget.path.contains(n),
            child: Text(label(n),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: p
                    .style('library/section',
                        widget.path.contains(n) ? p.action : p.ink)
                    .copyWith(fontSize: 20, height: 29 / 20))));
    final title = Text(heading,
        style: p
            .style('ui/tab', p.action)
            .copyWith(fontSize: 18, height: 28 / 18));
    return MenuAnchor(
        controller: controller,
        childFocusNode: trigger,
        crossAxisUnconstrained: false,
        consumeOutsideTap: true,
        alignmentOffset: const Offset(-6, 2),
        onOpen: () {
          trigger.requestFocus();
          if (widget.simplifiedRows != null && parent.simplifiesChildren) {
            unawaited(choose(parent, initial: true));
          } else {
            setState(() {});
          }
        },
        onClose: () {
          generation++;
          if (mounted) {
            setState(() {
              trail.clear();
              projected.clear();
              waiting = false;
            });
          }
        },
        style: MenuStyle(
            backgroundColor: WidgetStatePropertyAll(p.page),
            surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
            shadowColor: const WidgetStatePropertyAll(Color(0x443D2815)),
            elevation: const WidgetStatePropertyAll(5),
            minimumSize: const WidgetStatePropertyAll(Size(367, 0)),
            maximumSize: WidgetStatePropertyAll(Size(
                367, math.min(520, MediaQuery.sizeOf(context).height * .68))),
            padding: const WidgetStatePropertyAll(EdgeInsets.only(bottom: 12)),
            shape: WidgetStatePropertyAll(RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(13))),
            side: WidgetStatePropertyAll(BorderSide(color: p.rule))),
        menuChildren: [
          Padding(
              padding: const EdgeInsets.fromLTRB(26, 18, 20, 12),
              child: trail.isEmpty
                  ? title
                  : InkWell(
                      onTap: () {
                        generation++;
                        setState(() {
                          waiting = false;
                          trail.removeLast();
                        });
                      },
                      child: Row(children: [
                        Glyph('Back', size: 16, color: p.action),
                        const SizedBox(width: 8),
                        Expanded(child: title)
                      ]))),
          Divider(
              height: 1,
              thickness: 1,
              indent: 23,
              endIndent: 23,
              color: p.rule),
          if (waiting) const LinearProgressIndicator(minHeight: 2),
          const SizedBox(height: 6),
          if (rows.length > 9)
            SizedBox(
                width: 367,
                height: math.min(430, MediaQuery.sizeOf(context).height * .52),
                child: ListView.builder(
                    key: ObjectKey(parent),
                    primary: false,
                    itemCount: rows.length,
                    itemBuilder: (_, index) => item(rows[index])))
          else
            for (final n in rows) item(n),
        ],
        builder: (c, menu, _) => TextButton(
            focusNode: trigger,
            style: TextButton.styleFrom(
                minimumSize: const Size(0, 38),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                padding: const EdgeInsets.symmetric(horizontal: 11),
                backgroundColor: menu.isOpen ? p.selected : null,
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(7))),
            onPressed: () => menu.isOpen ? menu.close() : menu.open(),
            child: Text(label(widget.segment),
                style: p
                    .style('ui/label', menu.isOpen ? p.action : p.muted)
                    .copyWith(fontSize: 14, height: 17 / 14))));
  }
}

class _ToolbarIcon extends StatelessWidget {
  const _ToolbarIcon(this.path,
      {required this.color, this.stroke = 1.5, this.width = 24});
  final String path;
  final Color color;
  final double stroke, width;
  @override
  Widget build(BuildContext context) => SizedBox(
      width: width,
      height: 24,
      child: SvgPicture.string(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="$path" fill="none" stroke="black" stroke-linecap="round" stroke-linejoin="round" stroke-width="$stroke"/></svg>',
          fit: BoxFit.cover,
          excludeFromSemantics: true,
          colorFilter: ColorFilter.mode(color, BlendMode.srcIn)));
}
