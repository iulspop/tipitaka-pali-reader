part of 'workspace.dart';

extension _DesktopEntry on _FootnotesState {
  // Only split a surface form when the lemma survives intact. Derivations
  // such as √vid > ved + *anā are not individually searchable words.
  String? get ending {
    final word = widget.word.toLowerCase();
    final lemma = entry.lemma.toLowerCase();
    if (lemma.isEmpty ||
        word == lemma ||
        !word.startsWith(lemma) ||
        entry.parts.containsKey('Compound') ||
        widget.brief?.form.isEmpty != false) {
      return null;
    }
    return word.substring(lemma.length);
  }

  Widget desktopEntry(Paper p) {
    final brief = index == 0 ? widget.brief : null;
    final gloss = brief?.meaning ?? entry.gloss;
    final form = brief?.form ?? entry.parts['Grammar'];
    final suffix = ending;
    final construction = entry.parts['Construction'];
    final pieces = suffix != null
        ? [entry.lemma, suffix]
        : construction != null &&
                construction.contains('+') &&
                !construction.contains(RegExp('[√>*]'))
            ? construction.split(RegExp(r'\s*\+\s*'))
            : <String>[];
    final label =
        p.style('ui/body', p.muted).copyWith(fontWeight: FontWeight.w500);
    final active = ['Part', 'Commentary', 'Related', 'Ending'].contains(mode)
        ? 'Passage'
        : mode;
    final top = Column(mainAxisSize: MainAxisSize.min, children: [
      ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 62),
          child: Row(children: [
            ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 126),
                child: Tooltip(
                    message: 'Return to passage',
                    child: TextButton.icon(
                        style: TextButton.styleFrom(
                            padding: EdgeInsets.zero,
                            minimumSize: const Size(44, 44),
                            foregroundColor: p.action),
                        onPressed: widget.returnToMargin,
                        icon: Glyph('Back', size: 16, color: p.action),
                        label: Text(widget.reference,
                            maxLines: 2, overflow: TextOverflow.ellipsis)))),
            const SizedBox(width: 12),
            Expanded(
                flex: 2,
                child: Text(entry.source,
                    textAlign: TextAlign.right, style: label))
          ])),
      Divider(height: 1, color: p.rule),
      const SizedBox(height: 22),
      Text(widget.word,
          textAlign: TextAlign.center, style: p.style('dictionary/headword')),
      const SizedBox(height: 10),
      Text(gloss,
          textAlign: TextAlign.center,
          style: p.style('dictionary/gloss', p.action)),
      if (form != null && form.isNotEmpty && form != entry.source) ...[
        const SizedBox(height: 8),
        TextButton(
            onPressed: () => select('Forms'),
            child: Text(form,
                textAlign: TextAlign.center,
                style: p.style('ui/tab', p.muted).copyWith(fontSize: 15))),
      ],
      if (pieces.isNotEmpty) ...[
        const SizedBox(height: 12),
        Wrap(
            alignment: WrapAlignment.center,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              for (final (i, piece) in pieces.indexed) ...[
                if (i > 0) Text(' + ', style: p.style('ui/address', p.muted)),
                TextButton(
                    onPressed: () => part == piece
                        ? select('Passage')
                        : select(piece == suffix ? 'Ending' : 'Part',
                            piece: piece),
                    child: Text(piece,
                        style: p.style('dictionary/part', p.action).copyWith(
                            decoration: TextDecoration.underline,
                            decorationColor:
                                part == piece ? p.action : p.rule)))
              ]
            ])
      ],
      Row(children: [
        Expanded(child: Divider(color: p.rule)),
        const BodhiRule(),
        Expanded(child: Divider(color: p.rule))
      ])
    ]);
    final notes = KeyedSubtree(
        key: ValueKey((mode, index, part)), child: desktopNotes(p));
    final tabs = Row(children: [
      for (final tab in ['Passage', 'Forms', 'Family', 'Senses'])
        Expanded(
            child: Semantics(
                selected: tab == active,
                button: true,
                child: InkWell(
                    onTap: () => select(tab),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Container(
                          height: 2,
                          width: 58,
                          color: tab == active
                              ? p('mark/current')
                              : Colors.transparent),
                      Padding(
                          padding: const EdgeInsets.symmetric(vertical: 15),
                          child: Text(tab,
                              style: p
                                  .style(
                                      tab == active ? 'ui/tab' : 'ui/address',
                                      tab == active ? p.action : p.muted)
                                  .copyWith(fontSize: 16)))
                    ]))))
    ]);
    return Material(
        key: const ValueKey('Dictionary entry'),
        color: p.mode == TprMode.paper ? const Color(0xfffaf7ee) : p.note,
        shape: Border(left: BorderSide(color: p.rule)),
        child: Padding(
            padding: const EdgeInsets.fromLTRB(36, 0, 35, 0),
            child: LayoutBuilder(builder: (context, b) {
              final scale = MediaQuery.textScalerOf(context).scale(16) / 16;
              final short = b.maxHeight < 560 || scale > 1.25;
              final bottom = Container(
                  decoration: BoxDecoration(
                      border: Border(top: BorderSide(color: p.rule))),
                  padding: const EdgeInsets.only(bottom: 12),
                  child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: SizedBox(
                          width: b.maxWidth * math.max(1.0, scale),
                          child: tabs)));
              if (b.maxHeight < 230) {
                return ListView(children: [top, notes, bottom]);
              }
              return Column(children: [
                if (!short)
                  ConstrainedBox(
                      constraints: BoxConstraints(maxHeight: b.maxHeight * .58),
                      child: SingleChildScrollView(child: top)),
                Expanded(
                    child: ListView(
                        key: ValueKey((mode, index, part)),
                        padding: const EdgeInsets.only(top: 8, bottom: 20),
                        children: [if (short) top, notes])),
                bottom,
              ]);
            })));
  }

  Widget desktopNotes(Paper p) {
    Widget title(String text) =>
        Text(text, style: p.style('ui/tab', p.action).copyWith(fontSize: 19));
    Widget prose(String text) => Text(text, style: p.style('dictionary/note'));
    Widget link(String text, VoidCallback tap) => Align(
        alignment: Alignment.centerLeft,
        child: TextButton.icon(
            style: TextButton.styleFrom(padding: EdgeInsets.zero),
            onPressed: tap,
            iconAlignment: IconAlignment.end,
            icon: Glyph('Forward', size: 14, color: p.action),
            label: Text(text, style: p.style('ui/tab', p.action))));
    final commentary = entry.parts['Commentary'];
    final passage = widget.passage;
    final footnote = entry.parts['Compound'] ??
        entry.parts['Root'] ??
        entry.parts['Example 1'] ??
        entry.parts['Example'] ??
        entry.parts['Construction'];
    Widget stack(List<Widget> children) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 12,
        children: children);
    if (mode == 'Commentary' && commentary != null) {
      return stack([
        title('Commentary excerpt'),
        Text(entry.source, style: p.style('ui/label', p.muted)),
        prose(commentary),
        link('Return to the passage note', () => select('Passage'))
      ]);
    }
    if (mode == 'Ending') {
      return stack([
        title('Ending −$part'),
        prose(widget.brief!.form),
        link('Possible readings', () => select('Forms')),
        link('Return to the passage note', () => select('Passage'))
      ]);
    }
    if (mode == 'Passage') {
      return stack([
        title('In this passage'),
        if (passage != null) prose(passage),
        if (ending == null && entry.lemma != widget.word)
          Text(entry.lemma, style: p.style('dictionary/part', p.action)),
        if (footnote != null) prose(footnote),
        if (commentary != null)
          link('Commentary excerpt', () => select('Commentary')),
        if (footnote == null && commentary == null)
          link('Senses and usage', () => select('Senses'))
      ]);
    }
    if (mode == 'Senses') {
      return stack([
        title('Senses and usage'),
        for (final (i, sense) in widget.entries.indexed)
          InkWell(
              onTap: () {
                index = i;
                select('Passage');
              },
              child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                            width: 28,
                            child: Text('${i + 1}',
                                style: p.style('ui/label', p.action))),
                        Expanded(
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                              Text(sense.word,
                                  style: p.style('ui/address', p.action)),
                              prose(sense.gloss)
                            ]))
                      ]))),
        if (entry.details.isNotEmpty)
          ExpansionTile(
              tilePadding: EdgeInsets.zero,
              title: title('Full entry'),
              children: [HtmlWidget(entry.details)])
      ]);
    }
    return FutureBuilder<List<String>>(
        future: details,
        builder: (context, result) {
          if (result.hasError) {
            return link('Retry', () => select(mode, piece: part));
          }
          final rows = result.data;
          if (rows == null) {
            return const Center(child: CircularProgressIndicator());
          }
          return stack([
            title(switch (mode) {
              'Forms' => 'Possible readings',
              'Family' => 'Related words',
              _ => part
            }),
            if (rows.isEmpty)
              prose('No matching entries in this dictionary.')
            else if (mode == 'Forms')
              _GrammarTable(rows: rows)
            else if (mode == 'Family')
              for (final row in rows)
                InkWell(
                    onTap: () =>
                        select('Related', piece: row.split(' · ').first),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Divider(color: p.rule),
                          Row(children: [
                            Expanded(
                                child: Text(row.split(' · ').first,
                                    style: p.style('ui/address', p.action))),
                            Glyph('Forward', size: 14, color: p.action)
                          ]),
                          prose(row.split(' · ').skip(1).join(' · '))
                        ]))
            else
              for (final row in rows) prose(row),
            if (mode == 'Part' || mode == 'Related')
              link('Return to the passage note', () => select('Passage'))
          ]);
        });
  }
}

class _GrammarTable extends StatelessWidget {
  const _GrammarTable({required this.rows});
  final List<String> rows;
  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    const cases = {
      'nom': 'Nominative',
      'acc': 'Accusative',
      'loc': 'Locative',
      'gen': 'Genitive',
      'dat': 'Dative',
      'voc': 'Vocative',
      'abl': 'Ablative',
      'instr': 'Instrumental'
    };
    const genders = {'masc': 'm.', 'fem': 'f.', 'nt': 'nt.'};
    final cells = <String, Map<String, Set<String>>>{};
    String? lemma;
    final other = <String>[];
    for (final row in rows) {
      final match =
          RegExp(r'^(?:adj|noun|pron) (masc|fem|nt) (\w+) (sg|pl) of (.+)$')
              .firstMatch(row);
      if (match == null || !cases.containsKey(match[2])) {
        other.add(row);
        continue;
      }
      lemma ??= match[4];
      if (lemma != match[4]) {
        other.add(row);
        continue;
      }
      final numbers = cells.putIfAbsent(cases[match[2]]!, () => {});
      numbers.putIfAbsent(match[3]!, () => {}).add(genders[match[1]]!);
    }
    Widget cell(String text, {bool label = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 3),
        child: Text(text,
            style: label
                ? p.style('ui/label', p.muted)
                : p.style('ui/address').copyWith(fontSize: 15)));
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (cells.isNotEmpty) ...[
        if (other.isNotEmpty && lemma != null) cell(lemma, label: true),
        Table(
            columnWidths: const {0: FlexColumnWidth(1.35)},
            border: TableBorder(horizontalInside: BorderSide(color: p.rule)),
            children: [
              TableRow(children: [
                for (final name in ['Case', 'Singular', 'Plural'])
                  cell(name, label: true)
              ]),
              for (final e in cells.entries)
                TableRow(children: [
                  cell(e.key),
                  for (final n in ['sg', 'pl'])
                    cell(e.value[n]?.join(' · ') ?? '—')
                ])
            ]),
        cell('m. masculine    f. feminine    nt. neuter', label: true)
      ],
      for (final row in other) cell(row)
    ]);
  }
}
