part of 'workspace.dart';

extension _Reading on _WorkspaceState {
  Future<List<Passage>> readPane(Place place, bool other,
      {bool before = false,
      required String language,
      required bool variants,
      bool reset = false}) async {
    final ticket = revision;
    if (reset) prependAnchor.remove(other);
    if (other && reset && !continuous) {
      final range = loc.related.isEmpty
          ? documentRange
          : await DocumentRange.resolve(corpus, place);
      if (ticket != revision) return [];
      companionRange = range;
    }
    final range = other ? companionRange : documentRange;
    if (range == null || !reset) {
      final rows = await corpus.read(place,
          language: language, variants: variants, before: before);
      return range == null
          ? rows
          : rows.where((r) => range.contains(r.place)).toList();
    }

    // Give the lazy list both ends of this document before laying it out.
    // Read outward from the bookmark so aliases resolve through Corpus.read.
    const batchSize = 256;
    Future<List<Passage>> collect(bool earlier) async {
      var cursor = place;
      final result = <Passage>[];
      while (ticket == revision) {
        if (earlier && cursor.para == range.start && cursor.line == 1) break;
        final batch = await corpus.read(cursor,
            language: language,
            variants: variants,
            before: earlier,
            count: batchSize);
        if (ticket != revision || batch.isEmpty) break;
        final inside = batch.where((row) {
          final at = row.place;
          return range.contains(at) &&
              (!earlier ||
                  at.para < cursor.para ||
                  (at.para == cursor.para && at.line < cursor.line));
        }).toList();
        result.addAll(earlier ? inside.reversed : inside);
        if (inside.length < batchSize) break;
        final edge = result.last.place;
        cursor = earlier ? edge : Place(edge.book, edge.para, edge.line + 1);
      }
      return result;
    }

    final forward = await collect(false);
    if (ticket != revision || forward.isEmpty) return [];
    final preceding = await collect(true);
    if (ticket != revision) return [];
    if (preceding.isNotEmpty) prependAnchor[other] = preceding.length + 1;
    final rows = [...preceding.reversed, ...forward];
    exhausted[(other, true)] = rows.first.place.key;
    exhausted[(other, false)] = rows.last.place.key;
    return rows;
  }

  Future<void> loadPair(List<Passage> rows, int ticket) async {
    final here = loc;
    final target = here.related;
    if (here.layout == Layout.split && target.isEmpty) {
      companionRange = documentRange;
      if (here.companion != null &&
          documentRange != null &&
          !documentRange!.contains(here.companion!)) {
        here.companion = null;
        here.companionProgress = 0;
      }
    }
    if (target.isEmpty) {
      if (here.companion != null && here.layout == Layout.split) {
        final result = await readPane(here.companion!, true,
            reset: true,
            language: here.companionLanguage,
            variants: s.variants);
        if (ticket == revision) partners = result;
      } else {
        partners = rows;
        if (here.layout == Layout.split) {
          if (prependAnchor[false] case final anchor?) {
            prependAnchor[true] = anchor;
          }
          if (documentRange != null && rows.isNotEmpty) {
            exhausted[(true, true)] = rows.first.place.key;
            exhausted[(true, false)] = rows.last.place.key;
          }
        }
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
      final result = await readPane(start, true,
          reset: true, language: here.companionLanguage, variants: s.variants);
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
        final result = await readPane(line.place, true,
            reset: true, language: loc.companionLanguage, variants: s.variants);
        if (ticket != revision) return;
        partners = result;
        index = (prependAnchor[true] ?? 1) - 1;
        refresh();
      }
      if (secondary.isAttached) secondary.jumpTo(index: index + 1);
      return;
    }
    final matches = await corpus.links(line.place, loc.related);
    if (!mounted || ticket != revision) return;
    Future<void> jump(Place place) async {
      final rows = await readPane(place, true,
          reset: true, variants: s.variants, language: loc.companionLanguage);
      if (ticket != revision) return;
      loc.companion = place;
      partners = rows;
      if (secondary.isAttached) {
        secondary.jumpTo(index: prependAnchor[true] ?? 1);
      }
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

  bool get hasOpeningLink {
    final range = documentRange;
    if (range == null || range.previous == null || lines.isEmpty) return false;
    final first = lines.first.place;
    return (first.para == range.start && first.line <= 1) ||
        exhausted[(false, true)] == first.key;
  }

  Widget desktopHeading() => LayoutBuilder(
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
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: p.style('reader/section-desktop', p.action))))));

  // Chant headings travel with the text. A second, fixed title would
  // repeat the current chant whenever its heading scrolls into view.
  bool get inlineChants =>
      wide && loc.layout != Layout.split && isChantingBook(loc.place.book);

  Widget reader() {
    if (error != null) {
      return Center(
          child: TextButton(onPressed: reload, child: Text('$error Retry')));
    }
    if (lines.isEmpty) return const Center(child: CircularProgressIndicator());
    final split = loc.layout == Layout.split;
    final showHeading = !immersive &&
        !inlineChants &&
        flowTitles.isEmpty &&
        section != null &&
        (openingDocument == null || split);
    return Column(children: [
      if (wide && !split && showHeading) desktopHeading(),
      if ((!wide || split) && showHeading)
        TextButton(
            onPressed: sections,
            child: Text(section!.label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: p.style('reader/section-mobile', p.action))),
      if (!wide &&
          !immersive &&
          !split &&
          !s.hint &&
          flowTitles.isEmpty &&
          openingDocument == null)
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

  double readingInset(double available) {
    // Center the column first so wide windows never swallow margin changes.
    final gutter = math.max(0.0, (available - 900) / 2);
    return gutter + (baseMargin + s.marginOffset).clamp(0.0, available * .24);
  }

  Future<void> extendPane(bool other, bool before) async {
    final items = other ? partners : lines;
    if (items.isEmpty || extending.contains(other)) return;
    final ticket = revision;
    final edge = before ? items.first.place : items.last.place;
    final range = other ? companionRange : documentRange;
    if (before && range != null && edge.para == range.start && edge.line <= 1) {
      return;
    }
    if (exhausted[(other, before)] == edge.key) return;
    extending.add(other);
    bool current() =>
        mounted &&
        revision == ticket &&
        identical(items, other ? partners : lines);
    try {
      final more = await readPane(
          before ? edge : Place(edge.book, edge.para, edge.line + 1), other,
          before: before,
          language: other || loc.language.isEmpty
              ? loc.companionLanguage
              : loc.language,
          variants: s.variants);
      if (!current()) return;
      if (more.isEmpty) {
        exhausted[(other, before)] = edge.key;
        if (range != null) refresh();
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
        if (before) identifyOpening(section);
      }
      refresh();
    } catch (_) {
      if (current()) message('Could not load more text. Scroll to retry.');
    } finally {
      if (revision == ticket) extending.remove(other);
    }
  }

  // Continuous reading has no fixed range. Resolve from the visible passage
  // without restricting the list to a single document.
  Future<void> moveInFlow(bool next) async {
    final ticket = revision;
    final at = loc.place;
    bool current() => mounted && ticket == revision && loc.place.key == at.key;
    try {
      final range = await DocumentRange.resolve(corpus, at);
      final target = next ? range.next : range.previous;
      if (current() && target != null) goDocument(target);
    } catch (_) {
      if (current()) message('Could not load the adjacent document.');
    }
  }

  void goDocument(Branch target) {
    open(target.place!, language: loc.language, standalone: loc.standalone);
  }

  Color get ornamentGold => p.mode == TprMode.night
      ? const Color(0xffdab16f)
      : const Color(0xffb17d38);

  Widget ornament(String path, double w, double h) => SvgPicture.string(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 $w $h"><path $path/></svg>',
      width: w,
      height: h,
      excludeFromSemantics: true,
      colorFilter: ColorFilter.mode(ornamentGold, BlendMode.srcIn));

  Widget leafDivider(double inset) {
    final rule = Expanded(
        child: Divider(
            height: 1,
            thickness: 1,
            color: Color(p.mode == TprMode.night ? 0xff544536 : 0xffddcfb6)));
    return Padding(
        padding: EdgeInsets.only(left: inset + 8, right: inset),
        child: Row(key: const ValueKey('Bodhi divider'), children: [
          rule,
          Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: ornament(
                  'd="M8 19C7 11 0 10 0 4.6C0 .6 4 -.8 7.6 2.2L8 0L8.4 2.2C12 -.8 16 .6 16 4.6C16 10 9 11 8 19Z"',
                  16,
                  19)),
          rule
        ]));
  }

  Widget documentButton(Branch target, bool next, double edge) {
    final direction = next ? 'Next' : 'Previous';
    final shortcut =
        _isMacOS ? '⌥${next ? '↓' : '↑'}' : 'Alt+${next ? '↓' : '↑'}';
    final path =
        next ? 'M1 8H26M19 1.5L26 8L19 14.5' : 'M27 8H2M9 1.5L2 8L9 14.5';
    final arrow = ornament(
        'd="$path" fill="none" stroke="black" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"',
        28,
        16);
    final label = p
        .style('reader/section-mobile', p.muted)
        .copyWith(fontSize: 16, height: 1.4);
    return Padding(
        padding: EdgeInsets.symmetric(horizontal: edge, vertical: 9),
        child: Align(
            alignment: next ? Alignment.centerRight : Alignment.centerLeft,
            child: Semantics(
                button: true,
                label: '$direction document',
                hint: shortcut,
                child: Tooltip(
                    message: '$direction document  $shortcut',
                    excludeFromSemantics: true,
                    preferBelow: !next,
                    child: InkWell(
                        key: ValueKey('$direction document'),
                        onTap: () => goDocument(target),
                        hoverColor: Colors.transparent,
                        focusColor: p.selected,
                        child: ConstrainedBox(
                            constraints: const BoxConstraints(minHeight: 46),
                            child:
                                Row(mainAxisSize: MainAxisSize.min, children: [
                              if (!next) ...[arrow, const SizedBox(width: 12)],
                              if (target.ref.isNotEmpty) ...[
                                Text(displayCitation(target.ref), style: label),
                                const SizedBox(width: 10)
                              ],
                              Flexible(
                                  child: Text(libraryLabel(target.label),
                                      style: label,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis)),
                              if (next) ...[const SizedBox(width: 12), arrow]
                            ])))))));
  }

  Widget illuminatedTitle(
      Branch doc, double available, double inset, Passage? row) {
    final compact = available < 620;
    final translated = row?.translation.trim() ?? '';
    final englishOnly = loc.language.isNotEmpty && translated.isNotEmpty;
    final title = englishOnly ? translated : libraryLabel(doc.label);
    final subtitle = loc.layout != Layout.interleaved
        ? ''
        : loc.related.isNotEmpty
            ? paired[row?.place.key]?.map((r) => r.pali).join(' ') ?? ''
            : loc.companionLanguage.isEmpty
                ? (englishOnly ? libraryLabel(doc.label) : '')
                : translated;
    final roman = englishOnly ||
        script == Script.roman ||
        isChantingBook(doc.place?.book ?? '');
    final titleColor = switch (p.mode) {
      TprMode.night => const Color(0xffebc484),
      TprMode.highContrast => p.action,
      _ => const Color(0xff99551e)
    };
    final size = (available * .056).clamp(34.0, 52.0);
    final edge = compact ? 18.0 : 40.0;
    return Column(children: [
      if (doc.ref.isNotEmpty)
        Text(displayCitation(doc.ref),
            style: p
                .style('ui/label', p.action)
                .copyWith(fontSize: 13, letterSpacing: 2.1, height: 1.4)),
      const SizedBox(height: 6),
      Padding(
          padding: EdgeInsets.symmetric(horizontal: edge),
          child: InkWell(
              onTap: () => sections(target: doc),
              hoverColor: Colors.transparent,
              child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: ConstrainedBox(
                      constraints: BoxConstraints(
                          maxWidth: (available - edge * 2) *
                              size /
                              (compact ? 25 : 36)),
                      child: Text(
                          roman
                              ? title
                              : PaliScript.getScriptOf(
                                  script: script, romanText: title),
                          key: const ValueKey('Document title'),
                          textAlign: TextAlign.center,
                          style: p
                              .style('reader/section-desktop', titleColor)
                              .copyWith(
                                  fontFamily: roman
                                      ? null
                                      : FontUtils.getfontName(script: script),
                                  fontSize: size,
                                  height: 1.4)))))),
      if (subtitle.isNotEmpty && subtitle != title)
        Padding(
            padding: EdgeInsets.symmetric(horizontal: edge),
            child: Text(subtitle,
                textAlign: TextAlign.center,
                style: p
                    .style('reader/desktop', p('text/translation'))
                    .copyWith(fontSize: compact ? 18 : 23, height: 1.4))),
      SizedBox(height: compact ? 22 : 26),
      leafDivider(inset),
      SizedBox(height: compact ? 30 : 42)
    ]);
  }

  String? get passageFont =>
      script == Script.roman && !Prefs.instance.containsKey(romanFontNamePref)
          ? 'Gentium Plus'
          : FontUtils.getfontName(script: script);

  TextStyle passageStyle(
      bool heading, bool translated, double available, bool interleaved) {
    final token = heading
        ? 'reader/section-mobile'
        : interleaved
            ? 'pair/pali'
            : available >= 600
                ? 'reader/desktop'
                : 'reader/mobile';
    return p.style(token, heading ? p.action : p.ink).copyWith(
        fontFamily: translated ? 'TPR Serif' : passageFont,
        fontSize: s.textSize,
        height: s.lineSpacing);
  }

  static const alongsideInset = EdgeInsets.only(left: 15, top: 4);
  TextStyle get alongsideStyle => p
      .style('pair/translation', p('text/translation'))
      .copyWith(fontSize: s.textSize * 16 / 21, height: s.lineSpacing);

  String? alongsideText(Passage line) {
    if (line.englishProse ||
        (isChantingBook(line.place.book) && line.translation.isEmpty)) {
      return null;
    }
    if (loc.related.isNotEmpty) {
      return paired[line.place.key]?.map((e) => e.pali).join('\n') ?? '';
    }
    if (loc.companionLanguage.isEmpty) return line.pali;
    return line.translation.isEmpty
        ? 'Translation unavailable'
        : line.translation;
  }

  double passageGap(bool interleaved) => wide && !interleaved ? 24 : 19;

  // The scrollbar and minimap both need a stable anchor after the navigation
  // link, including on short documents with the platform scrollbar.
  ({Branch? next, int count, double inset}) paneEnd(bool other) {
    final items = other ? partners : lines;
    final next = !other && exhausted[(false, false)] == items.last.place.key
        ? documentRange?.next
        : null;
    return (
      next: next,
      count: items.length + (next == null ? 1 : 2),
      inset: (player && !phone ? 96.0 : 0.0) + (next == null ? 12.0 : 0.0)
    );
  }

  Widget pane(bool other, double available) {
    final items = other ? partners : lines;
    if (items.isEmpty) return const Center(child: Text('No linked text here.'));
    final inset = readingInset(available);
    final interleaved = !other && loc.layout == Layout.interleaved;
    final paragraphGap = passageGap(interleaved);
    final range = other ? null : documentRange;
    final opening =
        other || loc.layout == Layout.split ? null : openingDocument;
    final edge = available < 620 ? 18.0 : 40.0;
    final previous = !other && hasOpeningLink ? range?.previous : null;
    final (:next, :count, inset: bottomInset) = paneEnd(other);
    final indexed = !continuous && count > 100;
    final content = NotificationListener<ScrollNotification>(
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
          if (!other &&
              player &&
              follow &&
              e is ScrollUpdateNotification &&
              (userScrolling || e.dragDetails != null)) {
            manualTravel += delta;
            if (manualTravel.abs() >= e.metrics.viewportDimension * .25) {
              detachPlayback();
            }
          }
          if (e is! UserScrollNotification) return false;
          if (!other) userScrolling = e.direction != ScrollDirection.idle;
          return false;
        },
        child: GestureDetector(
            onTapUp: (tap) {
              final x = tap.localPosition.dx;
              if (word != null) {
                clearWord();
              } else if (!phone || x <= 28 || x >= available - 28) {
                immersive = !immersive;
                refresh();
              }
            },
            behavior: HitTestBehavior.translucent,
            child: ScrollablePositionedList.builder(
                // Keep edge gestures available for loading earlier/later rows
                // even when the current batch fits within the viewport.
                physics: const ClampingScrollPhysics(
                    parent: AlwaysScrollableScrollPhysics()),
                key: ValueKey('$revision-$other-${items.first.place.key}'),
                scrollOffsetController: other ? secondaryPixels : primaryPixels,
                itemScrollController: other ? secondary : scroll,
                itemPositionsListener: other ? otherPositions : positions,
                padding: EdgeInsets.zero,
                initialScrollIndex: prependAnchor[other] ??
                    (previous == null && opening == null ? 1 : 0),
                itemCount: count + 1,
                itemBuilder: (context, i) {
                  // An end anchor of known height lets the scrollbar align
                  // the last page even when it ends with a navigation link.
                  if (i == count) return SizedBox(height: bottomInset);
                  if (i == 0) {
                    return Column(children: [
                      if (previous != null)
                        documentButton(previous, false, edge)
                      else
                        SizedBox(height: opening == null ? 12 : 48),
                      if (opening != null)
                        illuminatedTitle(
                            opening, available, inset, promotedHeading)
                    ]);
                  }
                  if (i > items.length) {
                    return Column(children: [
                      const SizedBox(height: 26),
                      leafDivider(inset),
                      documentButton(next!, true, edge)
                    ]);
                  }
                  final line = items[i - 1];
                  if (!other &&
                      i == 1 &&
                      line == promotedHeading &&
                      (!inlineChants || opening != null)) {
                    return const SizedBox.shrink();
                  }
                  final anchorKey = i == (prependAnchor[other] ?? 1)
                      ? (other ? firstCompanionRow : firstRow)
                      : null;
                  final doc = other ? null : flowTitles[line.place.key];
                  Widget? header;
                  if (doc != null) {
                    final promote = line.heading &&
                        libraryLabel(line.pali) == libraryLabel(doc.label);
                    header = Padding(
                        padding: const EdgeInsets.only(top: 48),
                        child: illuminatedTitle(
                            doc, available, inset, promote ? line : null));
                    if (promote) {
                      return KeyedSubtree(key: anchorKey, child: header);
                    }
                  }
                  final language = line.englishProse
                      ? 'en'
                      : other
                          ? loc.companionLanguage
                          : loc.language;
                  final translated =
                      language.isNotEmpty && line.translation.isNotEmpty;
                  final text = translated ? line.translation : line.pali;
                  final style = passageStyle(
                      line.heading, translated, available, interleaved);
                  final marks =
                      s.saved.where((m) => m.place.key == line.place.key);
                  final active = player &&
                      speaking < lines.length &&
                      lines[speaking].place.key == line.place.key &&
                      (other
                          ? translated && activeVoice == language
                          : !translated || activeVoice == language);
                  final body = Container(
                      key: header == null ? anchorKey : null,
                      margin: EdgeInsets.only(
                          left: inset, right: inset, bottom: paragraphGap),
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
                            if (language.isNotEmpty &&
                                !translated &&
                                !isChantingBook(line.place.book))
                              Text('Translation unavailable · Pāḷi',
                                  style: p.style('ui/label', p.muted)),
                            if (line.chantNote && line.translation.isEmpty)
                              Text.rich(
                                  TextSpan(children: [
                                    for (final (piece, bold) in _chantPieces(
                                        line.pali, line.chantMarks, 0))
                                      TextSpan(
                                          text: piece,
                                          style: bold
                                              ? const TextStyle(
                                                  fontWeight: FontWeight.bold)
                                              : null)
                                  ]),
                                  style: p.style('ui/label', p.muted))
                            else if (inlineChants && line.heading)
                              Builder(
                                  builder: (context) => Padding(
                                      padding: EdgeInsets.only(
                                          top: i == 1 ? 40 : 16),
                                      child: Align(
                                          alignment: Alignment.centerLeft,
                                          child: InkWell(
                                              onTap: () async {
                                                final heading =
                                                    await corpus.at(line.place);
                                                if (context.mounted) {
                                                  sections(target: heading);
                                                }
                                              },
                                              child: Text(text,
                                                  style: p.style(
                                                      'reader/section-desktop',
                                                      p.action))))))
                            else
                              _Line(
                                  center: s.chant ||
                                      (!wide &&
                                          loc.layout != Layout.split &&
                                          text.trim().endsWith("?")),
                                  text: text,
                                  chantMarks: !translated && script == Script.roman
                                      ? line.chantMarks
                                      : const [],
                                  script: translated || (line.heading && isChantingBook(line.place.book))
                                      ? Script.roman
                                      : script,
                                  style: style.copyWith(
                                      color:
                                          active && playing ? p.action : null),
                                  selected:
                                      word != null && occurrence == line.place.key
                                          ? occurrenceStart
                                          : -1,
                                  marks: marks.where((m) =>
                                      m.language ==
                                      (translated ? language : "")),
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
                                  onRead: line.chantMetadata ||
                                          (other && (loc.related.isNotEmpty || !lines.any((r) => r.place.key == line.place.key)))
                                      ? null
                                      : (start) => readFromWord(line, translated ? language : TtsPlan.pali, start),
                                  onHover: translated ? null : previewWord,
                                  onLeave: hidePreview,
                                  onSelection: (value, start) => selection(line, value, start, language: translated ? language : '')),
                            if ((interleaved ? alongsideText(line) : null)
                                case final String secondaryText)
                              Padding(
                                  padding: alongsideInset,
                                  child: _Line(
                                      text: secondaryText,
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
                                      onRead: loc.related.isNotEmpty ||
                                              line.chantMetadata ||
                                              (loc.companionLanguage.isNotEmpty &&
                                                  line.translation.isEmpty)
                                          ? null
                                          : (start) =>
                                              readFromWord(line, loc.companionLanguage.isEmpty ? TtsPlan.pali : loc.companionLanguage, start),
                                      onHover: loc.companionLanguage.isNotEmpty ? null : previewWord,
                                      onLeave: hidePreview,
                                      speaking: active && activeVoice == (loc.companionLanguage.isEmpty ? TtsPlan.pali : loc.companionLanguage) ? (offset, end) : null,
                                      style: alongsideStyle)),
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
                  return header == null
                      ? body
                      : Column(key: anchorKey, children: [header, body]);
                })));
    return ScrollConfiguration(
        behavior: ScrollConfiguration.of(context)
            .copyWith(overscroll: false, scrollbars: indexed ? false : null),
        child: !indexed
            ? content
            : Stack(fit: StackFit.expand, children: [
                content,
                Positioned(
                    top: 0,
                    bottom: 0,
                    right: 0,
                    child: _DocumentScrollbar(
                      key: ValueKey('document-scrollbar-$other'),
                      count: count,
                      bottomInset: bottomInset,
                      color: p.muted,
                      positions: other ? otherPositions : positions,
                      controller: other ? secondary : scroll,
                      onSeek: detachPlayback,
                    )),
              ]));
  }
}

// Split only the paint spans. Each syllable keeps the whole word's tap
// recognizer, dictionary lookup range and playback position.
Iterable<(String, bool)> _chantPieces(
    String text, List<int> marks, int start) sync* {
  var cursor = 0;
  var marked = false;
  for (final edge in marks) {
    final end = edge - start;
    if (end >= text.length) break;
    if (end > cursor) {
      yield (text.substring(cursor, end), marked);
      cursor = end;
    }
    marked = !marked;
  }
  if (cursor < text.length) yield (text.substring(cursor), marked);
}

class _Line extends StatefulWidget {
  final List<int> chantMarks;
  final bool center;
  final String text;
  final Script script;
  final TextStyle style;
  final int selected;
  final Iterable<Mark> marks;
  final (int, int)? speaking;
  final void Function(String, int)? onWord;
  final void Function(String, String, Rect, LayerLink, Offset)? onHover;
  final ValueChanged<int>? onRead;
  final VoidCallback onLeave;
  final void Function(String, int) onSelection;
  const _Line(
      {this.chantMarks = const [],
      required this.center,
      required this.text,
      required this.script,
      required this.style,
      required this.selected,
      required this.marks,
      required this.speaking,
      required this.onWord,
      required this.onHover,
      required this.onRead,
      required this.onLeave,
      required this.onSelection});
  @override
  State<_Line> createState() => _LineState();
}

class _LineState extends State<_Line> {
  final taps = <TapGestureRecognizer>[];
  final hoverLink = LayerLink();
  Offset? secondaryPoint;
  bool touching = false;
  TextSpan? heldSpan;
  PointerDownEvent? translationTouch;
  Timer? holdTimer;
  EditableTextState? heldEditor;

  void endTouch(PointerEvent event) {
    touching = false;
    holdTimer?.cancel();
    translationTouch = null;
    // Wait for the magnifier to close before showing the toolbar.
    // A cancelled touch skips the normal long-press-end toolbar request.
    final editor = heldEditor;
    heldEditor = null;
    if (editor != null) showSelectedToolbar(editor);
  }

  // A browser can cancel a hold before Flutter receives long-press end.
  // Select through the same EditableText so handles, Copy and Read from
  // here all use the same range, even if the finger never sends an up event.
  void selectTranslation(Offset position) {
    final render = editableRender;
    if (render == null || !render.attached) return;
    final editor = render.textSelectionDelegate;
    if (editor is! EditableTextState) return;
    final point = render.globalToLocal(position);
    if (!render.size.contains(point)) return;
    render.selectWordsInRange(
        from: position, cause: SelectionChangedCause.longPress);
    heldEditor = editor;
  }

  void showSelectedToolbar(EditableTextState editor) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (editor.mounted &&
          editor.widget.focusNode.hasFocus &&
          !editor.textEditingValue.selection.isCollapsed) {
        editor.showToolbar();
      }
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  @override
  void didUpdateWidget(_Line oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.text != oldWidget.text || widget.script != oldWidget.script) {
      holdTimer?.cancel();
      heldEditor = null;
      heldSpan = null;
    }
  }

  // The render object knows the exact glyph bounds after shaping, script
  // conversion, line wrapping and text scaling.
  RenderEditable? get editableRender {
    RenderEditable? editable;
    void visit(RenderObject child) {
      if (child is RenderEditable) {
        editable = child;
      } else if (editable == null) {
        child.visitChildren(visit);
      }
    }

    visit(context.findRenderObject()!);
    return editable;
  }

  // A paragraph can be taller than the viewport. Use the shaped glyph
  // bounds to find the spoken line once the list has mounted that paragraph.
  void revealSpokenWord(TextSelection range) {
    final reader = context.findAncestorStateOfType<_WorkspaceState>();
    if (reader == null || (!reader.follow && !reader.locatingWord)) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          !reader.mounted ||
          !reader.player ||
          widget.speaking == null) {
        return;
      }
      final locate = reader.locatingWord;
      if (!locate &&
          (!reader.follow || !reader.playing || reader.userScrolling)) {
        return;
      }
      final render = editableRender;
      final viewport = Scrollable.of(context);
      final box = viewport.context.findRenderObject() as RenderBox?;
      if (render == null || box == null || !render.hasSize || !box.hasSize) {
        return;
      }
      final glyph = render.getBoxesForSelection(range).firstOrNull;
      if (glyph == null) return;
      final y = render.localToGlobal(glyph.toRect().center, ancestor: box).dy;
      final pos = viewport.position;
      final height = pos.viewportDimension;
      reader.locatingWord = false;
      if (!locate && y > 12 && y < height - (reader.phone ? 20 : 90)) return;
      final target = (pos.pixels + y - height * .32)
          .clamp(pos.minScrollExtent, pos.maxScrollExtent);
      if ((target - pos.pixels).abs() > 1) pos.jumpTo(target);
    });
  }

  void enter(String raw, String display, int start, Offset pointer) {
    if (widget.onHover == null || !mounted) return;
    final render = editableRender;
    if (render == null) return;
    final boxes = render.getBoxesForSelection(
        TextSelection(baseOffset: start, extentOffset: start + display.length));
    if (boxes.isEmpty) return;
    final local = render.globalToLocal(pointer);
    final box = boxes
        .firstWhere((b) => b.toRect().contains(local),
            orElse: () => boxes.first)
        .toRect();
    final origin =
        (context.findRenderObject()! as RenderBox).localToGlobal(Offset.zero);
    widget.onHover!(raw, display, box.shift(render.localToGlobal(Offset.zero)),
        hoverLink, origin);
  }

  @override
  void dispose() {
    holdTimer?.cancel();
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
      void addPiece(String piece, bool tone) {
        parts.add(TextSpan(
            text: piece,
            recognizer: widget.onWord == null ? null : tap,
            onEnter: selected
                ? null
                : (e) => enter(raw, display, displayStart, e.position),
            onExit: (_) => widget.onLeave(),
            style: TextStyle(
                color: selected || spoken ? p.action : null,
                decoration: spoken || tone ? TextDecoration.underline : null,
                decorationColor: !spoken
                    ? null
                    : p.mode == TprMode.paper
                        ? p.gold
                        : p('mark/current'),
                decorationThickness: spoken ? 2 : 1,
                backgroundColor: marked || selected ? p.selected : null)));
      }

      if (widget.chantMarks.isEmpty) {
        addPiece(display, false);
      } else {
        for (final (piece, tone)
            in _chantPieces(display, widget.chantMarks, match.start)) {
          addPiece(piece, tone);
        }
      }
      cursor = match.end;
    }
    punctuation(text.length);
    // SelectableText replaces its controller when the span changes. Preserve
    // the touched span while highlights advance so the menu keeps its range.
    if (!touching && heldSpan != null) {
      final render = editableRender;
      if (render == null ||
          !render.hasFocus ||
          render.selection?.isCollapsed != false) {
        heldSpan = null;
      }
    }
    final span = heldSpan ?? TextSpan(style: widget.style, children: parts);
    final selectable = Listener(
        onPointerCancel: endTouch,
        onPointerUp: endTouch,
        onPointerMove: (event) {
          final down = translationTouch;
          if (down != null &&
              (event.position - down.position).distance > kTouchSlop) {
            holdTimer?.cancel();
          }
        },
        onPointerDown: (event) {
          if (event.kind == ui.PointerDeviceKind.touch) {
            holdTimer?.cancel();
            if (!touching &&
                widget.onHover == null &&
                MediaQuery.sizeOf(context).width < 600) {
              translationTouch = event;
              holdTimer = Timer(const Duration(milliseconds: 400),
                  () => selectTranslation(event.position));
            }
            touching = true;
            heldSpan = span;
          }
          secondaryPoint =
              event.buttons == kSecondaryMouseButton ? event.position : null;
          if (secondaryPoint == null) return;
          widget.onLeave();
          // Windows and Linux otherwise show a collapsed caret on right click.
          final render = editableRender;
          if (render == null || defaultTargetPlatform == TargetPlatform.macOS) {
            return;
          }
          final position = render.getPositionForPoint(event.position).offset;
          final selection = render.selection;
          if (selection != null &&
              selection.start <= position &&
              position < selection.end) {
            return;
          }
          render.selectWordsInRange(
              from: event.position, cause: SelectionChangedCause.tap);
        },
        child: SelectableText.rich(span,
            onSelectionChanged: (selection, cause) {
              if (heldSpan != null &&
                  !selection.isCollapsed &&
                  cause == SelectionChangedCause.longPress) {
                context
                    .findAncestorStateOfType<_WorkspaceState>()
                    ?.detachPlayback();
              }
            },
            selectionColor:
                Color.alphaBlend(p.action.withValues(alpha: .09), p.selected),
            textAlign: widget.center ? TextAlign.center : TextAlign.start,
            contextMenuBuilder: (c, state) {
              final selection = state.textEditingValue.selection;
              final point = secondaryPoint;
              // A right click inside an existing selection can be several words
              // away from its start. Hit test the actual glyphs, including wraps.
              final render = state.renderEditable;
              final local = point == null ? null : render.globalToLocal(point);
              final position = point == null
                  ? selection.start
                  : render.getPositionForPoint(point).offset;
              final hit = ranges
                  .where((r) =>
                      position >= r.$1 &&
                      position <= r.$2 &&
                      (local == null
                          ? !selection.isCollapsed && r.$1 < selection.end
                          : render
                              .getBoxesForSelection(TextSelection(
                                  baseOffset: r.$1, extentOffset: r.$2))
                              .any((box) => box.toRect().contains(local))))
                  .firstOrNull;
              final read = widget.onRead;
              var started = false;
              final items = [
                if (hit != null && read != null)
                  ContextMenuButtonItem(
                      label: 'Read from here',
                      onPressed: () {
                        if (started) return;
                        started = true;
                        heldSpan = null;
                        ContextMenuController.removeAny();
                        if (state.mounted) {
                          state.hideToolbar();
                          state.widget.focusNode.unfocus();
                        }
                        read(hit.$3);
                      }),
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
              ];
              if (point == null &&
                  MediaQuery.sizeOf(c).width < 600 &&
                  hit != null &&
                  read != null) {
                final anchors = state.contextMenuAnchors;
                return TextSelectionToolbar(
                    anchorAbove: anchors.primaryAnchor,
                    anchorBelow:
                        anchors.secondaryAnchor ?? anchors.primaryAnchor,
                    children: [
                      // Selection handles can win the tap gesture on iOS.
                      // Listen for a release inside the button as well as the
                      // accessible button action, and dispatch only once.
                      Builder(
                          builder: (button) => Listener(
                              behavior: HitTestBehavior.opaque,
                              onPointerUp: (event) {
                                if (event.kind == ui.PointerDeviceKind.touch &&
                                    button.mounted &&
                                    button.size!
                                        .contains(event.localPosition)) {
                                  items.first.onPressed?.call();
                                }
                              },
                              child: TextButton(
                                  onPressed: items.first.onPressed,
                                  style: TextButton.styleFrom(
                                      minimumSize: const Size(48, 48)),
                                  child: const Text('Read from here')))),
                      for (final item in items.skip(1))
                        TextButton(
                            onPressed: item.onPressed,
                            style: TextButton.styleFrom(
                                minimumSize: const Size(48, 48)),
                            child: Text(
                                AdaptiveTextSelectionToolbar.getButtonLabel(
                                    c, item)))
                    ]);
              }
              if (point == null) {
                return AdaptiveTextSelectionToolbar.buttonItems(
                    anchors: state.contextMenuAnchors, buttonItems: items);
              }
              return _PassageMenu(point, items, p);
            }));
    if (spokenRange != null) revealSpokenWord(spokenRange);
    final line = _LineMarker(
        inset: MediaQuery.sizeOf(context).width < 600 ? 7 : 17,
        selection: spokenRange,
        color: p.action,
        child: selectable);
    return widget.onHover == null
        ? line
        : CompositedTransformTarget(link: hoverLink, child: line);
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

class _PassageMenu extends StatelessWidget {
  const _PassageMenu(this.point, this.items, this.paper);
  final Offset point;
  final List<ContextMenuButtonItem> items;
  final Paper paper;

  @override
  Widget build(BuildContext context) {
    final p = paper;
    return Padding(
        padding: const EdgeInsets.all(8),
        child: CustomSingleChildLayout(
            delegate: DesktopTextSelectionToolbarLayoutDelegate(
                anchor: point - const Offset(8, 8)),
            child: Material(
              color: p.note,
              surfaceTintColor: Colors.transparent,
              shadowColor: Colors.black38,
              elevation: 8,
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(13),
                  side: BorderSide(color: p.rule)),
              child: SizedBox(
                  width: 212,
                  child: SingleChildScrollView(
                      padding: const EdgeInsets.all(5),
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                        for (final item in items) ...[
                          InkWell(
                              borderRadius: BorderRadius.circular(8),
                              hoverColor: p.selected,
                              onTap: item.onPressed,
                              child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 12, vertical: 10),
                                  child: Row(children: [
                                    if (item.label == 'Read from here') ...[
                                      Glyph('Play', color: p.action, size: 16),
                                      const SizedBox(width: 9)
                                    ],
                                    Expanded(
                                        child: Text(
                                            AdaptiveTextSelectionToolbar
                                                .getButtonLabel(context, item),
                                            style: p
                                                .style(
                                                    'ui/label',
                                                    item.label ==
                                                            'Read from here'
                                                        ? p.action
                                                        : p.ink)
                                                .copyWith(fontSize: 14)))
                                  ]))),
                          if (item.label == 'Read from here' &&
                              items.length > 1)
                            Divider(
                                height: 9,
                                indent: 10,
                                endIndent: 10,
                                color: p.rule),
                        ]
                      ]))),
            )));
  }
}
