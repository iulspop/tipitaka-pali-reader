part of 'workspace.dart';

/// One gesture arena per pane. Read-only paragraphs never focus a Safari
/// textarea. Flutter owns the selection, handles and context menu.
class _PassageSelection extends StatefulWidget {
  const _PassageSelection(
      {super.key, required this.child, required this.other});
  final bool other;
  final Widget child;

  @override
  State<_PassageSelection> createState() => _PassageSelectionState();
}

class _PassageSelectionState extends State<_PassageSelection> {
  final lines = <_LineState>{};
  Offset? secondary;
  bool touch = false;
  final area = GlobalKey<SelectionAreaState>();
  bool hasSelection = false;
  final pointers = <int>{};
  bool dismissing = false;
  bool get active => hasSelection || expanded != null || loading;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (ModalRoute.isCurrentOf(context) == false) observe('passage', 'leave');
  }

  @override
  void dispose() {
    if (canShareWithAssistant) shareWithAssistant(null);
    observe('passage', 'leave');
    HardwareKeyboard.instance.removeHandler(onEscape);
    desktop.remove();
    super.dispose();
  }

  void pointerDown(PointerDownEvent event) {
    pointers.add(event.pointer);
    desktop.remove();
    reader.passageActivity(widget.other);
    secondary = event.buttons == kSecondaryMouseButton ? event.position : null;
    touch = event.kind == ui.PointerDeviceKind.touch;
    reader.selectionInput = touch ? 'touch' : 'pointer';
    // Capture this before Flutter collapses desktop selections on mouse down.
    dismissing = secondary == null && active;
  }

  bool dismissOnTap() {
    if (!dismissing && !active) return false;
    clear();
    return true;
  }

  List<_LineState> get selected =>
      lines.where((line) => line.range != null).toList()
        ..sort((a, b) => a.widget.order.compareTo(b.widget.order));

  String quote(List<_LineState> parts) =>
      parts.map((line) => line.range!.textInside(line.displayText)).join('\n');

  void changed(SelectedContent? content) {
    if (canShareWithAssistant && (hasSelection || content != null)) {
      shareWithAssistant(null);
    }
    hasSelection = content != null && content.plainText.isNotEmpty;
    if (!hasSelection || content == null) {
      desktop.remove();
      return;
    }
    if (expanded != null || loading) {
      request++;
      setState(() {
        expanded = null;
        loading = false;
      });
    }
    final parts = selected;
    reader.selectedQuote = parts.isEmpty ? content.plainText : quote(parts);
    if (reader.word != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && hasSelection && reader.mounted && reader.word != null) {
          reader.clearWord();
        }
      });
    }
    reader.hidePreview();
    if (touch) reader.detachPlayback();
  }

  _WorkspaceState get reader =>
      context.findAncestorStateOfType<_WorkspaceState>()!;
  List<Passage> get rows => widget.other ? reader.partners : reader.lines;
  _PassageQuote? expanded;
  bool loading = false;
  int request = 0;

  String edition(Passage row, bool companion) {
    if (companion) return reader.loc.companionLanguage;
    if (row.englishProse) return 'en';
    return row.translation.isEmpty
        ? ''
        : widget.other
            ? reader.loc.companionLanguage
            : reader.loc.language;
  }

  Passage rowOf(_LineState part) => rows[part.widget.order ~/ 3 - 1];

  _PassageQuote manual(List<_LineState> parts) {
    final result = _PassageQuote();
    for (final part in parts) {
      final companion = part.widget.order % 3 == 1;
      final row = rowOf(part);
      final source =
          companion ? reader.paired[row.place.key]?.firstOrNull ?? row : row;
      final range = part.range!;
      final (start, end) = part.sourceBounds(range);
      result.add(
          source,
          part.widget.order % 3 == 2
              ? reader.activeSecondary
              : edition(row, companion),
          range.textInside(part.displayText),
          start,
          end);
    }
    return result;
  }

  List<_Section> outline(Place at) {
    final r = reader;
    final doc = r.flowTitles.isNotEmpty
        ? r.flowTitles.values.where((b) => b.place!.para <= at.para).lastOrNull
        : r.openingDocument ??
            (r.section == null ? null : r.outlineDocument(r.section!));
    return doc?.place?.book == at.book ? _outline(doc!) : const [];
  }

  Branch? sectionFor(List<_LineState> parts) {
    final start = rowOf(parts.first).place;
    final end = rowOf(parts.last).place;
    final entries = outline(start);
    final index = _activeSection(entries, start);
    if (index < 0 || _activeSection(entries, end) != index) return null;
    if (reader.flowTitles.isNotEmpty &&
        reader.flowTitles.values.any((doc) =>
            doc.place!.para > start.para && doc.place!.para <= end.para)) {
      return null;
    }
    return entries[index].$1;
  }

  void clear() {
    desktop.remove();
    request++;
    if (expanded != null || loading) {
      setState(() {
        expanded = null;
        loading = false;
      });
    }
    final region = area.currentState?.selectableRegion;
    region?.hideToolbar();
    region?.clearSelection();
  }

  Future<void> expand(Place at, {Branch? section}) async {
    final r = reader;
    desktop.remove();
    final ticket = ++request;
    final loc = r.loc;
    area.currentState?.selectableRegion.hideToolbar();
    setState(() => loading = true);
    try {
      var source = rows;
      final doc = (await r.corpus.at(at)).libraryEntry;
      if (!mounted || ticket != request) return;
      if (r.continuous || r.partialDocument) {
        final range = await DocumentRange.resolve(r.corpus, at);
        if (!mounted || ticket != request) return;
        final language = widget.other || loc.language.isEmpty
            ? loc.companionLanguage
            : loc.language;
        source = (await r.boundedRows(at, range, language, r.s.variants)).$1;
        if (!mounted || ticket != request) return;
      }
      final result = _PassageQuote();
      final entries = section == null ? const <_Section>[] : outline(at);
      final sectionIndex = section == null ? -1 : _activeSection(entries, at);
      final first = source.first;
      final promoted = first.heading &&
          (first == r.promotedHeading ||
              libraryLabel(first.pali) == libraryLabel(doc.label));
      if (section == null) {
        final (title, subtitle, _) =
            r.documentTitles(doc, promoted ? first : null, other: widget.other);
        result.title = [
          if (doc.ref.isNotEmpty) displayCitation(doc.ref),
          title,
          if (subtitle.isNotEmpty && title != subtitle) subtitle,
        ].join('\n');
      }
      for (final row in source) {
        if (section != null &&
            _activeSection(entries, row.place) != sectionIndex) {
          continue;
        }
        final lang = edition(row, false);
        void add(String text, String language) {
          if (text.isEmpty) return;
          final roman = language.isNotEmpty ||
              row.heading && isChantingBook(row.place.book);
          final displayed = roman ? text : _displayPali(text, r.script);
          result.add(row, language, displayed, 0, text.length,
              titleRow: section == null && promoted && row == first);
        }

        add(lang.isEmpty ? row.pali : row.translation, lang);
        if (!widget.other && loc.layout == Layout.interleaved) {
          final second = r.alongsideText(row);
          if (second != null && second != 'Translation unavailable') {
            add(second, loc.companionLanguage);
          }
          final extra = r.extraTranslation(row);
          if (r.activeSecondary.isNotEmpty && extra != null) {
            add(extra, r.activeSecondary);
          }
        }
      }
      if (result.spans.isEmpty) throw StateError('Empty selection');
      area.currentState?.selectableRegion.clearSelection();
      r.hidePreview();
      if (r.word != null) r.clearWord();
      r.selectedQuote = result.text;
      setState(() => expanded = result);
    } catch (_) {
      if (mounted && ticket == request) {
        r.message('Could not select this text.');
      }
    } finally {
      if (mounted && ticket == request) setState(() => loading = false);
    }
  }

  void copy(SelectableRegionState? region) {
    final text = expanded?.text ?? quote(selected);
    if (text.isEmpty) return;
    final fields = _selectionFields(
        text,
        expanded?.editions ??
            selected.map(
                (part) => edition(rowOf(part), part.widget.order % 3 == 1)),
        region == null ? 'keyboard' : reader.selectionInput);
    reader.copyPassage(text, fields);
    if (region != null || expanded != null) clear();
  }

  // Flutter shows its toolbar automatically on touch and secondary click.
  // Desktop drag selections also need a menu on pointer release.
  final desktop = ContextMenuController();

  bool onEscape(KeyEvent event) {
    if (event is! KeyDownEvent ||
        event.logicalKey != LogicalKeyboardKey.escape ||
        !desktop.isShown) {
      return false;
    }
    clear();
    return true;
  }

  @override
  void initState() {
    super.initState();
    HardwareKeyboard.instance.addHandler(onEscape);
  }

  void pointerUp(PointerUpEvent event) {
    if (touch || secondary != null || !hasSelection) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !hasSelection || selected.isEmpty || secondary != null) {
        return;
      }
      final region = area.currentState?.selectableRegion;
      if (region == null || region.selectionEndpoints.isEmpty) return;
      desktop.show(
          context: context,
          contextMenuBuilder: (c) => !mounted || !hasSelection
              ? const SizedBox.shrink()
              : menu(c, region));
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  Widget menu(BuildContext context, SelectableRegionState region) {
    final parts = selected;
    if (parts.isEmpty) {
      return AdaptiveTextSelectionToolbar.selectableRegion(
          selectableRegionState: region);
    }
    final line = parts.first;
    final range = line.range!;
    final read = line.widget.onRead;
    final word = parts.length == 1 &&
            line.words
                    .where((w) => w.$1 < range.end && w.$2 > range.start)
                    .take(2)
                    .length ==
                1
        ? line.wordAt(range, secondary)
        : null;
    final anchors = region.contextMenuAnchors;
    final at = rowOf(line).place;
    final section = sectionFor(parts);
    return CustomSingleChildLayout(
        delegate: _PassageToolbarLayout(
            anchors.primaryAnchor,
            anchors.secondaryAnchor ?? anchors.primaryAnchor,
            MediaQuery.paddingOf(context)),
        child: toolbar(manual(parts),
            read: word == null || read == null
                ? null
                : () {
                    clear();
                    read(word);
                  },
            selectSection:
                section == null ? null : () => expand(at, section: section),
            selectAll: () => expand(at)));
  }

  Widget toolbar(_PassageQuote result,
      {VoidCallback? read,
      VoidCallback? selectSection,
      VoidCallback? selectAll,
      bool expandedMenu = false}) {
    final r = reader;
    final paper = context.paper;
    final mark = result.asMark(r.loc.title);
    final fields =
        _selectionFields(result.text, result.editions, r.selectionInput);
    final link = r.quoteLink(mark);
    final payload = mark.linkedQuote(link);
    bool more = false;
    return StatefulBuilder(builder: (c, change) {
      final width = MediaQuery.sizeOf(c).width;
      final wide = width >= 600;
      Widget action(String name, VoidCallback run,
          {String? icon,
          IconData? symbol,
          bool primary = false,
          bool iconOnly = false}) {
        final color = primary ? paper.page : paper.ink;
        final label = readerLabel(c, name);
        final cell = more && !iconOnly;
        final showIcon = symbol != null || cell || iconOnly || (icon != null && width >= 375);
        final tint = more ? paper.action : color;
        return BrowserMenuAction(
            key: ValueKey(name),
            label: name,
            onPressed: run,
            child: TextButton(
                onPressed: run,
                style: TextButton.styleFrom(
                    foregroundColor: color,
                    backgroundColor: primary ? paper.action : null,
                    alignment: cell
                        ? AlignmentDirectional.centerStart
                        : Alignment.center,
                    minimumSize: more
                        ? Size(double.infinity, iconOnly ? double.infinity : 44)
                        : const Size(44, 44),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    padding: EdgeInsets.symmetric(
                        horizontal: more
                            ? 7
                            : wide
                                ? 13
                                : width < 385
                                    ? 6
                                    : 9),
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(13))),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  if (showIcon && icon != null)
                    Glyph(icon, size: 17, color: tint),
                  if (symbol != null) Icon(symbol, size: 18, color: tint),
                  if (showIcon && !iconOnly) const SizedBox(width: 6),
                  if (iconOnly) Semantics(label: label),
                  if (!iconOnly)
                    Flexible(
                        child: Text(label,
                            style: paper.style('ui/body', color).copyWith(
                                fontSize: 14,
                                fontWeight: primary
                                    ? FontWeight.w600
                                    : FontWeight.w400))),
                ])));
      }

      final canClip = hasClipEditor && link != null;
      Widget clip() => action('Clip', () {
            r.previewClip(link!, mark, 'selection');
          }, symbol: Icons.movie_outlined);
      final approximate = link != null && !link.queryParameters.containsKey('mark') &&
          !link.queryParameters.containsKey('sel');
      Widget copyLink() => action(approximate ? 'Copy passage link' : 'Copy link', () {
            clear();
            r.copyPassage(link.toString(), fields, confirmation: 'Link copied');
          }, symbol: Icons.link);
      Widget moreActions() {
        final items = <Widget>[
          action('Quote options', () {
            clear();
            r.share(mark,
                fields: fields, languages: result.byLanguage(mark.title));
          }, icon: 'Filter'),
          action('Bookmark', () {
            clear();
            r.save('Bookmark',
                line: result.first,
                text: mark.excerpt,
                start: mark.start,
                spans: mark.spans,
                selectionFields: fields,
                language: mark.language);
          }, icon: 'Bookmark'),
          action('Copy text', () {
            clear();
            r.copyPassage(result.text, fields, confirmation: 'Text copied');
          }, icon: 'Copy'),
          if (!wide && link != null) copyLink(),
          if (canShareWithAssistant && link != null && !approximate)
            action('Share with assistant', () {
              clear();
              shareWithAssistant(link);
            }, symbol: Icons.smart_toy_outlined),
          
          if (selectAll != null)
            action('Select all', selectAll, symbol: Icons.select_all),
          if (selectSection != null)
            action('Select section', selectSection, icon: 'Interleave'),
        ];
        return LayoutBuilder(builder: (context, constraints) {
          // Keep the back target separate so wrapping a label never moves it.
          const backWidth = 44.0;
          const gutter = backWidth + 5;
          final fontSize = MediaQuery.textScalerOf(context).scale(14);
          final columns =
              constraints.maxWidth - gutter >= 20 * fontSize ? 2 : 1;
          return SizedBox(
              width:
                  columns == 1 ? gutter + 12 * fontSize : constraints.maxWidth,
              child: Stack(children: [
                Padding(
                  padding: const EdgeInsetsDirectional.only(start: gutter),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    for (int i = 0; i < items.length; i += columns)
                      Row(children: [
                        for (final item in items.skip(i).take(columns))
                          Expanded(child: item),
                      ]),
                  ]),
                ),
                PositionedDirectional(
                    start: backWidth,
                    top: 6,
                    bottom: 6,
                    child: VerticalDivider(
                        width: 1, thickness: 1, color: paper.rule)),
                PositionedDirectional(
                    start: 0,
                    top: 0,
                    bottom: 0,
                    width: backWidth,
                    child: action('Back', () => change(() => more = false),
                        icon: 'Back', iconOnly: true)),
              ]));
        });
      }

      return Material(
          color: paper.note,
          elevation: 5,
          shadowColor: Colors.black38,
          shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(18),
              side: BorderSide(color: paper.rule)),
          child: ConstrainedBox(
              constraints: BoxConstraints(
                  maxWidth: math.min(width - 16, more ? 366 : 680)),
              child: SingleChildScrollView(
                  primary: false,
                  padding: const EdgeInsets.all(5),
                  child: more
                      ? moreActions()
                      : Wrap(
                          alignment: WrapAlignment.center,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                              action('Share', () {
                                clear();
                                r.sendQuote(payload, fields);
                              }, icon: 'Share', primary: true),
                              if (canClip) clip(),
                              action(wide ? 'Copy quote' : 'Copy', () {
                                clear();
                                r.copyPassage(payload, fields,
                                    confirmation: link == null
                                        ? 'Quote copied'
                                        : approximate ? 'Quote and passage link copied' : 'Quote and link copied');
                              }, icon: 'Copy'),
                              if (wide && link != null) copyLink(),
                              action('Highlight', () {
                                clear();
                                r.keepHighlight(mark, fields);
                              }, icon: 'Highlight'),
                              action('More', () => change(() => more = true),
                                  icon: 'More', iconOnly: true),
                              if (read != null) action('Read from here', read),
                              if (expandedMenu)
                                action('Clear selection', clear,
                                    icon: 'Close', iconOnly: true),
                            ]))));
    });
  }

  void selectDocument() {
    final first = selected.firstOrNull;
    final at = first == null
        ? (widget.other ? reader.loc.companion : reader.loc.place)
        : rowOf(first).place;
    expand(at ?? rows.first.place);
  }

  Widget pane() {
    final result = expanded;
    return Stack(fit: StackFit.expand, children: [
      _ExpandedSelection(
          value: result,
          child: NotificationListener<ScrollStartNotification>(
              onNotification: (_) {
                desktop.remove();
                return false;
              },
              child: Listener(
                  onPointerDown: pointerDown,
                  onPointerUp: (e) {
                    pointers.remove(e.pointer);
                    pointerUp(e);
                  },
                  onPointerCancel: (e) => pointers.remove(e.pointer),
                  child: widget.child))),
      if (loading)
        const Positioned(
            top: 0, left: 0, right: 0, child: LinearProgressIndicator()),
      if (result != null)
        Positioned(
            top: 8,
            left: 8,
            right: 8,
            child: Center(
                child: toolbar(result,
                    expandedMenu: true,
                    selectAll: result.title.isEmpty
                        ? () => expand(result.first.place)
                        : null))),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.other && reader.partialDocument) {
      reader.hasActiveSelection = () => mounted && (active || pointers.isNotEmpty);
    }
    final paper = context.paper;
    return Actions(
        actions: {
          SelectAllTextIntent:
              CallbackAction<SelectAllTextIntent>(onInvoke: (_) {
            selectDocument();
            return null;
          }),
          CopySelectionTextIntent:
              CallbackAction<CopySelectionTextIntent>(onInvoke: (_) {
            copy(null);
            return null;
          }),
        },
        child: Theme(
            data: Theme.of(context).copyWith(
                textSelectionTheme: TextSelectionThemeData(
                    selectionHandleColor: paper.action,
                    selectionColor: Color.alphaBlend(
                        paper.action.withValues(alpha: .09), paper.selected))),
            child: SelectionArea(
                key: area,
                selectionControls: _passageHandles,
                onSelectionChanged: changed,
                contextMenuBuilder: menu,
                child: pane())));
  }
}

final _passageHandles = _PassageHandles();

/// Flutter expands the hit area around the handle to at least 48 logical pixels.
class _PassageHandles extends MaterialTextSelectionControls
    with TextSelectionHandleControls {
  static const diameter = 14.0;

  @override
  Size getHandleSize(double height) => Size(diameter, height + diameter);

  @override
  Offset getHandleAnchor(TextSelectionHandleType type, double height) => Offset(
      diameter / 2,
      height + (type == TextSelectionHandleType.left ? diameter : 0));

  @override
  Widget buildHandle(
      BuildContext context, TextSelectionHandleType type, double height,
      [VoidCallback? onTap]) {
    final color = TextSelectionTheme.of(context).selectionHandleColor ??
        context.paper.action;
    final start = type == TextSelectionHandleType.left;
    return SizedBox.fromSize(
      size: getHandleSize(height),
      child: Stack(
          alignment: start ? Alignment.topCenter : Alignment.bottomCenter,
          children: [
            Positioned(
                top: start ? diameter / 2 : 0,
                bottom: start ? 0 : diameter / 2,
                width: 2,
                child: ColoredBox(color: color)),
            SizedBox.square(
                dimension: diameter,
                child: DecoratedBox(
                    decoration:
                        BoxDecoration(color: color, shape: BoxShape.circle))),
          ]),
    );
  }
}

Map<String, Object> _selectionFields(
    String text, Iterable<String> editions, String? input) {
  final modes = editions
      .map((e) => e.isEmpty
          ? 'pali'
          : e == 'en'
              ? 'english'
              : 'other')
      .toSet();
  return {
    if (input != null) 'input_kind': input,
    'selection_kind': RegExp(r'\S\s+\S').hasMatch(text) ? 'range' : 'word',
    'language_mode': modes.length == 1
        ? modes.first
        : modes.length > 1
            ? 'interleaved'
            : 'other',
  };
}

class _PassageQuote {
  final editions = <String>{};
  final spans = <String, List<int>>{};
  final places = <String>{};
  final _body = <(String, String)>[];
  late final Passage first;
  late final String language;
  String title = '';
  String get text =>
      [if (title.isNotEmpty) title, ..._body.map((row) => row.$2)].join('\n');
  String get quoteText => [
        if (title.isNotEmpty) title,
        if (_body.isNotEmpty) formatQuoteRows(_body)
      ].join('\n\n');

  Mark asMark(String name) => Mark(first.place, name, quoteText,
      spans: spans, language: language, start: spans.values.first.first);

  Map<String, Mark> byLanguage(String name) {
    if (editions.length < 2 || _body.length != spans.length) return {};
    final groups = <String, Map<String, List<int>>>{};
    final texts = <String, List<(String, String)>>{};
    for (final (i, entry) in spans.entries.indexed) {
      final lang = entry.key.split('/').last;
      (groups[lang] ??= {})[entry.key] = entry.value;
      (texts[lang] ??= []).add(_body[i]);
    }
    return {
      for (final lang in groups.keys)
        (lang.isEmpty ? 'Pāḷi' : languageName(lang)): Mark(
            Place.parse(groups[lang]!.keys.first.split('/').first),
            name,
            formatQuoteRows(texts[lang]!),
            language: lang,
            spans: groups[lang]!,
            start: groups[lang]!.values.first.first)
    };
  }

  void add(Passage row, String edition, String value, int start, int end,
      {bool titleRow = false}) {
    if (spans.isEmpty) {
      first = row;
      language = edition;
    }
    editions.add(edition);
    places.add(row.place.key);
    spans['${row.place.key}/$edition'] = [start, end];
    if (!titleRow) _body.add((row.place.key, value));
  }
}

class _ExpandedSelection extends InheritedWidget {
  const _ExpandedSelection({required this.value, required super.child});
  final _PassageQuote? value;
  static _ExpandedSelection? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_ExpandedSelection>();
  bool contains(Place place) => value?.places.contains(place.key) ?? false;
  @override
  bool updateShouldNotify(_ExpandedSelection oldWidget) =>
      oldWidget.value != value;
}

String _displayPali(String text, Script script) {
  final tightened = tightenPaliQuotes(text);
  if (script == Script.roman) return tightened;
  return tightened.replaceAllMapped(RegExp(r'[\p{L}\p{M}]+', unicode: true),
      (m) => PaliScript.getScriptOf(script: script, romanText: m[0]!));
}

/// A second row must fit above the selection, below it or inside the safe area.
class _PassageToolbarLayout extends SingleChildLayoutDelegate {
  const _PassageToolbarLayout(this.above, this.below, this.insets);
  final Offset above, below;
  final EdgeInsets insets;
  @override
  BoxConstraints getConstraintsForChild(BoxConstraints constraints) =>
      constraints.deflate(insets + const EdgeInsets.all(8)).loosen();
  @override
  Offset getPositionForChild(Size size, Size childSize) {
    final top = insets.top + 8;
    final bottom =
        math.max(top, size.height - insets.bottom - childSize.height - 8);
    final over = above.dy - childSize.height - 22;
    final useTop = over >= top || below.dy + 22 > bottom;
    final x = (useTop ? above : below).dx - childSize.width / 2;
    return Offset(
        x.clamp(
            insets.left + 8,
            math.max(insets.left + 8,
                size.width - insets.right - childSize.width - 8)),
        (useTop ? over : below.dy + 22).clamp(top, bottom));
  }

  @override
  bool shouldRelayout(_PassageToolbarLayout old) =>
      above != old.above || below != old.below || insets != old.insets;
}
