part of 'workspace.dart';

typedef _Section = (Branch, int);

List<_Section> _outline(Branch document) {
  final entries = <_Section>[];
  void append(Branch node, int depth) {
    if (node.isLibraryDocument) return;
    if (node.place != null) {
      // SBS prints adjacent English and Pāḷi headings for the same chant.
      final previous = entries.lastOrNull?.$1;
      final subtitle = node.place!.book == 'annya_sbs_chants' &&
          node.level == 3 &&
          previous?.level == 3 &&
          previous!.place!.para + 1 == node.place!.para;
      if (!subtitle) entries.add((node, depth));
    }
    for (final child in node.children) {
      append(child, depth + 1);
    }
  }

  for (final child in document.children) {
    append(child, 0);
  }
  return entries;
}

int _activeSection(List<_Section> entries, Branch current) => entries
    .lastIndexWhere((e) => e.$1.place!.para <= (current.place?.para ?? -1));

extension _Contents on _WorkspaceState {
  Branch outlineDocument(Branch current) =>
      current.path.where((n) => n.isLibraryDocument).lastOrNull ??
      (linkedFrom != null || current.parent?.place == null
          ? current
          : current.parent!);

  Widget floatingContents(Branch current) {
    final document = outlineDocument(current);
    final entries = _outline(document);
    if (entries.isEmpty) return const SizedBox.shrink();
    return LayoutBuilder(builder: (context, box) {
      final split = loc.layout == Layout.split;
      final size = box.maxWidth - 44;
      final available = split && size >= 640
          ? size * loc.fraction.clamp(320 / size, 1 - 320 / size)
          : box.maxWidth;
      final margin = readingInset(available);
      final left = math.min(32.0, margin * .25);
      final top = hasOpeningLink || split ? 78.0 : 36.0;
      if (box.maxHeight < top + 160) return const SizedBox.shrink();
      return Align(
          alignment: Alignment.topLeft,
          child: Padding(
              padding: EdgeInsets.only(
                  left: left, top: top, bottom: player ? 90 : 24),
              child: _FloatingContents(
                  key: contentsKey,
                  gutter: margin - left,
                  paper: p,
                  names: names,
                  document: document,
                  entries: entries,
                  active: _activeSection(entries, current),
                  railWidth: (margin - left - 4).clamp(10.0, 40.0),
                  visit: (item) {
                    final target = _linkTarget();
                    final index = track?.index[item.place!.key];
                    if (player &&
                        index != null &&
                        target == _TabTarget.current) {
                      _seek(index, alignment: 0);
                      return;
                    }
                    if (target == _TabTarget.current) pendingSection = item;
                    openLibraryLink(item.place!, item.title, target,
                        source: loc.librarySource);
                  })));
    });
  }
}

class _FloatingContents extends StatefulWidget {
  final Paper paper;
  final LibraryNames names;
  final Branch document;
  final List<_Section> entries;
  final int active;
  final double railWidth, gutter;
  final ValueChanged<Branch> visit;
  const _FloatingContents(
      {super.key,
      required this.paper,
      required this.names,
      required this.document,
      required this.entries,
      required this.active,
      required this.gutter,
      required this.railWidth,
      required this.visit});
  @override
  State<_FloatingContents> createState() => _FloatingContentsState();
}

class _FloatingContentsState extends State<_FloatingContents>
    with SingleTickerProviderStateMixin {
  late final fade = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 155),
      reverseDuration: const Duration(milliseconds: 110));
  final scroll = ScrollController(keepScrollOffset: false);
  final currentRow = GlobalKey();
  Timer? enter;
  bool hovering = false;

  bool open = false;
  final expanded = <Branch>{};
  Branch? get active =>
      widget.active < 0 ? null : widget.entries[widget.active].$1;

  // The resting marks and open outline represent the same rows. A closed
  // chapter occupies just one position, however many chants it contains.
  List<_Section> visibleRows(Iterable<Branch> parents) {
    final rows = <_Section>[];
    int? hiddenBelow;
    for (final entry in widget.entries) {
      final (node, depth) = entry;
      if (hiddenBelow != null && depth > hiddenBelow) continue;
      rows.add(entry);
      hiddenBelow = parents.contains(node) ? null : depth;
    }
    return rows;
  }

  void reveal() {
    expanded.clear();
    expanded.addAll((active ?? widget.entries.first.$1).path);
  }

  @override
  void didUpdateWidget(_FloatingContents oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.document != widget.document) {
      close();
    } else if (oldWidget.active != widget.active && open && active != null) {
      // Do not move the list under the cursor when a heading is selected.
      expanded.addAll(active!.path.skipWhile((n) => n != widget.document));
    }
  }

  Timer? leave;
  @override
  void dispose() {
    leave?.cancel();
    enter?.cancel();
    scroll.dispose();
    fade.dispose();
    super.dispose();
  }

  void show() {
    leave?.cancel();
    enter?.cancel();
    if (open) return;
    setState(() {
      reveal();
      open = true;
    });
    fade.forward();
    // Measure the real wrapped row heights once, while the panel is still
    // transparent. Never recenter it while someone browses other chapters.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !open || !scroll.hasClients) return;
      final target = currentRow.currentContext?.findRenderObject();
      if (target != null) {
        scroll.position.ensureVisible(target, alignment: .36);
      } else {
        scroll.jumpTo(0);
      }
    });
  }

  void close() {
    enter?.cancel();
    leave?.cancel();
    if (!open) return;
    setState(() => open = false);
    fade.reverse().then((_) {
      if (mounted && !open) setState(() {});
    });
  }

  @override
  Widget build(BuildContext context) => MouseRegion(
      key: const ValueKey('floating-contents'),
      onEnter: (_) {
        hovering = true;
        leave?.cancel();
        if (!open) enter = Timer(const Duration(milliseconds: 75), show);
      },
      onExit: (_) {
        hovering = false;
        enter?.cancel();
        leave = Timer(const Duration(milliseconds: 130), close);
      },
      child: TapRegion(
          onTapOutside: (_) => close(),
          child: Focus(
              onFocusChange: (focused) {
                if (focused) {
                  show();
                } else if (!hovering) {
                  close();
                }
              },
              onKeyEvent: (node, event) {
                if (event is KeyDownEvent &&
                    event.logicalKey == LogicalKeyboardKey.enter &&
                    !open) {
                  show();
                  return KeyEventResult.handled;
                }
                return KeyEventResult.ignored;
              },
              child: Stack(alignment: Alignment.topLeft, children: [
                IgnorePointer(
                    ignoring: open,
                    child: FadeTransition(
                        opacity: Tween<double>(begin: 1, end: 0)
                            .chain(CurveTween(curve: Curves.easeOutCubic))
                            .animate(fade),
                        child: Semantics(
                            label: 'Table of contents',
                            button: true,
                            child: GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                onTap: show,
                                child: rail())))),
                if (open || !fade.isDismissed)
                  IgnorePointer(
                      ignoring: !open,
                      child: AnimatedBuilder(
                          animation: fade,
                          child: panel(),
                          builder: (context, child) {
                            final t = Curves.easeOutCubic.transform(fade.value);
                            return Opacity(
                                opacity: t,
                                child: Transform.translate(
                                    offset: Offset(-5 * (1 - t), 0),
                                    transformHitTests: false,
                                    child: child));
                          })),
              ]))));

  Widget rail() => LayoutBuilder(builder: (context, box) {
        final entries = visibleRows((active ?? widget.entries.first.$1).path);
        final index = entries.indexWhere((entry) => entry.$1 == active);
        final count = math.min(entries.length, (box.maxHeight / 17).floor());
        final start = (index - count ~/ 2).clamp(0, entries.length - count);
        return SizedBox(
            width: widget.railWidth,
            child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (var i = start; i < start + count; i++)
                    SizedBox(
                        height: 17,
                        child: Align(
                            alignment: Alignment.centerLeft,
                            child: FractionallySizedBox(
                                widthFactor: i == index
                                    ? .88
                                    : entries[i].$2 == 0
                                        ? .55
                                        : .29,
                                child: Container(
                                    height: i == index ? 2.5 : 1.5,
                                    color: i == index
                                        ? widget.paper('mark/current')
                                        : widget.paper.rule))))
                ]));
      });

  Widget panel() {
    final p = widget.paper;
    final visible = visibleRows(expanded);
    final index = visible.indexWhere((e) => e.$1 == active);
    final overlay = widget.gutter < 232;
    return Material(
        clipBehavior: Clip.hardEdge,
        elevation: overlay ? 6 : 0,
        shadowColor: Colors.black38,
        color: p.page,
        borderRadius: BorderRadius.circular(10),
        child: SizedBox(
            width: overlay ? 288 : math.min(286, widget.gutter),
            child: Padding(
                padding: overlay
                    ? const EdgeInsets.all(14)
                    : const EdgeInsets.only(right: 14),
                child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(widget.names.branch(widget.document),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: p.style('library/title', p.action).copyWith(
                              fontFamily: 'Gentium Plus',
                              fontStyle: FontStyle.italic,
                              fontSize: 25)),
                      Divider(height: 22, color: p.rule),
                      Flexible(
                          child: ClipRect(
                              child: SingleChildScrollView(
                                  key: const ValueKey('outline-scroll'),
                                  controller: scroll,
                                  physics: const ClampingScrollPhysics(),
                                  primary: false,
                                  child: Column(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        for (final (i, entry)
                                            in visible.indexed) ...[
                                          if (i > 0 &&
                                              entry.$2 == 0 &&
                                              visible[i - 1].$2 > 0)
                                            Divider(height: 18, color: p.rule),
                                          KeyedSubtree(
                                              key: ObjectKey(entry.$1),
                                              child: row(entry, i == index)),
                                        ]
                                      ]))))
                    ]))));
  }

  Widget row(_Section entry, bool selected) {
    final (node, depth) = entry;
    final p = widget.paper;
    final group =
        node.children.any((b) => !b.isLibraryDocument && b.place != null);
    final accent = selected || (group && expanded.contains(node));
    return Semantics(
        key: selected ? currentRow : null,
        selected: selected,
        child: Padding(
            padding: EdgeInsets.only(
                left: math.min(math.max(0, depth - 1) * 12.0, 72.0)),
            child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 40),
                child: Row(children: [
                  if (group)
                    InkWell(
                        onTap: () => setState(() {
                              if (!expanded.remove(node)) expanded.add(node);
                            }),
                        child: SizedBox(
                            width: 23,
                            height: 40,
                            child: Align(
                                alignment: Alignment.centerLeft,
                                child: RotatedBox(
                                    quarterTurns:
                                        expanded.contains(node) ? 1 : 0,
                                    child: Glyph('Forward',
                                        color: p.action, size: 13)))))
                  else
                    SizedBox(
                        width: 32,
                        child: Align(
                            alignment: Alignment.centerLeft,
                            child: Container(
                                width: selected ? 24 : 12,
                                height: selected ? 2 : 1,
                                color: selected ? p('mark/current') : p.rule))),
                  Expanded(
                      child: InkWell(
                          onTap: () {
                            if (!hovering) close();
                            widget.visit(node);
                          },
                          child: Container(
                              constraints: const BoxConstraints(minHeight: 40),
                              alignment: Alignment.centerLeft,
                              padding: const EdgeInsets.symmetric(vertical: 6),
                              child: Text(
                                  libraryLabel(widget.names.branch(node)),
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: p
                                      .style('library/branch',
                                          accent ? p.action : p.muted)
                                      .copyWith(
                                          fontFamily: 'Gentium Plus',
                                          height: 1.2,
                                          fontSize: group ? 19 : 17,
                                          fontStyle: accent
                                              ? FontStyle.italic
                                              : FontStyle.normal)))))
                ]))));
  }
}
