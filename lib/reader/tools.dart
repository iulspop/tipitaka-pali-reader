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
    lookupFailed = false;
    final pending = <Entry>[];
    lookup = pending;
    refresh();
    var failed = false;
    List<Entry> entries;
    final source = corpus;
    final lookupScript = script == Script.roman ? 'roman' : 'other';
    // Warm means every requested dictionary shard was already decoded in memory.
    var readiness = source is CloudCorpus ? 'warm' : 'unknown';
    final elapsed = Stopwatch()..start();
    try {
      entries = source is CloudCorpus
          ? await source.lookup(raw, onCold: () => readiness = 'cold')
          : await source.lookup(raw);
      elapsed.stop();
      if (wide && mounted && identical(lookup, pending)) {
        final brief = await glossCache[raw.toLowerCase()];
        if (mounted && identical(lookup, pending)) marginGloss = brief;
      }
      observe('point', 'dictionary.lookup', {
        'outcome': 'success',
        'result_bucket': resultBucket(entries.length),
        'duration_ms': elapsed.elapsedMilliseconds,
        'script': lookupScript,
        'local_readiness': readiness,
        'lookup_strategy': entries.isEmpty ? 'none'
            : entries.first.word == raw.toLowerCase() ? 'exact' : 'inflected',
      });
    } catch (_) {
      entries = [];
      observe('point', 'dictionary.lookup', {
        'outcome': 'failure',
        'duration_ms': elapsed.elapsedMilliseconds,
        'script': lookupScript,
        'local_readiness': readiness,
      });
      failed = true;
    }
    if (!mounted || !identical(lookup, pending)) return;
    lookupFailed = failed;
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
              child: selectable(Footnotes(
                  corpus: corpus,
                  word: title,
                  entries: entries,
                  reference: reference)))));
    }

    final gloss = lookupFailed
        ? 'Dictionary unavailable. Tap to retry.'
        : looking ? 'Looking up…' : entry?.gloss ?? 'No entry found';
    if (!side) {
      return Material(
          color: p.note,
          child: ListTile(
              title: Text(title, style: p.style('ui/tab', p.action)),
              subtitle:
                  Text(gloss, maxLines: 2, overflow: TextOverflow.ellipsis),
              trailing: Tool('Close', 'Close definition', clearWord),
              onTap: lookupFailed ? () => define(title) : entry == null ? null : full));
    }
    return _DictionaryMargin(
        word: title,
        entries: lookup!,
        brief: marginGloss,
        looking: looking,
        retry: lookupFailed ? () => define(title) : null,
        close: clearWord,
        inspect: full);
  }

  Future<void> copyPassage(String text, Map<String, Object> fields, {String? confirmation}) async {
    final op = ReaderOperation('selection.action', {...fields, 'action': 'copy'});
    try {
      await Clipboard.setData(ClipboardData(text: publishedQuote(text)));
      if (mounted && confirmation != null) quoteNotice(confirmation);
      op.end('success');
    } catch (error) {
      final denied = error is PlatformException &&
          const {'permission_denied', 'NotAllowedError'}.contains(error.code);
      op.end('failure', {'error_code': denied ? 'denied' : 'other'});
      if (mounted) message('Could not copy this passage.');
    }
  }

  void selection(Passage line, String text, int start,
          {String language = '', Map<String, List<int>> spans = const {},
          Map<String, Object>? fields}) {
    final details = fields ?? _selectionFields(text, [language], selectionInput);
    final quote = Mark(line.place,loc.title,text,language:language,start:start,spans:spans);
    share(quote, fields: details);
  }

  Future<void> previewClip(Uri link, Mark mark, String entry) async {
    if (playing) pause();
    try {
      // A quote URL can fall back to a single starting anchor when exact
      // character offsets cannot be represented. Clips operate on whole rows.
      final selection = entry == 'selection' ||
              (entry == 'library' && mark.kind != 'Bookmark')
          ? clipAnchors(mark.place, mark.language, mark.spans.keys)
          : null;
      await openClipEditor(link.toString(), mark.quoteText, entry,
          mark.citation(), selection);
    } catch (_) {
      if (mounted) quoteNotice('Clip unavailable. You can still share a quote.');
    }
  }

  Uri? quoteLink(Mark m) {
    final ref = kIsWeb && corpus is CloudCorpus
        ? (corpus as CloudCorpus).shareReference(m.place)
        : null;
    final link = passageLink(m);
    if (link != null) return markedShareLink(link);
    return (ref == null ? null : Uri.https(
        readerShareHost, '/', {'read': ref, 'via': 'share'}));
  }

  Map<String, Object> markFields(Mark m) => _selectionFields(m.excerpt,
      m.spans.isEmpty ? [m.language] : m.spans.keys.map((key) => key.split('/').last), null);

  void share(Mark m, {Map<String, Object>? fields,
      Map<String, Mark> languages = const {}}) {
    final details = fields ?? markFields(m);
    panel('Share passage', (c) => PassageActions(
      mark: m,
      link: quoteLink(m),
      languages: {for (final e in languages.entries)
        e.key: (e.value, quoteLink(e.value))},
      onCopy: (text) {
        Navigator.pop(c);
        copyPassage(text, details, confirmation: 'Copied');
      },
      onShare: (text) {
        Navigator.pop(c);
        sendQuote(text, details);
      },
    ));
  }

  Future<void> sendQuote(String text, Map<String, Object> fields) async {
    final op = ReaderOperation('selection.action', {...fields, 'action': 'share'});
    try {
      final box = context.findRenderObject() as RenderBox;
      final result = await SharePlus.instance.share(ShareParams(
          text: publishedQuote(text), mailToFallbackEnabled: false,
          sharePositionOrigin: box.localToGlobal(Offset.zero) & box.size));
      if (mounted && kIsWeb && result.status == ShareResultStatus.unavailable) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: const Text('Sharing unavailable'),
          action: SnackBarAction(label: 'Copy', onPressed: () =>
              copyPassage(text, fields, confirmation: 'Copied')),
        ));
      }
      op.end(switch (result.status) {
        ShareResultStatus.dismissed => 'cancel',
        ShareResultStatus.success => 'success',
        ShareResultStatus.unavailable => 'unknown',
      });
    } catch (_) {
      op.end('failure');
      if (!mounted) return;
      if (kIsWeb) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: const Text('Sharing unavailable'),
          action: SnackBarAction(label: 'Copy', onPressed: () =>
              copyPassage(text, fields, confirmation: 'Copied')),
        ));
      } else {
        message('Could not share this passage.');
      }
    }
  }

  void keepHighlight(Mark quote, Map<String, Object> fields) {
    final existing = s.saved.where((m) => m.matchesHighlight(quote)).firstOrNull;
    final mark = existing ?? quote.withNote('');
    if (existing == null) {
      s.saved.insert(0, mark);
      s.moveEntry(mark, '');
      observe('point', 'selection.action',
          {...fields, 'action': 'save', 'outcome': 'success'});
    }
    if (!mounted) return;
    quoteNotice(existing == null ? 'Highlight saved' : 'Already highlighted',
        action: SnackBarAction(label: mark.note.isEmpty ? 'Add note' : 'Edit note',
            textColor: p.action, onPressed: () => editHighlight(mark)));
  }

  void quoteNotice(String text, {SnackBarAction? action}) {
    final messenger = ScaffoldMessenger.of(context)..removeCurrentSnackBar();
    messenger.showSnackBar(SnackBar(
        behavior: SnackBarBehavior.floating,
        width: math.min(width - 24, action == null ? 260 : 350),
        backgroundColor: p.note,
        // Flutter otherwise keeps notices with Undo or Add note open indefinitely.
        persist: false,
        duration: Duration(seconds: action == null ? 2 : 5),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16),
            side: BorderSide(color: p.rule)),
        content: Text(text, style: p.style('ui/body', p.ink),
            textAlign: action == null ? TextAlign.center : TextAlign.left),
        action: action));
  }

  void editHighlight(Mark mark) {
    var draft = mark.note;
    panel('Private note', (c) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        TextFormField(initialValue: draft, autofocus: true,
          minLines: 2, maxLines: 6, onChanged: (v) => draft = v,
          style: p.style('ui/body'),
          decoration: InputDecoration(
            hintText: 'Add a note…', filled: true, fillColor: p.note,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)))),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: Text('Only visible to you', style: p.style('ui/label', p.muted))),
          FilledButton(onPressed: () {
            final i = s.saved.indexOf(mark);
            if (i >= 0) {
              s.saved[i] = mark.withNote(draft);
              s.markChanged();
            }
            Navigator.pop(c);
          }, child: const Text('Done')),
        ]),
      ]));
  }

  void openHighlight(Mark mark) {
    hidePreview();
    final link = quoteLink(mark);
    panel(mark.note.isEmpty ? 'Highlight' : 'Private note', (c) => Column(
      mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (mark.note.isNotEmpty) Text(mark.note, style: p.style('dictionary/note')),
        Wrap(alignment: WrapAlignment.spaceBetween, children: [
          TextButton(onPressed: () {
            Navigator.pop(c);
            editHighlight(mark);
          }, child: Text(mark.note.isEmpty ? 'Add note' : 'Edit note')),
          TextButton(onPressed: () {
            Navigator.pop(c);
            if (!s.saved.remove(mark)) return;
            s.markChanged();
            quoteNotice('Highlight removed',
                action: SnackBarAction(label: 'Undo', textColor: p.action,
                    onPressed: () {
                      s.saved.insert(0, mark);
                      s.markChanged();
                    }));
          }, child: const Text('Remove highlight')),
          if (hasClipEditor && link != null)
            TextButton.icon(onPressed: () {
              Navigator.pop(c);
              previewClip(link, mark, 'library');
            }, icon: const Icon(Icons.movie_outlined, size: 18), label: const Text('Clip')),
          FilledButton.icon(onPressed: () {
            Navigator.pop(c);
            sendQuote(mark.linkedQuote(link), markFields(mark));
          }, icon: Glyph('Share', size: 18, color: p.page), label: const Text('Share')),
        ]),
      ]));
  }

  void save(String kind,
      {String parent = '', Mark? replacing, Passage? line, String? text, int start = 0, String? language, Map<String, List<int>> spans = const {}, Map<String, Object>? selectionFields}) {
    final target =
        line ?? lines.where((l) => l.place.key == loc.place.key).firstOrNull;
    if (target == null) return;
    final edition =
        language ?? (target.translation.isNotEmpty ? loc.language : '');
    final excerpt =
        text ?? (edition.isEmpty ? target.pali : target.translation);
    final root = section?.libraryEntry.place ?? target.place;
    var document = replacing?.document ?? (kind == 'Bookmark' && line == null);
    var title = replacing?.title ?? loc.title, note = '';
    readerMenu(kind, (c) => StatefulBuilder(builder: (c, change) {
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
        if (replacing != null)
          Text('Choose a new destination in the current text.',style:paper.style('ui/body')),
        if (kind == 'Bookmark')
          SegmentedButton<bool>(
            segments: const [
              ButtonSegment(value: true, label: Text('Document')),
              ButtonSegment(value: false, label: Text('Passage')),
            ],
            selected: {document},
            onSelectionChanged: (v) => change(() => document = v.first)),
        Text(document ? 'Start of ${loc.title}' : '${loc.title}   ·   § ${target.place.para}',
            style: paper.style('ui/label', paper.muted)),
        if (!document) Text(excerpt,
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
        menuRow(c, 'Folder', () async {
          final id = await pickFolder(c, parent);
          if (id != null && c.mounted) change(() => parent = id);
        }, value: s.folderById(parent)?.title ?? 'Bookmarks bar'),
        Row(children: [
          Expanded(
              child: menuAction(c, 'Cancel', () => Navigator.pop(c),
                  secondary: true)),
          const SizedBox(width: 8),
          Expanded(
              child: menuAction(c, 'Save', () {
            final mark = Mark(document ? root : target.place,
                title.trim().isEmpty ? loc.title : title.trim(),
                document ? '' : excerpt,
                document: document, language: edition,
                spans: document ? const {} : spans, kind: kind, note: note, start: document ? 0 : start);
            if (replacing == null) {
              s.saved.insert(0, mark);
              s.moveEntry(mark, parent);
              if (kind == 'Bookmark') workspaceAction('bookmark_create');
            } else {
              final index = s.saved.indexOf(replacing);
              if (index < 0) return;
              s.saved[index] = mark..parent = replacing.parent..order = replacing.order;
              if (parent == replacing.parent) {
                s.markChanged();
              } else {
                s.moveEntry(mark, parent);
              }
            }
            if (selectionFields != null) {
              observe('point', 'selection.action',
                  {...selectionFields, 'action': 'save', 'outcome': 'success'});
            }
            Navigator.pop(c);
            message('Saved');
          }))
        ])
      ]);
    }), editor: true, anchor: 'Bookmark');
  }

  void voiceSettings() => _voiceMenu(_VoicePage.voices, anchored: false);

  bool canNarrate(String language) =>
      language == TtsPlan.pali || (language == 'en' && _speechLanguage == 'en');

  List<String> get spokenLanguages {
    final language = playbackLanguage;
    if (language != null && canNarrate(language)) return [language];
    return preferredLanguages;
  }

  List<String> get preferredLanguages {
    final hint = study?.audioHint?.where(canNarrate).toList();
    if (hint != null && hint.isNotEmpty) return hint;
    final saved = Prefs.ttsLanguages;
    final available = [TtsPlan.pali, if (canNarrate('en')) 'en'];
    if (saved.isEmpty) return available;
    final selected = available.where(saved.contains).toList();
    return selected.isNotEmpty ? selected : [TtsPlan.pali];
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

  void _closeListeningWindow(String reason) {
    final token = cloudAudio.observation?.token;
    if (token != null && token.isNotEmpty) {
      observe('stop', token, {'window_end': reason});
    }
  }

  void pause() {
    _closeListeningWindow('pause');
    if (eleven.audio case final NowPlaying media) media.playbackState('paused');
    speechId++;
    cloudAudio.cancelPackets();
    playing = false;
    stopEngine();
    refresh();
  }

  void stop() {
    _closeListeningWindow('stop');
    pause();
    if (eleven.audio case final NowPlaying media) media.playbackState('none');
    player = false;
    recentSpeech = null;
    track = null;
    seekPreview = null;
    offset = end = speaking = spokenPart = 0;
    playbackLanguage = null;
    activeVoice = null;
    lastNarrator = null;
    refresh();
  }

  void readFromWord(Passage row, String language, int start) {
    if (!canNarrate(language)) return;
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
    play(fromSelection:true);
  }

  bool get usesGeorge =>
      spokenLanguages.every((lang) => narratorFor(lang) == Narrator.george);

  Future<void> play(
      {bool fromSelection = false,
      bool automaticResume = false,
      bool Function()? stopAfterSentence,
      Future<void> Function()? beforeNarration}) async {
    if (lines.isEmpty) return;
    final measurement = cloudGeorge && stopAfterSentence == null && !offlineSpeech
        ? ReaderOperation('narration.start', {
            'document': corpus.activityDocument(player && speaking >= 0 && speaking < lines.length ? lines[speaking].place : loc.place),
            'requested_voice': 'george',
            // A paused user's Play tap is still an explicit request.
            'entry_point': fromSelection
                ? 'selection'
                : automaticResume ? 'resume' : 'play',
            if (player && !playing && !fromSelection && !automaticResume)
              'state': 'paused',
            if (fromSelection) 'selection_kind': 'word',
            if (fromSelection && selectionInput != null) 'input_kind': selectionInput!,
            'language_mode': spokenLanguages.length > 1
                ? 'interleaved'
                : spokenLanguages.contains(TtsPlan.pali) ? 'pali' : 'english'
          })
        : null;
    if (fromSelection && measurement == null) {
      observe('point', 'selection.action', {
        'action': 'play', 'selection_kind': 'word',
        if (selectionInput != null) 'input_kind': selectionInput!,
        'language_mode': activeVoice == TtsPlan.pali ? 'pali' : activeVoice == 'en' ? 'english' : 'other',
      });
    }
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
    _closeListeningWindow('change');
    cloudAudio.observation = measurement;
    if (cloudGeorge) {
      cloudAudio.beginPlayback();
    } else {
      cloudAudio.cancelPackets();
    }
    final reportingEpoch = observe('playbackEpoch', '');
    bool reporting() =>
        mounted &&
        !offlineSpeech &&
        reportingEpoch == observe('playbackEpoch', '') &&
        _playbackReportingEnabled;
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
          measurement?.end('failure', {'error_code': 'missing'});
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
      var warnedGap = false, warnedCredits = false;
      bool heard = false;
      TtsPlan.paliVoiceKey = paliVoice;
      String? previous;
      while (mounted && speechId == id && speaking < lines.length) {
        final row = lines[speaking];
        final languages = spokenLanguages;
        if (spokenPart >= languages.length) spokenPart = 0;
        final lang = languages[spokenPart];
        final pali = lang == TtsPlan.pali;
        // A display translation may be Chinese even while English is audible.
        final audioIndex = track!.index[row.place.key];
        if (audioIndex == null || !canNarrate(lang)) break;
        final text = track!.rows[audioIndex].speechText(pali);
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
                measurement?.end('fallback', {'error_code': error.code});
                totals?.fallback();
                useDevice = true;
                recording = null;
                if (error is AudioGap) {
                  missingBatch = batch;
                  passageHold = error is PassageAudioGap;
                  if (error is CreditAudioGap && !warnedCredits) {
                    warnedCredits = warnedGap = true;
                    reportCredits();
                  } else if (!warnedGap) {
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
          if (useDevice) cloudAudio.endWindow();
          final voice = useDevice ? null : narratorFor(lang);
          if (!managedAudio && voice == null && online.isNotEmpty) {
            unawaited(eleven.prepare(reciting, online));
          }
          bool local = false;
          if (voice == Narrator.george && recording != null) {
            lastNarrator = managedAudio ? 'George' : 'ElevenLabs · George';
            if (stopAfterSentence == null) _nowPlaying(row);
            final playingRecording = recording;
            double lastTime = 0;
            final rolling = cloudGeorge && stopAfterSentence == null && narrationStore != null && !offlineSpeech;
            if (rolling && cloudAudio.window?.plan != track!.audioPlan) {
              cloudAudio.endWindow();
              cloudAudio.window = ListeningWindow(cloudAudio, track!.audioPlan);
            }
            final playedMs = await eleven.playGeorge(recording, position, start,
                rate, (a, b) => highlight(a - start, b - start),
                onPosition: (time) {
                  if (!mounted || speechId != id) return;
                  if (rolling && time > lastTime) {
                    cloudAudio.window?.advance(position, (time-lastTime)/rate, time, playingRecording,
                      languages.contains(TtsPlan.pali) ? s.speed : null,
                      languages.contains('en') ? Prefs.ttsSpeed : null,
                      ending == _Ending.section ? track!.nextLoopBoundary(position) : null);
                    lastTime = time;
                  }
                  if (measurement != null && measurement.token.isNotEmpty) {
                    observe('progress', measurement.token, {
                      'position': (time * 1000).round(),
                      'clip': position,
                      'document': corpus.activityDocument(row.place),
                      'rate': rate,
                    });
                  }
                },
                progressed: () {
                  if (mounted && speechId == id) {
                    measurement?.end('success', {
                      'delivered_voice': 'george',
                      'cache_layer': cloudAudio.observedCache,
                      if (cloudAudio.observedCodec != null)
                        'codec': cloudAudio.observedCodec!,
                    });
                  }
                },
                heard: kIsWeb ? (recentSpeech ??= RecentSpeech()).append : null,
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
              }, document: kIsWeb && stopAfterSentence == null && !offlineSpeech
                  ? corpus.activityDocument(row.place) : null);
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
          heard = true;
        }
        offset = end = 0;
        if (++spokenPart >= languages.length) {
          spokenPart = 0;
          final current = track;
          if (current != null && current.index.containsKey(row.place.key)) {
            final view = study;
            if (view?.audioHint != null && view?.route.to?.key == row.place.key) break;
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
      if (mounted && speechId == id) {
        _closeListeningWindow('end');
        stop();
      }
    } on SpeechFailure catch (error) {
      if (mounted && speechId == id) {
        measurement?.end('failure', {'error_code': 'unavailable'});
        pause();
        message(error.message);
      }
    } on ElevenError catch (error) {
      if (mounted && speechId == id) {
        if (stopAfterSentence != null) rethrow;
        _closeListeningWindow('interrupted');
        measurement?.end('failure', {'error_code': error.code});
        pause();
        message(error.message);
      }
    } catch (_) {
      if (mounted && speechId == id) {
        measurement?.end('failure', {'error_code': 'other'});
        stop();
        message(kIsWeb
            ? 'Playback stopped. Try reopening this text.'
            : 'Speech unavailable. Check device voices.');
      }
    } finally {
      if (measurement != null && measurement.token.isNotEmpty) {
        observe('stop', measurement.token);
      }
      measurement?.end(!mounted || id!=speechId?'cancel':'unknown');
      if (identical(cloudAudio.observation,measurement)) cloudAudio.observation=null;
      if (speechId == id) cloudAudio.endWindow();
      totals?.flush();
    }
  }

  Widget miniPlayer() {
    void skip(int step) {
      final resume = playing;
      _closeListeningWindow('seek');
      speaking = (speaking + step).clamp(0, lines.length - 1);
      offset = end = spokenPart = 0;
      play(automaticResume: resume);
    }

    final speedButton = Tooltip(
        message: 'Voice and playback',
        child: TextButton(
            style: TextButton.styleFrom(
                minimumSize: const Size(44, 44), padding: EdgeInsets.zero),
            onPressed: () => _voiceMenu(_VoicePage.playback, anchored: false),
            child: FittedBox(
                fit: BoxFit.scaleDown,
                child:
                    Text(_label(_rate), style: p.style('ui/body', p.gold)))));
    final controls = <Widget>[
      Tool('Previous', 'Previous sentence', () => skip(-1), color: p.inverse),
      Tool(playing ? 'Pause' : 'Play', playing ? 'Pause' : 'Play',
          playing ? pause : play,
          color: p.inverse),
      Tool('Next', 'Next sentence', () => skip(1), color: p.inverse),
      locateButton(),
      kIsWeb ? speedButton : Flexible(child: speedButton),
      Tool('Stop', 'Stop', stop, color: p.inverse)
    ];
    final progress = LinearProgressIndicator(
      value: lines.isEmpty ? 0 : speaking / lines.length,
      color: p.gold,
      backgroundColor: p.tabs,
      minHeight: kIsWeb ? 3 : null,
      borderRadius: kIsWeb ? BorderRadius.circular(3) : null,
    );
    final address = p.style('ui/address', p.inverse);
    return Container(
      margin: kIsWeb
          ? const EdgeInsets.fromLTRB(14, 8, 14, 5)
          : const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: p.bar,
        borderRadius: BorderRadius.circular(22),
        boxShadow: kIsWeb
            ? const [
                BoxShadow(
                    blurRadius: 9,
                    color: Color(0x22000000),
                    offset: Offset(0, 3))
              ]
            : null,
      ),
      child: Column(children: [
        if (kIsWeb)
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 4, 8, 3),
            child: Row(children: [
              for (final control in controls)
                Expanded(child: Center(child: control))
            ]),
          )
        else
          Row(
              mainAxisAlignment: MainAxisAlignment.spaceEvenly,
              children: controls),
        Padding(
          padding: kIsWeb
              ? const EdgeInsets.symmetric(horizontal: 18)
              : EdgeInsets.zero,
          child: preparingGeorge ? georgeWait(p.inverse) : progress,
        ),
        TextButton(
          onPressed: locatePlayback,
          style: kIsWeb
              ? TextButton.styleFrom(
                  minimumSize: const Size.fromHeight(44),
                  padding: const EdgeInsets.symmetric(horizontal: 18),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                )
              : null,
          child: Text(loc.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: kIsWeb ? address.copyWith(fontSize: 16) : address),
        )
      ]),
    );
  }
}
