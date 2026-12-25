part of 'workspace.dart';

final _documentTitle = RegExp(
    r'^((?:(?:BU|BI) )?[A-Za-zṬ]+\s*\d+(?:\.\d+)*(?:[-–]\d+)?|\d+\.)\s+(.+)$');

/// Refined Lacquer uses a continuous paper surface across the active tab and
/// address toolbar. The curved feet extend nine pixels past each tab edge.
class _PaperEdge extends CustomClipper<Path> {
  const _PaperEdge();
  @override
  Path getClip(Size size) {
    final w = size.width, h = size.height;
    return Path()
      ..moveTo(0, h)
      ..cubicTo(6, h, 9, h - 3, 9, h - 9)
      ..lineTo(9, 11)
      ..quadraticBezierTo(9, 0, 20, 0)
      ..lineTo(w - 20, 0)
      ..quadraticBezierTo(w - 9, 0, w - 9, 11)
      ..lineTo(w - 9, h - 9)
      ..cubicTo(w - 9, h - 3, w - 6, h, w, h)
      ..close();
  }

  @override
  bool shouldReclip(_PaperEdge oldClipper) => false;
}

class _LacquerStrip extends StatefulWidget {
  final Session session;
  final Key searchKey;
  final VoidCallback findTabs;
  final void Function(Document, Rect) options;
  final bool wide;
  const _LacquerStrip(
      {required this.session,
      required this.searchKey,
      required this.findTabs,
      required this.options,
      required this.wide});
  @override
  State<_LacquerStrip> createState() => _LacquerStripState();
}

class _LacquerStripState extends State<_LacquerStrip> {
  Session get session => widget.session;
  bool get nativeMac =>
      ReaderWindows.enabled && _isMacOS && ReaderWindows.secondary == null;
  static const _controls = MethodChannel('tpr/reader_window');
  double? _stripHeight;
  final currentKey = GlobalKey();
  Document? shown, hover;
  @override
  void initState() {
    super.initState();
    if (nativeMac) windowManager.setTitleBarStyle(TitleBarStyle.hidden);
  }

  @override
  void dispose() {
    if (nativeMac) {
      _controls.invokeMethod<void>('setStripHeight');
      windowManager.setTitleBarStyle(TitleBarStyle.normal);
    }
    super.dispose();
  }

  ButtonStyle tabControl(Color ink) => ButtonStyle(
        shape: WidgetStatePropertyAll(
            RoundedRectangleBorder(borderRadius: BorderRadius.circular(8))),
        splashFactory: NoSplash.splashFactory,
        overlayColor: WidgetStateProperty.resolveWith((states) {
          if (states.contains(WidgetState.pressed)) {
            return ink.withValues(alpha: .16);
          }
          if (states.contains(WidgetState.focused)) {
            return ink.withValues(alpha: .12);
          }
          if (states.contains(WidgetState.hovered)) {
            return ink.withValues(alpha: .085);
          }
          return Colors.transparent;
        }),
      );

  Widget tab(Document doc, double height, double limit) {
    final p = context.paper;
    final active = doc == session.tab;
    final title = doc.current.title;
    final match = _documentTitle.firstMatch(title);
    final ref = match?[1];
    final name = match?[2] ?? title;
    final hot = hover == doc;
    final size = math.min(
        limit,
        doc.pinned
            ? 104.0
            : widget.wide
                ? (title.length > 24 ? 324.0 : 271.0)
                : 216.0);
    final compact = size < 160;
    final short = ref ??
        (doc.current.searching || title == 'New tab'
            ? title
            : _compactReference('', doc.current.place.book, title));
    final close = !doc.pinned && (hot || active && size >= 108);
    final text = p
        .style('ui/body', active ? p.ink : p.inverse)
        .copyWith(fontSize: 15, fontWeight: FontWeight.w500, height: 1.25);
    final content = Builder(builder: (anchor) {
      void options() {
        final box = anchor.findRenderObject() as RenderBox;
        widget.options(doc, box.localToGlobal(Offset.zero) & box.size);
      }

      return GestureDetector(
          onTertiaryTapUp: (_) => session.close(doc),
          child: Material(
              color: active
                  ? p.page
                  : hot
                      ? Colors.white.withValues(alpha: .09)
                      : Colors.transparent,
              child: InkWell(
                  onTap: () => active ? options() : session.select(doc),
                  onSecondaryTap: options,
                  onLongPress: options,
                  hoverColor: Colors.transparent,
                  focusColor: p.gold.withValues(alpha: .22),
                  child: Padding(
                      padding: EdgeInsets.only(
                          left: size < 220 ? 12 : 24, right: 12),
                      child: Row(children: [
                        if (ref != null && !compact) ...[
                          ConstrainedBox(
                              constraints: BoxConstraints(
                                  maxWidth: math.min(106, size - 96)),
                              child: Text(ref,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: text.copyWith(
                                      fontSize: 13,
                                      color: active ? p.action : p.gold))),
                          const SizedBox(width: 8)
                        ],
                        Expanded(
                            child: compact
                                ? Center(
                                    child: FittedBox(
                                        fit: BoxFit.scaleDown,
                                        child: Text(short,
                                            maxLines: 1,
                                            style: text.copyWith(
                                                fontSize: 13,
                                                color: active
                                                    ? p.action
                                                    : p.gold))))
                                : Text(name,
                                    style: text,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis)),
                        if (close)
                          SizedBox.square(
                              dimension: size < 108 ? 28 : 38,
                              child: IconButton(
                                  tooltip: 'Close tab',
                                  style: tabControl(active ? p.ink : p.inverse),
                                  padding: EdgeInsets.zero,
                                  onPressed: () => session.close(doc),
                                  icon: Glyph('Close',
                                      size: 17,
                                      color: active ? p.muted : p.inverse)))
                      ])))));
    });
    return DragTarget<Document>(
        key: active ? currentKey : ObjectKey(doc),
        onAcceptWithDetails: (d) => session.drop(d.data, doc),
        builder: (c, candidates, _) => Draggable<Document>(
            data: doc,
            feedback: Material(
                color: p.page,
                borderRadius: BorderRadius.circular(8),
                child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Text(title, style: p.style('ui/body')))),
            child: MouseRegion(
                onEnter: (_) => setState(() => hover = doc),
                onExit: (_) {
                  if (hover == doc) setState(() => hover = null);
                },
                child: Semantics(
                    selected: active,
                    label: title,
                    child: Tooltip(
                        message: title,
                        waitDuration: const Duration(milliseconds: 700),
                        child: Container(
                            width: size,
                            height: height,
                            padding: const EdgeInsets.only(top: 5),
                            decoration: BoxDecoration(
                                border: candidates.isEmpty
                                    ? null
                                    : Border(
                                        left: BorderSide(
                                            color: p.gold, width: 2))),
                            child: ClipPath(
                                clipper: const _PaperEdge(),
                                child: content)))))));
  }

  Widget group(String name, List<Document> docs, double height, double limit) {
    final p = context.paper;
    final folded = session.folded.contains(name);
    return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: Stack(children: [
          Positioned.fill(
              top: 5,
              bottom: 5,
              child: DecoratedBox(
                  decoration: BoxDecoration(
                      color: p.mode == TprMode.night ? p.selected : p.tabs,
                      borderRadius: BorderRadius.circular(8)))),
          Row(children: [
            SizedBox(
                width: _groupLabelWidth,
                child: TextButton(
                    onPressed: () {
                      if (!session.folded.remove(name)) {
                        session.folded.add(name);
                      }
                      session.changed();
                    },
                    style: TextButton.styleFrom(
                        foregroundColor: p.gold,
                        padding: const EdgeInsets.symmetric(horizontal: 10)),
                    child: Text(name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: p.style('ui/tab', p.gold)))),
            Container(
                width: 1, height: 16, color: p.gold.withValues(alpha: .52)),
            for (final doc in docs)
              if (!folded || doc == session.tab) tab(doc, height, limit)
          ])
        ]));
  }

  static const _groupLabelWidth = 96.0;

  Widget strip(double height, double available) {
    final visible = session.tabs.where((doc) =>
        doc.group.isEmpty ||
        !session.folded.contains(doc.group) ||
        doc == session.tab);
    final count = visible.length;
    final pins = visible.where((doc) => doc.pinned).length;
    final groups =
        session.tabs.map((doc) => doc.group).where((g) => g.isNotEmpty).toSet();
    // Leave space for the new-tab button, group labels, margins and dividers.
    final room = available - 48 - groups.length * (_groupLabelWidth + 17);
    final share = room / math.max(1, count);
    final limit = math.max(
        76.0,
        share > 104 && count > pins
            ? (room - 104 * pins) / (count - pins)
            : share);
    final sections = <Widget>[];
    final grouped = <String>{};
    for (final doc in session.tabs) {
      if (doc.group.isEmpty) {
        sections.add(tab(doc, height, limit));
      } else if (grouped.add(doc.group)) {
        sections.add(group(
            doc.group,
            session.tabs.where((e) => e.group == doc.group).toList(),
            height,
            limit));
      }
    }
    return Align(
        alignment: Alignment.centerLeft,
        child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              ...sections,
              SizedBox.square(
                  dimension: 44,
                  child: IconButton(
                      tooltip: readerLabel(context, 'New tab'),
                      style: tabControl(context.paper.inverse),
                      padding: EdgeInsets.zero,
                      onPressed: () => session.search(newTab: true),
                      icon: Glyph('Add', color: context.paper.inverse)))
            ])));
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    final height =
        math.max(46.0, MediaQuery.textScalerOf(context).scale(22) + 20);
    if (nativeMac && _stripHeight != height) {
      _stripHeight = height;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _controls.invokeMethod<void>('setStripHeight', height);
      });
    }
    if (shown != session.tab) {
      shown = session.tab;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final c = currentKey.currentContext;
        if (c != null) Scrollable.ensureVisible(c, alignment: .5);
      });
    }
    return GestureDetector(
        onPanStart: nativeMac ? (_) => windowManager.startDragging() : null,
        child: ColoredBox(
            color: p.bar,
            child: SizedBox(
                height: height,
                child: Row(children: [
                  SizedBox(width: nativeMac ? 79 : 6),
                  SizedBox(
                      width: 44,
                      child: IconButton(
                          key: widget.searchKey,
                          tooltip: 'Search tabs',
                          onPressed: widget.findTabs,
                          padding: EdgeInsets.zero,
                          style: tabControl(p.inverse),
                          icon: Glyph('Expand', color: p.inverse, size: 16))),
                  Expanded(
                      child: LayoutBuilder(
                          builder: (_, constraints) =>
                              strip(height, constraints.maxWidth))),
                  if (widget.wide)
                    Padding(
                        padding: const EdgeInsets.only(left: 20, right: 27),
                        child: SvgPicture.string(
                            '<svg viewBox="0 0 14 18" xmlns="http://www.w3.org/2000/svg"><path d="M6.91 2.57 C-.47 -1.93 -2.72 5.79 4.02 10.93 C5.95 12.43 6.91 14.79 6.91 18 C7.34 15 8.52 12.54 10.44 10.61 C17.19 3.54 13.33 -1.61 7.23 2.57 L6.91 0Z"/></svg>',
                            height: 25,
                            excludeFromSemantics: true,
                            colorFilter:
                                ColorFilter.mode(p.gold, BlendMode.srcIn)))
                ]))));
  }
}
