part of 'workspace.dart';

typedef _FindHit = ({
  Branch section,
  Place? passage,
  String text,
  int start,
  int end
});

class _DocumentFind extends StatefulWidget {
  final Paper paper;
  final LibraryNames names;
  final String caption;
  final Branch document;
  final List<_Section> entries;
  final int active;
  final Future<List<Passage>> Function(bool Function()) load;
  final void Function(Branch, [Place?]) visit;

  const _DocumentFind(
      {super.key,
      required this.paper,
      required this.names,
      required this.caption,
      required this.document,
      required this.entries,
      required this.active,
      required this.load,
      required this.visit});

  @override
  State<_DocumentFind> createState() => _DocumentFindState();
}

class _DocumentFindState extends State<_DocumentFind> {
  final field = TextEditingController();
  late final focus = FocusNode(onKeyEvent: navigate);
  final folded = <String, String>{};
  final results = ItemScrollController();
  List<Passage>? rows;
  List<_FindHit> hits = [];
  bool loading = false, failed = false;
  int selected = 0;
  String query = '';

  void focusSearch() {
    focus.requestFocus();
    field.selection =
        TextSelection(baseOffset: 0, extentOffset: field.text.length);
  }

  @override
  void dispose() {
    focus.dispose();
    field.dispose();
    super.dispose();
  }

  List<_FindHit> matches(String needle) {
    final found = <_FindHit>[];
    final titles = <String>{};
    bool match(Branch section, Place? place, String text) {
      if (text.isEmpty) return false;
      final start = (folded[text] ??= fold(text)).indexOf(needle);
      if (start < 0) return false;
      found.add((
        section: section,
        passage: place,
        text: text,
        start: start,
        end: start + needle.length
      ));
      return true;
    }

    for (final (node, _) in widget.entries) {
      if (match(node, null, widget.names.branch(node)) ||
          match(node, null, node.label)) {
        titles.add(node.place!.key);
      }
    }
    var i = 0;
    var section = widget.document;
    for (final row in rows ?? const <Passage>[]) {
      final at = row.place;
      while (i < widget.entries.length) {
        final node = widget.entries[i].$1;
        final start = node.place!;
        if (start.para > at.para ||
            (start.para == at.para && start.line > at.line)) {
          break;
        }
        section = node;
        i++;
      }
      if (titles.contains(at.key)) continue;
      if (!match(section, at, row.pali)) match(section, at, row.translation);
    }
    return found;
  }

  Future<void> search(String value) async {
    final needle = fold(romanQuery(value.trim(), widget.names.script));
    setState(() {
      query = needle;
      selected = 0;
      hits = query.isEmpty ? [] : matches(query);
    });
    if (query.isEmpty || loading || rows != null) return;
    loading = true;
    failed = false;
    try {
      final data = await widget.load(() => mounted);
      if (!mounted) return;
      rows = data;
      if (query.isNotEmpty) hits = matches(query);
    } catch (_) {
      failed = true;
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  void open(int index) {
    if (hits.isEmpty) return;
    final hit = hits[index];
    widget.visit(hit.section, hit.passage);
  }

  KeyEventResult navigate(FocusNode node, KeyEvent event) {
    if (event is KeyUpEvent || !field.value.composing.isCollapsed) {
      return KeyEventResult.ignored;
    }
    if (event.logicalKey == LogicalKeyboardKey.enter ||
        event.logicalKey == LogicalKeyboardKey.numpadEnter) {
      if (event is KeyDownEvent) open(selected);
      return KeyEventResult.handled;
    }
    if (hits.isEmpty) return KeyEventResult.ignored;
    final key = event.logicalKey;
    if (key != LogicalKeyboardKey.arrowDown &&
        key != LogicalKeyboardKey.arrowUp) {
      return KeyEventResult.ignored;
    }
    final delta = key == LogicalKeyboardKey.arrowDown ? 1 : -1;
    setState(() => selected = (selected + delta) % hits.length);
    if (results.isAttached) results.jumpTo(index: math.max(0, selected - 1));
    return KeyEventResult.handled;
  }

  final expanded = <int>{};
  final groups = <int>{};

  @override
  void initState() {
    super.initState();
    final entries = widget.entries;
    for (var i = 0; i + 1 < entries.length; i++) {
      if (entries[i + 1].$2 > entries[i].$2) groups.add(i);
    }
    if (widget.active >= 0) {
      final path = widget.entries[widget.active].$1.path;
      expanded.addAll(groups.where((i) => path.contains(entries[i].$1)));
    }
  }

  Widget contents() {
    final p = widget.paper;
    final entries = widget.entries;
    if (entries.isEmpty) {
      return Center(
          child: Text('No sections in this text.',
              style: p.style('ui/body', p.muted)));
    }
    final visible = <int>[];
    int? collapsedDepth;
    for (var i = 0; i < entries.length; i++) {
      final depth = entries[i].$2;
      if (collapsedDepth != null && depth > collapsedDepth) continue;
      visible.add(i);
      collapsedDepth =
          groups.contains(i) && !expanded.contains(i) ? depth : null;
    }
    final all = expanded.length == groups.length;
    return Column(children: [
      if (groups.isNotEmpty)
        Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 14, 6),
            child: Row(children: [
              Expanded(
                  child: Text('${entries.length} sections',
                      style: p.style('ui/label', p.muted))),
              TextButton(
                  onPressed: () => setState(() {
                        expanded.clear();
                        if (!all) expanded.addAll(groups);
                      }),
                  child: Text(all ? 'Collapse all' : 'Expand all',
                      style: p.style('ui/label', p.action)))
            ])),
      Expanded(
          child: ScrollablePositionedList.builder(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 20),
              initialScrollIndex:
                  math.max(0, visible.indexOf(widget.active) - 2),
              itemCount: visible.length,
              itemBuilder: (_, index) => outlineRow(visible[index])))
    ]);
  }

  // Some Dhammayut headings store both titles in one string. Only split
  // after a known Pāḷi ending and keep the original label for searching.
  static final bilingual = RegExp(
      r'^(.+? (?:Sutta|Gāthā|Pāṭha|Paritta|Pūjā)) ((?:The |An? |Verses |Passage |Discourse |Homage |Dedication |Reflections? |Chant |Protection |Praise ).+)$');

  Widget outlineRow(int i) {
    final p = widget.paper;
    final (entry, depth) = widget.entries[i];
    final group = groups.contains(i);
    final top = groups.isNotEmpty && depth == 0;
    final active = i == widget.active;
    final open = expanded.contains(i);
    final title = libraryLabel(entry.label);
    final pair = entry.place?.book == 'annya_chant_dhammayut'
        ? bilingual.firstMatch(title)
        : null;
    final color = active || top ? p.action : p.ink;
    final indent = 22.0 * math.min(depth, 5);
    return Padding(
        padding: EdgeInsets.only(top: top ? 6 : 0),
        child: Stack(children: [
          for (var j = 0; j < math.min(depth, 5); j++)
            Positioned(
                left: 19 + j * 22.0,
                top: 0,
                bottom: 0,
                width: 1,
                child: ColoredBox(color: p.rule)),
          Padding(
              padding: EdgeInsets.only(left: indent),
              child: Material(
                  color: active
                      ? p.selected
                      : top
                          ? p.note
                          : Colors.transparent,
                  borderRadius: BorderRadius.circular(7),
                  clipBehavior: Clip.antiAlias,
                  child: Semantics(
                      selected: active,
                      header: group,
                      button: true,
                      child: InkWell(
                          hoverColor: active ? Colors.transparent : null,
                          onTap: () => widget.visit(entry),
                          child: Row(children: [
                            if (group)
                              IconButton(
                                  key: ValueKey('outline-toggle-$i'),
                                  constraints: const BoxConstraints.tightFor(
                                      width: 40, height: 44),
                                  tooltip: open
                                      ? 'Collapse $title'
                                      : 'Expand $title',
                                  onPressed: () => setState(() {
                                        if (!expanded.remove(i)) {
                                          expanded.add(i);
                                        }
                                      }),
                                  icon: Glyph(open ? 'Expand' : 'Forward',
                                      size: 18, color: color))
                            else
                              SizedBox(
                                  width: 40,
                                  child: Center(
                                      child: Text(
                                          (i + 1).toString().padLeft(2, '0'),
                                          style: p
                                              .style('ui/label',
                                                  active ? p.action : p.muted)
                                              .copyWith(fontSize: 12)))),
                            Expanded(
                                child: Container(
                                    constraints:
                                        const BoxConstraints(minHeight: 44),
                                    padding:
                                        const EdgeInsets.fromLTRB(6, 9, 10, 9),
                                    alignment: Alignment.centerLeft,
                                    child: Column(
                                        mainAxisSize: MainAxisSize.min,
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(pair?[1] ?? title,
                                              style: p
                                                  .style(
                                                      'library/branch', color)
                                                  .copyWith(
                                                      fontFamily: 'TPR Serif',
                                                      fontSize: top
                                                          ? 20
                                                          : group
                                                              ? 18
                                                              : 17,
                                                      fontWeight: top || group
                                                          ? FontWeight.w600
                                                          : FontWeight.w400,
                                                      height: 1.25)),
                                          if (pair != null)
                                            Padding(
                                                padding: const EdgeInsets.only(
                                                    top: 3),
                                                child: Text(pair[2]!,
                                                    style: p
                                                        .style(
                                                            'ui/body', p.muted)
                                                        .copyWith(
                                                            fontSize: 13,
                                                            height: 1.35)))
                                        ]))),
                          ]))))),
          if (active)
            Positioned(
                left: indent,
                top: 7,
                bottom: 7,
                width: 3,
                child: IgnorePointer(child: ColoredBox(color: p.action)))
        ]));
  }

  Widget result(int index) {
    final hit = hits[index];
    final p = widget.paper;
    final text = hit.text;
    final left = math.max(0, hit.start - 36);
    final right = math.min(text.length, hit.end + 84);
    return Semantics(
        selected: selected == index,
        child: Material(
            color: index == selected ? p.selected : p.page,
            borderRadius: BorderRadius.circular(6),
            child: InkWell(
                onTap: () => open(index),
                child: Padding(
                    padding: const EdgeInsets.symmetric(
                        vertical: 10, horizontal: 14),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                              hit.passage == null
                                  ? 'Section'
                                  : widget.names.branch(hit.section),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: p.style('ui/label', p.muted)),
                          const SizedBox(height: 4),
                          Text.rich(
                              TextSpan(children: [
                                if (left > 0) const TextSpan(text: '…'),
                                TextSpan(text: text.substring(left, hit.start)),
                                TextSpan(
                                    text: text.substring(hit.start, hit.end),
                                    style: TextStyle(
                                        color: p.action,
                                        fontWeight: FontWeight.bold)),
                                TextSpan(text: text.substring(hit.end, right)),
                                if (right < text.length)
                                  const TextSpan(text: '…'),
                              ]),
                              style: p
                                  .style('library/branch', p.ink)
                                  .copyWith(fontSize: 17, height: 1.3),
                              maxLines: 4,
                              overflow: TextOverflow.ellipsis)
                        ])))));
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.paper;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
          padding: const EdgeInsets.fromLTRB(18, 14, 10, 8),
          child: Row(children: [
            if (widget.caption.isNotEmpty) ...[
              Text(widget.caption, style: p.style('ui/label', p.action)),
              const SizedBox(width: 10)
            ],
            Expanded(
                child: InkWell(
                    onTap: widget.document.place == null
                        ? null
                        : () => widget.visit(widget.document),
                    child: Text(widget.document.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style:
                            p.style('library/title').copyWith(fontSize: 21)))),
            IconButton(
                onPressed: () => Navigator.pop(context),
                tooltip: 'Close',
                icon: Glyph('Close', size: 18, color: p.muted))
          ])),
      Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: TextField(
              key: const ValueKey('document-find'),
              autofocus: MediaQuery.sizeOf(context).width >= 600,
              focusNode: focus,
              controller: field,
              style: p.style('ui/body', p.ink),
              cursorColor: p.action,
              textInputAction: TextInputAction.search,
              onChanged: search,
              onSubmitted: (_) => open(selected),
              decoration: InputDecoration(
                  hintText: 'Find in this document',
                  hintStyle: p.style('ui/body', p.muted),
                  prefixIcon: Center(
                      widthFactor: 1,
                      heightFactor: 1,
                      child: Glyph('Search', size: 20, color: p.muted)),
                  suffixIcon: query.isEmpty
                      ? null
                      : IconButton(
                          tooltip: 'Clear search',
                          onPressed: () {
                            field.clear();
                            search('');
                            focusSearch();
                          },
                          icon: Glyph('Close', size: 18, color: p.muted)),
                  enabledBorder:
                      OutlineInputBorder(borderSide: BorderSide(color: p.rule)),
                  focusedBorder: OutlineInputBorder(
                      borderSide: BorderSide(color: p.action))))),
      const SizedBox(height: 10),
      if (query.isEmpty)
        Expanded(child: contents())
      else ...[
        Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
            child: Text(
                loading
                    ? 'Searching…'
                    : failed
                        ? 'Could not search the full text.'
                        : hits.isEmpty
                            ? 'No matches in this document.'
                            : '${hits.length} ${hits.length == 1 ? "match" : "matches"}',
                style: p.style('ui/label', p.muted))),
        if (hits.isNotEmpty)
          Expanded(
              child: ScrollablePositionedList.builder(
                  key: ValueKey(query),
                  itemScrollController: results,
                  itemCount: hits.length,
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
                  itemBuilder: (_, i) => result(i)))
      ]
    ]);
  }
}
