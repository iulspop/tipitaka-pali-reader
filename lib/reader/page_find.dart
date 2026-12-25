part of 'workspace.dart';

// A passage may have both a primary and an interleaved or split translation.
typedef _FindPart = (String, int);
typedef _Occurrence = ({_FindPart part, int start, int end});

class _PageFind {
  _PageFind(this.origin);
  final Place origin;
  final key = GlobalKey<_FindBarState>();
  final hits = <_Occurrence>[];
  final marks = <_FindPart, List<_Occurrence>>{};
  int index = 0;
  _Occurrence? get active => hits.isEmpty ? null : hits[index];
  _Occurrence? reveal;

  void scan(_FindPart part, String text, String query) {
    for (final match in query.allMatches(fold(text))) {
      final hit = (part: part, start: match.start, end: match.end);
      (marks[part] ??= []).add(hit);
      hits.add(hit);
    }
  }

  // Preserve the reader's recognizers and typography while splitting a word
  // at the exact boundaries of every match, including repeated substrings.
  List<TextSpan> paint(_FindPart part, List<TextSpan> spans) {
    final ranges = marks[part];
    if (ranges == null) return spans;
    final result = <TextSpan>[];
    int offset = 0, i = 0;
    for (final span in spans) {
      final text = span.text!;
      final end = offset + text.length;
      int cursor = offset;
      while (cursor < end) {
        while (i < ranges.length && ranges[i].end <= cursor) {
          i++;
        }
        final hit = i < ranges.length ? ranges[i] : null;
        final inside = hit != null && hit.start <= cursor;
        final next =
            hit == null ? end : math.min(end, inside ? hit.end : hit.start);
        result.add(TextSpan(
          text: text.substring(cursor - offset, next - offset),
          recognizer: span.recognizer,
          onEnter: span.onEnter,
          onExit: span.onExit,
          style: inside
              ? (span.style ?? const TextStyle()).copyWith(
                  color: const Color(0xff271a0d),
                  backgroundColor: hit == active
                      ? const Color(0xffff963c)
                      : const Color(0xffffe579),
                )
              : span.style,
        ));
        cursor = next;
      }
      offset = end;
    }
    return result;
  }
}

extension _PageSearch on _WorkspaceState {
  void openFindBar() {
    if (pageFind == null) {
      pageFind = _PageFind(loc.place);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) pageFind?.key.currentState?.focusSearch(restore: true);
      });
      refresh();
    } else {
      pageFind!.key.currentState?.focusSearch();
    }
  }

  void closeFindBar() {
    lastFindQuery = pageFind?.key.currentState?.field.text ?? '';
    pageFind = null;
    refresh();
  }

  void revealFind(_PageFind find, List<Passage> rows) {
    final hit = find.active;
    find.reveal = hit;
    refresh();
    if (hit == null) return;
    final other = hit.part.$2 == 1 && loc.layout == Layout.split;
    final controller = other ? secondary : scroll;
    final visible = (other ? otherPositions : positions).itemPositions.value;
    var items = other ? partners : lines;
    var index = items.indexWhere((row) => row.place.key == hit.part.$1);
    if (index < 0 && (continuous || partialDocument) && !other) {
      // The find index already has this document, including unmounted pages.
      index = rows.indexWhere((row) => row.place.key == hit.part.$1);
      if (index < 0) return;
      final playingAt =
          speaking < lines.length ? lines[speaking].place.key : null;
      if (partialDocument) {
        installDocument(rows.toList());
      } else {
        lines = rows.toList();
      }
      if (player) {
        speaking =
            math.max(0, lines.indexWhere((r) => r.place.key == playingAt));
      }
      prependAnchor[false] = index + 1;
      identifyOpening(section);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted &&
            pageFind == find &&
            find.active == hit &&
            scroll.isAttached) {
          scroll.jumpTo(index: index + 1, alignment: .3);
        }
      });
      return;
    }
    if (index < 0 || !controller.isAttached) return;
    final target = hit.part.$2 >= 2 && openingDocument != null ? 0 : index + 1;
    if (!visible.any((v) =>
        v.index == target &&
        v.itemLeadingEdge >= .12 &&
        v.itemTrailingEdge <= .96)) {
      controller.jumpTo(index: target, alignment: .3);
    }
  }
}

class _FindBar extends StatefulWidget {
  final _WorkspaceState reader;
  final _PageFind find;
  const _FindBar(this.reader, this.find, {super.key});
  @override
  State<_FindBar> createState() => _FindBarState();
}

class _FindBarState extends State<_FindBar> {
  final field = TextEditingController();
  late final focus = FocusNode(onKeyEvent: navigate);
  _WorkspaceState get reader => widget.reader;
  _PageFind get find => widget.find;
  List<Passage>? rows;
  bool loading = false, failed = false;

  @override
  void dispose() {
    field.dispose();
    focus.dispose();
    super.dispose();
  }

  void focusSearch({bool restore = false}) {
    if (restore && reader.lastFindQuery.isNotEmpty && field.text.isEmpty) {
      field.text = reader.lastFindQuery;
      search(field.text);
    }
    focus.requestFocus();
    field.selection =
        TextSelection(baseOffset: 0, extentOffset: field.text.length);
  }

  void advance(int step) {
    if (find.hits.isEmpty) return;
    find.index = (find.index + step) % find.hits.length;
    reader.revealFind(find, rows!);
    focus.requestFocus();
  }

  KeyEventResult navigate(FocusNode node, KeyEvent event) {
    if (event is KeyUpEvent || !field.value.composing.isCollapsed) {
      return KeyEventResult.ignored;
    }
    final key = event.logicalKey;
    if (key == LogicalKeyboardKey.escape) {
      reader.closeFindBar();
    } else if (key == LogicalKeyboardKey.enter ||
        key == LogicalKeyboardKey.numpadEnter) {
      advance(HardwareKeyboard.instance.isShiftPressed ? -1 : 1);
    } else {
      return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  Future<void> search(String value) async {
    if (loading) return;
    final state = find;
    bool current() => mounted && reader.pageFind == state;
    if (rows == null && value.isNotEmpty) {
      setState(() {
        loading = true;
        failed = false;
      });
      try {
        rows = await reader.findRows(find.origin, current);
      } catch (_) {
        if (current()) setState(() => failed = true);
      } finally {
        loading = false;
      }
      if (!current() || rows == null) return;
    }
    final query = fold(field.text);
    find.hits.clear();
    find.marks.clear();
    find.index = 0;
    if (query.isNotEmpty) {
      void scan(Passage row, bool other) {
        final id = row.place.key;
        final lang = row.englishProse
            ? 'en'
            : other
                ? reader.loc.companionLanguage
                : reader.loc.language;
        final translated = lang.isNotEmpty && row.translation.isNotEmpty;
        final text = translated ? row.translation : row.pali;
        final guide = isChantingBook(row.place.book);
        final script = translated || row.chantNote || (guide && row.heading)
            ? Script.roman
            : reader.script;
        if (!other) {
          final doc = reader.flowTitles[id] ??
              (row == reader.lines.first && reader.loc.layout != Layout.split
                  ? reader.openingDocument
                  : null);
          if (doc != null) {
            final promote = row == reader.promotedHeading ||
                (reader.flowTitles.containsKey(id) &&
                    row.heading &&
                    libraryLabel(row.pali) == libraryLabel(doc.label));
            final (title, subtitle, _) =
                reader.documentTitles(doc, promote ? row : null);
            find.scan((id, 2), title, query);
            if (subtitle != title) find.scan((id, 3), subtitle, query);
            if (promote) return;
          }
        }
        find.scan((id, other ? 1 : 0), _findDisplay(text, script, !translated),
            query);
        if (!other && reader.loc.layout == Layout.interleaved) {
          final second = reader.alongsideText(row);
          final pali = reader.loc.companionLanguage.isEmpty;
          if (second != null) {
            find.scan(
                (id, 1),
                _findDisplay(second, pali ? reader.script : Script.roman, pali),
                query);
          }
        }
      }

      for (final row in rows!) {
        scan(row, false);
      }
      if (reader.loc.layout == Layout.split) {
        final keys = rows!.map((r) => r.place.key).toSet();
        for (final row in reader.partners) {
          if (reader.loc.related.isNotEmpty || keys.contains(row.place.key)) {
            scan(row, true);
          }
        }
      }
    }
    reader.revealFind(find, rows ?? const []);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    final count = find.hits.length;
    final status = failed
        ? 'Unavailable'
        : loading
            ? '…'
            : field.text.isEmpty
                ? ''
                : '${count == 0 ? 0 : find.index + 1} of $count';
    Widget button(IconData icon, String label, VoidCallback? press) =>
        IconButton(
          icon: Icon(icon, size: 20),
          tooltip: label,
          onPressed: press,
          color: p.action,
          disabledColor: p.muted.withValues(alpha: .5),
          constraints: const BoxConstraints.tightFor(width: 34, height: 38),
          padding: EdgeInsets.zero,
          splashRadius: 16,
        );
    return Material(
        elevation: 6,
        color: p.note,
        shadowColor: Colors.black54,
        shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
            side: BorderSide(color: p.rule)),
        child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 4, 6, 4),
            child: Row(children: [
              Expanded(
                  child: TextField(
                key: const ValueKey('document-find'),
                controller: field,
                focusNode: focus,
                autofocus: true,
                autocorrect: false,
                enableSuggestions: false,
                textInputAction: TextInputAction.search,
                onChanged: search,
                onSubmitted: (_) => advance(1),
                style: p.style('ui/body'),
                cursorColor: p.action,
                decoration: InputDecoration.collapsed(
                    hintText: 'Find in this document',
                    hintStyle: p.style('ui/body', p.muted)),
              )),
              Semantics(
                  container: true,
                  liveRegion: true,
                  child: Text(status, style: p.style('ui/label', p.muted))),
              Container(
                  width: 1,
                  height: 22,
                  color: p.rule,
                  margin: const EdgeInsets.symmetric(horizontal: 8)),
              button(Icons.keyboard_arrow_up, 'Previous match (Shift+Enter)',
                  count == 0 ? null : () => advance(-1)),
              button(Icons.keyboard_arrow_down, 'Next match (Enter)',
                  count == 0 ? null : () => advance(1)),
              button(Icons.close, 'Close find (Esc)', reader.closeFindBar),
            ])));
  }
}
