part of 'workspace.dart';

/// Desktop word study, following the inflection and compound frames in 03A.
class _DictionaryMargin extends StatelessWidget {
  final String word;
  final List<Entry> entries;
  final Gloss? brief;
  final bool looking;
  final VoidCallback close, inspect;
  final VoidCallback? retry;
  const _DictionaryMargin(
      {required this.word,
      required this.entries,
      required this.brief,
      required this.looking,
      required this.retry,
      required this.close,
      required this.inspect});

  String rootText(String root) {
    final match = RegExp(r'^(√\S+).*?\(([^()]+)\)$').firstMatch(root);
    return match == null ? root : '${match[1]} · ${match[2]}';
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    final paper = p.mode == TprMode.paper;
    final rule = paper ? const Color(0xffddceb2) : p.rule;
    final entry = entries.firstOrNull;
    final parts = entry?.parts ?? const <String, String>{};
    final lemma = entry?.lemma ?? word;
    final inflected = lemma.toLowerCase() != word.toLowerCase();
    final compound = parts['Compound'];
    final construction = parts['Construction'];
    final root = parts['Root'];
    final form = brief?.form;
    final grammar = form != null && form.isNotEmpty && form != entry?.source
        ? form
        : parts['Grammar'];
    final adjective = parts['Grammar']?.split(',').first == 'adj';
    final displayForm = adjective && grammar != null && grammar.contains(' · ')
        ? 'Adjective · ${grammar.split(' · ').first.toLowerCase()}'
        : grammar;
    final alternate = entries
        .where((e) => e.source == 'Digital Pāḷi Dictionary')
        .where((e) => e.lemma != lemma)
        .firstOrNull;
    final gloss = looking
        ? 'Looking up…'
        : brief?.meaning ?? entry?.gloss ?? 'No entry found';

    Widget label(String text) => Text(text,
        style: p
            .style('ui/label', p.action)
            .copyWith(fontSize: 11, height: 13 / 11, letterSpacing: .99));
    Widget field(String name, String text, {TextStyle? style}) => Padding(
        padding: const EdgeInsets.only(bottom: 21),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          label(name),
          const SizedBox(height: 11),
          Text(text,
              style: style ??
                  p.style('ui/body').copyWith(fontSize: 17, height: 26 / 17)),
        ]));
    final prose = p.style('ui/address').copyWith(fontSize: 16, height: 25 / 16);
    final compoundParts = compound == null
        ? null
        : RegExp(r'^([^()]+) \(([^()]+)\)$').firstMatch(compound);
    String? alternateNote() {
      if (alternate == null) return null;
      if (alternate.lemma.toLowerCase() != word.toLowerCase()) {
        return 'This form can also come from ${alternate.lemma}.';
      }
      final meaning =
          Gloss.parse(alternate.details, null, alternate.word).meaning;
      return meaning.isEmpty || meaning == gloss
          ? null
          : 'Another reading is “$meaning”.';
    }

    final note = compoundParts != null
        ? 'Compound type — ${compoundParts[1]}. The underlying relation is ${compoundParts[2]}.'
        : compound ?? alternateNote();
    final example = parts['Example 1'] ?? parts['Example'];
    return Material(
        key: const ValueKey('Dictionary margin'),
        color: paper ? const Color(0xfffbf7ed) : p('surface/library'),
        shape: Border(left: BorderSide(color: rule)),
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const SizedBox(height: 19.5),
          Padding(
              padding: const EdgeInsets.only(left: 23, right: 14.5),
              child: Row(children: [
                Expanded(child: label('DICTIONARY')),
                SizedBox.square(
                    dimension: 44,
                    child: Tool('Close', 'Close definition', close,
                        color: p.muted))
              ])),
          Expanded(
              child: SingleChildScrollView(
                  key: ValueKey(word),
                  padding: const EdgeInsets.fromLTRB(23, 17.5, 24, 16),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(word,
                            style: p
                                .style('dictionary/headword')
                                .copyWith(fontSize: 25, height: 37 / 25)),
                        const SizedBox(height: 10),
                        Text(retry != null ? 'Dictionary unavailable.' : gloss,
                            style: p
                                .style('dictionary/gloss', p.action)
                                .copyWith(fontSize: 19, height: 24 / 19)),
                        if (retry != null)
                          Align(
                              alignment: Alignment.centerLeft,
                              child: TextButton(
                                  onPressed: retry, child: const Text('Retry'))),
                        if (entry != null) ...[
                          const SizedBox(height: 28),
                          Divider(height: 1, thickness: 1, color: rule),
                          SizedBox(height: inflected ? 24 : 39),
                          if (inflected)
                            field('HEADWORD', lemma,
                                style: p
                                    .style(
                                        'dictionary/headword',
                                        paper
                                            ? const Color(0xff663319)
                                            : p.action)
                                    .copyWith(fontSize: 22, height: 32 / 22)),
                          if (displayForm != null)
                            field('FORM IN THIS PASSAGE', displayForm),
                          if (compound != null && construction != null)
                            field('COMPOUND', construction)
                          else if (root != null)
                            field('ROOT', rootText(root))
                          else if (construction != null)
                            field('FORMATION', construction),
                          if (note != null)
                            field('READING NOTE', note, style: prose)
                          else if (parts['Commentary']
                              case final String commentary)
                            field('COMMENTARY', commentary, style: prose)
                          else if (example != null)
                            field('EXAMPLE', example, style: prose),
                        ]
                      ]))),
          if (entry != null)
            InkWell(
                onTap: inspect,
                child: Padding(
                    padding: const EdgeInsets.fromLTRB(23, 0, 24, 25),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Divider(
                              height: 1,
                              thickness: 1,
                              color: paper ? const Color(0xffe5dcca) : p.rule),
                          const SizedBox(height: 23),
                          Row(children: [
                            Expanded(
                                child: Text('View entry',
                                    style: p
                                        .style('ui/body', p.action)
                                        .copyWith(
                                            height: 17 / 14,
                                            fontWeight: FontWeight.w500))),
                            Glyph('Forward', size: 16, color: p.action)
                          ]),
                          const SizedBox(height: 19),
                          Text(entry.source,
                              style: p
                                  .style('ui/body', p.muted)
                                  .copyWith(fontSize: 12, height: 15 / 12))
                        ])))
        ]));
  }
}
