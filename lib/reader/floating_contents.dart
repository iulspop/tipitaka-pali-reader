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

int _activeSection(List<_Section> entries, Place? at) => at == null
    ? -1
    : entries.lastIndexWhere((e) {
        final start = e.$1.place!;
        return start.para < at.para ||
            start.para == at.para && start.line <= at.line;
      });

extension _Contents on _WorkspaceState {
  Branch outlineDocument(Branch current) =>
      current.path.where((n) => n.isLibraryDocument).lastOrNull ??
      (linkedFrom != null || current.parent?.place == null
          ? current
          : current.parent!);

  Future<void> jumpToSection(Branch item, [Place? passage]) async {
    final place = passage ?? item.place!;
    final target = _linkTarget();
    if (target != _TabTarget.current) {
      openLibraryLink(place, item.title, target, source: loc.librarySource);
      return;
    }
    final request = ++sectionRequest;
    final ticket = revision;
    bool current() =>
        mounted && ticket == revision && request == sectionRequest;
    final spoken = track?.index[place.key];
    if (player && spoken != null) {
      await _seek(spoken, alignment: 0);
      return;
    }

    final next = loc.copy()
      ..place = place
      ..progress = 0
      ..title = item.libraryEntry.title;
    try {
      var index = lines.indexWhere((row) => row.place.key == place.key);
      // In continuous mode the destination can lie outside the current
      // window. Keep the old page visible until the replacement is ready.
      List<Passage>? replacement;
      if (index < 0 && continuous) {
        replacement = await readPane(place, false,
            language: _speechLanguage, variants: s.variants);
        if (!current()) return;
        if (replacement.isNotEmpty) {
          index = 0;
          if (next.layout == Layout.interleaved && next.related.isNotEmpty) {
            await loadPair(replacement, ticket);
            if (!current()) return;
          }
        }
      }
      if (index < 0 || !scroll.isAttached) {
        pendingSection = item;
        openLibraryLink(place, item.title, target, source: loc.librarySource);
        return;
      }

      var companionIndex = -1;
      List<Passage>? companionRows;
      if (next.layout == Layout.split) {
        final companion = next.related.isEmpty
            ? place
            : (await corpus.links(place, next.related)).firstOrNull?.place ??
                await corpus.linkedHeading(place, next.related);
        if (!current()) return;
        if (companion != null) {
          companionIndex =
              partners.indexWhere((row) => row.place.key == companion.key);
          if (companionIndex < 0) {
            companionRows = await readPane(companion, true,
                reset: true,
                language: next.companionLanguage,
                variants: s.variants);
            if (!current()) return;
            if (companionRows.isNotEmpty) {
              companionIndex = (prependAnchor[true] ?? 1) - 1;
            }
          }
          if (companionIndex >= 0) {
            next.companion = companion;
            next.companionProgress = 0;
          }
        }
      }
      if (player) stop();
      clearWord();
      if (replacement != null) {
        lines = replacement;
        prependAnchor.remove(false);
        identifyOpening(item);
      } else {
        scroll.jumpTo(index: index + 1);
      }
      if (companionIndex >= 0) {
        if (companionRows != null) {
          partners = companionRows;
        } else if (secondary.isAttached) {
          secondary.jumpTo(index: companionIndex + 1);
        }
      }
      section = item;
      // Record the jump in the tab trail without triggering reload() in update().
      displayed = next;
      s.open(next);
    } catch (_) {
      if (current()) message('Could not open this section.');
    }
  }

  Widget floatingContents(Branch current) {
    final document = outlineDocument(current);
    final entries = _outline(document);
    if (lines.isEmpty) return const SizedBox.shrink();
    // A flat document gets one continuous preview, without inventing a TOC
    // entry for the library or the speech controls.
    final flat = entries.isEmpty;
    if (flat) entries.add((document, 0));
    return LayoutBuilder(builder: (context, box) {
      final split = loc.layout == Layout.split;
      final size = box.maxWidth - 44;
      final available = split && size >= 640
          ? size * loc.fraction.clamp(320 / size, 1 - 320 / size)
          : box.maxWidth;
      final margin = readingInset(available);
      final left = math.min(23.0, margin * .2);
      final top = hasOpeningLink || split ? 68.0 : 12.0;
      if (box.maxHeight < top + 160) return const SizedBox.shrink();
      // At book scale, shaping every word blocks the first frame. Keep a
      // passage-level map and reserve individual word boxes for short texts.
      final coarse = lines.length > 200 ||
          lines.fold<int>(0, (sum, line) =>
              sum + line.pali.length + line.translation.length) > 32000;
      final interleaved = loc.layout == Layout.interleaved;
      final styles = <(bool, bool), TextStyle>{};
      final translationStyle = alongsideStyle;
      return Align(
          alignment: Alignment.topLeft,
          child: Padding(
              padding: EdgeInsets.only(
                  left: left, top: top, bottom: player ? 90 : 24),
              child: _FloatingContents(
                  key: contentsKey,
                  gutter: margin - left,
                  layoutKey: (
                    available,
                    margin,
                    s.textSize,
                    s.lineSpacing,
                    s.centerText,
                    loc.layout,
                    loc.language,
                    loc.companionLanguage,
                    loc.related,
                    script,
                    passageFont,
                    inlineChants,
                    wide,
                    MediaQuery.textScalerOf(context)
                  ),
                  measure: (rows, rail) {
                    final preview = _MiniLayout(
                        rail,
                        available - margin * 2 - 8,
                        MediaQuery.textScalerOf(context));
                    for (final row in rows) {
                      final translated =
                          (row.englishProse || loc.language.isNotEmpty) &&
                              row.translation.isNotEmpty;
                      final text = translated ? row.translation : row.pali;
                      final note = row.chantNote && row.translation.isEmpty;
                      final heading = inlineChants && row.heading;
                      final rowTop = preview.height;
                      if (heading) preview.space(16);
                      preview.add(
                          text,
                          note
                              ? p.style('ui/label', p.muted)
                              : heading
                                  ? p.style('reader/section-desktop', p.action)
                                  : styles.putIfAbsent((row.heading, translated),
                                      () => passageStyle(row.heading, translated,
                                          available, interleaved)),
                          coarse: coarse,
                          script: translated || heading || note
                              ? Script.roman
                              : script,
                          center: !heading &&
                              !note &&
                              (s.centerText ||
                                  (!wide &&
                                      !split &&
                                      text.trim().endsWith('?'))),
                          heading: row.heading);
                      final second = interleaved ? alongsideText(row) : null;
                      if (second != null) {
                        preview.add(second, translationStyle,
                            coarse: coarse,
                            secondary: true,
                            center: kIsWeb && s.centerText,
                            script: loc.companionLanguage.isEmpty
                                ? script
                                : Script.roman);
                      }
                      preview.space(passageGap(interleaved));
                      preview.bounds[row.place.key] = (rowTop, preview.height);
                    }
                    return preview;
                  },
                  paper: p,
                  names: names,
                  document: document,
                  entries: entries,
                  active: flat
                      ? 0
                      : _activeSection(
                          entries,
                          player && follow && speaking < lines.length
                              ? lines[speaking].place
                              : current.place),
                  passages: !flat && isChantingBook(loc.place.book)
                      ? corpus.chantPassages(loc.place.book) ?? lines
                      : lines,
                  reading: lines,
                  positions: positions,
                  railWidth: (margin - left - 6).clamp(10.0, 78.0),
                  readerHeight: box.maxHeight,
                  seek: (index, alignment, edge) {
                    if (!scroll.isAttached) return;
                    sectionRequest++;
                    detachPlayback();
                    final end = paneEnd(false);
                    final visible = positions.itemPositions.value;
                    final start =
                        visible.where((row) => row.index == 0).firstOrNull;
                    final last = visible
                        .where((row) => row.index == end.count - 1)
                        .firstOrNull;
                    final limit =
                        (1 - end.inset / box.maxHeight).clamp(0.0, 1.0);
                    // Keep a document shorter than one page pinned to the top.
                    final fits = start != null &&
                        last != null &&
                        last.itemTrailingEdge - start.itemLeadingEdge <= limit;
                    if (fits || edge == AxisDirection.up) {
                      scroll.jumpTo(index: 0);
                    } else if (edge == AxisDirection.down) {
                      scroll.jumpTo(index: end.count, alignment: limit);
                    } else {
                      scroll.jumpTo(index: index + 1, alignment: alignment);
                    }
                  },
                  visit: jumpToSection)));
    });
  }
}

class _FloatingContents extends StatefulWidget {
  final Paper paper;
  final LibraryNames names;
  final Branch document;
  final List<_Section> entries;
  bool get flat => identical(entries.first.$1, document);
  final Iterable<Passage> passages;
  final List<Passage> reading;
  final ItemPositionsListener positions;
  final Record layoutKey;
  final _MiniLayout Function(List<Passage>, double) measure;
  final int active;
  final double railWidth, gutter;
  final double readerHeight;
  final void Function(int index, double alignment, AxisDirection? edge) seek;
  final void Function(Branch, [Place?]) visit;
  const _FloatingContents(
      {super.key,
      required this.paper,
      required this.names,
      required this.document,
      required this.entries,
      required this.active,
      required this.layoutKey,
      required this.measure,
      required this.passages,
      required this.reading,
      required this.positions,
      required this.gutter,
      required this.railWidth,
      required this.readerHeight,
      required this.seek,
      required this.visit});
  @override
  State<_FloatingContents> createState() => _FloatingContentsState();
}

class _FloatingContentsState extends State<_FloatingContents>
    with SingleTickerProviderStateMixin {
  late final AnimationController fade;
  final scroll = ScrollController(keepScrollOffset: false);
  final currentRow = GlobalKey();
  Timer? enter;
  bool hovering = false;

  bool open = false;
  Timer? leave;
  late List<_MiniLayout> previews;
  late double textHeight;
  late Map<String, int> readingIndex;
  void indexReading() {
    readingIndex = {
      for (var i = 0; i < widget.reading.length; i++)
        widget.reading[i].place.key: i
    };
  }

  late int chapters;
  late List<int> chapterNumbers;

  @override
  void initState() {
    super.initState();
    fade = AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 155),
        reverseDuration: const Duration(milliseconds: 110));
    indexReading();
    indexText();
    widget.positions.itemPositions.addListener(trackViewport);
    followCurrent(instant: true);
  }

  void indexText() {
    final entries = widget.entries;
    chapters = 0;
    chapterNumbers = [
      for (final entry in entries) entry.$2 == 0 ? ++chapters : 0
    ];
    if (widget.flat) {
      previews = [widget.measure(widget.reading, widget.railWidth)];
      textHeight = previews.single.readerHeight;
      return;
    }
    final samples = List.generate(entries.length, (_) => <Passage>[]);
    final introduction = <Passage>[];
    var i = -1;
    for (final row in widget.passages) {
      final at = row.place;
      if (at.book != entries.first.$1.place!.book) continue;
      while (i + 1 < entries.length) {
        final next = entries[i + 1].$1.place!;
        if (next.para > at.para ||
            next.para == at.para && next.line > at.line) {
          break;
        }
        i++;
      }
      (i < 0 ? introduction : samples[i]).add(row);
    }
    previews = [
      for (final rows in samples) widget.measure(rows, widget.railWidth)
    ];
    textHeight = previews.fold<double>(0, (sum, p) => sum + p.readerHeight);
    if (introduction.isNotEmpty) {
      textHeight += widget.measure(introduction, widget.railWidth).readerHeight;
    }
  }

  bool numbered(int i) =>
      chapterNumbers[i] > 0 &&
      widget.railWidth >= 52 &&
      i + 1 < previews.length &&
      widget.entries[i + 1].$2 > 0;

  double previewTop(int i) => numbered(i) ? 24 : 6;

  double rowHeight(int i) {
    final group = i + 1 < previews.length &&
        widget.entries[i + 1].$2 > widget.entries[i].$2;
    return math.max(
        group ? 52.0 : 48.0, previews[i].height + previewTop(i) + 6);
  }

  int? pointer;
  double grip = .5;
  Timer? edgeTimer;
  double edgeStep = 0;
  double pointerY = 0;
  (Branch, Place?)? unloaded;

  void finishSeek({bool cancel = false}) {
    final pending = unloaded;
    unloaded = null;
    if (!cancel && pending != null) widget.visit(pending.$1, pending.$2);
  }

  // Keep the gesture on one surface even when the selected row changes.
  void scrub({bool start = false}) {
    if (!scroll.hasClients) return;
    final extent = scroll.position.viewportDimension;
    var y = scroll.offset + pointerY.clamp(0.0, extent);
    var i = 0;
    while (i + 1 < previews.length && y >= rowHeight(i)) {
      y -= rowHeight(i++);
    }
    final preview = previews[i];
    y = (y - previewTop(i)).clamp(0.0, preview.height);
    final scale = preview.scale * widget.readerHeight;
    if (scale <= 0) return;
    if (start) {
      grip = .5;
      final window = i == widget.active
          ? preview.viewport(widget.positions, widget.reading)
          : null;
      if (window != null && y >= window.$1 && y <= window.$2) {
        grip = (y - window.$1) / scale;
        return;
      }
    }
    // Reverse the same per-passage bounds used to paint the gold window.
    // In continuous mode, defer fetching an unloaded passage until release.
    final node = widget.entries[i].$1;
    unloaded = (node, null);
    for (final entry in preview.bounds.entries) {
      final (top, bottom) = entry.value;
      if (y > bottom) continue;
      final index = readingIndex[entry.key];
      if (index == null) {
        unloaded = (node, Place.parse(entry.key));
        return;
      }
      unloaded = null;
      // Clamp the whole gold window, not just the pointer. Only text
      // contributes to the reader height, so skip gaps between TOC rows.
      final before = grip * scale;
      final after = scale - before;
      var above = y, below = preview.height - y;
      for (var j = i - 1; j >= 0 && above <= before; j--) {
        above += previews[j].height;
      }
      for (var j = i + 1; j < previews.length && below <= after; j++) {
        below += previews[j].height;
      }
      AxisDirection? edge;
      if (above <= before || (i == 0 && y == 0)) {
        edge = AxisDirection.up;
      } else if (below <= after ||
          (i == previews.length - 1 && y == preview.height)) {
        edge = AxisDirection.down;
      }
      widget.seek(index, grip - (y - top) / scale, edge);
      return;
    }
  }

  void movePointer(double y, double screenY, {bool start = false}) {
    pointerY = y;
    scrub(start: start);
    if (start || !scroll.hasClients) return;
    final height = scroll.position.viewportDimension;
    final up = y < height / 2;
    final distance = up ? y : height - y;
    const zone = 36.0;
    if (distance >= zone) {
      edgeTimer?.cancel();
      return;
    }

    // Ramp gently within the rail. Beyond it, use the remaining distance
    // to the window edge, including the toolbar above or player below.
    final outside = math.max(0.0, -distance);
    final remaining =
        up ? screenY : MediaQuery.sizeOf(context).height - screenY;
    final boost = outside / math.max(1.0, outside + remaining);
    final speed = 600 * (1 - distance / zone).clamp(0.0, 1.0) +
        1800 * boost.clamp(0.0, 1.0);
    const interval = Duration(milliseconds: 16);
    edgeStep = (up ? -speed : speed) * interval.inMilliseconds / 1000;
    // Pointer events can arrive faster than frames. Keep the clock running.
    if (edgeTimer?.isActive ?? false) return;
    edgeTimer = Timer.periodic(interval, (timer) {
      if (!scroll.hasClients) return timer.cancel();
      final next = (scroll.offset + edgeStep)
          .clamp(0.0, scroll.position.maxScrollExtent);
      if (next == scroll.offset) return timer.cancel();
      scroll.jumpTo(next);
      scrub();
    });
  }

  void release(PointerEvent event) {
    if (event.pointer != pointer) return;
    edgeTimer?.cancel();
    setState(() => pointer = null);
    finishSeek(cancel: event is PointerCancelEvent);
    if (!hovering) close();
  }

  Widget railInput() => MouseRegion(
      cursor: pointer == null
          ? SystemMouseCursors.grab
          : SystemMouseCursors.grabbing,
      child: Listener(
          key: const ValueKey('minimap-seek'),
          behavior: HitTestBehavior.opaque,
          onPointerDown: (e) {
            if (pointer != null ||
                e.buttons != kPrimaryButton ||
                e.kind == ui.PointerDeviceKind.touch) {
              return;
            }
            show();
            setState(() => pointer = e.pointer);
            movePointer(e.localPosition.dy - scroll.offset, e.position.dy,
                start: true);
          },
          onPointerMove: (e) {
            if (e.pointer == pointer) {
              movePointer(pointerY + e.localDelta.dy, e.position.dy);
            }
          },
          onPointerUp: release,
          onPointerCancel: release,
          child: GestureDetector(
            supportedDevices: const {ui.PointerDeviceKind.touch},
            onTapUp: (event) {
              if (!open) return show();
              pointerY = event.localPosition.dy - scroll.offset;
              scrub(start: true);
              finishSeek();
              close();
            },
          )));

  void trackViewport() {
    if (open || widget.active < 0 || !scroll.hasClients) return;
    if (previews[widget.active].height > scroll.position.viewportDimension) {
      followCurrent();
    }
  }

  void followCurrent({bool instant = false}) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || open || !scroll.hasClients) return;
      final target = currentRow.currentContext?.findRenderObject();
      if (target == null) return;
      final position = scroll.position;
      final y = (target as RenderBox)
          .localToGlobal(Offset.zero,
              ancestor: position.context.storageContext.findRenderObject())
          .dy;
      final extent = position.viewportDimension;
      if (target.size.height > extent && widget.active >= 0) {
        final range =
            previews[widget.active].viewport(widget.positions, widget.reading);
        if (range == null) return;
        final top = y + previewTop(widget.active) + range.$1;
        final bottom = top + range.$2 - range.$1;
        if (top >= 0 && bottom <= extent) return;
        final offset = (position.pixels + top - extent * .32)
            .clamp(position.minScrollExtent, position.maxScrollExtent);
        if (instant) {
          scroll.jumpTo(offset);
        } else {
          scroll.animateTo(offset,
              duration: const Duration(milliseconds: 220),
              curve: Curves.easeOutCubic);
        }
        return;
      }
      if (y >= 0 && y + target.size.height <= extent) {
        return;
      }
      position.ensureVisible(target,
          alignment: .32,
          duration: instant ? Duration.zero : const Duration(milliseconds: 250),
          curve: Curves.easeOutCubic);
    });
  }

  @override
  void didUpdateWidget(_FloatingContents oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.reading != widget.reading) indexReading();
    if (oldWidget.positions != widget.positions) {
      oldWidget.positions.itemPositions.removeListener(trackViewport);
      widget.positions.itemPositions.addListener(trackViewport);
    }
    final changed = oldWidget.document.place?.key != widget.document.place?.key;
    if (changed ||
        oldWidget.flat != widget.flat ||
        oldWidget.passages != widget.passages ||
        widget.layoutKey != oldWidget.layoutKey ||
        widget.railWidth != oldWidget.railWidth ||
        widget.entries.length != previews.length) {
      indexText();
    }
    if (changed || tooShort) {
      edgeTimer?.cancel();
      pointer = null;
      unloaded = null;
      close();
    }
    if (tooShort) {
      hovering = false;
      return;
    }
    if (changed || oldWidget.active != widget.active) {
      followCurrent(instant: changed);
    }
  }

  @override
  void dispose() {
    edgeTimer?.cancel();
    leave?.cancel();
    enter?.cancel();
    widget.positions.itemPositions.removeListener(trackViewport);
    scroll.dispose();
    fade.dispose();
    super.dispose();
  }

  void show() {
    leave?.cancel();
    enter?.cancel();
    if (open) return;
    setState(() => open = true);
    fade.forward();
  }

  void close() {
    enter?.cancel();
    leave?.cancel();
    if (!open || pointer != null) return;
    setState(() => open = false);
    followCurrent();
    fade.reverse().then((_) {
      if (mounted && !open) setState(() {});
    });
  }

  // Use the laid-out text, excluding the minimap's minimum row heights.
  bool get tooShort => textHeight <= widget.readerHeight * 1.5;

  @override
  Widget build(BuildContext context) {
    if (tooShort) return const SizedBox.shrink();
    return rail();
  }

  Widget rail() => MouseRegion(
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
              child: panel())));

  Widget panel() {
    final p = widget.paper;
    final labels = !widget.flat && (open || !fade.isDismissed);
    final overlay = widget.gutter < 265;
    return Material(
        color: labels && overlay ? p.page : Colors.transparent,
        borderRadius: BorderRadius.circular(10),
        clipBehavior: Clip.hardEdge,
        child: SizedBox(
            width: labels
                ? (overlay ? 304 : math.min(widget.gutter, 316))
                : widget.railWidth,
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              SizedBox(
                  height: widget.flat ? 0 : 28,
                  child: labels
                      ? FadeTransition(
                          opacity: fade,
                          child: Align(
                              alignment: Alignment.topLeft,
                              child: Text(widget.names.branch(widget.document),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: p
                                      .style('library/branch', p.muted)
                                      .copyWith(fontSize: 13))))
                      : null),
              Flexible(
                  child: NotificationListener<ScrollMetricsNotification>(
                      onNotification: (_) {
                        if (!open) followCurrent();
                        return false;
                      },
                      child: ScrollConfiguration(
                          behavior: ScrollConfiguration.of(context)
                              .copyWith(scrollbars: false),
                          child: SingleChildScrollView(
                              key: const ValueKey('outline-scroll'),
                              controller: scroll,
                              primary: false,
                              physics: const ClampingScrollPhysics(),
                              child: Stack(children: [
                                Column(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      for (var i = 0;
                                          i < widget.entries.length;
                                          i++)
                                        row(i, labels),
                                    ]),
                                Positioned(
                                    left: 0,
                                    top: 0,
                                    bottom: 0,
                                    width: widget.railWidth,
                                    child: railInput()),
                              ]))))),
            ])));
  }

  Widget row(int i, bool labels) {
    final (node, depth) = widget.entries[i];
    final p = widget.paper;
    final selected = i == math.max(widget.active, 0);
    final group = i + 1 < previews.length && widget.entries[i + 1].$2 > depth;
    final preview = previews[i];
    final showCounter = numbered(i);
    final height = rowHeight(i);
    final accent = selected || group;
    final title = libraryLabel(widget.names.branch(node));
    String number(int n) => n.toString().padLeft(2, '0');
    return Semantics(
        key: selected ? currentRow : null,
        selected: selected,
        button: true,
        label: labels ? null : 'Table of contents, $title',
        child: InkWell(
            canRequestFocus: open,
            onTap: () {
              if (!open) return show();
              if (!hovering) close();
              widget.visit(node);
            },
            splashFactory: NoSplash.splashFactory,
            highlightColor: Colors.transparent,
            hoverColor: p.action.withValues(alpha: .06),
            borderRadius: BorderRadius.circular(6),
            child: SizedBox(
                height: height,
                child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SizedBox(
                          width: widget.railWidth,
                          height: height,
                          child: RepaintBoundary(
                              child: CustomPaint(
                                  painter: _MiniText(
                                      p,
                                      preview,
                                      selected,
                                      widget.positions,
                                      widget.reading,
                                      previewTop(i)),
                                  child: showCounter
                                      ? Align(
                                          alignment: Alignment.topCenter,
                                          child: Text(
                                              '${number(chapterNumbers[i])}   /   ${number(chapters)}',
                                              maxLines: 1,
                                              style: TextStyle(
                                                  fontSize: 11,
                                                  color: selected
                                                      ? p.action
                                                      : p.muted)))
                                      : null))),
                      if (labels)
                        Expanded(
                            child: FadeTransition(
                                opacity: fade,
                                child: Padding(
                                    padding: EdgeInsets.only(
                                        top: group ? 9 : 0, right: 6),
                                    child: Row(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          SizedBox(
                                              width: 16,
                                              child: group
                                                  ? null
                                                  : Divider(
                                                      height: 21,
                                                      color: selected
                                                          ? p.action
                                                          : p.rule)),
                                          const SizedBox(width: 6),
                                          Expanded(
                                              child: Text(title,
                                                  maxLines: 2,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: p
                                                      .style(
                                                          'library/branch',
                                                          accent
                                                              ? p.action
                                                              : p.ink)
                                                      .copyWith(
                                                          fontFamily:
                                                              'Gentium Plus',
                                                          height: 1.18,
                                                          fontSize: 16,
                                                          fontStyle: accent
                                                              ? FontStyle.italic
                                                              : FontStyle
                                                                  .normal))),
                                        ])))),
                    ]))));
  }
}

// Lay out at reader size, then scale both axes together. Store only the word
// silhouettes and vertical bounds, so scrolling never needs to shape text.
class _MiniLayout {
  final double width, scale, inset;
  final TextScaler scaler;
  final primary = Path(), secondaryInk = Path(), headings = Path();
  final bounds = <String, (double, double)>{};
  double height = 0;
  double get readerHeight => height / scale;
  static final words = RegExp(r'\S+');

  _MiniLayout(double rail, this.width, this.scaler)
      : inset = math.min(7.0, rail * .12),
        scale = (rail - 2 * math.min(7.0, rail * .12)) / width;

  void space(double pixels) => height += pixels * scale;

  void add(String raw, TextStyle style,
      {required Script script,
      required bool coarse,
      bool heading = false,
      bool secondary = false,
      bool center = false}) {
    final indent = secondary && !center ? _Reading.alongsideInset.left : 0.0;
    if (secondary) space(_Reading.alongsideInset.top);
    final maxWidth = math.max(1.0, width - indent);
    final ink = secondary ? secondaryInk : heading ? headings : primary;
    if (coarse) {
      // Estimate line wraps only in the thumbnail. The visible reader still
      // lays out the original text and seeking still resolves to a real row.
      final font = scaler.scale(style.fontSize ?? 16);
      final lineHeight = font * (style.height ?? 1.3);
      final length = raw.length * font * .5;
      final lines = math.max(1, (length / maxWidth).ceil());
      for (var i = 0; i < lines; i++) {
        final w = math.min(maxWidth, length - i * maxWidth);
        final left = indent + (center ? (maxWidth - w) / 2 : 0);
        ink.addRect(Rect.fromLTWH(inset + left * scale,
            height + lineHeight * scale * .28, w * scale, lineHeight * scale * .44));
        space(lineHeight);
      }
      return;
    }
    final text = script == Script.roman
        ? raw
        : PaliScript.getScriptOf(script: script, romanText: raw);
    final painter = TextPainter(
        text: TextSpan(text: text, style: style),
        textDirection: TextDirection.ltr,
        textScaler: scaler,
        textAlign: center ? TextAlign.center : TextAlign.start)
      ..layout(minWidth: maxWidth, maxWidth: maxWidth);
    for (final word in words.allMatches(text)) {
      for (final box in painter.getBoxesForSelection(
          TextSelection(baseOffset: word.start, extentOffset: word.end))) {
        final rect = box.toRect();
        if (rect.isEmpty) continue;
        ink.addRect(Rect.fromLTWH(
            inset + (indent + rect.left) * scale,
            height + (rect.top + rect.height * .28) * scale,
            rect.width * scale,
            rect.height * scale * .44));
      }
    }
    space(painter.height);
    painter.dispose();
  }

  (double, double)? viewport(
      ItemPositionsListener positions, List<Passage> reading) {
    double? first, last;
    for (final item in positions.itemPositions.value) {
      if (item.index <= 0 || item.index > reading.length) continue;
      final range = bounds[reading[item.index - 1].place.key];
      final span = item.itemTrailingEdge - item.itemLeadingEdge;
      if (range == null || span <= 0) continue;
      double at(double edge) =>
          range.$1 +
          (range.$2 - range.$1) *
              ((edge - item.itemLeadingEdge) / span).clamp(0.0, 1.0);
      first = math.min(first ?? height, at(0));
      last = math.max(last ?? 0, at(1));
    }
    return first == null ? null : (first, last!);
  }
}

class _MiniText extends CustomPainter {
  final Paper paper;
  final _MiniLayout preview;
  final List<Passage> reading;
  final bool current;
  final double topInset;
  final ItemPositionsListener positions;
  _MiniText(this.paper, this.preview, this.current, this.positions,
      this.reading, this.topInset)
      : super(repaint: current ? positions.itemPositions : null);

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint();
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    canvas.translate(0, topInset);
    Rect? highlight;
    if (current) {
      final range = preview.viewport(positions, reading);
      final top = range?.$1 ?? 0.0;
      highlight =
          Rect.fromLTRB(0, top, size.width, math.max(top + 3, range?.$2 ?? 12));
      canvas.drawRRect(
          RRect.fromRectAndRadius(highlight, const Radius.circular(2)),
          paint..color = paper.action.withValues(alpha: .16));
      canvas.drawRect(Rect.fromLTWH(0, top, 2, highlight.height),
          paint..color = paper.action);
    }
    void draw(Color color) {
      canvas.drawPath(
          preview.headings, paint..color = color.withValues(alpha: .85));
      canvas.drawPath(
          preview.primary, paint..color = color.withValues(alpha: .65));
      canvas.drawPath(
          preview.secondaryInk, paint..color = color.withValues(alpha: .43));
    }

    draw(paper.muted);
    if (highlight != null) {
      canvas.clipRect(highlight);
      draw(paper.action);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_MiniText old) =>
      old.topInset != topInset ||
      old.current != current ||
      old.paper != paper ||
      old.preview != preview ||
      old.positions != positions ||
      old.reading != reading;
}
