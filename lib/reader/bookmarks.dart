part of 'workspace.dart';

IconData _savedIcon(SavedEntry item) => switch (item) {
      BookmarkFolder() => Icons.folder_outlined,
      Mark(kind: 'Note') => Icons.notes,
      Mark(kind: 'Highlight') => Icons.border_color_outlined,
      Mark(document: true) => Icons.article_outlined,
      _ => Icons.bookmark_outline,
    };

extension _Bookmarks on _WorkspaceState {
  bool get canSaveHere =>
      !loc.searching && !blankTab && lines.isNotEmpty && section != null;

  void visitMark(Mark mark, {bool newTab = false}) {
    if (mark.kind == 'Bookmark') workspaceAction('bookmark_open');
    open(mark.place, language: mark.language, newTab: newTab);
  }

  Future<String?> editName(BuildContext ctx, String label, String name) {
    var text = name;
    return showDialog<String>(
        context: ctx,
        builder: (c) => AlertDialog(
                title: Text(label),
                content: TextFormField(
                    initialValue: name,
                    autofocus: true,
                    decoration: const InputDecoration(labelText: 'Name'),
                    onChanged: (v) => text = v,
                    onFieldSubmitted: (v) {
                      if (v.trim().isNotEmpty) Navigator.pop(c, v.trim());
                    }),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () {
                        if (text.trim().isNotEmpty) {
                          Navigator.pop(c, text.trim());
                        }
                      },
                      child: const Text('Save'))
                ]));
  }

  Future<String?> createFolder(BuildContext ctx, String parent) async {
    final name = await editName(ctx, 'New folder', '');
    if (name == null || !mounted) return null;
    final folder = s.addFolder(name, parent);
    s.markChanged();
    return folder.id;
  }

  Future<String?> pickFolder(BuildContext ctx, String current,
      {SavedEntry? moving}) {
    return showDialog<String>(
        context: ctx,
        builder: (c) {
          Iterable<Widget> choices(String id, int depth) sync* {
            if (moving != null && !s.canMove(moving, id)) return;
            yield ListTile(
                contentPadding: EdgeInsets.only(
                    left: 18 + math.min(depth, 6) * 14.0, right: 16),
                leading: const Icon(Icons.folder_outlined),
                title: Text(s.folderById(id)?.title ?? 'Bookmarks bar'),
                trailing: id == current ? const Icon(Icons.check) : null,
                onTap: () => Navigator.pop(c, id));
            for (final f in s.childrenOf(id).whereType<BookmarkFolder>()) {
              yield* choices(f.id, depth + 1);
            }
          }

          return SimpleDialog(title: const Text('Choose folder'), children: [
            ...choices('', 0),
            ListTile(
                leading: const Icon(Icons.create_new_folder_outlined),
                title: const Text('New folder'),
                onTap: () async {
                  final id = await createFolder(c, current);
                  if (c.mounted && id != null) Navigator.pop(c, id);
                })
          ]);
        });
  }

  Future<bool> confirmRemoval(
          BuildContext ctx, String title, String description) async =>
      await showDialog<bool>(
          context: ctx,
          builder: (c) => AlertDialog(
                  title: Text(title),
                  content: Text(description),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(c),
                        child: const Text('Cancel')),
                    FilledButton(
                        onPressed: () => Navigator.pop(c, true),
                        child: const Text('Delete'))
                  ])) ??
      false;

  Future<void> savedMenu(BuildContext ctx, Offset point,
      {SavedEntry? item, bool bar = false, String parent = ''}) async {
    final folder = item is BookmarkFolder;
    final clipLink = hasClipEditor && item is Mark && item.kind != 'Bookmark'
        ? quoteLink(item) : null;
    final actions = [
      if (item != null) ...[
        'Open',
        if (!folder) 'Open in new tab',
        null,
        'Rename',
        if (item is Mark && item.kind == 'Bookmark' && canSaveHere)
          'Change destination',
        'Move to folder',
        if (clipLink != null) 'Create clip',
        if (item is Mark) 'Share',
        'Delete',
        null,
      ],
      if (canSaveHere) 'Add bookmark',
      'New folder',
      if (bar) ...[null, 'Manage bookmarks', 'Hide bookmarks bar'],
    ];
    final size = MediaQuery.sizeOf(ctx);
    final choice = await showMenu<String>(
        context: ctx,
        color: p.note,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
            side: BorderSide(color: p.rule)),
        elevation: 5,
        position: RelativeRect.fromRect(point & Size.zero, Offset.zero & size),
        items: [
          for (final name in actions)
            if (name == null)
              const PopupMenuDivider(height: 9)
            else
              PopupMenuItem(
                  height: phone ? 46 : 34,
                  value: name,
                  child: name == 'Create clip'
                      ? Row(mainAxisSize: MainAxisSize.min, children: [
                          Icon(Icons.movie_outlined, size: 18, color: p.action),
                          const SizedBox(width: 8),
                          Text(name, style: p.style('ui/body', p.ink)),
                        ])
                      : Text(name,
                      style: p.style('ui/body',
                          name == 'Delete' ? p('text/error') : p.ink)))
        ]);
    if (choice == null || !ctx.mounted || !mounted) return;
    final destination = item is BookmarkFolder ? item.id : parent;
    switch (choice) {
      case 'Open':
      case 'Open in new tab':
        if (item is BookmarkFolder) {
          if (!bar) Navigator.pop(ctx);
          personal(true, folder: item.id);
        } else if (item is Mark) {
          if (!bar) Navigator.pop(ctx);
          visitMark(item, newTab: choice != 'Open');
        }
      case 'Rename':
        final name = await editName(ctx, 'Rename', item!.title);
        if (name == null || !mounted) return;
        item.title = name;
        s.markChanged();
      case 'Change destination':
        final mark = item as Mark;
        save('Bookmark', parent: mark.parent, replacing: mark);
      case 'Move to folder':
        final id = await pickFolder(ctx, item!.parent, moving: item);
        if (id != null && mounted) s.moveEntry(item, id);
      case 'Create clip':
        if (clipLink != null && item is Mark) {
          previewClip(clipLink, item, 'library');
        }
      case 'Share':
        share(item as Mark);
      case 'Delete':
        if (item is BookmarkFolder) {
          final count = s.childrenOf(item.id).length;
          if (!await confirmRemoval(
                  ctx,
                  'Delete “${item.title}”?',
                  count == 0
                      ? 'This folder is empty.'
                      : 'Its contents will move to the parent folder.') ||
              !mounted) {
            return;
          }
          final siblings = s.childrenOf(item.parent);
          final index = siblings.indexOf(item);
          siblings.removeAt(index);
          siblings.insertAll(index, s.childrenOf(item.id));
          s.folders.remove(item);
          for (var i = 0; i < siblings.length; i++) {
            siblings[i]
              ..parent = item.parent
              ..order = i;
          }
        } else if (item is Mark) {
          if (!await confirmRemoval(
                  ctx, 'Delete ${item.kind.toLowerCase()}?', item.title) ||
              !mounted) {
            return;
          }
          s.saved.remove(item);
          if (item.kind == 'Bookmark') workspaceAction('bookmark_remove');
        }
        s.markChanged();
      case 'Add bookmark':
        save('Bookmark', parent: destination);
      case 'New folder':
        await createFolder(ctx, destination);
      case 'Manage bookmarks':
        personal(true);
      case 'Hide bookmarks bar':
        s.toggleBookmarks();
    }
  }

  Widget bookmarkBar() {
    final items = s
        .childrenOf('')
        .where((e) => e is BookmarkFolder || e is Mark && e.kind == 'Bookmark')
        .toList();
    Widget chip(SavedEntry item, [Branch? branch]) {
      final ref = branch?.libraryEntry.ref ?? '';
      var title = item.title;
      String? code;
      if (item is Mark) {
        final book = item.place.book;
        final label =
            branch?.libraryEntry.label ?? corpus.books[book]?.label ?? title;
        code = ref.length > 10
            ? ref.replaceAll(' ', '')
            : ref.isNotEmpty
                ? ref
                : _compactReference('', book, label);
        if (ref.isNotEmpty) {
          title = title.replaceFirst(
              RegExp('^${RegExp.escape(ref)}' r'(?:\s+|$)',
                  caseSensitive: false),
              '');
        }
      }
      return Padding(
          padding: const EdgeInsets.symmetric(horizontal: 9),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            if (code != null)
              ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 82),
                  child: Text(code,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: p
                          .style('ui/label', p.action)
                          .copyWith(fontWeight: FontWeight.w600)))
            else
              Icon(Icons.folder_outlined, size: 16, color: p.action),
            if (title.isNotEmpty) ...[
              const SizedBox(width: 8),
              Flexible(
                  child: Text(title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: p.style('ui/label')))
            ]
          ]));
    }

    // The user can rename a bookmark independently of its catalog reference.
    Widget label(SavedEntry item) {
      if (item is! Mark || isChantingBook(item.place.book)) return chip(item);
      return FutureBuilder<Branch>(
          key: ObjectKey(item),
          future: bookmarkBranches[item] ??= corpus.at(item.place),
          builder: (_, snapshot) => chip(item, snapshot.data));
    }

    Widget slot(SavedEntry? item) => DragTarget<SavedEntry>(
        onWillAcceptWithDetails: (d) => d.data != item,
        onAcceptWithDetails: (d) => s.moveEntry(d.data, '', before: item),
        builder: (ctx, drag, _) => Container(
            decoration: BoxDecoration(
                border: Border(
                    left: BorderSide(
                        width: 2,
                        color: drag.isEmpty ? Colors.transparent : p.action))),
            child: item == null
                ? const SizedBox(width: 38)
                : Draggable<SavedEntry>(
                    data: item,
                    feedback: Material(
                        elevation: 3,
                        color: p.note,
                        borderRadius: BorderRadius.circular(8),
                        child: SizedBox(
                            width: 224, height: 40, child: label(item))),
                    child: Padding(
                        padding: const EdgeInsets.only(left: 12),
                        child: DragTarget<SavedEntry>(
                            onWillAcceptWithDetails: (d) =>
                                item is BookmarkFolder &&
                                s.canMove(d.data, item.id),
                            onAcceptWithDetails: (d) => s.moveEntry(
                                d.data, (item as BookmarkFolder).id),
                            builder: (c, inside, _) => Material(
                                color: inside.isEmpty
                                    ? Colors.transparent
                                    : p.selected,
                                borderRadius: BorderRadius.circular(6),
                                child: InkWell(
                                    borderRadius: BorderRadius.circular(6),
                                    onSecondaryTapUp: (e) => savedMenu(
                                        ctx, e.globalPosition,
                                        item: item, bar: true),
                                    onTap: () {
                                      if (item is BookmarkFolder) {
                                        final box =
                                            ctx.findRenderObject() as RenderBox;
                                        personal(true,
                                            folder: item.id,
                                            anchor: box.localToGlobal(
                                                Offset(0, box.size.height)));
                                      } else {
                                        visitMark(item as Mark,
                                            newTab: _linkTarget() !=
                                                _TabTarget.current);
                                      }
                                    },
                                    child: Tooltip(
                                        message: item.title,
                                        excludeFromSemantics: true,
                                        child: ConstrainedBox(
                                            constraints: const BoxConstraints(
                                                maxWidth: 224),
                                            child: label(item))))))))));
    return Builder(
        builder: (ctx) => GestureDetector(
            behavior: HitTestBehavior.opaque,
            onSecondaryTapUp: (e) =>
                savedMenu(ctx, e.globalPosition, bar: true),
            child: Container(
                key: const ValueKey('Bookmarks bar'),
                height: 48,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                decoration: BoxDecoration(
                    color: p.page,
                    border: Border(bottom: BorderSide(color: p.rule))),
                child: Row(children: [
                  Expanded(
                      child: items.isEmpty
                          ? Align(
                              alignment: Alignment.centerLeft,
                              child: IconButton(
                                  tooltip: 'Manage bookmarks',
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints.tightFor(
                                      width: 36, height: 36),
                                  onPressed: () => personal(true),
                                  icon: Icon(Icons.grid_view_outlined,
                                      size: 18, color: p.muted)))
                          : CustomScrollView(
                              scrollDirection: Axis.horizontal,
                              slivers: [
                                  SliverList.list(children: [
                                    for (final item in items) slot(item)
                                  ]),
                                  SliverFillRemaining(
                                      hasScrollBody: false, child: slot(null))
                                ])),
                  if (items.isNotEmpty)
                    IconButton(
                        tooltip: 'Manage bookmarks',
                        onPressed: () => personal(true),
                        icon: const Icon(Icons.bookmarks_outlined, size: 17)),
                  if (items.isNotEmpty)
                    IconButton(
                        tooltip: 'New folder',
                        onPressed: () => createFolder(ctx, ''),
                        icon: const Icon(Icons.create_new_folder_outlined,
                            size: 18)),
                ]))));
  }

  void personal(bool saved, {String folder = '', Offset? anchor}) {
    showDialog<void>(
        context: scaffold.currentContext!,
        barrierColor: anchor == null ? Colors.black26 : Colors.transparent,
        builder: (c) {
          final size = MediaQuery.sizeOf(c);
          final body = _Personal(this, saved, folder);
          if (size.width < 600) {
            return Dialog.fullscreen(child: SafeArea(child: body));
          }
          final shape = RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: BorderSide(color: p.rule));
          if (anchor != null) {
            final left = anchor.dx.clamp(8.0, size.width - 428);
            return Padding(
                padding:
                    EdgeInsets.only(left: left, top: anchor.dy + 4, bottom: 8),
                child: Align(
                    alignment: Alignment.topLeft,
                    child: SizedBox(
                        width: 420,
                        child: Material(
                            elevation: 8,
                            color: p.note,
                            clipBehavior: Clip.antiAlias,
                            shape: shape,
                            child: body))));
          }
          return Dialog(
              clipBehavior: Clip.antiAlias,
              shape: shape,
              backgroundColor: p.note,
              surfaceTintColor: Colors.transparent,
              elevation: 8,
              child: SizedBox(width: 510, child: body));
        });
  }
}

class _Personal extends StatefulWidget {
  final _WorkspaceState reader;
  final bool saved;
  final String initial;
  const _Personal(this.reader, this.saved, this.initial);
  @override
  State<_Personal> createState() => _PersonalState();
}

class _PersonalState extends State<_Personal> {
  _WorkspaceState get reader => widget.reader;
  Session get s => reader.s;
  late String folder = widget.initial;
  final search = TextEditingController();
  String get query => fold(search.text.trim());
  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  void enter(String id) {
    setState(() {
      folder = id;
      search.clear();
    });
  }

  Widget bookmarks() {
    final q = query;
    final entries = q.isEmpty
        ? s.childrenOf(folder)
        : <SavedEntry>[...s.folders, ...s.saved].where((item) {
            final details = item is Mark
                ? '${item.excerpt} ${item.note} ${item.place.key}'
                : '';
            return fold('${item.title} $details').contains(q);
          }).toList();
    if (entries.isEmpty) {
      return Center(
          child: Text(q.isEmpty ? 'No bookmarks here yet' : 'No matches',
              style: reader.p.style('ui/body', reader.p.muted)));
    }
    return ReorderableListView.builder(
        key: ValueKey(folder),
        buildDefaultDragHandles: false,
        itemCount: entries.length,
        onReorder: (from, to) {
          if (to > from) to--;
          final item = entries[from];
          final remaining = entries.toList()..removeAt(from);
          s.moveEntry(item, folder, before: remaining.elementAtOrNull(to));
        },
        itemBuilder: (c, index) {
          final item = entries[index];
          void menu(Offset point) =>
              reader.savedMenu(c, point, item: item, parent: item.parent);
          final detail = switch (item) {
            BookmarkFolder() => '${s.childrenOf(item.id).length} items',
            Mark(document: true) => 'Document',
            Mark() =>
              '${item.kind == 'Bookmark' ? 'Passage' : item.kind} · § ${item.place.para}  ${item.excerpt} ${item.note}'
          };
          return GestureDetector(
              key: ObjectKey(item),
              onSecondaryTapUp: (e) => menu(e.globalPosition),
              onLongPressStart: (e) => menu(e.globalPosition),
              child: ListTile(
                  leading: Icon(_savedIcon(item)),
                  title: Text(item.title,
                      maxLines: 1, overflow: TextOverflow.ellipsis),
                  subtitle: Text(detail,
                      style: reader.p.style('ui/label', reader.p.muted),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis),
                  onTap: () {
                    if (item is BookmarkFolder) {
                      enter(item.id);
                      return;
                    }
                    Navigator.pop(context);
                    reader.visitMark(item as Mark);
                  },
                  trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                    Builder(
                        builder: (button) => IconButton(
                            tooltip: 'More actions',
                            icon: const Icon(Icons.more_horiz),
                            onPressed: () {
                              final box =
                                  button.findRenderObject() as RenderBox;
                              menu(box
                                  .localToGlobal(Offset(0, box.size.height)));
                            })),
                    if (q.isEmpty && entries.length > 1)
                      ReorderableDragStartListener(
                          index: index,
                          child: const SizedBox(
                              width: 34,
                              height: 46,
                              child: Icon(Icons.drag_handle)))
                  ])));
        });
  }

  Widget history(BuildContext ctx) {
    final q = query;
    final items = s.history
        .where((h) => fold('${h.title} ${h.place.key}').contains(q))
        .toList();
    if (items.isEmpty) {
      return Center(
          child: Text(q.isEmpty ? 'No browsing history yet' : 'No matches',
              style: reader.p.style('ui/body', reader.p.muted)));
    }
    final local = MaterialLocalizations.of(ctx);
    final now = DateTime.now();
    String day(DateTime? date) {
      if (date == null) return 'Earlier';
      if (DateUtils.isSameDay(date, now)) return 'Today';
      if (DateUtils.isSameDay(
          date, DateTime(now.year, now.month, now.day - 1))) {
        return 'Yesterday';
      }
      return local.formatMediumDate(date);
    }

    return ListView.builder(
        itemCount: items.length,
        itemBuilder: (c, i) {
          final entry = items[i];
          final date = entry.visited?.toLocal();
          final label = day(date);
          void visit(bool tab) {
            Navigator.pop(ctx);
            s.open(entry.copy(), newTab: tab);
          }

          void remove() {
            s.history.remove(entry);
            s.changed();
          }

          Future<void> menu(Offset position) async {
            final result = await showMenu<String>(
                color: reader.p.note,
                surfaceTintColor: Colors.transparent,
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                    side: BorderSide(color: reader.p.rule)),
                context: c,
                position: RelativeRect.fromRect(
                    position & Size.zero, Offset.zero & MediaQuery.sizeOf(c)),
                items: [
                  for (final label in [
                    'Open',
                    'Open in new tab',
                    'Remove from history'
                  ])
                    PopupMenuItem(value: label, child: Text(label))
                ]);
            if (result == null || !ctx.mounted) return;
            if (result == 'Remove from history') {
              remove();
            } else {
              visit(result == 'Open in new tab');
            }
          }

          return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (i == 0 || label != day(items[i - 1].visited?.toLocal()))
                  Padding(
                      padding: const EdgeInsets.fromLTRB(18, 16, 12, 4),
                      child: Text(label,
                          style: reader.p.style('ui/label', reader.p.action))),
                GestureDetector(
                    onSecondaryTapUp: (e) => menu(e.globalPosition),
                    onLongPressStart: (e) => menu(e.globalPosition),
                    child: ListTile(
                        title: Text(entry.title,
                            maxLines: 2, overflow: TextOverflow.ellipsis),
                        subtitle: Text(
                            [
                              if (date != null)
                                local.formatTimeOfDay(
                                    TimeOfDay.fromDateTime(date)),
                              '§ ${entry.place.para}'
                            ].join('  ·  '),
                            style: reader.p.style('ui/label', reader.p.muted)),
                        onTap: () => visit(false),
                        trailing:
                            Row(mainAxisSize: MainAxisSize.min, children: [
                          IconButton(
                              tooltip: 'Open in new tab',
                              onPressed: () => visit(true),
                              icon: const Icon(Icons.open_in_new)),
                          IconButton(
                              tooltip: 'Remove from history',
                              onPressed: remove,
                              icon: const Icon(Icons.close))
                        ])))
              ]);
        });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
      listenable: s,
      builder: (ctx, _) {
        final saved = widget.saved;
        final current = s.folderById(folder);
        final paper = reader.p;
        final count = saved ? s.childrenOf(folder).length : s.history.length;
        final empty = count == 0 && search.text.isEmpty;
        final phone = MediaQuery.sizeOf(ctx).width < 600;
        final showBarSetting = saved && !phone && current == null;
        final fieldBorder = OutlineInputBorder(
            borderRadius: BorderRadius.circular(8),
            borderSide: BorderSide.none);
        final panel = Column(children: [
          Padding(
              padding: const EdgeInsets.fromLTRB(20, 10, 10, 8),
              child: Row(children: [
                if (current != null)
                  IconButton(
                      tooltip: 'Parent folder',
                      onPressed: () => enter(current.parent),
                      icon: const Icon(Icons.arrow_back)),
                Expanded(
                    child: Text(
                        current?.title ?? (saved ? 'Bookmarks' : 'History'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: paper
                            .style('ui/tab')
                            .copyWith(fontSize: 20, height: 1.3))),
                if (saved) ...[
                  if (!empty && reader.canSaveHere)
                    IconButton(
                        tooltip: 'Add bookmark',
                        onPressed: () =>
                            reader.save('Bookmark', parent: folder),
                        icon: const Icon(Icons.bookmark_add_outlined)),
                  IconButton(
                      tooltip: 'New folder',
                      onPressed: () => reader.createFolder(ctx, folder),
                      icon: const Icon(Icons.create_new_folder_outlined))
                ] else if (s.history.isNotEmpty)
                  TextButton(
                      onPressed: () async {
                        if (await reader.confirmRemoval(ctx, 'Clear history?',
                                'All visits will be removed. Your bookmarks will stay.') &&
                            mounted) {
                          s.history.clear();
                          s.changed();
                        }
                      },
                      child: const Text('Clear history')),
                Tool('Close', 'Close', () => Navigator.pop(ctx))
              ])),
          if (!empty)
            Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                child: TextField(
                    controller: search,
                    style: paper.style('ui/body'),
                    onChanged: (_) => setState(() {}),
                    decoration: InputDecoration(
                        isDense: true,
                        filled: true,
                        fillColor: paper.page,
                        enabledBorder: fieldBorder,
                        focusedBorder: fieldBorder.copyWith(
                            borderSide: BorderSide(color: paper.action)),
                        hintStyle: paper.style('ui/body', paper.muted),
                        prefixIcon:
                            Icon(Icons.search, size: 18, color: paper.muted),
                        hintText: saved
                            ? 'Search bookmarks and notes'
                            : 'Search history',
                        suffixIcon: search.text.isEmpty
                            ? null
                            : IconButton(
                                tooltip: 'Clear search',
                                onPressed: () => setState(search.clear),
                                icon: const Icon(Icons.close))))),
          if (empty) ...[
            Divider(height: 1, indent: 20, endIndent: 20, color: paper.rule),
            Expanded(
                child: Center(
                    child: SingleChildScrollView(
                        padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
                        child:
                            Column(mainAxisSize: MainAxisSize.min, children: [
                          Icon(
                              saved
                                  ? Icons.bookmark_border_rounded
                                  : Icons.history,
                              size: 28,
                              color: paper.action),
                          const SizedBox(height: 12),
                          Text(
                              saved
                                  ? current == null
                                      ? 'Save a document or passage to return to it later.'
                                      : 'This folder is empty.'
                                  : 'Your reading history will appear here.',
                              textAlign: TextAlign.center,
                              style: paper.style('ui/body', paper.muted)),
                          if (saved && reader.canSaveHere) ...[
                            const SizedBox(height: 16),
                            Tooltip(
                                message: 'Add bookmark',
                                child: reader.menuAction(
                                    ctx,
                                    'Add bookmark',
                                    () => reader.save('Bookmark',
                                        parent: folder)))
                          ]
                        ]))))
          ] else
            Expanded(child: saved ? bookmarks() : history(ctx)),
          if (showBarSetting) ...[
            Divider(height: 1, indent: 20, endIndent: 20, color: paper.rule),
            SwitchListTile(
                dense: true,
                contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                title: Text('Show bookmarks bar', style: paper.style('ui/body')),
                value: s.showBookmarks,
                onChanged: (_) => s.toggleBookmarks())
          ]
        ]);
        if (phone) return panel;
        return SizedBox(
            key: const ValueKey('Personal panel'),
            height: (empty ? 244.0 : 130 + 72.0 * count.clamp(3, 7)) +
                (showBarSetting ? 52 : 0),
            child: panel);
      });
}
