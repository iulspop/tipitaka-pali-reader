part of 'workspace.dart';

const selectedSuttas = [
  ('M-i', 'MN 10', 'Mahāsatipaṭṭhānasuttaṃ', 'Foundations of mindfulness'),
  ('M-iii', 'MN 118', 'Ānāpānassatisuttaṃ', 'Mindfulness of breathing'),
  ('Sn', 'SNP 1.8', 'Mettasuttaṃ', 'Loving-kindness'),
  (
    'S-v',
    'SN 56.11',
    'Dhammacakkappavattanasuttaṃ',
    'Turning the wheel of Dhamma'
  ),
  (
    'S-iii',
    'SN 22.59',
    'Anattalakkhaṇasuttaṃ',
    'The characteristic of non-self'
  ),
  ('A-iii', 'AN 3.65', 'Kesamuttisuttaṃ', 'The advice to the Kālāmas'),
];

class _TextPreview {
  final Branch text;
  final String excerpt;
  const _TextPreview(this.text, this.excerpt);

  static Future<_TextPreview> draw(Corpus corpus, Place? previous) async {
    // Sample volumes before documents so uncited works and extra books
    // participate without loading the whole library into memory.
    final books = corpus.books.keys.toList()..shuffle();
    if (books.length > 1) books.remove(previous?.book);
    for (final id in books.take(5)) {
      final tree = await corpus.tree(id);
      final choices = tree.where((b) => b.isLibraryDocument).toList();
      if (choices.isEmpty) choices.add(corpus.books[id]!);
      if (choices.length > 1) {
        choices.removeWhere((b) => b.place!.key == previous?.key);
      }
      final text = (choices..shuffle()).first;
      final start = text.place!;
      final end = tree
          .where((b) => b.isLibraryDocument && b.place!.para > start.para)
          .firstOrNull
          ?.place
          ?.para;
      final rows = await corpus.read(start, count: 12);
      final lines = rows
          .takeWhile((r) => end == null || r.place.para < end)
          .where((r) => !r.heading && r.pali.trim().isNotEmpty);
      if (lines.isNotEmpty) {
        return _TextPreview(text, lines.take(4).map((r) => r.pali).join(' '));
      }
    }
    throw StateError('No preview available');
  }
}

class _NewTab extends StatefulWidget {
  final Corpus corpus;
  final Location location;
  final Expando<_TextPreview> previews;
  final ValueChanged<Place> onOpen;
  const _NewTab(
      {super.key,
      required this.corpus,
      required this.location,
      required this.previews,
      required this.onOpen});

  @override
  State<_NewTab> createState() => _NewTabState();
}

class _NewTabState extends State<_NewTab> {
  _TextPreview? get preview => widget.previews[widget.location];
  String? busy, error;

  Future<void> load([String? book, String? ref]) async {
    if (busy != null) return;
    setState(() {
      busy = ref ?? 'draw';
      error = null;
    });
    try {
      if (book == null) {
        final next =
            await _TextPreview.draw(widget.corpus, preview?.text.place);
        if (mounted) widget.previews[widget.location] = next;
      } else {
        final tree = await widget.corpus.tree(book);
        final selected = tree.firstWhere((b) => b.ref == ref);
        if (mounted) widget.onOpen(selected.place!);
      }
    } catch (_) {
      error = book == null
          ? 'Couldn’t load a preview. Try another draw.'
          : 'Couldn’t open $ref. Try again.';
    } finally {
      if (mounted) setState(() => busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    final sample = preview;
    final heading =
        p.style('reader/section-mobile', p.action).copyWith(fontSize: 29);
    final small = p.style('ui/label', p.muted).copyWith(fontSize: 13);
    return SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(24, 36, 24, 48),
        child: Center(
            child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 620),
                child: Column(children: [
                  FilledButton.icon(
                    style: FilledButton.styleFrom(
                        minimumSize: const Size(184, 48)),
                    onPressed: busy == null ? () => load() : null,
                    icon: busy == 'draw'
                        ? const SizedBox.square(
                            dimension: 17,
                            child: CircularProgressIndicator(strokeWidth: 2))
                        : _ToolbarIcon(
                            'M3 6h2c5 0 8 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3.5-1.8 5-4M14 9c1.4-1.9 2.6-3 4-3h3m-3-3 3 3-3 3',
                            color: p('text/on-primary'),
                            stroke: 1.7),
                    label: Text(sample == null ? 'Random text' : 'Draw again'),
                  ),
                  if (error != null)
                    Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: Text(error!, style: small)),
                  if (sample != null) ...[
                    const SizedBox(height: 24),
                    Text(
                        sample.text.path
                            .skip(1)
                            .where((b) =>
                                b != sample.text &&
                                (b.level == 0 || b.place == null))
                            .map((b) => b.label)
                            .join('  ›  '),
                        style: small,
                        textAlign: TextAlign.center),
                    const SizedBox(height: 5),
                    Text(sample.text.title,
                        style: heading, textAlign: TextAlign.center),
                    const SizedBox(height: 10),
                    Text(sample.excerpt,
                        style: p
                            .style('reader/desktop')
                            .copyWith(fontSize: 20, height: 1.5),
                        maxLines: 4,
                        overflow: TextOverflow.ellipsis),
                    const SizedBox(height: 12),
                    TextButton.icon(
                        onPressed: busy == null
                            ? () => widget.onOpen(sample.text.place!)
                            : null,
                        iconAlignment: IconAlignment.end,
                        icon: _ToolbarIcon('M3 12h17m-6-6 6 6-6 6',
                            color: p.action),
                        label: const Text('Open text')),
                  ],
                  const SizedBox(height: 12),
                  const BodhiRule(),
                  Text('Selected suttas', style: heading),
                  const SizedBox(height: 16),
                  for (final (book, ref, title, topic) in selectedSuttas) ...[
                    Divider(height: 1, color: p.rule),
                    _selection(p, small, book, ref, title, topic),
                  ]
                ]))));
  }

  Widget _selection(Paper p, TextStyle small, String book, String ref,
      String title, String topic) {
    final citation = busy == ref
        ? const SizedBox.square(
            dimension: 16, child: CircularProgressIndicator(strokeWidth: 2))
        : Text(ref, style: small.copyWith(color: p.action));
    return InkWell(
        onTap: busy == null ? () => load(book, ref) : null,
        child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 6),
            child: LayoutBuilder(builder: (context, bounds) {
              final compact =
                  bounds.maxWidth < MediaQuery.textScalerOf(context).scale(445);
              return Row(children: [
                if (!compact)
                  SizedBox(
                      width: 78,
                      child: Align(
                          alignment: Alignment.centerLeft, child: citation)),
                Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                      if (compact) citation,
                      Text(title,
                          style: p.style('reader/desktop').copyWith(
                              fontSize: compact ? 19 : 21, height: 1.25)),
                      Text(topic, style: small.copyWith(height: 1.6))
                    ])),
                const SizedBox(width: 6),
                _ToolbarIcon('M10 7l5 5-5 5', color: p.muted, width: 18)
              ]);
            })));
  }
}
