part of 'workspace.dart';

extension _Reading on _WorkspaceState {
  Future<void> loadPair(List<Passage> rows, int ticket) async {
    final here = loc;
    final target = here.related;
    if (target.isEmpty) {
      if (here.companion != null && here.layout == Layout.split) {
        final result = await corpus.read(here.companion!,
            language: here.companionLanguage, variants: s.variants);
        if (ticket == revision) partners = result;
      } else {
        partners = rows;
      }
      return;
    }
    if (here.layout == Layout.interleaved) {
      final matches = await corpus.alignedRows(
          rows.first.place, target, rows.last.place.para);
      if (ticket != revision) return;
      final seen = <String>{};
      final present = rows.map((r) => r.place.key).toSet();
      for (final r in matches) {
        final source =
            Place(here.place.book, r['src_para'] as int, r['src_line'] as int);
        if (!present.contains(source.key) || !seen.add(Place.from(r).key)) {
          continue;
        }
        (paired[source.key] ??= [])
            .add(Passage(Place.from(r), cleanText(r['pali'] as String)));
      }
    } else {
      final start = here.companion ??
          (await corpus.links(here.place, target)).firstOrNull?.place ??
          await corpus.linkedHeading(here.place, target);
      if (ticket != revision || start == null) return;
      final result = await corpus.read(start,
          language: here.companionLanguage, variants: s.variants);
      if (ticket == revision) {
        partners = result;
        here.companion = start;
      }
    }
  }

  Future<void> align(Passage line) async {
    final ticket = revision;
    if (loc.related.isEmpty) {
      var index = partners.indexWhere((p) => p.place.key == line.place.key);
      if (index < 0) {
        final result = await corpus.read(line.place,
            language: loc.companionLanguage, variants: s.variants);
        if (ticket != revision) return;
        partners = result;
        index = 0;
        refresh();
      }
      if (secondary.isAttached) secondary.jumpTo(index: index + 1);
      return;
    }
    final matches = await corpus.links(line.place, loc.related);
    if (!mounted || ticket != revision) return;
    Future<void> jump(Place place) async {
      final rows = await corpus.read(place, language: loc.companionLanguage);
      if (ticket != revision) return;
      loc.companion = place;
      partners = rows;
      if (secondary.isAttached) secondary.jumpTo(index: 1);
      s.changed();
    }

    if (matches.isEmpty) {
      final fallback = await corpus.linkedHeading(line.place, loc.related);
      if (ticket != revision || !mounted) return;
      if (fallback != null) {
        await jump(fallback);
        message('Showing the linked section.');
      } else {
        message('No linked explanation for this section.');
      }
      return;
    }
    if (matches.length == 1) {
      jump(matches.first.place);
      return;
    }
    panel(
        'Linked explanations',
        (c) => Column(children: [
              for (final m in matches) option(c, m.pali, () => jump(m.place))
            ]));
  }

  Widget reader() {
    if (error != null) {
      return Center(
          child: TextButton(onPressed: reload, child: Text('$error Retry')));
    }
    if (lines.isEmpty) return const Center(child: CircularProgressIndicator());
    final split = loc.layout == Layout.split;
    return Column(children: [
      if (wide && !immersive && !split && section != null)
        LayoutBuilder(
            builder: (_, box) => Padding(
                padding: EdgeInsets.only(
                    left: readingInset(box.maxWidth) + 8,
                    top: 48,
                    bottom: 26,
                    right: 28),
                child: Align(
                    alignment: Alignment.centerLeft,
                    child: InkWell(
                        onTap: sections,
                        child: Text(section!.label,
                            key: sectionAnchor,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style:
                                p.style('reader/section-desktop', p.action))))))
      else if (!immersive && section != null)
        TextButton(
            onPressed: sections,
            child: Text(section!.label,
                key: sectionAnchor,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: p.style('reader/section-mobile', p.action))),
      if (!wide && !immersive && !condensed && !split && !s.hint)
        const BodhiRule(),
      if (s.hint && !immersive && !wide)
        Material(
            color: p.note,
            child: Row(children: [
              const SizedBox(width: 16),
              Expanded(
                  child: Text('Tap a word for its meaning. Hold to select.',
                      style: p.style('ui/body'))),
              Tool('Close', 'Dismiss hint', () {
                s.hint = false;
                s.changed();
              })
            ])),
      Expanded(child: LayoutBuilder(builder: (context, box) {
        if (!split) return pane(false, box.maxWidth);
        final vertical = box.maxWidth < 684;
        if (vertical && box.maxHeight < 195) return pane(false, box.maxWidth);
        final size = (vertical ? box.maxHeight : box.maxWidth) - 44;
        final lower = vertical ? 0.24 : 320 / size;
        final ratio = loc.fraction.clamp(lower, 1 - lower);
        void saveRatio() {
          final layout = s.readingLayout;
          if (layout == null || layout.mode != Layout.split) return;
          s.setReadingLayout(ReadingLayout(layout.mode,
              language: layout.language,
              second: layout.second,
              category: layout.category,
              fraction: loc.fraction));
          appliedLayout = s.prefs.getString(Session.layoutKey);
        }

        void resize(double delta, {bool dragging = false}) {
          loc.fraction = (ratio + delta / size).clamp(lower, 1 - lower);
          if (!dragging) saveRatio();
          s.changed();
        }

        final divider = CallbackShortcuts(
            bindings: {
              SingleActivator(vertical
                  ? LogicalKeyboardKey.arrowUp
                  : LogicalKeyboardKey.arrowLeft): () => resize(-20),
              SingleActivator(vertical
                  ? LogicalKeyboardKey.arrowDown
                  : LogicalKeyboardKey.arrowRight): () => resize(20),
            },
            child: Focus(
                child: Semantics(
                    label: 'Resize panes',
                    onIncrease: () => resize(20),
                    onDecrease: () => resize(-20),
                    child: GestureDetector(
                        onPanUpdate: (e) => resize(
                            vertical ? e.delta.dy : e.delta.dx,
                            dragging: true),
                        onPanEnd: (_) => saveRatio(),
                        behavior: HitTestBehavior.opaque,
                        child: Center(
                            child: Container(
                                width: vertical ? 46 : 4,
                                height: vertical ? 4 : 46,
                                color: p.muted))))));
        return Flex(
            direction: vertical ? Axis.vertical : Axis.horizontal,
            children: [
              SizedBox(
                  width: vertical ? null : size * ratio,
                  height: vertical ? size * ratio : null,
                  child: pane(false, vertical ? box.maxWidth : size * ratio)),
              SizedBox(
                  width: vertical ? null : 44,
                  height: vertical ? 44 : null,
                  child: divider),
              Expanded(
                  child: Column(children: [
                Row(children: [
                  const SizedBox(width: 16),
                  Expanded(
                      child: Text(
                          loc.related.isEmpty
                              ? languageName(loc.companionLanguage)
                              : corpus.books[loc.related]?.label ?? '',
                          style: p.style('ui/tab', p.action),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis)),
                  Tool('More', 'Companion options', companionMenu)
                ]),
                Expanded(
                    child: pane(
                        true, vertical ? box.maxWidth : size * (1 - ratio)))
              ]))
            ]);
      }))
    ]);
  }

  double readingInset(double available) =>
      (math.max(baseMargin, (available - 680) / 2) + s.marginOffset)
          .clamp(0.0, available * .24);

  Future<void> extendPane(bool other, bool before) async {
    final items = other ? partners : lines;
    if (items.isEmpty || extending.contains(other)) return;
    final ticket = revision;
    final edge = before ? items.first.place : items.last.place;
    if (exhausted[(other, before)] == edge.key) return;
    extending.add(other);
    bool current() =>
        mounted &&
        revision == ticket &&
        identical(items, other ? partners : lines);
    try {
      final more = await corpus.read(
          before ? edge : Place(edge.book, edge.para, edge.line + 1),
          before: before,
          language: other || loc.language.isEmpty
              ? loc.companionLanguage
              : loc.language,
          variants: s.variants);
      if (!current()) return;
      if (more.isEmpty) {
        exhausted[(other, before)] = edge.key;
        return;
      }
      if (!other &&
          loc.layout == Layout.interleaved &&
          loc.related.isNotEmpty) {
        await loadPair(more, ticket);
        if (!current()) return;
      }
      final updated = before ? [...more, ...items] : [...items, ...more];
      if (before) {
        // Remount at the old first sentence, keeping it in view as rows
        // are inserted above it. Row zero provides the top reading inset.
        prependAnchor[other] = more.length + 1;
        if (!other && player) speaking += more.length;
      }
      if (other) {
        partners = updated;
      } else {
        lines = updated;
      }
      refresh();
    } catch (_) {
      if (current()) message('Could not load more text. Scroll to retry.');
    } finally {
      if (revision == ticket) extending.remove(other);
    }
  }

  Widget pane(bool other, double available) {
    if (!other) readingWidth = available;
    final items = other ? partners : lines;
    if (items.isEmpty) return const Center(child: Text('No linked text here.'));
    final inset = readingInset(available);
    return NotificationListener<ScrollNotification>(
        onNotification: (e) {
          if (e.depth != 0 || e.metrics.axis != Axis.vertical) return false;
          final delta = e is ScrollUpdateNotification
              ? e.scrollDelta ?? 0
              : e is OverscrollNotification
                  ? e.overscroll
                  : 0;
          if (delta < 0 && e.metrics.extentBefore <= 1) {
            extendPane(other, true);
          } else if (delta > 0 &&
              e.metrics.extentAfter < e.metrics.viewportDimension) {
            extendPane(other, false);
          }
          if (e is! UserScrollNotification) return false;
          if (player) follow = false;
          if (phone &&
              !other &&
              !player &&
              e.direction != ScrollDirection.idle) {
            final next = e.direction == ScrollDirection.reverse;
            if (next != condensed) {
              condensed = next;
              refresh();
            }
          }
          return false;
        },
        child: GestureDetector(
            onTap: () {
              if (word != null) {
                clearWord();
              } else {
                immersive = !immersive;
                condensed = false;
                refresh();
              }
            },
            behavior: HitTestBehavior.translucent,
            child: ScrollablePositionedList.builder(
                key: ValueKey('$revision-$other-${items.first.place.key}'),
                scrollOffsetController: other ? secondaryPixels : primaryPixels,
                itemScrollController: other ? secondary : scroll,
                itemPositionsListener: other ? otherPositions : positions,
                padding: EdgeInsets.fromLTRB(
                    inset, 0, inset, player && !phone ? 108 : 12),
                initialScrollIndex: prependAnchor[other] ?? 1,
                itemCount: items.length + 1,
                itemBuilder: (context, i) {
                  if (i == 0) return const SizedBox(height: 12);
                  final line = items[i - 1];
                  if (!other && i == 1 && line == promotedHeading) {
                    return const SizedBox.shrink();
                  }
                  final interleaved =
                      !other && loc.layout == Layout.interleaved;
                  final language = other ? loc.companionLanguage : loc.language;
                  final translated =
                      language.isNotEmpty && line.translation.isNotEmpty;
                  final text = translated ? line.translation : line.pali;
                  final style = p.style(
                      line.heading
                          ? 'reader/section-mobile'
                          : interleaved
                              ? 'pair/pali'
                              : available >= 600
                                  ? 'reader/desktop'
                                  : 'reader/mobile',
                      line.heading ? p.action : p.ink);
                  final font = script == Script.roman &&
                          !Prefs.instance.containsKey(romanFontNamePref)
                      ? 'Gentium Plus'
                      : FontUtils.getfontName(script: script);
                  final marks =
                      s.saved.where((m) => m.place.key == line.place.key);
                  final active = player &&
                      speaking < lines.length &&
                      lines[speaking].place.key == line.place.key &&
                      (other
                          ? translated && activeVoice == language
                          : !translated || activeVoice == language);
                  return Container(
                      key: i == 1
                          ? (other ? firstCompanionRow : firstRow)
                          : null,
                      margin: EdgeInsets.only(
                          bottom: wide && !interleaved ? 24 : 19),
                      padding: const EdgeInsets.only(left: 6),
                      decoration: BoxDecoration(
                          border: Border(
                              left: BorderSide(
                                  width: 2,
                                  color: active && phone
                                      ? p('mark/current')
                                      : Colors.transparent))),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (language.isNotEmpty && !translated)
                              Text('Translation unavailable · Pāḷi',
                                  style: p.style('ui/label', p.muted)),
                            _Line(
                                center: s.chant ||
                                    (!wide &&
                                        loc.layout != Layout.split &&
                                        text.trim().endsWith("?")),
                                text: text,
                                script: translated ? Script.roman : script,
                                style: style.copyWith(
                                    color: active && playing ? p.action : null,
                                    fontFamily: translated ? 'TPR Serif' : font,
                                    fontSize: style.fontSize! * s.scale,
                                    height: style.height! * s.leading),
                                selected:
                                    word != null && occurrence == line.place.key
                                        ? occurrenceStart
                                        : -1,
                                marks: marks.where((m) =>
                                    m.language == (translated ? language : "")),
                                speaking: active &&
                                        (translated
                                            ? activeVoice == language
                                            : activeVoice == TtsPlan.pali)
                                    ? (offset, end)
                                    : null,
                                onWord: translated
                                    ? (loc.layout == Layout.split && !other
                                        ? (_, __) => align(line)
                                        : null)
                                    : (v, start) {
                                        occurrence = line.place.key;
                                        occurrenceStart = start;
                                        if (player && !other) {
                                          pause();
                                          speaking = i - 1;
                                          offset = start;
                                          end = start + v.length;
                                        }
                                        if (loc.layout == Layout.split &&
                                            !other) {
                                          align(line);
                                        }
                                        define(v);
                                      },
                                onHover: translated ? null : previewWord,
                                onLeave: hidePreview,
                                onSelection: (value, start) => selection(
                                    line, value, start,
                                    language: translated ? language : '')),
                            if (interleaved)
                              Padding(
                                  padding:
                                      const EdgeInsets.only(left: 15, top: 4),
                                  child: _Line(
                                      text: loc.related.isEmpty
                                          ? (loc.companionLanguage.isEmpty
                                              ? line.pali
                                              : line.translation.isEmpty
                                                  ? 'Translation unavailable'
                                                  : line.translation)
                                          : paired[line.place.key]
                                                  ?.map((e) => e.pali)
                                                  .join('\n') ??
                                              '',
                                      selected: -1,
                                      marks: marks.where((m) =>
                                          loc.related.isEmpty &&
                                          m.language == loc.companionLanguage),
                                      center: false,
                                      script: loc.companionLanguage.isNotEmpty
                                          ? Script.roman
                                          : script,
                                      onSelection: (value, start) => selection(
                                          paired[line.place.key]?.firstOrNull ?? line, value, start,
                                          language: loc.companionLanguage),
                                      onWord: loc.companionLanguage.isNotEmpty
                                          ? null
                                          : (v, _) => define(v),
                                      onHover: loc.companionLanguage.isNotEmpty
                                          ? null
                                          : previewWord,
                                      onLeave: hidePreview,
                                      speaking:
                                          active && activeVoice == loc.companionLanguage
                                              ? (offset, end)
                                              : null,
                                      style: p.style('pair/translation', p('text/translation')).copyWith(
                                          fontSize: 16 * s.scale,
                                          height: 1.5 * s.leading))),
                            for (final m
                                in marks.where((m) => m.note.isNotEmpty))
                              Align(
                                  alignment: Alignment.centerLeft,
                                  child: TextButton(
                                      onPressed: () => panel(
                                          m.title,
                                          (c) => Text(m.note,
                                              style:
                                                  p.style('dictionary/note'))),
                                      child: const Text('¹ Note')))
                          ]));
                })));
  }
}

class _Line extends StatefulWidget {
  final bool center;
  final String text;
  final Script script;
  final TextStyle style;
  final int selected;
  final Iterable<Mark> marks;
  final (int, int)? speaking;
  final void Function(String, int)? onWord;
  final void Function(String, String, Rect)? onHover;
  final VoidCallback onLeave;
  final void Function(String, int) onSelection;
  const _Line(
      {required this.center,
      required this.text,
      required this.script,
      required this.style,
      required this.selected,
      required this.marks,
      required this.speaking,
      required this.onWord,
      required this.onHover,
      required this.onLeave,
      required this.onSelection});
  @override
  State<_Line> createState() => _LineState();
}

class _LineState extends State<_Line> {
  final taps = <TapGestureRecognizer>[];
  // The render object knows the exact glyph bounds after shaping, script
  // conversion, line wrapping and text scaling.
  void enter(String raw, String display, int start, Offset pointer) {
    if (widget.onHover == null || !mounted) return;
    RenderEditable? editable;
    void visit(RenderObject child) {
      if (child is RenderEditable) {
        editable = child;
      } else if (editable == null) {
        child.visitChildren(visit);
      }
    }

    visit(context.findRenderObject()!);
    final render = editable;
    if (render == null) return;
    final boxes = render.getBoxesForSelection(
        TextSelection(baseOffset: start, extentOffset: start + display.length));
    if (boxes.isEmpty) return;
    final local = render.globalToLocal(pointer);
    final box = boxes
        .firstWhere((b) => b.toRect().contains(local),
            orElse: () => boxes.first)
        .toRect();
    widget.onHover!(raw, display, box.shift(render.localToGlobal(Offset.zero)));
  }

  @override
  void dispose() {
    for (final tap in taps) {
      tap.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    final text = widget.text;
    final parts = <TextSpan>[];
    final ranges = <(int, int, int, int)>[];
    TextSelection? spokenRange;
    int delta = 0;
    int cursor = 0, index = 0;
    // Pāḷi editions separate quotation marks with spaces. Tighten the
    // display while retaining the source indices for speech and annotations.
    void punctuation(int until) {
      final original = text.substring(cursor, until);
      final display = widget.onHover == null
          ? original
          : original
              .replaceAll('‘‘ ', '“')
              .replaceAll(' ’’', '”')
              .replaceAll('‘ ', '‘')
              .replaceAll(' ’', '’')
              .replaceAll('’ ', '’');
      delta += display.length - original.length;
      parts.add(TextSpan(text: display));
    }

    for (final match
        in RegExp(r'[\p{L}\p{M}]+', unicode: true).allMatches(text)) {
      if (cursor < match.start) {
        punctuation(match.start);
      }
      final raw = match[0]!;
      final display = widget.script == Script.roman
          ? raw
          : PaliScript.getScriptOf(script: widget.script, romanText: raw);
      ranges.add((
        match.start + delta,
        match.start + delta + display.length,
        match.start,
        match.end
      ));
      delta += display.length - raw.length;
      final selected = widget.selected == match.start;
      final spoken = widget.speaking != null &&
          match.start < widget.speaking!.$2 &&
          match.end > widget.speaking!.$1;
      if (spoken) {
        spokenRange = TextSelection(
            baseOffset: ranges.last.$1, extentOffset: ranges.last.$2);
      }
      final marked = widget.marks.any((m) =>
          m.kind != 'Bookmark' &&
          match.start < m.start + m.excerpt.length &&
          match.end > m.start);
      if (index == taps.length) taps.add(TapGestureRecognizer());
      final tap = taps[index++]
        ..onTap = widget.onWord == null
            ? null
            : () => widget.onWord!(raw, match.start);
      final displayStart = ranges.last.$1;
      parts.add(TextSpan(
          text: display,
          recognizer: tap,
          onEnter: selected
              ? null
              : (e) => enter(raw, display, displayStart, e.position),
          onExit: (_) => widget.onLeave(),
          style: TextStyle(
              color: selected || spoken ? p.action : null,
              decoration: spoken ? TextDecoration.underline : null,
              decorationColor:
                  p.mode == TprMode.paper ? p.gold : p('mark/current'),
              decorationThickness: 2,
              backgroundColor: marked || selected ? p.selected : null)));
      cursor = match.end;
    }
    punctuation(text.length);
    final selectable = SelectableText.rich(
        TextSpan(style: widget.style, children: parts),
        textAlign: widget.center ? TextAlign.center : TextAlign.start,
        contextMenuBuilder: (c, state) {
      final selection = state.textEditingValue.selection;
      return AdaptiveTextSelectionToolbar.buttonItems(
          anchors: state.contextMenuAnchors,
          buttonItems: [
            ...state.contextMenuButtonItems,
            if (!selection.isCollapsed)
              ContextMenuButtonItem(
                  label: 'Save or share',
                  onPressed: () {
                    state.hideToolbar();
                    if (widget.script != Script.roman || delta != 0) {
                      final span = ranges.where((r) =>
                          r.$1 < selection.end && r.$2 > selection.start);
                      if (span.isNotEmpty) {
                        widget.onSelection(
                            text.substring(span.first.$3, span.last.$4),
                            span.first.$3);
                        return;
                      }
                    }
                    widget.onSelection(
                        selection.textInside(state.textEditingValue.text),
                        selection.start);
                  })
          ]);
    });
    return _LineMarker(
        inset: MediaQuery.sizeOf(context).width < 600 ? 7 : 17,
        selection: spokenRange,
        color: p.action,
        child: selectable);
  }
}

// Use the shaped glyph bounds so wrapping, scaling and alternate scripts
// move the marker to the actual spoken line.
class _LineMarker extends SingleChildRenderObjectWidget {
  final double inset;
  final TextSelection? selection;
  final Color color;
  const _LineMarker(
      {required this.inset,
      required this.selection,
      required this.color,
      required super.child});
  @override
  _MarkerBox createRenderObject(BuildContext context) =>
      _MarkerBox(selection, color, inset);
  @override
  void updateRenderObject(BuildContext context, _MarkerBox render) {
    if (render.inset != inset ||
        render.selection != selection ||
        render.color != color) {
      render.inset = inset;
      render.selection = selection;
      render.color = color;
      render.markNeedsPaint();
    }
  }
}

class _MarkerBox extends RenderProxyBox {
  TextSelection? selection;
  Color color;
  double inset;
  _MarkerBox(this.selection, this.color, this.inset);
  @override
  void paint(PaintingContext context, Offset offset) {
    super.paint(context, offset);
    final range = selection;
    if (range == null) return;
    void find(RenderObject node) {
      if (node is RenderEditable) {
        final box = node.getBoxesForSelection(range).firstOrNull;
        if (box != null) {
          final center =
              node.localToGlobal(box.toRect().center, ancestor: this);

          if (inset > 7) {
            context.canvas.drawLine(
                offset + Offset(-inset, 4),
                offset + Offset(-inset, size.height - 4),
                Paint()
                  ..color = color.withValues(alpha: .55)
                  ..strokeWidth = 2);
          }
          context.canvas.drawCircle(
              offset + Offset(-inset, center.dy), 3.5, Paint()..color = color);
        }
      } else {
        node.visitChildren(find);
      }
    }

    visitChildren(find);
  }
}
