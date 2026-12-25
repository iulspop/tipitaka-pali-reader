part of 'workspace.dart';

enum _TabView { quick, manage, history, search }

class MobileTabs extends StatefulWidget {
  const MobileTabs(this.session,
      {super.key, required this.recentTabs, required this.names});
  final Session session;
  final List<Document> recentTabs;
  final LibraryNames names;
  @override
  State<MobileTabs> createState() => _MobileTabsState();
}

class _MobileTabsState extends State<MobileTabs> {
  Session get s => widget.session;
  Paper get p => context.paper;
  var view = _TabView.quick;
  var previous = _TabView.quick;
  final collapsed = <String>{};
  final query = TextEditingController();
  final titles = <Location, String>{};
  VoidCallback? undo;
  String notice = '';
  bool blank(Document d) =>
      d.current.searching &&
      d.current.title == 'New tab' &&
      d.current.query.isEmpty &&
      d.trail.length == 1;
  String title(Document d) => titles[d.current] ?? d.current.title;
  TextStyle label([Color? color]) =>
      p.style('ui/body', color ?? p.muted).copyWith(fontSize: 13, height: 1.3);
  TextStyle serif(double size, {bool italic = false, Color? color}) =>
      TextStyle(
          fontFamily: 'TPR Serif',
          height: 1.24,
          fontSize: size,
          fontStyle: italic ? FontStyle.italic : FontStyle.normal,
          color: color ?? p.ink);
  Widget get rule =>
      Divider(color: p.rule, height: 1, indent: 20, endIndent: 20);

  @override
  void initState() {
    super.initState();
    for (final d in [...s.tabs, ...s.closed]) {
      final loc = d.current;
      if (!loc.searching) unawaited(resolve(loc));
    }
  }

  Future<void> resolve(Location loc) async {
    try {
      final n = (await widget.names.corpus.at(loc.place)).libraryEntry;
      if (mounted && n.isLibraryDocument) {
        setState(() => titles[loc] = widget.names.title(n));
      }
    } catch (_) {
      // The saved tab title remains available when offline.
    }
  }

  @override
  void dispose() {
    query.dispose();
    super.dispose();
  }

  void show(_TabView next) {
    if (next == _TabView.search || next == _TabView.history) previous = view;
    setState(() {
      view = next;
      query.clear();
    });
  }

  void dismiss() => Navigator.pop(context);
  void create() {
    dismiss();
    s.search(newTab: true);
  }

  void select(Document d) {
    dismiss();
    s.select(d);
  }

  void close(Document d) {
    final active = s.tab;
    final last = s.tabs.length == 1;
    s.close(d, remember: !blank(d));
    final placeholder = last ? s.tab : null;
    setState(() {
      notice = 'Tab closed';
      undo = () {
        s.restore(d);
        if (placeholder != null &&
            s.tabs.contains(placeholder) &&
            blank(placeholder)) {
          s.close(placeholder, remember: false);
        }
        if (active != d && s.tabs.contains(active)) s.select(active);
      };
    });
  }

  void restore(Document d) {
    final active = s.tab;
    final date = d.closedAt, index = d.closedIndex;
    final position = s.closed.indexOf(d);
    s.restore(d);
    setState(() {
      view = _TabView.manage;
      collapsed.clear();
      notice = 'Tab restored';
      undo = () {
        s.close(d, remember: false);
        d.closedAt = date;
        d.closedIndex = index;
        s.closed.insert(position.clamp(0, s.closed.length), d);
        if (s.tabs.contains(active)) s.select(active);
      };
    });
  }

  Future<void> options(Document d) async {
    final parts = _documentTitle.firstMatch(title(d));
    final action = await showModalBottomSheet<String>(
        context: context,
        backgroundColor: p.note,
        showDragHandle: true,
        useSafeArea: true,
        isScrollControlled: true,
        builder: (c) {
          Widget option(String key, String text, IconData icon) {
            final color =
                key == 'close' ? Theme.of(c).colorScheme.error : p.action;
            return ListTile(
                leading: Icon(icon, color: color, size: 21),
                title: Text(text,
                    style: serif(19, color: key == 'close' ? color : p.ink)),
                onTap: () => Navigator.pop(c, key));
          }

          return SafeArea(
              top: false,
              child: SingleChildScrollView(
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                ListTile(
                    title: Text(parts?[2] ?? title(d), style: serif(22)),
                    subtitle: parts == null
                        ? null
                        : Text(parts[1]!, style: label(p.action)),
                    trailing:
                        Tool('Close', 'Close options', () => Navigator.pop(c))),
                rule,
                option('pin', d.pinned ? 'Unpin tab' : 'Pin tab',
                    Icons.push_pin_outlined),
                option('group', 'Move to group', Icons.layers_outlined),
                option('copy', 'Duplicate tab', Icons.copy_outlined),
                option('close', 'Close tab', Icons.close),
              ])));
        });
    if (!mounted || action == null || !s.tabs.contains(d)) return;
    switch (action) {
      case 'pin':
        s.pin(d);
      case 'group':
        final group = await groupPicker(d);
        if (!mounted || group == null || !s.tabs.contains(d)) return;
        s.group(d, group, activate: false);
      case 'copy':
        s.open(d.current.copy(), newTab: true);
      case 'close':
        close(d);
        return;
    }
    setState(() {
      collapsed.clear();
      undo = null;
    });
  }

  Future<String?> groupPicker(Document d) => showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      backgroundColor: p.note,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (c) {
        var name = '';
        void save() {
          if (name.trim().isNotEmpty) Navigator.pop(c, name.trim());
        }

        return SafeArea(
            top: false,
            child: SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(
                    18, 0, 18, MediaQuery.viewInsetsOf(c).bottom + 16),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Row(children: [
                    Expanded(
                        child: Text('Move to group',
                            style: serif(24, italic: true, color: p.action))),
                    Tool('Close', 'Cancel', () => Navigator.pop(c))
                  ]),
                  TextField(
                      style: label(p.ink).copyWith(fontSize: 16),
                      onChanged: (v) => name = v,
                      onSubmitted: (_) => save(),
                      decoration: InputDecoration(
                          hintText: 'New group name',
                          suffixIcon: IconButton(
                              tooltip: 'Create group',
                              onPressed: save,
                              icon: const Icon(Icons.add)))),
                  for (final group in s.tabs
                      .map((t) => t.group)
                      .where((v) => v.isNotEmpty)
                      .toSet())
                    ListTile(
                        title: Text(group, style: serif(19)),
                        trailing: group == d.group
                            ? Icon(Icons.check, color: p.action)
                            : null,
                        onTap: () => Navigator.pop(c, group)),
                  if (d.group.isNotEmpty)
                    ListTile(
                        title:
                            Text('Remove from group', style: label(p.action)),
                        onTap: () => Navigator.pop(c, '')),
                ])));
      });

  Widget row(Document d, {bool recent = false}) {
    final active = d == s.tab;
    final parts = _documentTitle.firstMatch(title(d));
    final quick = view == _TabView.quick;
    final empty = blank(d);
    final detail = [
      if (parts != null) parts[1]!,
      if (active && !empty) d.current.searching ? 'Current' : 'Reading',
      if (recent && d.closedAt != null) _tabElapsed(context, d.closedAt!),
      if (!recent && d.pinned && quick) 'Pinned',
      if (view == _TabView.search && d.group.isNotEmpty) d.group,
    ].join('  ·  ');
    return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
        child: Material(
            color: active ? p.selected : Colors.transparent,
            clipBehavior: Clip.antiAlias,
            borderRadius: BorderRadius.circular(13),
            child: InkWell(
                onTap: () => recent ? restore(d) : select(d),
                onLongPress: recent ? null : () => options(d),
                child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 64),
                    child: Row(children: [
                      const SizedBox(width: 12),
                      if (empty) ...[
                        SvgPicture.string(_bodhiMark,
                            height: 22,
                            colorFilter:
                                ColorFilter.mode(p.action, BlendMode.srcIn)),
                        const SizedBox(width: 12)
                      ],
                      Expanded(
                          child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 10),
                              child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    if (detail.isNotEmpty)
                                      Text(detail,
                                          style: label(
                                              active ? p.action : p.muted)),
                                    Text(
                                        empty
                                            ? 'Tipiṭaka'
                                            : parts?[2] ?? title(d),
                                        style: serif(19,
                                            color: active ? p.action : p.ink)),
                                    if (empty) Text('New tab', style: label())
                                  ]))),
                      if (recent)
                        IconButton(
                            tooltip: 'Restore tab',
                            onPressed: () => restore(d),
                            icon: Icon(Icons.restore, color: p.muted, size: 21))
                      else if (quick)
                        Tool('Close', 'Close tab', () => close(d),
                            color: p.muted)
                      else
                        Tool('More', 'Tab options', () => options(d),
                            color: p.muted),
                      const SizedBox(width: 4)
                    ])))));
  }

  Widget heading(String name) => Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 6),
      child: Text(name, style: serif(22, color: p.action, italic: true)));
  List<Widget> grouped() {
    final groups = <String, List<Document>>{};
    for (final d in s.tabs) {
      (groups[d.pinned ? '' : d.group] ??= []).add(d);
    }
    final sections = [
      ('pin', 'Pinned', s.tabs.where((d) => d.pinned).toList()),
      (
        'read',
        'Reading',
        s.tabs.where((d) => !d.pinned && d.group.isEmpty).toList()
      ),
      for (final e in groups.entries)
        if (e.key.isNotEmpty) ('group-${e.key}', e.key, e.value)
    ];
    return [
      for (final (key, name, docs) in sections)
        if (docs.isNotEmpty) ...[
          InkWell(
              onTap: () => setState(() {
                    if (!collapsed.remove(key)) collapsed.add(key);
                  }),
              child: Padding(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                  child: Row(children: [
                    Icon(
                        collapsed.contains(key)
                            ? Icons.chevron_right
                            : Icons.expand_more,
                        color: p.action,
                        size: 20),
                    const SizedBox(width: 8),
                    Flexible(
                        child: Text(name,
                            style: serif(22, color: p.action, italic: true))),
                    const SizedBox(width: 10),
                    Text('${docs.length}', style: label())
                  ]))),
          if (!collapsed.contains(key))
            for (final d in docs)
              DragTarget<Document>(
                  onAcceptWithDetails: (v) => setState(() {
                        s.drop(v.data, d);
                        undo = null;
                      }),
                  builder: (c, over, _) => ColoredBox(
                      color: over.isEmpty ? Colors.transparent : p.selected,
                      child: Row(children: [
                        Expanded(child: row(d)),
                        LongPressDraggable<Document>(
                            data: d,
                            feedback: Material(
                                color: p.note,
                                child: SizedBox(
                                    width: 240,
                                    child: Text(title(d),
                                        style: serif(18), maxLines: 2))),
                            child: Padding(
                                padding:
                                    const EdgeInsets.fromLTRB(0, 12, 12, 12),
                                child: Icon(Icons.drag_indicator,
                                    size: 19, color: p.muted)))
                      ]))),
          rule
        ]
    ];
  }

  List<Widget> items() {
    if (view == _TabView.quick) {
      final docs = {
        s.tab,
        ...widget.recentTabs.where(s.tabs.contains),
        ...s.tabs
      };
      return [for (final d in docs) row(d)];
    }
    if (view == _TabView.manage) return grouped();
    final filter = fold(query.text).replaceAll(' ', '');
    bool matches(Document d) =>
        fold('${title(d)} ${d.current.title} ${d.group} ${d.current.query}')
            .replaceAll(' ', '')
            .contains(filter);
    final history = s.closed.where((d) => !blank(d) && matches(d)).toList();
    final open =
        view == _TabView.search ? s.tabs.where(matches).toList() : <Document>[];
    if (history.isEmpty && open.isEmpty) {
      return [
        Padding(
            padding: const EdgeInsets.all(32),
            child: Center(
                child: Text(
                    view == _TabView.history
                        ? 'No recently closed tabs'
                        : 'No matching tabs',
                    style: label())))
      ];
    }
    return [
      if (open.isNotEmpty) heading('Open'),
      for (final d in open) row(d),
      if (history.isNotEmpty && view == _TabView.search)
        heading('Recently closed'),
      for (final d in history) row(d, recent: true)
    ];
  }

  Widget header() {
    final quick = view == _TabView.quick;
    final count = s.tabs.length;
    return Column(mainAxisSize: MainAxisSize.min, children: [
      if (quick)
        Container(
            width: 42,
            height: 4,
            margin: const EdgeInsets.only(top: 10),
            decoration: BoxDecoration(
                color: p.rule, borderRadius: BorderRadius.circular(2))),
      Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 10, 8),
          child: Row(children: [
            Expanded(
                child: Text(
                    view == _TabView.search
                        ? 'Find tab'
                        : quick && count > 1
                            ? '$count tabs'
                            : 'Tabs',
                    style: serif(29, color: p.action, italic: true))),
            if (quick && count > 1)
              TextButton(
                  onPressed: () => show(_TabView.manage),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Text('Manage',
                        style: label(p.action).copyWith(fontSize: 15)),
                    Icon(Icons.expand_less, color: p.action)
                  ])),
            Tool(
                'Close',
                quick ? 'Close tabs' : 'Back to tabs',
                quick
                    ? dismiss
                    : () => show(
                        view == _TabView.search ? previous : _TabView.quick),
                color: p.muted)
          ])),
      if (view == _TabView.search)
        Padding(
            padding: const EdgeInsets.fromLTRB(18, 0, 18, 10),
            child: TextField(
                autofocus: true,
                controller: query,
                style: label(p.ink).copyWith(fontSize: 16),
                onChanged: (_) => setState(() {}),
                decoration: InputDecoration(
                    hintText: 'Title, reference or group',
                    prefixIcon: const Icon(Icons.search),
                    filled: true,
                    fillColor: p.note,
                    border: OutlineInputBorder(
                        borderSide: BorderSide.none,
                        borderRadius: BorderRadius.circular(14)),
                    suffixIcon: query.text.isEmpty
                        ? null
                        : Tool('Close', 'Clear', () => setState(query.clear)))))
      else if (!quick)
        Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: Material(
                color: p.note,
                borderRadius: BorderRadius.circular(14),
                child: Row(children: [
                  for (final mode in [_TabView.manage, _TabView.history])
                    Expanded(
                        child: Padding(
                            padding: const EdgeInsets.all(3),
                            child: Material(
                                color: view == mode
                                    ? p.selected
                                    : Colors.transparent,
                                borderRadius: BorderRadius.circular(11),
                                clipBehavior: Clip.antiAlias,
                                child: InkWell(
                                    onTap: () => show(mode),
                                    child: Padding(
                                        padding: const EdgeInsets.symmetric(
                                            vertical: 12),
                                        child: Text(
                                            mode == _TabView.manage
                                                ? 'Open  $count'
                                                : 'Recently closed',
                                            textAlign: TextAlign.center,
                                            style: label(view == mode
                                                ? p.action
                                                : p.muted)))))))
                ]))),
    ]);
  }

  Widget footer() {
    final quick = view == _TabView.quick;
    return Column(mainAxisSize: MainAxisSize.min, children: [
      rule,
      if (undo != null)
        Padding(
            padding: const EdgeInsets.only(left: 20, right: 10),
            child: Row(children: [
              Expanded(child: Text(notice, style: label(p.ink))),
              TextButton(
                  onPressed: () => setState(() {
                        undo!();
                        undo = null;
                      }),
                  child: Text('Undo',
                      style: label(p.action).copyWith(fontSize: 15)))
            ])),
      if (view != _TabView.search)
        Padding(
            padding: const EdgeInsets.fromLTRB(10, 12, 16, 14),
            child: Row(children: [
              Expanded(
                  child: Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton.icon(
                          onPressed: () =>
                              show(quick ? _TabView.history : _TabView.search),
                          icon: Icon(quick ? Icons.history : Icons.search,
                              size: 20, color: p.muted),
                          label: Text(quick ? 'Recently closed' : 'Find tab',
                              style: label().copyWith(fontSize: 14))))),
              FilledButton.icon(
                  style: FilledButton.styleFrom(
                      backgroundColor: p.action,
                      foregroundColor: p.page,
                      minimumSize: const Size(122, 48)),
                  onPressed: create,
                  icon: const Icon(Icons.add, size: 20),
                  label: const Text('New tab'))
            ]))
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final quick = view == _TabView.quick;
    return Padding(
        padding:
            EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
        child: Material(
            color: p.page,
            borderRadius:
                BorderRadius.vertical(top: Radius.circular(quick ? 26 : 0)),
            clipBehavior: Clip.antiAlias,
            child: SafeArea(
                top: false,
                child: Column(
                    mainAxisSize: quick ? MainAxisSize.min : MainAxisSize.max,
                    children: [
                      header(),
                      Flexible(
                          fit: quick ? FlexFit.loose : FlexFit.tight,
                          child: ConstrainedBox(
                              constraints: BoxConstraints(
                                  maxHeight: quick
                                      ? MediaQuery.sizeOf(context).height * .48
                                      : double.infinity),
                              child: ListView(
                                  key: ValueKey(view),
                                  shrinkWrap: quick,
                                  padding: const EdgeInsets.only(bottom: 10),
                                  children: items()))),
                      footer()
                    ]))));
  }
}
