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

enum _Basket {
  vinaya('Vinaya', 'Vinaya Piṭaka'),
  suttanta('Suttanta', 'Sutta Piṭaka'),
  abhidhamma('Abhidhamma', 'Abhidhamma Piṭaka'),
  all('All three', null);

  const _Basket(this.label, this.group);
  final String label;
  final String? group;

  bool includes(Branch volume) {
    // Only the top-level basket counts. Commentary also has Nikāya groups.
    final name = volume.path.elementAtOrNull(1)?.label;
    return this == all
        ? values.any((b) => b.group != null && b.group == name)
        : name == group;
  }
}

class _TextPreview {
  final Branch text;
  final String excerpt, translation;
  final _Basket? basket;
  const _TextPreview(this.text, this.excerpt, this.translation, this.basket);

  static Future<_TextPreview> draw(
      Corpus corpus, Place? previous, String language, _Basket? basket) async {
    // Sample volumes before documents so uncited works and extra books
    // participate without loading the whole library into memory.
    final books = [
      for (final book in corpus.books.entries)
        if (basket == null || basket.includes(book.value)) book.key
    ]..shuffle();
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
      final rows = await corpus.read(start, count: 12, language: language);
      final lines = rows
          .takeWhile((r) => end == null || r.place.para < end)
          .where((r) => !r.heading && r.pali.trim().isNotEmpty);
      if (lines.isNotEmpty) {
        return _TextPreview(text, lines.take(4).map((r) => r.pali).join(' '),
            lines.take(4).map((r) => r.translation).join(' ').trim(), basket);
      }
    }
    throw StateError('No preview available');
  }
}

// Keep the preview and reading room independent in each open tab.
class _TabPage {
  static const preference = 'reader.newTab.readingRoom';
  bool room;
  Reflection? verse;
  _TextPreview? preview;
  _TabPage(Session session) : room = session.prefs.getBool(preference) ?? false;
}

const _baskets = [
  (
    'Vinaya',
    'Monastic discipline',
    [
      ('The monastic rules', ['Dvem-bhk', 'Dvem-bhni']),
      ('Offences and procedures', ['Vin-i', 'Vin-ii', 'Vin-ii-b']),
      ('The Great Division', ['Vin-iii']),
      ('The Lesser Division', ['Vin-iv']),
      ('The Appendix', ['Vin-v'])
    ]
  ),
  (
    'Sutta',
    'Discourses',
    [
      ('Long Discourses', ['Dīgha Nikāya']),
      ('Middle-Length Discourses', ['Majjhima Nikāya']),
      ('Connected Discourses', ['Saṃyutta Nikāya']),
      ('Numbered Discourses', ['Aṅguttara Nikāya']),
      ('Minor Collection', ['Khuddaka Nikāya'])
    ]
  ),
  (
    'Abhidhamma',
    'Higher teachings',
    [
      ('Enumeration of Phenomena', ['Dhs']),
      ('The Book of Analysis', ['Vibh']),
      ('Elements', ['Dhatuk']),
      ('Descriptions of Persons', ['Pp']),
      ('Points of Controversy', ['Kv']),
      ('Pairs', ['Yam-i', 'Yam-ii', 'Yam-iii']),
      (
        'Conditional Relations',
        ['Paṭṭh-i', 'Paṭṭh-ii', 'Paṭṭh-iii', 'Paṭṭh-iv', 'Paṭṭh-v']
      )
    ]
  )
];

class _NewTab extends StatefulWidget {
  final Corpus corpus;
  final Session session;
  final LibraryNames names;
  final Widget divider;
  final _TabPage page;
  final ValueChanged<Place> onOpen;
  final Future<List<Branch>> Function(Branch) documents;
  const _NewTab(
      {super.key,
      required this.corpus,
      required this.session,
      required this.names,
      required this.divider,
      required this.page,
      required this.documents,
      required this.onOpen});
  @override
  State<_NewTab> createState() => _NewTabState();
}

class _NewTabState extends State<_NewTab> {
  _TabPage get page => widget.page;
  Paper get p => context.paper;
  Color get gold => p.mode == TprMode.night
      ? const Color(0xffdab16f)
      : const Color(0xffb17d38);
  bool busy = false;
  String? error;
  String? indexTitle;
  List<Branch> entries = [];
  List<int>? suggestions;
  final scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    if (page.room) page.verse ??= drawReflection(widget.session.prefs);
  }

  @override
  void dispose() {
    scroll.dispose();
    super.dispose();
  }

  void showPage(VoidCallback change) {
    if (scroll.hasClients) scroll.jumpTo(0);
    setState(() {
      error = null;
      indexTitle = null;
      suggestions = null;
      page.preview = null;
      change();
    });
  }

  void switchPage() => showPage(() {
        page.room = !page.room;
        if (page.room) page.verse ??= drawReflection(widget.session.prefs);
        widget.session.prefs.setBool(_TabPage.preference, page.room);
      });

  Future<void> load(Future<void> Function() task) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await task();
    } catch (_) {
      if (mounted) {
        setState(() => error = 'Couldn’t load this text. Please try again.');
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  static const onlyKey = 'reader.newTab.tipitakaOnly';
  static const basketKey = 'reader.newTab.basket';

  _Basket get preferredBasket {
    final saved = widget.session.prefs.getString(basketKey);
    return _Basket.values.where((b) => b.name == saved).firstOrNull ??
        _Basket.suttanta;
  }

  void draw() {
    final previous = page.preview;
    final only = widget.session.prefs.getBool(onlyKey) ?? true;
    drawFrom(previous != null
        ? previous.basket
        : only
            ? preferredBasket
            : null);
  }

  void drawFrom(_Basket? basket) => load(() async {
        final _TextPreview next;
        try {
          next = await _TextPreview.draw(widget.corpus,
              page.preview?.text.place, widget.names.language, basket);
        } catch (_) {
          workspaceAction('choose_preview', outcome: 'failure');
          rethrow;
        }
        if (!mounted) {
          workspaceAction('choose_preview', outcome: 'cancel');
          return;
        }
        // A failed draw leaves the controls consistent with the visible text.
        if (page.preview != null && page.preview!.basket != basket) {
          final prefs = widget.session.prefs;
          prefs.setBool(onlyKey, basket != null);
          if (basket != null) prefs.setString(basketKey, basket.name);
        }
        showPage(() => page.preview = next);
        workspaceAction('choose_preview');
      });

  Widget drawMenu(_Basket? basket) => PopupMenuButton<VoidCallback>(
        tooltip: 'Choose for me settings',
        enabled: !busy,
        position: PopupMenuPosition.under,
        icon: Glyph('More', color: p.muted),
        color: p.note,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
            side: BorderSide(color: p.rule),
            borderRadius: BorderRadius.circular(14)),
        onSelected: (apply) => apply(),
        itemBuilder: (_) => [
          PopupMenuItem(
              value: () => drawFrom(basket == null ? preferredBasket : null),
              child: Semantics(
                  toggled: basket != null,
                  child: Row(children: [
                    Expanded(
                        child: Text('Tipiṭaka only', style: ui(15, p.ink))),
                    ExcludeSemantics(
                        child: IgnorePointer(
                            child: Switch.adaptive(
                                value: basket != null,
                                activeTrackColor: p.action,
                                onChanged: (_) {})))
                  ]))),
          if (basket != null) ...[
            const PopupMenuDivider(),
            for (final b in _Basket.values)
              PopupMenuItem(
                  value: () {
                    if (b != basket) drawFrom(b);
                  },
                  child: Semantics(
                      selected: basket == b,
                      child: Row(children: [
                        Expanded(
                            child: Text(b.label,
                                style: ui(15, basket == b ? p.action : p.ink))),
                        if (basket == b)
                          Icon(Icons.check, size: 19, color: p.action)
                      ])))
          ]
        ],
      );

  void openSutta(int i) => load(() async {
        final (book, ref, _, _) = selectedSuttas[i];
        final tree = await widget.corpus.tree(book);
        final doc = tree.firstWhere((b) => b.ref == ref);
        if (mounted) widget.onOpen(doc.place!);
      });

  void browse(String title, List<String> ids) => load(() async {
        final corpus = widget.corpus;
        final rows = <Branch>[];
        for (final id in ids) {
          final branch = corpus.books[id] ??
              corpus.root.children
                  .expand((n) => [n, ...n.children])
                  .where((n) => n.label == id)
                  .firstOrNull;
          if (branch == null) continue;
          if (branch.simplifiesChildren) {
            final docs = await widget.documents(branch);
            if (docs.isNotEmpty) {
              rows.addAll(docs);
              continue;
            }
          }
          if (branch.place != null) {
            rows.add(branch);
          } else {
            rows.addAll(
                corpus.books.values.where((b) => b.path.contains(branch)));
          }
        }
        if (rows.isEmpty) throw StateError('Missing collection');
        if (mounted) {
          showPage(() {
            indexTitle = title;
            entries = rows;
          });
        }
      });

  TextStyle serif(double size, {Color? color, bool italic = false}) => p
      .style(
          italic ? 'reader/section-mobile' : 'reader/desktop', color ?? p.ink)
      .copyWith(fontSize: size, height: 1.28);
  TextStyle ui(double size, [Color? color]) => p
      .style('ui/label', color ?? p.muted)
      .copyWith(fontSize: size, height: 1.35, letterSpacing: 0);
  Widget arrow({bool back = false}) =>
      _ToolbarIcon(back ? 'M21 12H3m7-7-7 7 7 7' : 'M3 12h18m-7-7 7 7-7 7',
          color: gold);
  Widget link(Widget child, VoidCallback tap, {double height = 44}) => InkWell(
      onTap: busy ? null : tap,
      borderRadius: BorderRadius.circular(5),
      hoverColor: p.action.withValues(alpha: .055),
      splashFactory: NoSplash.splashFactory,
      child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: height),
          child: Column(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [child])));
  Widget textLink(String label, VoidCallback tap,
          {bool back = false, bool italic = true}) =>
      link(
          Row(mainAxisSize: MainAxisSize.min, children: [
            if (back) ...[arrow(back: true), const SizedBox(width: 10)],
            Flexible(
                child: Text(label,
                    style: italic
                        ? serif(21, italic: true, color: p('text/translation'))
                        : ui(16, p.action))),
            if (!back) ...[const SizedBox(width: 10), arrow()]
          ]),
          tap);
  Widget rule() => Divider(height: 1, thickness: 1, color: p.rule);

  Widget choose({bool underline = false}) => link(
      Container(
          padding: underline ? const EdgeInsets.only(bottom: 5) : null,
          decoration: underline
              ? BoxDecoration(
                  border: Border(
                      bottom: BorderSide(color: gold.withValues(alpha: .8))))
              : null,
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            SizedBox.square(
                dimension: 19,
                child: _ToolbarIcon(
                    'M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3c2 0 3-2 4-4m4-6c1-1 2-2 4-2h3m-3-3 3 3-3 3',
                    color: gold)),
            const SizedBox(width: 12),
            Flexible(
                fit: underline ? FlexFit.loose : FlexFit.tight,
                child: Text('Choose for me',
                    style:
                        serif(21, italic: true, color: p('text/translation')))),
            if (!underline) arrow()
          ])),
      draw,
      height: underline ? 44 : 61);

  Widget canon(bool wide, bool compact) {
    final title = Column(children: [
      Text('Tipiṭaka',
          style: serif(compact ? 44 : 56, italic: true, color: p.action)),
      Text('The Three Baskets', style: serif(23, color: p.muted))
    ]);
    final random = choose(underline: true);
    final room = textLink('Reading room', switchPage);
    final columns = [
      for (final (name, subtitle, items) in _baskets)
        Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(name, style: serif(38, italic: true, color: p.action)),
          const SizedBox(height: 10),
          Text(subtitle, style: ui(16)),
          const SizedBox(height: 20),
          for (final (label, ids) in items)
            link(
                SizedBox(
                    width: double.infinity,
                    child: Text(label, style: serif(22))),
                () => browse(label, ids))
        ])
    ];
    final more = [
      for (final (label, key) in const [
        ('Commentaries', 'Aṭṭhakathā'),
        ('Subcommentaries', 'Ṭīkā'),
        ('Other works', 'Añña'),
        ('Chanting', 'Chanting')
      ])
        link(
            Row(children: [
              Expanded(
                  child: Text(label,
                      style: serif(22, color: p.action, italic: true))),
              arrow()
            ]),
            () => browse(label, [key]))
    ];
    return Column(children: [
      if (!compact)
        Row(children: [
          Expanded(
              child: Align(alignment: Alignment.centerLeft, child: random)),
          title,
          Expanded(child: Align(alignment: Alignment.centerRight, child: room))
        ])
      else ...[
        title,
        const SizedBox(height: 16),
        SizedBox(
            width: double.infinity,
            child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 8,
                children: [random, room]))
      ],
      SizedBox(height: compact ? 17 : 34),
      widget.divider,
      SizedBox(height: wide ? 36 : 22),
      if (wide)
        IntrinsicHeight(
            child:
                Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (int i = 0; i < 3; i++) ...[
            if (i > 0) VerticalDivider(width: 60, thickness: 1, color: p.rule),
            Expanded(child: columns[i])
          ]
        ]))
      else
        for (final column in columns) ...[
          Align(alignment: Alignment.centerLeft, child: column),
          const SizedBox(height: 24)
        ],
      if (wide) const SizedBox(height: 36),
      rule(),
      const SizedBox(height: 16),
      if (wide)
        Row(children: [
          for (final item in more)
            Expanded(
                child: Padding(
                    padding: const EdgeInsets.only(right: 36), child: item))
        ])
      else
        ...more
    ]);
  }

  Widget item(String title, VoidCallback tap, {String ref = ''}) =>
      Column(children: [
        rule(),
        link(
            Row(children: [
              if (ref.isNotEmpty)
                SizedBox(width: 90, child: Text(ref, style: ui(14, p.action))),
              Expanded(child: Text(title, style: serif(22))),
              arrow()
            ]),
            tap,
            height: 61)
      ]);

  Widget curated(int i) {
    final (_, ref, _, title) = selectedSuttas[i];
    return item(title, () => openSutta(i), ref: ref);
  }

  Widget reflection(bool wide) {
    final verse = page.verse!;
    final ref = verse.number;
    final passage = Place('Dhp', verse.paragraph);
    final lines = verse.lines;
    final pali = serif(wide ? 32 : 25).copyWith(height: wide ? 47 / 32 : 1.4);
    final english =
        serif(wide ? 26 : 21, italic: true, color: p('text/translation'))
            .copyWith(height: wide ? 47 / 26 : 1.4);

    // Use the same center gutter for the verse and its actions.
    Widget pair(Widget left, Widget right) => Row(children: [
          Expanded(child: Align(alignment: Alignment.centerRight, child: left)),
          SizedBox(width: wide ? 112 : 24),
          Expanded(child: Align(alignment: Alignment.centerLeft, child: right)),
        ]);
    Widget divided(Widget content, double inset) =>
        Stack(alignment: Alignment.center, children: [
          content,
          Positioned(
              top: inset,
              bottom: inset,
              child: SizedBox(width: 1, child: ColoredBox(color: p.rule))),
        ]);
    return Column(children: [
      Text('Dhammapada  ·  $ref',
          style: serif(21, italic: true, color: p.action)),
      SizedBox(height: wide ? 41 : 24),
      if (wide)
        divided(
            Column(children: [
              for (final (original, translation) in lines)
                pair(Text(original, style: pali, textAlign: TextAlign.right),
                    Text(translation, style: english)),
            ]),
            5)
      else ...[
        Text(lines.map((line) => line.$1).join('\n'),
            style: pali, textAlign: TextAlign.center),
        const SizedBox(height: 18),
        Text(lines.map((line) => line.$2).join('\n'),
            style: english, textAlign: TextAlign.center),
      ],
      SizedBox(height: wide ? 62 : 24),
      divided(
          pair(
            link(
                Text('Another passage',
                    style: ui(wide ? 17 : 15)
                        .copyWith(fontWeight: FontWeight.w400),
                    textAlign: TextAlign.right),
                () => showPage(
                    () => page.verse = drawReflection(widget.session.prefs))),
            textLink('Read in context', () => widget.onOpen(passage),
                italic: false),
          ),
          12),
      SizedBox(height: wide ? 51 : 24),
    ]);
  }

  Widget room(bool wide) {
    final recent = <String, Location>{};
    final open = widget.session.tabs.map((tab) => tab.current);
    for (final l in widget.session.history.followedBy(open)) {
      if (!l.searching && widget.corpus.books.containsKey(l.place.book)) {
        // Resume a live tab at its scroll position, even when the history
        // entry still points to the beginning of the same discourse.
        recent.putIfAbsent(
            '${l.place.book}:${l.title}',
            () =>
                open
                    .where((t) =>
                        !t.searching &&
                        t.title == l.title &&
                        t.place.book == l.place.book)
                    .firstOrNull ??
                l);
        if (recent.length == 3) break;
      }
    }
    Widget group(String name, List<Widget> links) =>
        Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(name, style: serif(31, italic: true, color: p.action)),
          const SizedBox(height: 22),
          ...links
        ]);
    final resume =
        group(recent.isEmpty ? 'Suggested readings' : 'Return to reading', [
      if (recent.isEmpty)
        for (final i in [1, 2, 3]) curated(i),
      for (final l in recent.values)
        item(l.title.split('  ').last, () => widget.session.open(l.copy()),
            ref: l.title.contains('  ') ? l.title.split('  ').first : '')
    ]);
    final explore = group('Explore', [
      for (final (title, ids) in const [
        ('The first teachings', [3, 4, 2, 5]),
        ('Meditation', [1, 0, 2])
      ])
        item(
            title,
            () => showPage(() {
                  indexTitle = title;
                  suggestions = ids;
                })),
      rule(),
      choose()
    ]);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      textLink('Tipiṭaka', switchPage, back: true),
      reflection(wide),
      widget.divider,
      const SizedBox(height: 24),
      if (wide)
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: resume),
          const SizedBox(width: 110),
          Expanded(child: explore)
        ])
      else ...[resume, const SizedBox(height: 32), explore]
    ]);
  }

  Widget back() => Align(
      alignment: Alignment.centerLeft,
      child:
          textLink('Back', () => showPage(() {}), back: true, italic: false));
  Widget preview(_TextPreview sample, bool compact) {
    final text = sample.text;
    final path = text.path
        .skip(1)
        .where((b) => b != text && (b.level == 0 || b.place == null))
        .map(widget.names.branch)
        .join('  /  ');
    return Column(children: [
      Row(children: [Expanded(child: back()), drawMenu(sample.basket)]),
      const SizedBox(height: 8),
      widget.divider,
      const SizedBox(height: 25),
      Text(widget.names.title(text),
          textAlign: TextAlign.center,
          style: serif(compact ? 30 : 43, italic: true, color: p.action)),
      const SizedBox(height: 12),
      Text(path, style: ui(16), textAlign: TextAlign.center),
      const SizedBox(height: 32),
      Text(sample.excerpt,
          style: serif(compact ? 21 : 26),
          maxLines: 4,
          overflow: TextOverflow.ellipsis,
          textAlign: TextAlign.center),
      if (sample.translation.isNotEmpty) ...[
        const SizedBox(height: 18),
        Text(sample.translation,
            style: serif(compact ? 19 : 23,
                italic: true, color: p('text/translation')),
            maxLines: 4,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center)
      ],
      const SizedBox(height: 28),
      widget.divider,
      const SizedBox(height: 22),
      Wrap(alignment: WrapAlignment.center, spacing: 48, children: [
        link(
            Text('Another text',
                style: serif(20, italic: true, color: p.muted)),
            draw),
        textLink('Open text', () {
          workspaceAction('choose_open');
          widget.onOpen(text.place!);
        }, italic: false)
      ])
    ]);
  }

  @override
  Widget build(BuildContext context) =>
      LayoutBuilder(builder: (context, bounds) {
        final w = bounds.maxWidth;
        final scaled = MediaQuery.textScalerOf(context);
        final compact = w < scaled.scale(680);
        final wide = w >= scaled.scale(960);
        final pad = compact
            ? 20.0
            : math.max(36.0, (w - (page.room ? 1144 : 1200)) / 2);
        final top = compact
            ? 24.0
            : page.room
                ? 25.0
                : 50.0;
        final list = suggestions;
        return Stack(children: [
          if (indexTitle != null)
            ListView.builder(
                controller: scroll,
                padding: EdgeInsets.symmetric(
                    horizontal: math.max(pad, (w - 790) / 2), vertical: top),
                itemCount: 1 + (list?.length ?? entries.length),
                itemBuilder: (context, i) {
                  if (i == 0) {
                    return Column(children: [
                      back(),
                      Text(indexTitle!,
                          style: serif(compact ? 32 : 46,
                              color: p.action, italic: true),
                          textAlign: TextAlign.center),
                      const SizedBox(height: 40)
                    ]);
                  }
                  if (list != null) return curated(list[i - 1]);
                  final entry = entries[i - 1];
                  return item(widget.names.branch(entry),
                      () => widget.onOpen(entry.place!),
                      ref: entry.ref);
                })
          else
            SingleChildScrollView(
                controller: scroll,
                padding: EdgeInsets.fromLTRB(pad, top, pad, 40),
                child: SizedBox(
                    width: double.infinity,
                    child: page.preview != null
                        ? Center(
                            child: ConstrainedBox(
                                constraints:
                                    const BoxConstraints(maxWidth: 880),
                                child: preview(page.preview!, compact)))
                        : AnimatedSwitcher(
                            duration: const Duration(milliseconds: 260),
                            transitionBuilder: (child, animation) {
                              final reading = child.key == const ValueKey(true);
                              return SlideTransition(
                                  position: Tween<Offset>(
                                          begin: Offset(reading ? 1 : -1, 0),
                                          end: Offset.zero)
                                      .animate(CurvedAnimation(
                                          parent: animation,
                                          curve: Curves.easeInOut)),
                                  child: child);
                            },
                            child: KeyedSubtree(
                                key: ValueKey(page.room),
                                child: page.room
                                    ? room(wide)
                                    : canon(wide, compact))))),
          if (busy) const LinearProgressIndicator(minHeight: 2),
          if (error != null)
            Material(
                color: p.note,
                child: ListTile(
                    title: Text(error!),
                    trailing: IconButton(
                        icon: const Icon(Icons.close),
                        onPressed: () => setState(() => error = null))))
        ]);
      });
}
