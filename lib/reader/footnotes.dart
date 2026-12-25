part of 'workspace.dart';

const _bodhiMark = '<svg viewBox="0 0 28 34" xmlns="http://www.w3.org/2000/svg"><path d="M14 33C14 23 2 21 2 10C2 1 10 0 14 6C18 0 26 1 26 10C26 21 14 23 14 33Z"/></svg>';

class BodhiRule extends StatelessWidget {
  const BodhiRule({super.key});
  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    return Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          SizedBox(width: 46, child: Divider(color: p.rule)),
          Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: SvgPicture.string(
                  _bodhiMark,
                  height: 16,
                  colorFilter:
                      ColorFilter.mode(p('mark/ornament'), BlendMode.srcIn))),
          SizedBox(width: 46, child: Divider(color: p.rule))
        ]));
  }
}

class Footnotes extends StatefulWidget {
  final Corpus corpus;
  final String word, reference;
  final List<Entry> entries;
  final VoidCallback? returnToMargin;
  final Gloss? brief;
  final String? passage;
  const Footnotes(
      {super.key,
      required this.corpus,
      required this.word,
      required this.entries,
      this.returnToMargin,
      this.brief,
      this.passage,
      required this.reference});
  @override
  State<Footnotes> createState() => _FootnotesState();
}

class _FootnotesState extends State<Footnotes> {
  int index = 0;
  String mode = 'Passage', part = '';
  Entry get entry => widget.entries[index];
  Future<List<String>>? details;
  void select(String next, {String piece = ''}) {
    setState(() {
      mode = next;
      part = piece;
      details = switch (next) {
        'Forms' => widget.corpus.grammar(widget.word),
        'Family' => widget.corpus.family(entry.word),
        'Part' || 'Related' => widget.corpus
            .lookup(piece)
            .then((items) => items.map((e) => e.gloss).toList()),
        _ => null
      };
    });
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    if (widget.returnToMargin != null) return desktopEntry(p);
    final small = MediaQuery.sizeOf(context).width < 360;
    final parts = entry.parts['Construction']?.split(RegExp(r'\s*\+\s*')) ?? [];
    Widget heading(String text) =>
        Text(text, style: p.style('ui/label', p.action));
    Widget note(String text) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Text(text, style: p.style('dictionary/note')));
    final header = Column(children: [
      heading(entry.source),
      Text(widget.word,
          textAlign: TextAlign.center,
          style: p.style(
              small ? 'dictionary/headword-compact' : 'dictionary/headword')),
      Text(entry.gloss,
          textAlign: TextAlign.center,
          style: p.style('dictionary/gloss', p.action)),
      if (entry.parts['Grammar'] case final String grammar) note(grammar),
      Wrap(
          crossAxisAlignment: WrapCrossAlignment.center,
          alignment: WrapAlignment.center,
          children: [
            for (final (i, piece) in parts.indexed) ...[
              if (i > 0) Text('+', style: p.style('dictionary/part', p.action)),
              TextButton(
                  onPressed: () => piece == part
                      ? select('Passage')
                      : select('Part', piece: piece),
                  child: Text(piece,
                      style: p.style('dictionary/part', p.action).copyWith(
                          decoration:
                              piece == part ? TextDecoration.underline : null)))
            ]
          ]),
      const BodhiRule()
    ]);
    final notes = Column(
        key: ValueKey((index, part, mode)),
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          heading(mode == 'Part' ? part : mode),
          if (mode == 'Senses')
            for (final (i, sense) in widget.entries.indexed)
              ListTile(
                  title: Text(sense.word, style: p.style('dictionary/part')),
                  subtitle: Text(sense.gloss),
                  selected: i == index,
                  onTap: () {
                    index = i;
                    select('Passage');
                  })
          else if (mode == 'Passage') ...[
            note(entry.word),
            for (final k in [
              'Compound',
              'Root',
              'Commentary',
              'Example',
              'Example 1',
              'Example 2'
            ])
              if (entry.parts[k] case final String text) ...[
                heading(k),
                note(text)
              ],
            ExpansionTile(
                title: const Text('Full entry'),
                children: [HtmlWidget(entry.details)])
          ] else
            FutureBuilder(
                future: details,
                builder: (c, result) {
                  if (result.hasError) {
                    return TextButton(
                        onPressed: () => select(mode, piece: part),
                        child: const Text('Retry'));
                  }
                  if (!result.hasData) return const CircularProgressIndicator();
                  if (result.data!.isEmpty) {
                    return note('No matching entries in this dictionary.');
                  }
                  return Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [for (final line in result.data!) note(line)]);
                })
        ]);
    return Scaffold(
        appBar: AppBar(
            backgroundColor: p.page,
            leading:
                Tool('Back', 'Return to passage', () => Navigator.pop(context)),
            centerTitle: true,
            title: Text('Dictionary', style: p.style('reader/section-mobile')),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: Text(widget.reference))
            ]),
        body: SafeArea(
            child: Center(
                child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 680),
                    child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 24),
                        child: Column(children: [
                          Expanded(child: LayoutBuilder(builder: (c, b) {
                            if (b.maxHeight < 500 ||
                                MediaQuery.textScalerOf(c).scale(16) > 20) {
                              return ListView(children: [header, notes]);
                            }
                            return Column(children: [
                              ConstrainedBox(
                                  constraints: BoxConstraints(
                                      maxHeight: b.maxHeight * .57),
                                  child: SingleChildScrollView(child: header)),
                              Expanded(
                                  child: ListView(
                                      key: ValueKey((mode, index, part)),
                                      children: [notes]))
                            ]);
                          })),
                          Divider(color: p.rule),
                          SingleChildScrollView(
                              scrollDirection: Axis.horizontal,
                              child: Row(children: [
                                for (final name in [
                                  'Passage',
                                  'Forms',
                                  'Senses',
                                  'Family'
                                ])
                                  Semantics(
                                      selected: mode == name,
                                      child: TextButton(
                                          onPressed: () => select(name),
                                          child: Text(name,
                                              style: p
                                                  .style(
                                                      'ui/body',
                                                      mode == name
                                                          ? p.action
                                                          : p.muted)
                                                  .copyWith(
                                                      decoration: mode == name
                                                          ? TextDecoration
                                                              .underline
                                                          : null))))
                              ]))
                        ]))))));
  }
}
