part of 'workspace.dart';

extension _ReaderTools on _WorkspaceState {
  void downloads() => panel(
      'Translation downloads',
      (c) => corpus is CloudCorpus
          ? OfflinePacks(corpus as CloudCorpus, loc.place.book, mainTranslation)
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

  Future<void> previewWord(String raw, String display, Rect bounds,
      LayerLink link, Offset origin) async {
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
      // Keep the initial screen-edge placement, then follow the paragraph
      // even when it scrolls while a dictionary lookup is pending.
      return IgnorePointer(
          child: CompositedTransformFollower(
              link: link,
              showWhenUnlinked: false,
              offset: -origin,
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
                                padding:
                                    const EdgeInsets.fromLTRB(16, 10, 16, 11),
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(display,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: p
                                              .style(
                                                  'dictionary/headword-compact',
                                                  p.action)
                                              .copyWith(
                                                  fontSize: 17,
                                                  height: 25 / 17)),
                                      const SizedBox(height: 4),
                                      Text(result.meaning,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: p
                                              .style(
                                                  'dictionary/gloss', p.action)
                                              .copyWith(
                                                  fontSize: 17,
                                                  height: 22 / 17)),
                                      if (result.form.isNotEmpty) ...[
                                        const SizedBox(height: 7),
                                        Text(result.form,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: p
                                                .style('ui/body', p.muted)
                                                .copyWith(
                                                    fontSize: 12,
                                                    height: 15 / 12))
                                      ]
                                    ]))))
                  ]))));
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

  void voiceSettings() => _voiceMenu(_VoicePage.voices, anchored: false);

  List<String> get spokenLanguages {
    if (playbackLanguage case final language?) return [language];
    return preferredLanguages;
  }

  List<String> get preferredLanguages {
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

  Future<void> _warmVoices(
      int id, Iterable<({String text, String language})> upcoming) async {
    for (final sample in upcoming.take(2)) {
      if (!mounted || id != speechId) return;
      final lang = sample.language;
      final pali = lang == TtsPlan.pali;
      if (narratorFor(lang) != null) continue;
      final backend = localVoices[installedPack(lang)];
      try {
        if (backend != null &&
            await backend.prepare(
                sample.text, pali ? s.speed : Prefs.ttsSpeed)) {
          continue;
        }
        if (!mounted || id != speechId) return;
        final system = systemSpeech;
        if (system != null) {
          final map = SpeechMap(sample.text, pali: pali);
          if (map.text.trim().isNotEmpty) {
            await system.prepare(map.text, TtsPlan.voiceFor(lang));
          }
        }
      } catch (_) {
        // Retry in the foreground, where the direct speech fallback is available.
      }
    }
  }

  Future<void> stopEngine() async {
    systemSpeech?.stop();
    eleven.stop();
    await Future.wait(localVoices.values.map((voice) => voice.stop()));
    if (kIsWeb) return;
    try {
      await speech.stop();
    } on MissingPluginException {
      return;
    } on PlatformException {
      return;
    }
  }

  void _nowPlaying(Passage row) {
    if (eleven.audio case final NowPlaying media) {
      final current = track!;
      final index = _activeSection(current.outline, row.place);
      final title = names.title(current.document);
      final heading =
          index < 0 ? '' : names.branch(current.outline[index].$1).trim();
      media.announce(title, heading == title ? '' : heading, () {
        if (mounted && player && !playing) play();
      }, () {
        if (mounted && playing) pause();
      }, () {
        if (mounted && player && _position > 0) _seek(_position - 1);
      }, () {
        if (mounted && player && _position + 1 < (track?.rows.length ?? 0)) {
          _seek(_position + 1);
        }
      });
    }
  }

  void pause() {
    if (eleven.audio case final NowPlaying media) media.playbackState('paused');
    speechId++;
    cloudAudio.cancelPackets();
    playing = false;
    stopEngine();
    refresh();
  }

  void stop() {
    pause();
    if (eleven.audio case final NowPlaying media) media.playbackState('none');
    player = false;
    track = null;
    seekPreview = null;
    offset = end = speaking = spokenPart = 0;
    playbackLanguage = null;
    activeVoice = null;
    lastNarrator = null;
    refresh();
  }

  void readFromWord(Passage row, String language, int start) {
    final index = lines.indexWhere((r) => r.place.key == row.place.key);
    if (index < 0) return;
    // An explicit choice can override a muted language for this playback
    // without changing the saved reading preferences.
    final part = preferredLanguages.indexOf(language);
    playbackLanguage = part < 0 ? language : null;
    spokenPart = part < 0 ? 0 : part;
    activeVoice = language;
    speaking = index;
    offset = end = start;
    player = true;
    immersive = false;
    resetFollow();
    play();
  }

  bool get usesGeorge =>
      spokenLanguages.every((lang) => narratorFor(lang) == Narrator.george);

  Future<void> play(
      {bool Function()? stopAfterSentence,
      Future<void> Function()? beforeNarration}) async {
    if (lines.isEmpty) return;
    if (cloudGeorge && eleven.audio is GestureAudio) {
      (eleven.audio as GestureAudio).unlock();
    }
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
    if (!player) resetFollow();
    player = playing = true;
    final id = ++speechId;
    if (cloudGeorge) {
      cloudAudio.beginPlayback();
    } else {
      cloudAudio.cancelPackets();
    }
    bool reporting() =>
        mounted &&
        !offlineSpeech &&
        (Prefs.instance.getBool('reader.playbackStats') ?? false);
    final totals = cloudGeorge && stopAfterSentence == null && reporting()
        ? PlaybackTotals(cloudAudio, reporting)
        : null;
    refresh();
    try {
      await stopEngine();
      if (!mounted || speechId != id) return;
      // Playback boundaries come from the discourse, even when the
      // scrolling pane includes neighbouring texts.
      if (track == null ||
          !track!.index.containsKey(lines[speaking].place.key)) {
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

      GeorgeRecording? recording;
      var deviceForSession = false;
      GeorgeBatch? missingBatch;
      var passageHold = false;
      var warnedGap = false;
      bool heard = false;
      TtsPlan.paliVoiceKey = paliVoice;
      String? previous;
      while (mounted && speechId == id && speaking < lines.length) {
        final row = lines[speaking];
        final languages = spokenLanguages;
        if (spokenPart >= languages.length) spokenPart = 0;
        final lang = languages[spokenPart];
        final pali = lang == TtsPlan.pali;
        final text = row.speechText(pali);
        final map = SpeechMap(text,
            start: offset < text.length ? offset : 0, pali: pali);
        if (map.text.trim().isNotEmpty) {
          final position = cloudGeorge
              ? _position * 2 + (pali ? 0 : 1)
              : _position * languages.length + spokenPart;
          var useDevice = deviceForSession;
          if (cloudGeorge && !useDevice) {
            final plan = track!.audioPlan;
            if (!plan.index.containsKey(position)) {
              offset = end = 0;
              if (++spokenPart >= languages.length) {
                spokenPart = 0;
                speaking++;
              }
              continue;
            }
            final batch = plan.groups[plan.index[position]!];
            // Retry George at the next group, not on every bilingual line.
            if (identical(batch, missingBatch) &&
                (passageHold || cloudAudio.cacheOnly)) {
              recording = null;
              useDevice = true;
            } else if (recording == null ||
                recording.batch != batch ||
                !recording.bounds.containsKey(position)) {
              preparingSpeech = id;
              refresh();
              try {
                missingBatch = null;
                final boundary = track!.nextLoopBoundary(position);
                recording = await cloudAudio.playFrom(
                    plan, position, () => mounted && speechId == id,
                    totals: totals,
                    prefetch: stopAfterSentence == null,
                    withinPlayback: (pos) =>
                        boundary == null ||
                        pos < boundary ||
                        ending != _Ending.section,
                    audible: (pos) =>
                        languages.contains(pos.isEven ? TtsPlan.pali : 'en'),
                    rate: math.max(s.speed, Prefs.ttsSpeed));
              } on ElevenError catch (error) {
                if (!mounted || speechId != id) return;
                if (stopAfterSentence != null) rethrow;
                totals?.fallback();
                useDevice = true;
                recording = null;
                if (error is AudioGap) {
                  missingBatch = batch;
                  passageHold = error is PassageAudioGap;
                  if (!warnedGap) {
                    message(
                        '${error.message} Using device speech for missing passages.');
                    warnedGap = true;
                  }
                } else {
                  deviceForSession = true;
                  message('${error.message} Using device speech.');
                }
              } finally {
                if (preparingSpeech == id) preparingSpeech = null;
              }
              if (!mounted || speechId != id) return;
            }
          } else if (!managedAudio &&
              usesGeorge &&
              (recording == null ||
                  !recording.batch.contains(position) ||
                  !identical(recording.batch, track!.george))) {
            final batch = track!.narration(position, languages, ending);
            if (!batch.contains(position)) {
              offset = end = 0;
              if (++spokenPart >= languages.length) {
                spokenPart = 0;
                speaking++;
              }
              continue;
            }
            preparingSpeech = id;
            refresh();
            try {
              recording = await eleven.generateGeorge(batch);
            } finally {
              if (preparingSpeech == id) preparingSpeech = null;
            }
            if (!mounted || speechId != id || recording == null) return;
          }
          if (beforeNarration != null) {
            await beforeNarration();
            beforeNarration = null;
            if (!mounted || speechId != id) return;
          }
          final start = offset < text.length ? offset : 0;
          activeVoice = lang;
          final first = map.sourceRange(0, map.text.length);
          if (first != null) {
            offset = first.$1;
            end = first.$2;
          }
          refresh();
          if (!browserHidden &&
              follow &&
              !userScrolling &&
              scroll.isAttached &&
              !positions.itemPositions.value.any((i) =>
                  i.index == speaking + 1 &&
                  i.itemLeadingEdge >= 0 &&
                  i.itemTrailingEdge <= (phone ? 1 : .80))) {
            scroll.jumpTo(index: speaking + 1, alignment: .25);
          }
          final selected = installedPack(lang);
          final backend = localVoices[selected];
          final rate = pali ? s.speed : Prefs.ttsSpeed;
          void highlight(int from, int to) {
            if (!mounted || id != speechId) return;
            offset = start + from;
            end = start + to;
            refresh();
          }

          final upcoming = track
                  ?.upcoming(row.place.key, languages, spokenPart, ending)
                  .take(2)
                  .toList() ??
              [];
          final online = <SpeechSample>[
            for (final item in upcoming)
              if (narratorFor(item.language) case final next?)
                (
                  text: item.text,
                  pali: item.language == TtsPlan.pali,
                  voice: next
                )
          ];
          final voice = useDevice ? null : narratorFor(lang);
          if (!managedAudio && voice == null && online.isNotEmpty) {
            unawaited(eleven.prepare(reciting, online));
          }
          bool local = false;
          if (voice == Narrator.george && recording != null) {
            lastNarrator = managedAudio ? 'George' : 'ElevenLabs · George';
            if (cloudGeorge && stopAfterSentence == null) {
              final current = track!;
              final key = 'reader.resume.${current.document.place!.key}';
              unawaited(Prefs.instance.setStringList(key, [
                current.audioPlan.id,
                row.place.key,
                lang
              ]).catchError((_) => false));
            }
            if (stopAfterSentence == null) _nowPlaying(row);
            final playedMs = await eleven.playGeorge(recording, position, start,
                rate, (a, b) => highlight(a - start, b - start),
                continues: position != recording.batch.last,
                next: cloudGeorge && stopAfterSentence == null
                    ? () async {
                        final current = track!;
                        final next = current.nextAudioPosition(
                            position, languages, ending);
                        if (next == null ||
                            (next.isEven ? s.speed : Prefs.ttsSpeed) != 1) {
                          return null;
                        }
                        return cloudAudio.bufferedSentence(
                            current.audioPlan, next,
                            imminent: true,
                            audible: (pos) => languages
                                .contains(pos.isEven ? TtsPlan.pali : 'en'));
                      }
                    : null);
            if (mounted && id == speechId) totals?.completed(playedMs);
            local = true;
          } else if (voice != null) {
            lastNarrator = 'ElevenLabs · ${voice.label}';
            unawaited(_warmVoices(id, upcoming));
            await eleven.speak(voice, text.substring(start),
                upcoming: online,
                continues: upcoming.isNotEmpty &&
                    narratorFor(upcoming.first.language) != null,
                pali: pali,
                chanting: reciting,
                rate: rate,
                highlight: highlight);
            local = true;
          } else if (backend != null && backend.installed) {
            final current =
                backend.speak(text.substring(start), rate, (from, to) {
              if (!mounted || id != speechId) return;
              lastNarrator = selected?.model;
              highlight(from, to);
            });
            unawaited(Future<void>.microtask(() => _warmVoices(id, upcoming)));
            local = await current;
          }
          if (!mounted || id != speechId) return;
          if (!local) {
            lastNarrator = "System voice";
            final system = systemSpeech;
            if (system != null) {
              final current = system.speak(
                  map.text, TtsPlan.voiceFor(lang), rate, (begin, finish) {
                final range = map.sourceRange(begin, finish);
                if (range != null) highlight(range.$1, range.$2);
              });
              if (backend == null) unawaited(_warmVoices(id, upcoming));
              local = await current;
              if (!mounted || id != speechId) return;
              previous = null;
            }
          }
          if (!local) {
            // Direct platform speech has no audio buffer to include in a movie.
            if (ClipAudio.failed != null) {
              ClipAudio.failed!();
              return;
            }
            if (previous != lang) {
              if (previous == null) await speech.awaitSpeakCompletion(true);
              final voice = TtsPlan.voiceFor(lang);
              final available = await speech.setLanguage(voice);
              if (available == 0) throw StateError('Missing voice');
              await speech.setSpeechRate(math.min(1.0, .45 * rate));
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
          // Count only completed narration, before advancing to a translation
          // or another passage. Headings and empty translations never count.
          if (!mounted || id != speechId) return;
          if (stopAfterSentence?.call() == true) return;
          if (!managedAudio &&
              stopAfterSentence != null &&
              recording?.batch.last == position) {
            return;
          }
          if (cloudGeorge &&
              stopAfterSentence == null &&
              !deviceForSession &&
              track!.nextAudioPosition(position, languages, _Ending.stop) ==
                  null) {
            unawaited(Prefs.instance
                .remove('reader.resume.${track!.document.place!.key}')
                .catchError((_) => false));
          }
          heard = true;
        }
        offset = end = 0;
        if (++spokenPart >= languages.length) {
          spokenPart = 0;
          final current = track;
          if (current != null && current.index.containsKey(row.place.key)) {
            final nextIndex = current.index[row.place.key]! + 1;
            if (ending == _Ending.section) {
              final start = current.loopStart(nextIndex);
              if (start != null) {
                if (!heard) break;
                heard = false;
                totals?.replay();
                await _moveTo(current, start, id);
                continue;
              }
              if (nextIndex == current.rows.length) break;
            }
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
              if (ending == _Ending.repeat) totals?.replay();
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
          if (speaking == lines.length) {
            final edge = lines.last.place;
            final rows = await readPane(
                Place(edge.book, edge.para, edge.line + 1), false,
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
              identifyOpening(section);
              speaking = 0;
              refresh();
              if (kIsWeb && browserHidden) continue;
              await WidgetsBinding.instance.endOfFrame;
              if (mounted && id == speechId && follow && scroll.isAttached) {
                scroll.jumpTo(index: 1);
              }
            }
          }
        }
      }
      if (mounted && speechId == id) stop();
    } on SpeechFailure catch (error) {
      if (mounted && speechId == id) {
        pause();
        message(error.message);
      }
    } on ElevenError catch (error) {
      if (mounted && speechId == id) {
        if (stopAfterSentence != null) rethrow;
        pause();
        message(error.message);
      }
    } catch (_) {
      if (mounted && speechId == id) {
        stop();
        message(kIsWeb
            ? 'Playback stopped. Try reopening this text.'
            : 'Speech unavailable. Check device voices.');
      }
    } finally {
      totals?.flush();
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
            locateButton(),
            Flexible(
                child: Tooltip(
                    message: 'Voice and playback',
                    child: TextButton(
                        style: TextButton.styleFrom(
                            minimumSize: const Size(44, 44),
                            padding: EdgeInsets.zero),
                        onPressed: () =>
                            _voiceMenu(_VoicePage.playback, anchored: false),
                        child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(_label(_rate),
                                style: p.style('ui/body', p.gold)))))),
            Tool('Stop', 'Stop', stop, color: p.inverse)
          ]),
          if (preparingGeorge)
            georgeWait(p.inverse)
          else
            LinearProgressIndicator(
                value: lines.isEmpty ? 0 : speaking / lines.length,
                color: p.gold,
                backgroundColor: p.tabs),
          TextButton(
              onPressed: locatePlayback,
              child: Text(loc.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: p.style('ui/address', p.inverse)))
        ]));
  }
}
