part of 'workspace.dart';

class _MobileLibrary extends StatefulWidget {
  const _MobileLibrary(this.workspace);
  final _WorkspaceState workspace;
  @override
  State<_MobileLibrary> createState() => _MobileLibraryState();
}

class _MobileLibraryState extends State<_MobileLibrary> {
  _WorkspaceState get w => widget.workspace;
  Paper get p => w.p;
  Branch get root => w.corpus.root;
  Branch? get current => (w.linkedFrom ?? w.section)?.libraryEntry;
  String title(Branch n) => libraryLabel(w.names.branch(n));
  final positions = ItemPositionsListener.create();
  final controller = ItemScrollController();
  final offsets = <Branch, int>{};
  final query = TextEditingController();
  Timer? debounce;
  int request = 0, start = 0;
  bool loading = false, searching = false, failed = false;
  late Branch folder;
  List<Branch> rows = [];
  List<(int, Branch)> chapters = [];
  List<Branch> hits = [];

  @override
  void initState() {
    super.initState();
    reset(collapse: false);
  }

  @override
  void dispose() {
    debounce?.cancel();
    query.dispose();
    super.dispose();
  }

  void reset({required bool collapse}) {
    if (!mounted) return;
    offsets.clear();
    final n = collapse ? null : current;
    final collection = w.simpleTree
        ? n?.path.where((b) => b.simplifiesChildren).firstOrNull
        : null;
    visit(collection ?? n?.parent ?? root, reveal: n);
  }

  int get first =>
      positions.itemPositions.value
          .where((i) => i.itemTrailingEdge > 0 && i.itemLeadingEdge < 1)
          .map((i) => i.index)
          .fold<int?>(null, (a, b) => a == null ? b : math.min(a, b)) ??
      start;
  void remember() {
    if (!loading && !searching && rows.isNotEmpty) offsets[folder] = first;
  }

  Future<void> visit(Branch n, {Branch? reveal, String? action}) async {
    final elapsed = Stopwatch()..start();
    final id = ++request;
    debounce?.cancel();
    setState(() {
      searching = false;
      query.clear();
      folder = n;
      failed = false;
      loading = true;
      rows = [];
      chapters = [];
    });
    try {
      if (n.place != null && n.level == 0 && !n.isLibraryDocument) {
        await w.corpus.tree(n.place!.book);
      }
      final simple = w.simpleTree && n.simplifiesChildren;
      final simplified = simple ? await w.simplifiedRows(n) : null;
      final items =
          simplified != null && simplified.isNotEmpty ? simplified : n.children;
      if (!mounted || id != request) return;
      if (reveal != null && simple && !items.contains(reveal)) {
        final parent = reveal.parent;
        if (parent != null && parent != n && !reveal.path.any(items.contains)) {
          return visit(parent, reveal: reveal, action: action);
        }
      }
      if (items.isEmpty && n.place != null && reveal == null) {
        open(n);
        return;
      }
      final groups = <(int, Branch)>[];
      if (simple) {
        for (var i = 0; i < items.length; i++) {
          final parent = items[i].parent;
          if (parent != null && (groups.isEmpty || groups.last.$2 != parent)) {
            groups.add((i, parent));
          }
        }
      }
      setState(() {
        rows = items;
        chapters = groups.length > 1 ? groups : [];
        start = (reveal == null
                ? offsets[n] ?? 0
                : items.indexWhere((b) => reveal.path.contains(b)))
            .clamp(0, math.max(0, items.length - 1));
        loading = false;
      });
      if (action != null) w.trackLibrary(action, elapsed: elapsed);
    } catch (_) {
      if (mounted && id == request) {
        if (action != null) w.trackLibrary(action, elapsed: elapsed, failed: true);
        setState(() {
          failed = true;
          loading = false;
        });
      }
    }
  }

  void close() => w.scaffold.currentState?.closeDrawer();
  void back() {
    if (searching) {
      ++request;
      debounce?.cancel();
      query.clear();
      setState(() {
        searching = false;
        failed = false;
        loading = false;
      });
    } else if (folder == root) {
      close();
    } else {
      remember();
      visit(folder.parent ?? root, action: 'back');
    }
  }

  void open(Branch n) =>
      w.openLibraryLink(n.place!, n.title, _TabTarget.current);
  void choose(Branch n) {
    if (n.isLibraryDocument ||
        (n.place != null && n.level > 0 && n.children.isEmpty)) {
      open(n);
    } else {
      remember();
      visit(n, action: 'enter');
    }
  }

  void search(String input) {
    final q = input.trim();
    final id = ++request;
    debounce?.cancel();
    setState(() {
      loading = q.isNotEmpty;
      hits = [];
      failed = false;
    });
    if (q.isEmpty) return;
    debounce = Timer(const Duration(milliseconds: 180), () async {
      try {
        final results = <Branch>{};
        void groups(Branch node) {
          if (node.place != null) return;
          if (node != root && w.names.matchesGroup(node, q)) results.add(node);
          node.children.forEach(groups);
        }

        groups(root);
        final matches = await w.names.titles(q, limit: 60);
        for (final hit in matches) {
          if (!mounted || request != id) return;
          results.add((await w.corpus.at(hit.place)).libraryEntry);
        }
        if (!mounted || request != id) return;
        setState(() {
          hits = results.toList();
          loading = false;
        });
      } catch (_) {
        if (mounted && request == id) {
          setState(() {
            failed = true;
            loading = false;
          });
        }
      }
    });
  }

  TextStyle serif(double size, {Color? color, bool italic = false}) =>
      TextStyle(
          fontFamily: 'TPR Serif',
          fontSize: size,
          height: 1.27,
          color: color ?? p.ink,
          fontStyle: italic ? FontStyle.italic : FontStyle.normal);
  TextStyle get small => p.style('ui/body', p.muted).copyWith(fontSize: 13);
  Widget heading(String s) => Padding(
      padding: const EdgeInsets.fromLTRB(20, 22, 20, 6),
      child: Text(s, style: serif(23, italic: true, color: p.action)));
  Widget get rule =>
      Divider(height: 1, indent: 20, endIndent: 20, color: p.rule);

  Widget header() {
    if (searching) {
      return Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 6, 8),
          child: Row(children: [
            Expanded(
                child: TextField(
                    controller: query,
                    autofocus: true,
                    onChanged: search,
                    style: p.style('ui/body').copyWith(fontSize: 16),
                    decoration: InputDecoration(
                        hintText: 'Title or reference',
                        prefixIcon: Icon(Icons.search, color: p.muted),
                        filled: true,
                        fillColor: p.note,
                        border: OutlineInputBorder(
                            borderSide: BorderSide.none,
                            borderRadius: BorderRadius.circular(14)),
                        suffixIcon: query.text.isEmpty
                            ? null
                            : Tool('Close', 'Clear', () {
                                query.clear();
                                search('');
                              })))),
            TextButton(
                onPressed: back,
                child: Text('Cancel', style: small.copyWith(color: p.action)))
          ]));
    }
    final home = folder == root;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Padding(
          padding: EdgeInsets.fromLTRB(home ? 20 : 4, 6, 10, 6),
          child: Row(children: [
            if (home) ...[
              SvgPicture.string(_bodhiMark,
                  height: 22,
                  colorFilter: ColorFilter.mode(p.action, BlendMode.srcIn)),
              const SizedBox(width: 9),
              Expanded(
                  child: Text('Library',
                      style: serif(30, color: p.action, italic: true)))
            ] else
              Expanded(
                  child: InkWell(
                      onTap: back,
                      child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: 44),
                          child: Row(children: [
                            Icon(Icons.chevron_left, color: p.action),
                            Expanded(
                                child: Text(
                                    folder.parent == root
                                        ? 'Library'
                                        : title(folder.parent!),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: small.copyWith(
                                        fontSize: 15, color: p.action)))
                          ])))),
            Tool(
                'Search',
                'Search library',
                loading || failed
                    ? null
                    : () {
                        remember();
                        start = first;
                        setState(() => searching = true);
                      },
                color: p.ink),
            w.libraryMenu(reset, mobile: true),
            Tool('Close', 'Close library', close, color: p.ink)
          ])),
      if (!home)
        Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
            child: Text(title(folder),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: serif(w.width < 350 ? 24 : 28,
                    color: p.action, italic: true))),
      rule,
      if (chapters.isNotEmpty)
        ValueListenableBuilder<Iterable<ItemPosition>>(
            valueListenable: positions.itemPositions,
            builder: (_, __, ___) {
              final top = first;
              final selected = chapters.lastIndexWhere((g) => g.$1 <= top);
              final index = selected < 0 ? 0 : selected;
              return InkWell(
                  onTap: () => jump(index),
                  child: Padding(
                      padding: const EdgeInsets.fromLTRB(20, 8, 14, 8),
                      child: Row(children: [
                        Expanded(
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                              if (range(index).isNotEmpty)
                                Text(range(index),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: small),
                              Text(title(chapters[index].$2),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: serif(17))
                            ])),
                        const SizedBox(width: 8),
                        Text('Chapters',
                            style: small.copyWith(
                                color: p.action, fontWeight: FontWeight.w500)),
                        Icon(Icons.expand_more, color: p.action, size: 20)
                      ])));
            })
    ]);
  }

  String range(int i) {
    final last =
        i + 1 < chapters.length ? chapters[i + 1].$1 - 1 : rows.length - 1;
    final from = rows[chapters[i].$1].ref, to = rows[last].ref;
    if (from.isEmpty || to.isEmpty || from == to) return from;
    return '$from – $to';
  }

  Future<T?> sheet<T>(String label, Widget body) => showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: p.note,
      showDragHandle: true,
      clipBehavior: Clip.antiAlias,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      builder: (c) => SafeArea(
          top: false,
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 10, 12),
                child: Row(children: [
                  Expanded(
                      child: Text(label,
                          style: serif(26, color: p.action, italic: true))),
                  Tool('Close', 'Close', () => Navigator.pop(c), color: p.muted)
                ])),
            Flexible(child: body)
          ])));

  Future<void> jump(int selected) async {
    final index = await sheet<int>(
        'Chapters',
        Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                  padding: const EdgeInsets.fromLTRB(20, 0, 20, 14),
                  child: Text(title(folder),
                      style: small,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis)),
              rule,
              Flexible(
                  child: SizedBox(
                      height: MediaQuery.sizeOf(context).height * .60,
                      child: ScrollablePositionedList.builder(
                          initialScrollIndex: selected,
                          padding: const EdgeInsets.symmetric(
                              vertical: 8, horizontal: 12),
                          itemCount: chapters.length,
                          itemBuilder: (c, i) {
                            final group = chapters[i];
                            final active = i == selected;
                            final refs = range(i);
                            // Keep the selected background and tap ripple inside the scrolling row.
                            return Material(
                                color: active ? p.selected : Colors.transparent,
                                borderRadius: BorderRadius.circular(12),
                                clipBehavior: Clip.antiAlias,
                                child: ListTile(
                                    contentPadding: const EdgeInsets.symmetric(
                                        horizontal: 12),
                                    selected: active,
                                    title: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          if (refs.isNotEmpty)
                                            Text(refs,
                                                style: small.copyWith(
                                                    color: active
                                                        ? p.action
                                                        : p.muted)),
                                          Text(title(group.$2),
                                              style: serif(18,
                                                  color: active
                                                      ? p.action
                                                      : p.ink)),
                                        ]),
                                    trailing: Icon(
                                        active
                                            ? Icons.check
                                            : Icons.chevron_right,
                                        size: 20,
                                        color: active ? p.action : p.muted),
                                    onTap: () => Navigator.pop(c, group.$1)));
                          })))
            ]));
    if (mounted && index != null && controller.isAttached) {
      controller.jumpTo(index: index);
    }
  }

  Future<void> related(Branch n, List<String> refs) async {
    final revision = w.revision;
    final choice = await sheet<(String, _TabTarget)>(
        'Related texts',
        ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(6, 0, 6, 20),
            children: [
              Padding(
                  padding: const EdgeInsets.fromLTRB(15, 0, 15, 18),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                            [n.ref, if (title(n) != n.label) n.label]
                                .where((s) => s.isNotEmpty)
                                .join('  ·  '),
                            style: small),
                        Text(title(n), style: serif(21))
                      ])),
              rule,
              for (final id in refs)
                Builder(builder: (c) {
                  final category = w.corpus.records[id]!['category'] as String;
                  final name = w.names.label(category);
                  void select(_TabTarget target) {
                    if (c.mounted) Navigator.pop(c, (id, target));
                  }
                  final row = ListTile(
                      leading: Icon(Icons.menu_book_outlined, color: p.action),
                      title: Text(name, style: serif(20)),
                      subtitle: Text(
                          name == category
                              ? w.corpus.books[id]!.label
                              : category,
                          style: serif(17, color: p.muted, italic: true)),
                      trailing: Icon(Icons.chevron_right, color: p.muted),
                      onTap: () => select(_TabTarget.current));
                  return w.libraryTextMenu(
                      row, () => select(_TabTarget.foreground));
                })
            ]));
    if (!mounted || choice == null || revision != w.revision) return;
    await w.openLibraryCompanion(n, choice.$1, choice.$2);
  }

  Widget tile(Branch n) {
    final active = folder != root && (current?.path.contains(n) ?? false);
    final refs = n.isDocument &&
            n.place != null &&
            (w.s.prefs.getBool(_Library._commentariesKey) ?? true)
        ? w.corpus.related(n.place!.book)
        : <String>[];
    final branch =
        !n.isLibraryDocument && (n.children.isNotEmpty || n.level == 0);
    final label = title(n);
    final alias =
        ((n.parent?.label == 'Sutta Piṭaka' && n.place == null) || searching) &&
            label != n.label;
    final code = const {
      'Dīgha Nikāya': 'DN',
      'Majjhima Nikāya': 'MN',
      'Saṃyutta Nikāya': 'SN',
      'Aṅguttara Nikāya': 'AN',
      'Khuddaka Nikāya': 'KN'
    }[n.label];
    final row = Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
        child: Material(
            color: active ? p.selected : Colors.transparent,
            borderRadius: BorderRadius.circular(12),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
                onTap: () => choose(n),
                child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 50),
                    child: Row(children: [
                      if (active && n.ref.isNotEmpty)
                        SizedBox(
                            width: 17,
                            height: 34,
                            child: Stack(children: [
                              Positioned(
                                  left: 5,
                                  top: 0,
                                  bottom: 0,
                                  child: Container(width: 2, color: p.action)),
                              Positioned(
                                  left: 3,
                                  top: 7,
                                  child: Container(
                                      width: 6,
                                      height: 6,
                                      decoration: BoxDecoration(
                                          color: p.action,
                                          shape: BoxShape.circle)))
                            ]))
                      else
                        const SizedBox(width: 10),
                      Expanded(
                          child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 11),
                              child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    if (n.ref.isNotEmpty)
                                      Text(n.ref,
                                          style: small.copyWith(
                                              color:
                                                  active ? p.action : p.muted)),
                                    Text(label,
                                        style: serif(19,
                                            color: active ? p.action : p.ink)),
                                    if (alias)
                                      Text(
                                          [if (code != null) code, n.label]
                                              .join("  ·  "),
                                          style: serif(16,
                                              italic: true, color: p.muted))
                                  ]))),
                      if (refs.isNotEmpty)
                        IconButton(
                            tooltip: 'Related texts',
                            onPressed: () => related(n, refs),
                            icon: Icon(Icons.layers_outlined,
                                size: 21, color: active ? p.action : p.muted))
                      else if (branch)
                        Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 10),
                            child: Icon(Icons.chevron_right, color: p.muted))
                      else
                        const SizedBox(width: 10)
                    ])))));
    return w.libraryText(n, row);
  }

  Widget home() {
    final resume = w.section?.libraryEntry;
    final primary = rows
        .where((n) => const {
              'Sutta Piṭaka',
              'Vinaya Piṭaka',
              'Abhidhamma Piṭaka'
            }.contains(n.label))
        .toList();
    final rest = rows.where((n) => !primary.contains(n));
    return ListView(
        key: const PageStorageKey('library-home'),
        padding: const EdgeInsets.only(bottom: 20),
        children: [
          if (resume != null) ...[
            Padding(
                padding: const EdgeInsets.fromLTRB(20, 20, 20, 10),
                child: Text('Continue reading', style: small)),
            Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Material(
                    color: p.selected,
                    borderRadius: BorderRadius.circular(14),
                    child: InkWell(
                        onTap: close,
                        borderRadius: BorderRadius.circular(14),
                        child: Padding(
                            padding: const EdgeInsets.all(15),
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  if (resume.ref.isNotEmpty)
                                    Text(resume.ref,
                                        style: small.copyWith(color: p.action)),
                                  Text(title(resume), style: serif(19)),
                                  if (w.lines.isNotEmpty && !w.continuous) ...[
                                    const SizedBox(height: 12),
                                    LinearProgressIndicator(
                                        value: (math.max(
                                                    0,
                                                    w.lines.indexWhere((l) =>
                                                        l.place.key ==
                                                        w.loc.place.key)) +
                                                w.loc.progress) /
                                            w.lines.length,
                                        minHeight: 3,
                                        color: p.action,
                                        backgroundColor: p.rule)
                                  ]
                                ])))))
          ],
          if (primary.isNotEmpty) heading('Tipiṭaka'),
          for (final n in primary) ...[tile(n), rule],
          if (rest.isNotEmpty) heading('Further reading'),
          for (final n in rest) ...[tile(n), rule]
        ]);
  }

  Widget results() {
    if (query.text.trim().isEmpty) {
      return Center(child: Text('Search by title or reference', style: small));
    }
    if (hits.isEmpty) {
      return Center(child: Text('No matching titles', style: small));
    }
    String normalize(String s) => s.toLowerCase().replaceAll(' ', '');
    final exact = hits
        .where((n) => normalize(n.ref) == normalize(query.text))
        .firstOrNull;
    final nearby = exact?.parent?.children
            .where((n) => n != exact && n.isLibraryDocument)
            .take(8)
            .toList() ??
        [];
    final others = hits.where((n) => n != exact && !nearby.contains(n));
    return ListView(key: ValueKey(query.text), children: [
      if (exact != null) ...[heading('Exact match'), tile(exact)],
      if (others.isNotEmpty) ...[heading('Results'), ...others.map(tile)],
      if (nearby.isNotEmpty) ...[
        heading('More in this chapter'),
        ...nearby.map(tile)
      ]
    ]);
  }

  Widget body() {
    if (loading) return const Center(child: CircularProgressIndicator());
    if (failed) {
      return Center(
          child: TextButton(
              onPressed: () => searching ? search(query.text) : visit(folder, action: 'enter'),
              child: const Text('Couldn’t load titles. Retry')));
    }
    if (searching) return results();
    if (folder == root) return home();
    if (rows.isEmpty) {
      return Center(child: Text('No titles available', style: small));
    }
    return ScrollablePositionedList.builder(
        key: ObjectKey(folder),
        itemScrollController: controller,
        itemPositionsListener: positions,
        initialScrollIndex: start,
        itemCount: rows.length,
        padding: const EdgeInsets.only(top: 6, bottom: 24),
        itemBuilder: (_, i) => Column(children: [
              if (i == 0 && folder.place != null)
                w.libraryText(
                    folder,
                    ListTile(
                        title: Text('Read from beginning',
                            style: small.copyWith(color: p.action)),
                        onTap: () => open(folder))),
              tile(rows[i]),
              rule
            ]));
  }

  @override
  Widget build(BuildContext context) => Material(
      color: p.page,
      child: GestureDetector(
          onHorizontalDragEnd: (details) {
            if ((details.primaryVelocity ?? 0) > 240) back();
          },
          child: Column(children: [header(), Expanded(child: body())])));
}
