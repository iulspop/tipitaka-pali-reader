part of 'workspace.dart';

String _themeName(TprMode? mode) => switch (mode) {
      null => 'Automatic',
      TprMode.paper => 'Paper',
      TprMode.parchment => 'Parchment',
      TprMode.night => 'Night',
      TprMode.highContrast => 'Contrast',
    };

String _layoutName(Layout mode) => switch (mode) {
      Layout.single => 'Single',
      Layout.interleaved => 'Interleaved',
      Layout.split => 'Split',
    };

extension _ReaderMenus on _WorkspaceState {
  // Desktop tools stay beside their trigger. A phone keeps the same controls
  // within thumb reach, above the keyboard when editing a bookmark.
  void readerMenu(String title, WidgetBuilder body,
      {String? anchor, bool editor = false}) {
    final ctx = scaffold.currentContext!;
    final key = menuAnchors[anchor ?? title] ?? menuAnchors['More'];
    final box = key?.currentContext?.findRenderObject() as RenderBox?;
    final bounds =
        box == null ? null : box.localToGlobal(Offset.zero) & box.size;
    final floating = title == 'Appearance';
    final gap = editor ? 24.0 : 16.0;
    Widget surface(BuildContext c) => ListenableBuilder(
        listenable: s,
        builder: (c, _) {
          final paper = Paper(MediaQuery.highContrastOf(c)
              ? TprMode.highContrast
              : s.mode ??
                  (MediaQuery.platformBrightnessOf(c) == Brightness.dark
                      ? TprMode.night
                      : TprMode.paper));
          return Theme(
              data: paper.theme,
              child: DecoratedBox(
                  decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(14),
                      boxShadow: const [
                        BoxShadow(
                            color: Color(0x24352a20),
                            blurRadius: 24,
                            offset: Offset(0, 7)),
                        BoxShadow(
                            color: Color(0x10352a20),
                            blurRadius: 4,
                            offset: Offset(0, 1)),
                      ]),
                  child: Material(
                      key: ValueKey('Reader menu $title'),
                      color: title == 'Settings'
                          ? paper('surface/library')
                          : paper.note,
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                          side: BorderSide(color: paper.rule)),
                      clipBehavior: Clip.antiAlias,
                      child: SingleChildScrollView(
                          padding: EdgeInsets.fromLTRB(gap, 16, gap, gap),
                          child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Row(children: [
                                  Expanded(
                                      child: Text(readerLabel(c, title),
                                          style: paper.style('ui/tab').copyWith(
                                              fontSize: 20, height: 1.3))),
                                  Tool(
                                      'Close', 'Close', () => Navigator.pop(c)),
                                ]),
                                const SizedBox(height: 12),
                                Builder(builder: body),
                              ])))));
        });
    if (phone && !floating) {
      showModalBottomSheet<void>(
          context: ctx,
          isScrollControlled: true,
          useSafeArea: true,
          backgroundColor: Colors.transparent,
          barrierColor: const Color(0x30352a20),
          builder: (c) => SafeArea(
              top: false,
              child: Padding(
                  padding: EdgeInsets.only(
                      bottom: MediaQuery.viewInsetsOf(c).bottom),
                  child: selectable(surface(c)))));
      return;
    }
    showDialog<void>(
        context: ctx,
        barrierColor: Colors.transparent,
        builder: (c) {
          final media = MediaQuery.of(c);
          final compact = media.size.width < 600;
          final right = compact || bounds == null
              ? 12.0
              : (media.size.width - bounds.right)
                  .clamp(12.0, math.max(12.0, media.size.width - 410));
          return Padding(
              padding: EdgeInsets.fromLTRB(
                  12,
                  compact || bounds == null
                      ? 12
                      : math.min(bounds.bottom + 10, media.size.height * .28),
                  right.toDouble(),
                  media.viewInsets.bottom + 12),
              child: Align(
                  alignment:
                      compact ? Alignment.bottomCenter : Alignment.topRight,
                  child:
                      SizedBox(width: editor ? 480 : 390, child: selectable(surface(c)))));
        });
  }

  Widget menuRow(BuildContext c, String label, VoidCallback tap,
      {String? value,
      bool selected = false,
      bool dismiss = false,
      String? font,
      String? icon}) {
    final paper = c.paper;
    return Semantics(
        selected: selected,
        button: true,
        child: Material(
            color: selected ? paper.selected : paper.page,
            borderRadius: BorderRadius.circular(6),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
                onTap: () {
                  if (dismiss) Navigator.pop(c);
                  tap();
                },
                child: Container(
                    constraints: const BoxConstraints(minHeight: 44),
                    padding: const EdgeInsets.fromLTRB(16, 9, 14, 9),
                    child: Row(children: [
                      Expanded(
                          child: Text(readerLabel(c, label),
                              style: paper
                                  .style('ui/body',
                                      selected ? paper.action : paper.ink)
                                  .copyWith(
                                      fontWeight: FontWeight.w500,
                                      fontFamily: font))),
                      if (value != null) ...[
                        const SizedBox(width: 8),
                        ConstrainedBox(
                            constraints: BoxConstraints(
                                maxWidth: math.min(
                                    145.0, MediaQuery.sizeOf(c).width * .35)),
                            child: Text(value,
                                textAlign: TextAlign.end,
                                style: paper.style('ui/body', paper.muted)))
                      ],
                      const SizedBox(width: 10),
                      Glyph(selected ? 'Check' : icon ?? 'Forward',
                          color: paper.action, size: 16)
                    ])))));
  }

  Widget menuAction(BuildContext c, String label, VoidCallback tap,
          {bool secondary = false}) =>
      FilledButton(
          onPressed: tap,
          style: FilledButton.styleFrom(
              minimumSize: const Size(0, 44),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              backgroundColor:
                  secondary ? c.paper.page : c.paper('surface/primary'),
              foregroundColor:
                  secondary ? c.paper.action : c.paper('text/on-primary'),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10)),
              side: secondary ? BorderSide(color: c.paper.muted) : null,
              textStyle: c.paper
                  .style('ui/body')
                  .copyWith(fontWeight: FontWeight.w500)),
          child: Text(readerLabel(c, label), textAlign: TextAlign.center));

  Widget menuStack(List<Widget> children, {double gap = 12}) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      spacing: gap,
      children: children);

  String get scriptName => script == Script.roman
      ? 'Roman'
      : listOfScripts.firstWhere((e) => e.script == script).nameInLocale;

  Future<Uri> appDestination(CloudCorpus source, WorkRecord work, Place at) async {
    final options = study?.route.work.key == work.key
        ? Map<String, String>.of(study!.route.options)
        : <String, String>{};
    final anchor = passageAnchor(at);
    if (study?.route.from?.key != at.key) {
      for (final key in ['to', 'sel', 'mark', 'src']) {
        options.remove(key);
      }
    }
    options['from'] = anchor;
    final path = study?.route.work.key == work.key
        ? study!.route.uri.path : work.path;
    final route = Uri(path: path, queryParameters: options, fragment: anchor);
    final pali = lines.where((l) => l.place.key == at.key).firstOrNull?.pali ?? '';
    final title = loc.title;
    final page = await source.originalPage(at);
    return originalAppLink(route, work.key, page, pali, name: title);
  }

  void more() {
    final work = workRegistry.at(loc.place);
    final source = corpus;
    final destination = kIsWeb && source is CloudCorpus &&
        !loc.searching && loc.page == null && work != null
        ? appDestination(source, work, loc.place) : null;
    readerMenu(
      'More',
      (c) => menuStack([
            if (destination != null)
              FutureBuilder<Uri>(future: destination, builder: (context, state) {
                final uri = state.data;
                if (uri == null) {
                  return SizedBox(height: 44, child: Align(
                      alignment: Alignment.centerLeft,
                      child: Padding(padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: Text(state.hasError ? 'App link unavailable' : 'Preparing app link…',
                            style: c.paper.style('ui/body', c.paper.muted)))));
                }
                return menuRow(c, 'Open in app', () async {
                  try {
                    if (await launchUrl(uri, webOnlyWindowName: '_self')) return;
                  } catch (_) {
                    // Keep reading in the browser if the launch was blocked.
                  }
                  if (mounted) message('Could not open TPR.');
                }, dismiss: true);
              }),
            menuRow(c, 'Bookmarks', () => personal(true), dismiss: true),
            if (!kIsWeb) ...[
              menuRow(c, 'Read aloud', play, dismiss: true),
              menuRow(c, 'Voice and speed', voiceSettings, dismiss: true),
              menuRow(c, 'Bookmark', () => save('Bookmark'), dismiss: true),
            ],
            menuRow(c, 'History', () => personal(false), dismiss: true),
            menuRow(c, 'Settings', settings, dismiss: true),
            if (kIsWeb) ...[
              menuRow(c, ReaderPage.about.title, () => s.openPage(ReaderPage.about), dismiss: true),
              menuRow(c, 'Feedback', openConversation, dismiss: true),
            ],
            if (corpus is! CloudCorpus && ReaderWindows.secondary == null)
              menuRow(c, 'Other TPR tools',
                  () => Navigator.pushNamed(context, '/setting'),
                  dismiss: true)
          ], gap: kIsWeb && MediaQuery.sizeOf(c).height < 740 ? 6 : 12));

  }

  Widget reportingSwitch() {
    String? error;
    return StatefulBuilder(builder: (c, update) {
      final paper = c.paper;
      final country = observe('country', '');
      final flags = {
        observe('enabled', '') == '1',
        if (country.isNotEmpty) country == '1',
        _playbackReportingEnabled,
      };
      return Material(
          color: paper.page,
          borderRadius: BorderRadius.circular(6),
          child: SwitchListTile(
              title: Text('Help improve TPR', style: paper.style('ui/body')),
              subtitle: Text(error ??
                  (flags.length > 1
                      ? 'Some reporting is on. Turn off to stop all reporting.'
                      : 'Share usage, country, reading and listening activity, and errors from this browser.'),
                  style: paper.style('ui/label', error == null ? paper.muted : paper.action)),
              value: flags.contains(true),
              onChanged: (on) async {
                if (!on && !await confirmReportingOff(c)) return;
                if (!c.mounted) return;
                final value = on ? '1' : '0';
                // Apply every preference even if one storage write fails.
                final results = [
                  observe('consent', value),
                  if (country.isNotEmpty) observe('setCountry', value),
                  observe('setPlaybackPreference', value),
                ];
                update(() {
                  error = results.every((r) => r == 'saved')
                      ? null
                      : 'Could not save all changes. Check browser storage.';
                });
              }));
    });
  }

  Future<bool> confirmReportingOff(BuildContext context) async {
    var confirmed = false;
    return await showDialog<bool>(
        context: context,
        builder: (c) => StatefulBuilder(builder: (c, change) {
              void submit() {
                if (confirmed) Navigator.pop(c, true);
              }

              return AlertDialog(
                  title: const Text('Turn off reporting?'),
                  content: SingleChildScrollView(
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                    const Text('These reports help us find slow pages, fix playback problems and see which texts people use. Turning them off stops future reporting from this browser.'),
                    const SizedBox(height: 16),
                    TextField(
                        autofocus: true,
                        autocorrect: false,
                        enableSuggestions: false,
                        decoration: const InputDecoration(
                            labelText: 'Type OFF to confirm',
                            border: OutlineInputBorder()),
                        onChanged: (text) => change(() {
                              confirmed = text.trim().toUpperCase() == 'OFF';
                            }),
                        onSubmitted: (_) => submit()),
                  ])),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(c, false),
                        child: const Text('Cancel')),
                    FilledButton(
                        onPressed: confirmed ? submit : null,
                        child: const Text('Turn off')),
                  ]);
            })) ??
        false;
  }

  void settings() => readerMenu(
      'Settings',
      (c) => menuStack([
            menuRow(c, 'Pāḷi script', () => scripts(settings),
                value: scriptName, dismiss: true),
            menuRow(c, 'Primary translation', () => translationMenu(),
                value: languageName(mainTranslation), dismiss: true),
            if (kIsWeb && readerLanguages(corpus).length > 1)
              menuRow(c, 'Secondary translation', () => translationMenu(secondary: true),
                value: s.secondaryTranslation.isEmpty ? 'Off' : languageName(s.secondaryTranslation), dismiss: true),
            if (!kIsWeb) ...[
              menuRow(
                  c,
                  corpus is CloudCorpus
                      ? 'Offline reading'
                      : 'Translation downloads',
                  downloads,
                  dismiss: true),
              menuRow(c, 'Chanting', () {
                s.chant = !s.chant;
                s.changed();
              }, value: s.chant ? 'On' : 'Off', selected: s.chant),
            ],
            if (kIsWeb && const bool.fromEnvironment('TPR_OBSERVE'))
              reportingSwitch(),
          ], gap: 8));

  void translationMenu({bool secondary = false}) => readerMenu(
      secondary ? 'Secondary translation' : 'Primary translation',
      (c) => menuStack([
            for (final lang in {if (secondary) '' else 'en', ...readerLanguages(corpus)})
              if (!secondary || lang != mainTranslation)
              menuRow(c, lang.isEmpty ? 'Off' : languageName(lang), () {
                if (secondary) {
                  s.secondaryTranslation = lang;
                } else {
                  if (s.secondaryTranslation == lang) s.secondaryTranslation = mainTranslation;
                  s.mainTranslation = lang;
                }
                if (kIsWeb) {
                  studyLocations[loc] = null;
                  s.setReadingLayout(ReadingLayout(Layout.interleaved, second: mainTranslation));
                  if (!blankTab && !loc.searching) {
                    unawaited(reload());
                    syncHistory(cursor: true);
                  }
                }
                refresh();
                unawaited(loadTitles());
                if (treeInput.text.isNotEmpty) filterLibrary(treeInput.text);
                settings();
              }, selected: (secondary ? s.secondaryTranslation : mainTranslation) == lang, dismiss: true),
            if (!kIsWeb && corpus is! CloudCorpus)
              menuRow(c, 'Translation downloads', downloads, dismiss: true),
          ], gap: 8));

  void scripts(VoidCallback back) => readerMenu(
      'Script',
      (c) => menuStack([
            for (final info in listOfScripts)
              if (ScriptFonts.enabled)
                // The picker itself displays each label in its own script.
                FutureBuilder<void>(
                    future: ScriptFonts.ensure(info.script),
                    builder: (context, snapshot) => scriptRow(c, info, back,
                        ready: snapshot.connectionState == ConnectionState.done &&
                            !snapshot.hasError))
              else
                scriptRow(c, info, back),
          ], gap: 8));

  Widget scriptRow(BuildContext c, ScriptInfo info, VoidCallback back,
      {bool ready = true}) {
    return menuRow(c, ready ? info.nameInLocale : info.script.name, () async {
      if (!ready) {
        try {
          await ScriptFonts.ensure(info.script);
        } catch (_) {
          if (c.mounted) message('Could not load this font. Reconnect and retry.');
          return;
        }
        if (!mounted || !c.mounted || ModalRoute.of(c)?.isCurrent != true) {
          return;
        }
      }
      Navigator.pop(c);
      Prefs.currentScriptLanguage = info.localeCode;
      if (treeInput.text.isNotEmpty) filterLibrary(treeInput.text);
      refresh();
      back();
    }, selected: info.script == script,
        font: ScriptFonts.enabled && ready && info.script != Script.roman
            ? FontUtils.getfontName(script: info.script)
            : null);
  }

  void appearance() {
    bool choosingFont = false;
    readerMenu(
        'Appearance',
        (ctx) => StatefulBuilder(builder: (c, change) {
              final paper = c.paper;
              final font = Prefs.instance.containsKey(romanFontNamePref)
                  ? Prefs.romanFontName
                  : 'Gentium Plus';
              Widget step(String name, String value, double current, double min,
                  double max, double delta, ValueChanged<double> set) {
                void adjust(int direction) {
                  set((current + direction * delta).clamp(min, max));
                  s.changed();
                }

                return Material(
                    color: paper.page,
                    borderRadius: BorderRadius.circular(10),
                    child: Padding(
                        padding: const EdgeInsets.fromLTRB(12, 4, 8, 4),
                        child: Row(children: [
                          Expanded(
                              child: Text(name, style: paper.style('ui/body'))),
                          Tool('Minus', 'Decrease $name',
                              current > min + .0001 ? () => adjust(-1) : null),
                          Text(value,
                              style: paper.style('ui/label', paper.action)),
                          Tool('Add', 'Increase $name',
                              current < max - .0001 ? () => adjust(1) : null),
                        ])));
              }

              return menuStack([
                if (script == Script.roman) ...[
                  menuRow(c, 'Typeface',
                      () {
                        if (!choosingFont) ScriptFonts.previewLiterata();
                        change(() => choosingFont = !choosingFont);
                      },
                      value: font, icon: choosingFont ? 'Collapse' : 'Forward'),
                  if (choosingFont)
                    for (final face in {
                      'Gentium Plus',
                      'TPR Serif',
                      'Literata',
                      font
                    })
                      menuRow(c, face, () async {
                        if (ScriptFonts.deferLiterata && face == 'Literata') {
                          try {
                            await ScriptFonts.literata();
                          } catch (_) {
                            if (c.mounted) message('Could not load Literata.');
                            return;
                          }
                          if (!c.mounted) return;
                        }
                        Prefs.romanFontName = face;
                        change(() => choosingFont = false);
                        s.changed();
                      }, selected: face == font, font: face),
                ],
                menuRow(c, 'Script', () => scripts(appearance),
                    value: scriptName, dismiss: true),
                if (phone)
                  menuRow(c, 'Reading layout', layoutMenu,
                      value: _layoutName(loc.layout), dismiss: true),
                step('Text size', '${s.textSize.round()}', s.textSize, 16, 56,
                    1, (v) => s.textSize = v),
                step('Line spacing', s.lineSpacing.toStringAsFixed(2),
                    s.lineSpacing, 1.2, 2.5, .05, (v) => s.lineSpacing = v),
                step('Margins', '${(baseMargin + s.marginOffset).round()}',
                    s.marginOffset, -12, 48, 4, (v) => s.marginOffset = v),
                Divider(height: 1, color: paper.rule),
                LayoutBuilder(builder: (c, b) {
                  final columns =
                      b.maxWidth >= MediaQuery.textScalerOf(c).scale(340)
                          ? 4
                          : 2;
                  return Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final mode in TprMode.values)
                      SizedBox(
                          width: (b.maxWidth - 8 * (columns - 1)) / columns,
                          child: themeSample(c, mode)),
                  ]);
                }),
                menuRow(c, 'Automatic', () {
                  s.mode = s.mode == null ? paper.mode : null;
                  s.changed();
                },
                    selected: s.mode == null,
                    value: s.mode == null ? 'On' : 'Off'),
                menuRow(c, 'Show textual variants', () {
                  s.variants = !s.variants;
                  s.changed();
                  reload();
                }, selected: s.variants, value: s.variants ? 'On' : 'Off'),
                menuAction(c, 'Done', () => Navigator.pop(c)),
              ]);
            }));
  }

  Widget themeSample(BuildContext c, TprMode mode) {
    final sample = Paper(mode);
    final active = s.mode == mode;
    return Semantics(
        selected: active,
        button: true,
        child: Material(
            color: sample.page,
            shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
                side: BorderSide(
                    color: active ? c.paper.action : c.paper.muted,
                    width: active ? 2 : 1)),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
                onTap: () {
                  s.mode = mode;
                  s.changed();
                },
                child: Container(
                    constraints: const BoxConstraints(minHeight: 72),
                    alignment: Alignment.center,
                    padding:
                        const EdgeInsets.symmetric(vertical: 6, horizontal: 2),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Text('Ā', style: sample.style('reader/mobile')),
                      Text(_themeName(mode),
                          style: sample.style('ui/label'),
                          textAlign: TextAlign.center)
                    ])))));
  }
}

extension _LayoutMenu on _WorkspaceState {
  void layoutMenu({bool preferSplit = false}) {
    final available = documentLanguages;
    final langs = {
      if (available.contains(mainTranslation)) mainTranslation,
      ...available
    }.toList();
    final related = corpus.related(loc.place.book);
    var primary = loc.language,
        second = loc.companionLanguage,
        target = loc.related;
    var mode = preferSplit
        ? Layout.split
        : loc.layout == Layout.single
            ? Layout.interleaved
            : loc.layout;
    bool choosing = false;
    var continuous = s.continuousFlow;
    var minimap = s.showMinimap;
    var centered = s.centerText;
    final initial = (primary, second, target, mode, continuous);
    String name(String lang) => lang.isEmpty ? 'Pāḷi' : languageName(lang);
    readerMenu(
        'Reading layout',
        (ctx) => StatefulBuilder(builder: (c, change) {
              final paper = c.paper;
              final paired = target.isNotEmpty || primary != second;
              final splitOnly = target.isNotEmpty && primary.isNotEmpty;
              Widget label(String text) =>
                  Text(text, style: paper.style('ui/label', paper.muted));
              Widget segment(String title, bool active, VoidCallback select) {
                return Expanded(
                    child: Semantics(
                        selected: active,
                        button: true,
                        child: Material(
                            color: active ? paper.selected : paper.page,
                            borderRadius: BorderRadius.circular(24),
                            child: InkWell(
                                borderRadius: BorderRadius.circular(24),
                                onTap: () => change(select),
                                child: Container(
                                    constraints:
                                        const BoxConstraints(minHeight: 44),
                                    alignment: Alignment.center,
                                    padding: const EdgeInsets.all(8),
                                    child: Row(
                                        mainAxisAlignment:
                                            MainAxisAlignment.center,
                                        children: [
                                          Flexible(
                                              child: Text(title,
                                                  textAlign: TextAlign.center,
                                                  style: paper.style(
                                                      'ui/body',
                                                      active
                                                          ? paper.action
                                                          : paper.muted))),
                                          if (active) ...[
                                            const SizedBox(width: 6),
                                            Glyph('Check',
                                                size: 16, color: paper.action)
                                          ]
                                        ]))))));
              }

              return menuStack([
                label('PRIMARY TEXT'),
                menuRow(c, loc.title, () => change(() => choosing = !choosing),
                    value: name(primary),
                    icon: choosing ? 'Collapse' : 'Forward'),
                if (choosing)
                  for (final lang in ['', ...langs])
                    menuRow(
                        c,
                        name(lang),
                        () => change(() {
                              primary = lang;
                              second = lang;
                              choosing = false;
                            }),
                        selected: lang == primary),
                label('COMPANION'),
                menuRow(
                    c,
                    'None',
                    () => change(() {
                          target = '';
                          second = primary;
                        }),
                    selected: !paired),
                for (final lang in primary.isEmpty ? langs : <String>[''])
                  menuRow(
                      c,
                      lang.isEmpty ? 'Pāḷi original' : name(lang),
                      () => change(() {
                            target = '';
                            second = lang;
                          }),
                      selected: target.isEmpty && second == lang),
                for (final id in related)
                  menuRow(
                      c,
                      corpus.records[id]!['category'] as String,
                      () => change(() {
                            target = id;
                            second = primary;
                          }),
                      value: name(primary),
                      selected: target == id),
                if (paired) ...[
                  label('LAYOUT'),
                  Row(children: [
                    for (final type in [
                      if (!splitOnly) Layout.interleaved,
                      Layout.split
                    ])
                      segment(
                          _layoutName(type),
                          (splitOnly ? Layout.split : mode) == type,
                          () => mode = type)
                  ]),
                ],
                label('READING FLOW'),
                Row(children: [
                  segment(
                      'One at a time', !continuous, () => continuous = false),
                  segment('Continuous', continuous, () => continuous = true)
                ]),
                if (kIsWeb)
                  menuRow(c, 'Center text', () => change(() => centered = !centered),
                      selected: centered, value: centered ? 'On' : 'Off'),
                if (wide)
                  menuRow(c, 'Minimap', () => change(() => minimap = !minimap),
                      selected: minimap, value: minimap ? 'On' : 'Off'),
                if (!kIsWeb && langs.isEmpty && corpus is! CloudCorpus)
                  menuRow(c, 'Download a translation', downloads,
                      icon: 'Download', dismiss: true),
                if (corpus is CloudCorpus &&
                    (primary.isNotEmpty || (paired && second.isNotEmpty)))
                  Padding(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 12, vertical: 6),
                      child: Text(
                          'ePitaka.org AI translation (2026), using Myanmar Nissaya data from Wikipali.org. Check the Pāḷi where it matters.',
                          style: paper.style('ui/label', paper.muted))),
                menuAction(c, 'Return to reading', () {
                  if (minimap != s.showMinimap || centered != s.centerText) {
                    if (minimap != s.showMinimap) s.showMinimap = minimap;
                    if (centered != s.centerText) s.centerText = centered;
                    if (!preferSplit &&
                        initial ==
                            (primary, second, target, mode, continuous)) {
                      Navigator.pop(c);
                      refresh();
                      return;
                    }
                  }
                  s.continuousFlow = continuous;
                  studyLocations[loc] = null;
                  s.setReadingLayout(ReadingLayout(
                      paired
                          ? (splitOnly ? Layout.split : mode)
                          : Layout.single,
                      language: primary,
                      second: paired ? second : '',
                      category: target.isEmpty
                          ? ''
                          : corpus.records[target]!['category'] as String,
                      fraction: loc.fraction));
                  Navigator.pop(c);
                  reload();
                })
              ]);
            }));
  }
}
