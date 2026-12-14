part of 'workspace.dart';

extension _ReaderTools on _WorkspaceState {
  void downloads() => panel(
      'Translation downloads',
      (c) => corpus is CloudCorpus
          ? OfflinePacks(corpus as CloudCorpus, loc.place.book)
          : nativeDownloads());
  void companionMenu() => panel(
      'Companion',
      (c) => Column(children: [
            option(
                c,
                'Return to linked passage',
                () => align(lines.firstWhere(
                    (e) => e.place.key == loc.place.key,
                    orElse: () => lines.first))),
            option(
                c,
                'Open in new tab',
                () => open(loc.companion ?? loc.place,
                    language: loc.companionLanguage,
                    newTab: true,
                    standalone: true),
                icon: 'NewTab'),
            option(c, 'Remove companion', () {
              s.setReadingLayout(ReadingLayout(Layout.single,
                  language: loc.language, fraction: loc.fraction));
              reload();
            })
          ]));
  void warmGlosses(Iterable<String> texts) {
    final pending = <String>{};
    for (final text in texts) {
      for (final m
          in RegExp(r'[\p{L}\p{M}]+', unicode: true).allMatches(text)) {
        final key = m[0]!.toLowerCase();
        if (!glossCache.containsKey(key)) pending.add(key);
        if (pending.length >= 48) break;
      }
      if (pending.length >= 48) break;
    }
    if (pending.isEmpty) return;
    final batch =
        corpus.quickGlosses(pending).catchError((_) => <String, Gloss>{});
    for (final key in pending) {
      if (glossCache.length >= 512) glossCache.remove(glossCache.keys.first);
      glossCache[key] = batch.then((items) => items[key]);
    }
  }

  Future<void> previewWord(String raw, String display, Rect bounds) async {
    hidePreview();
    if (!wide || ModalRoute.of(context)?.isCurrent != true) return;
    final request = hoverRequest;
    final key = raw.toLowerCase();
    warmGlosses([key]);
    var gloss = await glossCache[key];
    if (!mounted || request != hoverRequest) return;
    if (gloss == null) {
      try {
        final entry = (await corpus.lookup(raw)).firstOrNull;
        if (entry == null || !mounted || request != hoverRequest) return;
        gloss = Gloss(entry.gloss, entry.source);
        glossCache[key] = Future.value(gloss);
      } catch (_) {
        return;
      }
    }
    final result = gloss;
    preview = OverlayEntry(builder: (c) {
      final size = MediaQuery.sizeOf(c);
      final above = bounds.top > MediaQuery.textScalerOf(c).scale(126) + 10;
      final left =
          (bounds.center.dx - 132).clamp(8.0, math.max(8.0, size.width - 272));
      return IgnorePointer(
          child: DefaultTextStyle(
              style: p.style('ui/body'),
              child: Stack(children: [
                Positioned(
                    left: bounds.left,
                    top: bounds.bottom - 4,
                    width: bounds.width,
                    height: 2,
                    child: ColoredBox(color: p('mark/current'))),
                Positioned(
                    left: left.toDouble(),
                    width: 264,
                    bottom: above ? size.height - bounds.top + 4 : null,
                    top: above ? null : bounds.bottom + 4,
                    child: DecoratedBox(
                        decoration: BoxDecoration(
                            color: p.page,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: p.rule),
                            boxShadow: const [
                              BoxShadow(
                                  color: Color(0x2442290D),
                                  offset: Offset(0, 4),
                                  blurRadius: 14)
                            ]),
                        child: Padding(
                            padding: const EdgeInsets.fromLTRB(16, 10, 16, 11),
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Text(display,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: p
                                          .style('dictionary/headword-compact',
                                              p.action)
                                          .copyWith(
                                              fontSize: 17, height: 25 / 17)),
                                  const SizedBox(height: 4),
                                  Text(result.meaning,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: p
                                          .style('dictionary/gloss', p.action)
                                          .copyWith(
                                              fontSize: 17, height: 22 / 17)),
                                  if (result.form.isNotEmpty) ...[
                                    const SizedBox(height: 7),
                                    Text(result.form,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: p
                                            .style('ui/body', p.muted)
                                            .copyWith(
                                                fontSize: 12, height: 15 / 12))
                                  ]
                                ]))))
              ])));
    });
    Overlay.of(context).insert(preview!);
  }

  Future<void> define(String raw) async {
    hidePreview();
    word = raw;
    marginGloss = null;
    if (wide) warmGlosses([raw]);
    looking = true;
    lookup = [];
    refresh();
    List<Entry> entries;
    try {
      entries = await corpus.lookup(raw);
      if (wide && mounted && word == raw) {
        final brief = await glossCache[raw.toLowerCase()];
        if (mounted && word == raw) marginGloss = brief;
      }
    } catch (_) {
      entries = [];
      if (mounted) message('Dictionary unavailable.');
    }
    if (!mounted || word != raw) return;
    looking = false;
    lookup = entries;
    refresh();
  }

  Widget definition(BuildContext context, bool side) {
    final entry = lookup!.firstOrNull;
    final title = word ?? '';
    final reference =
        section?.path.where((n) => n.ref.isNotEmpty).lastOrNull?.ref ??
            loc.place.book;
    final entries = lookup!;
    if (side && entryOpen && entry != null) {
      final passage =
          lines.where((line) => line.place.key == occurrence).firstOrNull;
      return Footnotes(
          key: ObjectKey(entries),
          corpus: corpus,
          word: title,
          entries: entries,
          reference: reference,
          returnToMargin: back,
          brief: marginGloss,
          passage: passage?.pali);
    }
    void full() {
      hidePreview();
      if (side) {
        entryOpen = true;
        refresh();
        return;
      }
      Navigator.of(scaffold.currentContext!).push(MaterialPageRoute(
          builder: (_) => Theme(
              data: p.theme,
              child: Footnotes(
                  corpus: corpus,
                  word: title,
                  entries: entries,
                  reference: reference))));
    }

    final gloss = looking ? 'Looking up…' : entry?.gloss ?? 'No entry found';
    if (!side) {
      return Material(
          color: p.note,
          child: ListTile(
              title: Text(title, style: p.style('ui/tab', p.action)),
              subtitle:
                  Text(gloss, maxLines: 2, overflow: TextOverflow.ellipsis),
              trailing: Tool('Close', 'Close definition', clearWord),
              onTap: entry == null ? null : full));
    }
    return _DictionaryMargin(
        word: title,
        entries: lookup!,
        brief: marginGloss,
        looking: looking,
        close: clearWord,
        inspect: full);
  }

  void selection(Passage line, String text, int start,
          {String language = ''}) =>
      panel(
          'Selected passage',
          (c) => Column(children: [
                Text(text, style: p.style('pair/pali')),
                for (final kind in ['Highlight', 'Note', 'Bookmark'])
                  option(
                      c,
                      kind,
                      () => save(kind,
                          line: line,
                          text: text,
                          start: start,
                          language: language),
                      icon: kind),
                option(
                    c,
                    'Copy citation',
                    () => Clipboard.setData(ClipboardData(
                        text: Mark(line.place, loc.title, text,
                                language: language)
                            .citation())),
                    icon: 'Copy'),
                option(
                    c,
                    'Share passage',
                    () => share(
                        Mark(line.place, loc.title, text, language: language)),
                    icon: 'Share')
              ]));
  void share(Mark m) {
    var include = false;
    panel(
        'Share passage',
        (c) => StatefulBuilder(builder: (c, change) {
              final citation = m.citation(includeNote: include);
              return Column(children: [
                Text(citation),
                if (m.note.isNotEmpty)
                  CheckboxListTile(
                      value: include,
                      title: const Text('Include my private note'),
                      onChanged: (v) => change(() => include = v!)),
                option(c, 'Copy citation',
                    () => Clipboard.setData(ClipboardData(text: citation)),
                    icon: 'Copy'),
                option(c, 'Share', () {
                  final box = context.findRenderObject() as RenderBox;
                  SharePlus.instance.share(ShareParams(
                      text: citation,
                      sharePositionOrigin:
                          box.localToGlobal(Offset.zero) & box.size));
                }, icon: 'Share')
              ]);
            }));
  }

  void save(String kind,
      {Passage? line, String? text, int start = 0, String? language}) {
    final target =
        line ?? lines.where((l) => l.place.key == loc.place.key).firstOrNull;
    if (target == null) return;
    final edition =
        language ?? (target.translation.isNotEmpty ? loc.language : '');
    final excerpt =
        text ?? (edition.isEmpty ? target.pali : target.translation);
    var title = loc.title, note = '', collection = '';
    readerMenu(kind, (c) {
      final paper = c.paper;
      InputDecoration field(String hint) => InputDecoration(
          labelText: hint,
          fillColor: paper.page,
          labelStyle: paper.style('ui/body', paper.muted),
          enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(10),
              borderSide: BorderSide(color: paper.rule)),
          focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(10),
              borderSide: BorderSide(color: paper.action, width: 1.5)));
      return menuStack([
        Text('${loc.title}   ·   § ${target.place.para}',
            style: paper.style('ui/label', paper.muted)),
        Text(excerpt,
            maxLines: 3,
            overflow: TextOverflow.ellipsis,
            style: paper.style('pair/pali')),
        TextFormField(
            initialValue: title,
            onChanged: (v) => title = v,
            style: paper.style('ui/body'),
            decoration: field('Name')),
        if (kind == 'Note')
          TextField(
              maxLines: 3,
              onChanged: (v) => note = v,
              style: paper.style('ui/body'),
              decoration: field('Private note')),
        TextField(
            onChanged: (v) => collection = v,
            style: paper.style('ui/body'),
            decoration: field('Collection (optional)')),
        Row(children: [
          Expanded(
              child: menuAction(c, 'Cancel', () => Navigator.pop(c),
                  secondary: true)),
          const SizedBox(width: 8),
          Expanded(
              child: menuAction(c, 'Save', () {
            s.saved.insert(
                0,
                Mark(target.place, title, excerpt,
                    language: edition,
                    kind: kind,
                    note: note,
                    collection: collection,
                    start: start));
            s.markChanged();
            Navigator.pop(c);
            message('Saved');
          }))
        ])
      ]);
    }, editor: true, anchor: 'Bookmark');
  }

  void personal(bool saved) {
    var q = '';
    panel(
        saved ? 'Saved' : 'History',
        (c) => StatefulBuilder(
            builder: (c, change) => Column(children: [
                  TextField(
                      onChanged: (v) => change(() => q = fold(v)),
                      decoration: const InputDecoration(hintText: 'Search')),
                  if (saved)
                    for (final m in s.saved.where((m) => fold(
                            '${m.collection} ${m.note} ${m.title} ${m.excerpt}')
                        .contains(q)))
                      ListTile(
                          title: Text(m.title),
                          subtitle: Text(
                              '${m.kind}  ${m.collection}\n${m.excerpt}\n${m.note}'),
                          onTap: () {
                            Navigator.pop(c);
                            open(m.place, language: m.language);
                          },
                          trailing: Tool('Share', 'Share', () => share(m)),
                          onLongPress: () {
                            s.saved.remove(m);
                            s.markChanged();
                            change(() {});
                            ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                                content: const Text('Removed'),
                                action: SnackBarAction(
                                    label: 'Undo',
                                    onPressed: () {
                                      s.saved.insert(0, m);
                                      s.markChanged();
                                      if (c.mounted) change(() {});
                                    })));
                          }),
                  if (!saved) ...[
                    for (final h
                        in s.history.where((h) => fold(h.title).contains(q)))
                      option(c, h.title, () => s.open(h.copy()),
                          detail: h.place.key),
                    option(
                        c,
                        'Clear history',
                        () => panel(
                            'Clear history? bookmarks will stay',
                            (ctx) => option(ctx, 'Clear history', () {
                                  s.history.clear();
                                  s.changed();
                                })))
                  ]
                ])));
  }

  void voiceSettings() {
    if (playing) pause();
    panel(
        'Voice and speed',
        (c) => StatefulBuilder(builder: (ctx, change) {
              final translation = loc.language.isNotEmpty
                  ? loc.language
                  : loc.related.isEmpty
                      ? loc.companionLanguage
                      : '';
              return Column(children: [
                if (localVoice != null) voiceDownload(),
                Text(localVoice == null ? 'Pāḷi voice' : 'System fallback',
                    style: p.style('ui/label', p.action)),
                Wrap(children: [
                  for (final entry in TtsPlan.paliVoices.entries)
                    ChoiceChip(
                        label: Text(entry.value.name),
                        selected: paliVoice == entry.key,
                        onSelected: (_) => change(() {
                              Prefs.ttsPaliVoice = entry.key;
                            }))
                ]),
                Text('Pāḷi · ${s.speed.toStringAsFixed(1)}×'),
                Slider(
                    value: s.speed,
                    min: .5,
                    max: 2,
                    divisions: 15,
                    onChanged: (v) => change(() {
                          s.speed = v;
                          Prefs.ttsPaliSpeed = v;
                          s.changed();
                        })),
                if (translation.isNotEmpty) ...[
                  Text(
                      '${languageName(translation)} · ${Prefs.ttsSpeed.toStringAsFixed(1)}×'),
                  Slider(
                      value: Prefs.ttsSpeed.clamp(.5, 2),
                      min: .5,
                      max: 2,
                      divisions: 15,
                      onChanged: (v) => change(() {
                            Prefs.ttsSpeed = v;
                          })),
                  for (final lang in [TtsPlan.pali, translation])
                    CheckboxListTile(
                        title: Text(
                            lang == TtsPlan.pali ? 'Pāḷi' : languageName(lang)),
                        value: spokenLanguages.contains(lang),
                        onChanged: (value) {
                          final enabled = spokenLanguages.toSet();
                          if (value == true) {
                            enabled.add(lang);
                          } else {
                            enabled.remove(lang);
                          }
                          if (enabled.isNotEmpty) {
                            change(() {
                              Prefs.ttsLanguages = enabled.toList();
                              spokenPart = offset = end = 0;
                            });
                          }
                        })
                ],
                FilledButton(
                    onPressed: () => Navigator.pop(c),
                    child: const Text('Done'))
              ]);
            }));
  }

  List<String> get spokenLanguages {
    final translation = loc.language.isNotEmpty
        ? loc.language
        : loc.related.isEmpty
            ? loc.companionLanguage
            : '';
    final selected = [TtsPlan.pali, if (translation.isNotEmpty) translation]
        .where(Prefs.ttsLanguages.contains)
        .toList();
    return selected.isNotEmpty
        ? selected
        : [loc.language.isNotEmpty ? loc.language : TtsPlan.pali];
  }

  Future<void> stopEngine() async {
    await localVoice?.stop();
    try {
      await speech.stop();
    } on MissingPluginException {
      return;
    } on PlatformException {
      return;
    }
  }

  void pause() {
    speechId++;
    playing = false;
    stopEngine();
    refresh();
  }

  void stop() {
    pause();
    player = false;
    track = null;
    seekPreview = null;
    offset = end = speaking = spokenPart = 0;
    activeVoice = null;
    refresh();
  }

  Future<void> play() async {
    if (lines.isEmpty) return;
    if (!player) {
      speaking = lines
          .indexWhere((l) => l.place.key == loc.place.key)
          .clamp(0, lines.length - 1);
    }
    if (!player && word != null && occurrence != null) {
      final i = lines.indexWhere((r) => r.place.key == occurrence);
      if (i >= 0) {
        speaking = i;
        offset = occurrenceStart;
      }
    }
    clearWord();
    player = playing = follow = true;
    final id = ++speechId;
    refresh();
    try {
      await stopEngine();
      if (!mounted || speechId != id) return;
      if (!phone &&
          (track == null ||
              !track!.index.containsKey(lines[speaking].place.key))) {
        final nextTrack = await _loadTrack(lines[speaking].place, id);
        if (!mounted || speechId != id) return;
        if (!nextTrack.index.containsKey(lines[speaking].place.key)) {
          stop();
          message('Could not locate this sentence in the current text.');
          return;
        }
        track = nextTrack;
        refresh();
      }

      bool heard = false;
      TtsPlan.paliVoiceKey = paliVoice;
      String? previous;
      while (mounted && speechId == id && speaking < lines.length) {
        final row = lines[speaking];
        final languages = spokenLanguages;
        if (spokenPart >= languages.length) spokenPart = 0;
        final lang = languages[spokenPart];
        final pali = lang == TtsPlan.pali;
        final text = pali ? row.pali : row.translation;
        final map = SpeechMap(text,
            start: offset < text.length ? offset : 0, pali: pali);
        if (map.text.trim().isNotEmpty) {
          final start = offset < text.length ? offset : 0;
          activeVoice = lang;
          final first = map.sourceRange(0, map.text.length);
          if (first != null) {
            offset = first.$1;
            end = first.$2;
          }
          refresh();
          if (follow &&
              scroll.isAttached &&
              !positions.itemPositions.value.any((i) =>
                  i.index == speaking + 1 &&
                  i.itemLeadingEdge >= 0 &&
                  i.itemTrailingEdge <= (phone ? 1 : .80))) {
            scroll.jumpTo(index: speaking + 1, alignment: .25);
          }
          final local = pali &&
              localVoice?.installed == true &&
              await localVoice!.speak(text.substring(start), s.speed,
                  (from, to) {
                if (!mounted || id != speechId) return;
                offset = start + from;
                end = start + to;
                refresh();
              });
          if (!mounted || id != speechId) return;
          if (!local) {
            if (previous != lang) {
              if (previous == null) await speech.awaitSpeakCompletion(true);
              final voice = TtsPlan.voiceFor(lang);
              final available = await speech.setLanguage(voice);
              if (available == 0) throw StateError('Missing voice');
              await speech
                  .setSpeechRate(.45 * (pali ? s.speed : Prefs.ttsSpeed));
              previous = lang;
            }
            if (!mounted || speechId != id) return;
            speech.setProgressHandler((_, begin, finish, __) {
              if (!mounted || speechId != id) return;
              final range = map.sourceRange(begin, finish);
              if (range != null) {
                offset = range.$1;
                end = range.$2;
                refresh();
              }
            });
            final result = await speech.speak(map.text);
            if (!mounted || id != speechId) return;
            if (result != 1) throw StateError('Speech unavailable');
          }
          heard = true;
        }
        offset = end = 0;
        if (++spokenPart >= languages.length) {
          spokenPart = 0;
          final current = track;
          if (current != null && current.index.containsKey(row.place.key)) {
            final nextIndex = current.index[row.place.key]! + 1;
            if (nextIndex == current.rows.length) {
              if (!heard || ending == _Ending.stop) break;
              var target = current;
              if (ending == _Ending.next) {
                final next = current.next?.place;
                if (next == null) break;
                target = await _loadTrack(next, id);
                if (!mounted || id != speechId) return;
                if (target.rows.isEmpty) break;
              }
              heard = false;
              await _moveTo(target, 0, id);
              continue;
            }
            if (lines.elementAtOrNull(speaking + 1)?.place.key !=
                current.rows[nextIndex].place.key) {
              await _moveTo(current, nextIndex, id);
              continue;
            }
          }
          speaking++;
          if (speaking == lines.length && follow) {
            final edge = lines.last.place;
            final rows = await corpus.read(
                Place(edge.book, edge.para, edge.line + 1),
                language: loc.language.isNotEmpty
                    ? loc.language
                    : loc.companionLanguage,
                variants: s.variants);
            if (!mounted || id != speechId) return;
            if (rows.isNotEmpty) {
              if (loc.layout != Layout.single) {
                paired.clear();
                await loadPair(rows, revision);
              }
              if (!mounted || id != speechId) return;
              lines = rows;
              speaking = 0;
              refresh();
              await WidgetsBinding.instance.endOfFrame;
              if (mounted && id == speechId && scroll.isAttached) {
                scroll.jumpTo(index: 1);
              }
            }
          }
        }
      }
      if (mounted && speechId == id) stop();
    } catch (_) {
      if (mounted && speechId == id) {
        stop();
        message('Speech unavailable. Check device voices.');
      }
    }
  }

  Widget miniPlayer() {
    void skip(int step) {
      speaking = (speaking + step).clamp(0, lines.length - 1);
      offset = end = spokenPart = 0;
      play();
    }

    return Container(
        margin: const EdgeInsets.all(12),
        decoration: BoxDecoration(
            color: p.bar, borderRadius: BorderRadius.circular(22)),
        child: Column(children: [
          Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
            Tool('Previous', 'Previous sentence', () => skip(-1),
                color: p.inverse),
            Tool(playing ? 'Pause' : 'Play', playing ? 'Pause' : 'Play',
                playing ? pause : play,
                color: p.inverse),
            Tool('Next', 'Next sentence', () => skip(1), color: p.inverse),
            TextButton(
                onPressed: voiceSettings,
                child: Text('${s.speed}×', style: p.style('ui/body', p.gold))),
            Tool('Stop', 'Stop', stop, color: p.inverse)
          ]),
          LinearProgressIndicator(
              value: lines.isEmpty ? 0 : speaking / lines.length,
              color: p.gold,
              backgroundColor: p.tabs),
          TextButton(
              onPressed: () {
                follow = true;
                if (scroll.isAttached) scroll.jumpTo(index: speaking + 1);
              },
              child: Text(loc.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: p.style('ui/address', p.inverse)))
        ]));
  }
}
