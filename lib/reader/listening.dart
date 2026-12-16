part of 'workspace.dart';

enum _Ending { stop, section, repeat, next }

class _Track {
  final List<Passage> rows;
  late final audioPlan = AudioPlan(rows);
  GeorgeBatch? george;
  String? georgeMode;

  GeorgeBatch narration(int position, List<String> languages, _Ending ending) {
    final mode = '${languages.join(",")}:${ending == _Ending.section}';
    final cached = george;
    if (cached != null && mode == georgeMode && cached.contains(position)) {
      return cached;
    }
    Iterable<(int, String)> passages() sync* {
      for (var i = position; i < rows.length * languages.length; i++) {
        final row = i ~/ languages.length;
        if (i != position &&
            i % languages.length == 0 &&
            ending == _Ending.section &&
            loopStart(row) != null) {
          break;
        }
        yield (
          i,
          rows[row].speechText(languages[i % languages.length] == TtsPlan.pali)
        );
      }
    }

    georgeMode = mode;
    return george = GeorgeBatch(passages());
  }

  final Branch? next;
  final Map<String, int> index;
  final Set<int> starts = {};
  final Branch document;
  final List<_Section> outline;
  _Track(this.rows, this.next, this.document)
      : outline = _outline(document),
        index = {for (var i = 0; i < rows.length; i++) rows[i].place.key: i} {
    var i = 0;
    for (final (heading, _) in outline) {
      while (i < rows.length && rows[i].place.para < heading.place!.para) {
        i++;
      }
      // A chapter immediately followed by its first chant is a title,
      // not a standalone section to repeat.
      if (i == rows.length ||
          (heading.children.isNotEmpty &&
              heading.children.first.place?.para == heading.place!.para + 1)) {
        continue;
      }
      // Consecutive bilingual headings and rubrics introduce a single chant.
      if (starts.isNotEmpty &&
          rows[i].chantMetadata &&
          rows.getRange(starts.last, i).every((r) => r.chantMetadata)) {
        starts.remove(starts.last);
      }
      starts.add(i);
    }
  }

  Iterable<({String text, String language})> upcoming(
      String place, List<String> languages, int part, _Ending ending) sync* {
    final current = index[place];
    if (current == null) return;
    for (var i = current; i < rows.length; i++) {
      if (i > current && ending == _Ending.section && loopStart(i) != null) {
        break;
      }
      for (var j = i == current ? part + 1 : 0; j < languages.length; j++) {
        final pali = languages[j] == TtsPlan.pali;
        final text = rows[i].speechText(pali);
        if (text.trim().isNotEmpty) yield (text: text, language: languages[j]);
      }
    }
  }

  int? nextAudioPosition(int position, List<String> languages, _Ending ending) {
    for (var next = position + 1; next < rows.length * 2; next++) {
      if (next.isEven &&
          ending == _Ending.section &&
          loopStart(next ~/ 2) != null) {
        return null;
      }
      final pali = next.isEven;
      if (!languages.any((language) => (language == TtsPlan.pali) == pali)) {
        continue;
      }
      if (audioPlan.index.containsKey(next)) return next;
    }
    return null;
  }

  // The first heading starts the initial loop. Playback wraps only when
  // it reaches a later heading, including when starting in the preface.
  int? nextLoopBoundary(int position) {
    final start = starts.skip(1).where((i) => i > position ~/ 2).firstOrNull;
    return start == null ? null : 2 * start;
  }

  int? loopStart(int nextIndex) {
    if (nextIndex != rows.length && !starts.contains(nextIndex)) return null;
    return starts.where((start) => start < nextIndex).lastOrNull;
  }

  // A chapter can be followed by a new division heading before the next
  // numbered discourse. Exclude that heading from the current recording.
  static Future<_Track> load(Corpus corpus, Place at, String language,
      bool variants, bool Function() current) async {
    final (rows, next, doc) =
        await narrationRows(corpus, at, language, variants, current);
    return _Track(rows, next, doc);
  }
}

Future<(List<Passage>, Branch?, Branch)> narrationRows(Corpus corpus, Place at,
    String language, bool variants, bool Function() current) async {
  final tree = await corpus.tree(at.book);
  final here =
      tree.lastWhere((b) => b.place!.para <= at.para, orElse: () => tree.first);
  // A volume's catalog entry can start after its invocation and title.
  // Include the preface through the first discourse only when starting
  // there. A direct start in the discourse should still repeat just it.
  final opening = at.para < tree.first.place!.para;
  final doc = opening
      ? tree.firstWhere((b) => b.isLibraryDocument, orElse: () => tree.first)
      : here.libraryEntry;
  final rest = tree.where((b) => b.place!.para > doc.place!.para);
  final boundary = rest
      .where((b) => b.isLibraryDocument || b.level <= doc.level)
      .firstOrNull;
  var next = rest.where((b) => b.isLibraryDocument).firstOrNull;
  // Only cross volumes inside the same collection.
  final volume = tree.first;
  final collection = volume.parent;
  if (next == null &&
      collection != null &&
      collection.label.endsWith('Nikāya')) {
    final volumes = collection.children;
    final i = volumes.indexOf(volume);
    if (i >= 0 && i + 1 < volumes.length && volumes[i + 1].place != null) {
      final following = await corpus.tree(volumes[i + 1].place!.book);
      next = following.where((b) => b.isLibraryDocument).firstOrNull;
    }
  }
  final result = <Passage>[];
  var cursor = opening ? Place(at.book, math.min(1, at.para)) : doc.place!;
  while (current()) {
    final batch = await corpus.read(cursor,
        language: language, variants: variants, count: 160);
    if (batch.isEmpty) break;
    for (final row in batch) {
      if (boundary != null && row.place.para >= boundary.place!.para) {
        return (result, next, doc);
      }
      result.add(row);
    }
    if (batch.length < 160) break;
    final edge = batch.last.place;
    cursor = Place(edge.book, edge.para, edge.line + 1);
  }
  return (result, next, doc);
}

extension _Listening on _WorkspaceState {
  String get _speechLanguage =>
      loc.language.isNotEmpty ? loc.language : loc.companionLanguage;
  String? get _resumeKey {
    final key = section?.libraryEntry.place?.key;
    return key == null ? null : 'reader.resume.$key';
  }

  bool get _hasResume =>
      _resumeKey != null && Prefs.instance.containsKey(_resumeKey!);

  Future<void> _resumeReading() async {
    final key = _resumeKey;
    if (key == null || lines.isEmpty || !cloudGeorge) return;
    final saved = Prefs.instance.getStringList(key);
    if (saved == null || saved.length != 3) return;
    pause();
    final id = speechId;
    try {
      final target = await _loadTrack(loc.place, id);
      if (!mounted || id != speechId || key != _resumeKey) return;
      final index = target.index[saved[1]];
      if (index == null || target.audioPlan.id != saved[0]) {
        unawaited(Prefs.instance.remove(key));
        message('This edition changed. Choose a new starting passage.');
        return;
      }
      playbackLanguage = null;
      await _moveTo(target, index, id, alignment: .25);
      if (!mounted || id != speechId) return;
      player = true;
      spokenPart = math.max(0, spokenLanguages.indexOf(saved[2]));
      offset = end = 0;
      unawaited(play());
    } catch (_) {
      if (mounted && id == speechId) message('Could not resume this passage.');
    }
  }

  int get _position => speaking < lines.length
      ? track?.index[lines[speaking].place.key] ?? 0
      : 0;
  Future<_Track> _loadTrack(Place start, int id) => _Track.load(
      corpus,
      start,
      cloudGeorge ? 'en' : _speechLanguage,
      s.variants,
      () => mounted && id == speechId);

  Future<void> _moveTo(_Track target, int index, int id,
      {double? alignment}) async {
    final row = target.rows[index];
    final changingDocument = target != track;
    var i = changingDocument
        ? -1
        : lines.indexWhere((r) => r.place.key == row.place.key);
    if (i < 0) {
      if (!continuous) {
        final range = await DocumentRange.resolve(corpus, row.place);
        if (!mounted || id != speechId) return;
        documentRange = range;
        exhausted[(false, false)] = target.rows.last.place.key;
      }
      if (loc.layout != Layout.single) await loadPair(target.rows, revision);
      if (!mounted || speechId != id) return;
      if (changingDocument) {
        final chapter = await corpus.at(row.place);
        if (!mounted || speechId != id) return;
        if (continuous &&
            loc.layout != Layout.split &&
            row.place.book != loc.place.book) {
          final titles = await titlesForBook(row.place.book);
          if (!mounted || speechId != id) return;
          flowTitles = titles;
        }
        loc.place = row.place;
        loc.title = chapter.libraryEntry.title;
        section = chapter;
        s.changed(notify: false);
      }
      lines = target.rows;
      identifyOpening(section);
      prependAnchor[false] = index + 1;
      i = index;
    }
    track = target;
    speaking = i;
    spokenPart = 0;
    activeVoice = spokenLanguages.first;
    final text = activeVoice == TtsPlan.pali ? row.pali : row.translation;
    final first = RegExp(r'[\p{L}\p{M}]+', unicode: true).firstMatch(text);
    offset = first?.start ?? 0;
    end = first?.end ?? 0;
    if (alignment != null) resetFollow();
    refresh();
    if (browserHidden) return;
    await WidgetsBinding.instance.endOfFrame;
    if (mounted &&
        speechId == id &&
        scroll.isAttached &&
        (follow || alignment != null)) {
      scroll.jumpTo(index: speaking + 1, alignment: alignment ?? .25);
    }
  }

  KeyEventResult handlePlaybackKey(KeyEvent event) {
    final keys = HardwareKeyboard.instance;
    if (!mounted ||
        !player ||
        event is! KeyDownEvent ||
        keys.isAltPressed ||
        keys.isControlPressed ||
        keys.isMetaPressed ||
        keys.isShiftPressed ||
        paletteOpen ||
        tabSearchOpen ||
        ModalRoute.of(context)?.isCurrent != true) {
      return KeyEventResult.ignored;
    }
    final focus = FocusManager.instance.primaryFocus?.context;
    // SelectableText keeps a read-only EditableText focused after a right
    // click. Leave arrows to selection and Space to writable fields.
    final field = focus?.findAncestorWidgetOfExactType<EditableText>();
    if (field != null &&
        (!field.readOnly || event.logicalKey != LogicalKeyboardKey.space)) {
      return KeyEventResult.ignored;
    }
    if (focus?.findAncestorWidgetOfExactType<Slider>() != null) {
      return KeyEventResult.ignored;
    }
    switch (event.logicalKey) {
      case LogicalKeyboardKey.space:
        if (playing) {
          pause();
        } else {
          play();
        }
      case LogicalKeyboardKey.arrowLeft:
        if (_position > 0) _seek(_position - 1);
      case LogicalKeyboardKey.arrowRight:
        if (_position + 1 < (track?.rows.length ?? 0)) _seek(_position + 1);
      default:
        return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  Future<void> _seek(int index, {double alignment = .25}) async {
    final target = track;
    if (target == null || target.rows.isEmpty) return;
    final resume = playing;
    pause();
    final id = speechId;
    try {
      await _moveTo(target, index.clamp(0, target.rows.length - 1), id,
          alignment: alignment);
      if (mounted && id == speechId && resume) play();
    } catch (_) {
      if (mounted && id == speechId) message('Could not load that passage.');
    }
  }

  bool get _paliRate => (activeVoice ?? spokenLanguages.first) == TtsPlan.pali;
  double get _rate => _paliRate ? s.speed : Prefs.ttsSpeed;
  String _label(double v) =>
      '${v.toStringAsFixed(2).replaceFirst(RegExp(r"0$"), "")}×';
  Widget _speedControls() {
    var pali = s.speed.clamp(.5, 3.0);
    var translation = Prefs.ttsSpeed.clamp(.5, 3.0);
    final language =
        _speechLanguage.isEmpty ? 'English' : languageName(_speechLanguage);
    void apply({double? primary, double? secondary}) {
      final before = _rate;
      if (primary != null) Prefs.ttsPaliSpeed = s.speed = primary;
      if (secondary != null) Prefs.ttsSpeed = secondary;
      s.changed();
      if (playing && before != _rate) play();
    }

    return StatefulBuilder(builder: (context, change) {
      Widget control(String name, double value, ValueChanged<double> preview,
          ValueChanged<double> commit) {
        return Padding(
            padding: const EdgeInsets.only(top: 10, bottom: 4),
            child: Column(children: [
              Row(children: [
                Expanded(
                    child: Text(name,
                        style: p.style('pair/pali').copyWith(fontSize: 21))),
                Text(_label(value),
                    style: p.style('ui/label', p.action).copyWith(fontSize: 16))
              ]),
              SizedBox(
                  height: 44,
                  child: Semantics(
                      label: '$name speed',
                      child: SliderTheme(
                          data: SliderTheme.of(context).copyWith(
                              activeTrackColor: p.action,
                              inactiveTrackColor: p.rule,
                              thumbColor: p.action,
                              trackHeight: 4,
                              trackShape: const RoundedRectSliderTrackShape(),
                              thumbShape: const RoundSliderThumbShape(
                                  enabledThumbRadius: 9,
                                  elevation: 0,
                                  pressedElevation: 0),
                              overlayShape: SliderComponentShape.noOverlay,
                              tickMarkShape: SliderTickMarkShape.noTickMark,
                              showValueIndicator: ShowValueIndicator.never),
                          child: Slider(
                              key: ValueKey('$name speed'),
                              padding: EdgeInsets.zero,
                              min: .5,
                              max: 3,
                              divisions: 50,
                              value: value,
                              semanticFormatterCallback: _label,
                              onChanged: (v) =>
                                  change(() => preview((v * 20).round() / 20)),
                              onChangeEnd: (v) =>
                                  commit((v * 20).round() / 20))))),
              LayoutBuilder(
                  builder: (_, bounds) =>
                      Stack(clipBehavior: Clip.none, children: [
                        Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              for (final label in ['0.5×', '3×'])
                                Text(label,
                                    style: p
                                        .style('ui/label', p.muted)
                                        .copyWith(fontSize: 12))
                            ]),
                        for (final i in [1, 2, 3, 4])
                          Positioned(
                              left: bounds.maxWidth * i / 5 - 24,
                              width: 48,
                              child: Text(['1×', '1.5×', '2×', '2.5×'][i - 1],
                                  textAlign: TextAlign.center,
                                  style: p
                                      .style('ui/label',
                                          i == 1 ? p.action : p.muted)
                                      .copyWith(fontSize: 12))),
                        Positioned(
                            left: bounds.maxWidth / 5 - .5,
                            top: -10,
                            child:
                                Container(width: 1, height: 6, color: p.action))
                      ]))
            ]));
      }

      return Column(mainAxisSize: MainAxisSize.min, children: [
        Divider(height: 1, color: p.rule),
        control('Pāḷi', pali, (v) => pali = v, (v) => apply(primary: v)),
        control(language, translation, (v) => translation = v,
            (v) => apply(secondary: v)),
        const SizedBox(height: 8),
        Divider(height: 1, color: p.rule),
        SizedBox(
            height: 52,
            child: Center(
                child: TextButton(
                    onPressed: () {
                      change(() {
                        pali = translation = 1.0;
                      });
                      apply(primary: 1, secondary: 1);
                    },
                    child: Text('Reset both to 1×',
                        style: p.style('ui/label', p.action)))))
      ]);
    });
  }

  void locatePlayback() {
    if (!player || !scroll.isAttached || speaking >= lines.length) return;
    resetFollow();
    locatingWord = true;
    scroll.jumpTo(index: speaking + 1, alignment: .25);
    refresh();
  }

  Widget georgeWait(Color color) {
    final style = p.style('ui/label', color).copyWith(
        height: 1.3,
        fontSize: 14,
        fontFeatures: const [ui.FontFeature.tabularFigures()]);
    Widget status(String message) => Text(message,
        style: style,
        textAlign: TextAlign.center,
        maxLines: 1,
        overflow: TextOverflow.ellipsis);
    if (!managedAudio) return _GeorgeWait(style: style);
    return ValueListenableBuilder<bool>(
        valueListenable: cloudAudio.generating,
        builder: (_, generating, __) {
          if (!generating) return status('Loading narration…');
          return Column(mainAxisSize: MainAxisSize.min, children: [
            ValueListenableBuilder<String?>(
                valueListenable: cloudAudio.waiting,
                builder: (_, wait, __) =>
                    wait == null ? _GeorgeWait(style: style) : status(wait)),
            if (player)
              TextButton(
                  onPressed: cloudAudio.useDevice,
                  style: TextButton.styleFrom(
                      foregroundColor: p.gold,
                      minimumSize: const Size(0, 26),
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                  child: Text('Use device voice',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: p.style('ui/label', p.gold).copyWith(
                          fontSize: 12,
                          decoration: TextDecoration.underline,
                          decorationColor: p.gold.withValues(alpha: .65))))
          ]);
        });
  }

  Widget locateButton() => IconButton(
      tooltip: 'Locate playback',
      onPressed: locatePlayback,
      constraints: const BoxConstraints.tightFor(width: 44, height: 44),
      icon: Icon(follow ? Icons.my_location : Icons.location_searching,
          size: 20, color: follow ? p.inverse : p.gold));

  Widget _desktopPlayer() {
    final count = track?.rows.length ?? 0;
    final at = _position;
    final enabled = count > 0;
    final row = lines.elementAtOrNull(speaking);
    final text = activeVoice == TtsPlan.pali ? row?.pali : row?.translation;
    final fraction =
        (at + offset / math.max(1, text?.length ?? 0)) / math.max(1, count);
    Widget step(bool next) => SizedBox.square(
        dimension: 44,
        child: Tool(
            next ? 'Next' : 'Previous',
            next ? 'Next sentence' : 'Previous sentence',
            (next ? at + 1 < count : at > 0)
                ? () => _seek(at + (next ? 1 : -1))
                : null,
            color: p.inverse));
    return Material(
        key: const ValueKey('Floating player'),
        color: p.bar,
        elevation: 7,
        shadowColor: const Color(0x55352a20),
        borderRadius: BorderRadius.circular(28),
        child: SizedBox(
            key: playerAnchor,
            width: 582,
            height: 56,
            child: Row(children: [
              const SizedBox(width: 8),
              step(false),
              IconButton(
                  tooltip: playing ? 'Pause' : 'Play',
                  onPressed: playing ? pause : play,
                  style: IconButton.styleFrom(
                      backgroundColor: p.gold,
                      foregroundColor: p.bar,
                      fixedSize: const Size.square(38),
                      padding: EdgeInsets.zero),
                  icon: Glyph(playing ? 'Pause' : 'Play',
                      color: p.bar, size: 22)),
              step(true),
              const SizedBox(width: 10),
              Expanded(
                  child: preparingGeorge
                      ? georgeWait(p.inverse)
                      : Semantics(
                          label: 'Seek in current text',
                          value: '${(fraction * 100).round()}%',
                          increasedValue: enabled
                              ? '${((at + 1) * 100 / count).round()}%'
                              : null,
                          decreasedValue: enabled
                              ? '${(math.max(0, at - 1) * 100 / count).round()}%'
                              : null,
                          onIncrease: enabled && at + 1 < count
                              ? () => _seek(at + 1)
                              : null,
                          onDecrease:
                              enabled && at > 0 ? () => _seek(at - 1) : null,
                          child: LayoutBuilder(builder: (c, b) {
                            int index(double x) => (x / b.maxWidth * count)
                                .floor()
                                .clamp(0, math.max(0, count - 1));
                            return MouseRegion(
                                cursor: SystemMouseCursors.click,
                                child: GestureDetector(
                                    key: const ValueKey('Seek waveform'),
                                    behavior: HitTestBehavior.opaque,
                                    onTapUp: enabled
                                        ? (e) =>
                                            _seek(index(e.localPosition.dx))
                                        : null,
                                    onHorizontalDragUpdate: enabled
                                        ? (e) {
                                            seekPreview = (e.localPosition.dx /
                                                    b.maxWidth)
                                                .clamp(0, 1);
                                            refresh();
                                          }
                                        : null,
                                    onHorizontalDragCancel: () {
                                      seekPreview = null;
                                      refresh();
                                    },
                                    onHorizontalDragEnd: enabled
                                        ? (_) {
                                            final value = seekPreview;
                                            seekPreview = null;
                                            if (value != null) {
                                              _seek(index(value * b.maxWidth));
                                            }
                                          }
                                        : null,
                                    child: CustomPaint(
                                        size: Size(b.maxWidth, 48),
                                        painter: _Wave(
                                            track,
                                            seekPreview ?? fraction,
                                            p.gold,
                                            p.inverse))));
                          }))),
              const SizedBox(width: 10),
              TextButton(
                  onPressed: () => _voiceMenu(_VoicePage.speed),
                  style: TextButton.styleFrom(
                      minimumSize: const Size(54, 44),
                      padding: EdgeInsets.zero),
                  child: Text(_label(_rate),
                      style: p
                          .style('ui/body', p.inverse)
                          .copyWith(fontSize: 15))),
              locateButton(),
              SizedBox.square(
                  dimension: 44,
                  child: Tool('More', 'Voice and playback',
                      () => _voiceMenu(_VoicePage.playback),
                      color: p.gold)),
              TextButton(
                  onPressed: stop,
                  style: TextButton.styleFrom(
                      minimumSize: const Size(52, 44),
                      padding: EdgeInsets.zero),
                  child: Text('Stop', style: p.style('ui/body', p.inverse))),
              const SizedBox(width: 8)
            ])));
  }
}

class _Wave extends CustomPainter {
  final _Track? track;
  final double fraction;
  final Color gold, ink;
  final String? sample;
  _Wave(this.track, this.fraction, this.gold, this.ink, {this.sample});
  @override
  void paint(Canvas canvas, Size size) {
    final rows = track?.rows;
    final words = sample?.split(" ");
    final count = math.max(1, (size.width / 5).floor());
    final paint = Paint()
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 2.3;
    final head = fraction.clamp(0, 1) * size.width;
    final y = size.height / 2;
    for (int i = 0; i < count; i++) {
      final x = (i + .5) * size.width / count;
      final text = rows == null || rows.isEmpty
          ? ''
          : rows[i * rows.length ~/ count].pali;
      // Text-to-speech has no recorded amplitudes. Show sentence length
      // at each seek position, compressing unusually long passages.
      final weight = words == null
          ? 10 * text.length / (text.length + 65)
          : words[i * words.length ~/ count].length.clamp(1, 12);
      final h = 2 + weight * .85;
      paint.color = x <= head ? gold : gold.withValues(alpha: .38);
      canvas.drawLine(Offset(x, y - h), Offset(x, y + h), paint);
    }
    canvas.drawLine(
        Offset(head, y - 13),
        Offset(head, y + 13),
        paint
          ..color = ink
          ..strokeWidth = 2);
  }

  @override
  bool shouldRepaint(_Wave old) =>
      old.sample != sample ||
      old.track != track ||
      old.fraction != fraction ||
      old.gold != gold ||
      old.ink != ink;
}

class _GeorgeWait extends StatefulWidget {
  const _GeorgeWait({required this.style});
  final TextStyle style;

  @override
  State<_GeorgeWait> createState() => _GeorgeWaitState();
}

class _GeorgeWaitState extends State<_GeorgeWait> {
  final clock = Stopwatch();
  late final Timer timer;

  @override
  void initState() {
    super.initState();
    clock.start();
    timer = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  }

  @override
  void dispose() {
    timer.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final elapsed = clock.elapsed.inSeconds;
    return Text(
        'Generating audio · ${elapsed ~/ 60}:${(elapsed % 60).toString().padLeft(2, '0')}',
        textAlign: TextAlign.center,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: widget.style);
  }
}
