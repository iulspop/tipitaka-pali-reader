part of 'workspace.dart';

enum _Ending { stop, repeat, next }

class _Track {
  final List<Passage> rows;
  final Branch? next;
  final Map<String, int> index;
  _Track(this.rows, this.next)
      : index = {for (var i = 0; i < rows.length; i++) rows[i].place.key: i};

  // A chapter can be followed by a new division heading before the next
  // numbered discourse. Exclude that heading from the current recording.
  static Future<_Track> load(Corpus corpus, Place at, String language,
      bool variants, bool Function() current) async {
    final tree = await corpus.tree(at.book);
    final here = tree.lastWhere((b) => b.place!.para <= at.para,
        orElse: () => tree.first);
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
          return _Track(result, next);
        }
        result.add(row);
      }
      if (batch.length < 160) break;
      final edge = batch.last.place;
      cursor = Place(edge.book, edge.para, edge.line + 1);
    }
    return _Track(result, next);
  }
}

extension _Listening on _WorkspaceState {
  String get _speechLanguage =>
      loc.language.isNotEmpty ? loc.language : loc.companionLanguage;
  int get _position => speaking < lines.length
      ? track?.index[lines[speaking].place.key] ?? 0
      : 0;
  Future<_Track> _loadTrack(Place start, int id) => _Track.load(corpus, start,
      _speechLanguage, s.variants, () => mounted && id == speechId);

  Future<void> _moveTo(_Track target, int index, int id) async {
    final row = target.rows[index];
    final changingDocument = target != track;
    var i = changingDocument
        ? -1
        : lines.indexWhere((r) => r.place.key == row.place.key);
    if (i < 0) {
      if (loc.layout != Layout.single) await loadPair(target.rows, revision);
      if (!mounted || speechId != id) return;
      if (changingDocument) {
        final chapter = await corpus.at(row.place);
        if (!mounted || speechId != id) return;
        loc.place = row.place;
        loc.title = chapter.libraryEntry.title;
        section = chapter;
        promotedHeading = null;
        s.changed(notify: false);
      }
      lines = target.rows;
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
    follow = true;
    refresh();
    await WidgetsBinding.instance.endOfFrame;
    if (mounted && speechId == id && scroll.isAttached) {
      scroll.jumpTo(index: speaking + 1, alignment: .25);
    }
  }

  Future<void> _seek(int index) async {
    final target = track;
    if (target == null || target.rows.isEmpty) return;
    final resume = playing;
    pause();
    final id = speechId;
    try {
      await _moveTo(target, index.clamp(0, target.rows.length - 1), id);
      if (mounted && id == speechId && resume) play();
    } catch (_) {
      if (mounted && id == speechId) message('Could not load that passage.');
    }
  }

  Future<void> _popup(
      GlobalKey anchor, double width, WidgetBuilder body) async {
    final box = anchor.currentContext?.findRenderObject() as RenderBox?;
    if (box == null) return;
    final point = box.localToGlobal(Offset(box.size.width / 2, 0));
    await showGeneralDialog<void>(
        context: scaffold.currentContext!,
        barrierDismissible: true,
        barrierLabel: 'Dismiss',
        barrierColor: Colors.transparent,
        transitionDuration: const Duration(milliseconds: 100),
        pageBuilder: (c, _, __) {
          final size = MediaQuery.sizeOf(c);
          final w = math.min(width, size.width - 24);
          final bottom = math.max(12.0, size.height - point.dy + 16);
          return Stack(children: [
            Positioned(
                left: (point.dx - w / 2).clamp(12.0, size.width - w - 12),
                bottom: bottom,
                width: w,
                child: Theme(
                    data: p.theme,
                    child: Material(
                        color: p.note,
                        elevation: 6,
                        shadowColor: const Color(0x44352a20),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(16),
                            side: BorderSide(color: p.rule)),
                        child: ConstrainedBox(
                            constraints: BoxConstraints(
                                maxHeight:
                                    math.max(0, size.height - bottom - 12)),
                            child: SingleChildScrollView(
                                child: Builder(builder: body))))))
          ]);
        });
  }

  bool get _paliRate => (activeVoice ?? spokenLanguages.first) == TtsPlan.pali;
  double get _rate => _paliRate ? s.speed : Prefs.ttsSpeed;
  String _label(double v) =>
      '${v.toStringAsFixed(2).replaceFirst(RegExp(r"0$"), "")}×';
  void _speedMenu() {
    final pali = _paliRate;
    _popup(
        speedAnchor,
        308,
        (c) => Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
            child: Row(children: [
              for (final rate in [.75, 1.0, 1.25, 1.5])
                Expanded(
                    child: TextButton(
                        style: TextButton.styleFrom(
                            padding: EdgeInsets.zero,
                            backgroundColor:
                                rate == (pali ? s.speed : Prefs.ttsSpeed)
                                    ? p.selected
                                    : null),
                        onPressed: () {
                          Navigator.pop(c);
                          if (pali) {
                            Prefs.ttsPaliSpeed = s.speed = rate;
                          } else {
                            Prefs.ttsSpeed = rate;
                          }
                          s.changed();
                          if (playing) play();
                        },
                        child: Text(_label(rate),
                            style: p.style('ui/body', p.ink))))
            ])));
  }

  Widget voiceDownload() {
    final voice = localVoice!;
    return ListenableBuilder(
        listenable: voice,
        builder: (context, _) {
          final progress = voice.progress;
          return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Local Pāḷi voice', style: p.style('ui/label', p.muted)),
                const SizedBox(height: 6),
                Row(children: [
                  Expanded(
                      child: Text('Pratham',
                          style: p.style('ui/address', p.action))),
                  if (voice.installed)
                    Glyph('Check', color: p.action, size: 17),
                ]),
                const SizedBox(height: 4),
                Text(
                    voice.installed
                        ? 'Preferred for Pāḷi. Unrecognized sentences use the system voice.'
                        : 'Dhamma.Gift pronunciation dictionary. Runs offline after download.',
                    style: p.style('ui/label', p.muted)),
                if (voice.error != null)
                  Text(voice.error!, style: p.style('ui/label', p.action)),
                if (progress != null) ...[
                  const SizedBox(height: 10),
                  LinearProgressIndicator(
                      value: progress == 1 ? null : progress,
                      color: p.action,
                      backgroundColor: p.rule),
                  Text(
                      progress == 1
                          ? 'Verifying and installing…'
                          : 'Downloading · ${(progress * 100).floor()}%',
                      style: p.style('ui/label', p.muted)),
                  const SizedBox(height: 8),
                ] else if (voice.installed)
                  Row(children: [
                    TextButton(
                        onPressed: voice.preview,
                        child: Text(
                            voice.previewing ? 'Stop preview' : 'Preview')),
                    const Spacer(),
                    TextButton(
                        onPressed: voice.previewing ? null : voice.remove,
                        child: const Text('Remove'))
                  ])
                else
                  Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton.icon(
                          onPressed: voice.download,
                          icon: const Glyph('Download', size: 16),
                          label: const Text('Download · 61 MB'))),
                Divider(color: p.rule, height: 20),
              ]);
        });
  }

  void _playbackMenu() {
    if (playing) pause();
    _popup(
        playbackAnchor,
        344,
        (c) => StatefulBuilder(builder: (context, change) {
              Widget choice(String label, bool selected, VoidCallback pick) =>
                  InkWell(
                      onTap: () => change(pick),
                      child: SizedBox(
                          height: 38,
                          child: Row(children: [
                            Expanded(
                                child: Text(label,
                                    style: p.style('ui/address',
                                        selected ? p.action : p.ink))),
                            if (selected)
                              Glyph('Check', color: p.action, size: 17)
                          ])));
              return Padding(
                  padding: const EdgeInsets.fromLTRB(22, 12, 18, 18),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(children: [
                          Expanded(
                              child: Text('Voice and playback',
                                  style: p
                                      .style('ui/tab', p.action)
                                      .copyWith(fontSize: 20))),
                          TextButton(
                              onPressed: () => Navigator.pop(c),
                              child: const Text('Done'))
                        ]),
                        const SizedBox(height: 8),
                        if (localVoice != null) voiceDownload(),
                        Text(
                            localVoice == null
                                ? 'Pāḷi pronunciation'
                                : 'System fallback',
                            style: p.style('ui/label', p.muted)),
                        for (final v in TtsPlan.paliVoices.entries)
                          choice(v.value.name, paliVoice == v.key,
                              () => Prefs.ttsPaliVoice = v.key),
                        if (_speechLanguage.isNotEmpty) ...[
                          Divider(color: p.rule, height: 24),
                          Text('Read aloud',
                              style: p.style('ui/label', p.muted)),
                          for (final lang in [TtsPlan.pali, _speechLanguage])
                            choice(
                                lang == TtsPlan.pali
                                    ? 'Pāḷi'
                                    : languageName(lang),
                                spokenLanguages.contains(lang), () {
                              final enabled = spokenLanguages.toSet();
                              if (!enabled.add(lang) && enabled.length > 1) {
                                enabled.remove(lang);
                              }
                              Prefs.ttsLanguages = enabled.toList();
                              spokenPart = offset = end = 0;
                              activeVoice = spokenLanguages.first;
                              refresh();
                            })
                        ],
                        Divider(color: p.rule, height: 24),
                        Text('After this sutta',
                            style: p.style('ui/label', p.muted)),
                        for (final mode in _Ending.values)
                          choice(
                              [
                                'Stop',
                                'Repeat this sutta',
                                'Continue to next sutta'
                              ][mode.index],
                              ending == mode, () {
                            ending = mode;
                            refresh();
                          })
                      ]));
            }));
  }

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
                  child: Semantics(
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
                                    ? (e) => _seek(index(e.localPosition.dx))
                                    : null,
                                onHorizontalDragUpdate: enabled
                                    ? (e) {
                                        seekPreview =
                                            (e.localPosition.dx / b.maxWidth)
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
                  key: speedAnchor,
                  onPressed: _speedMenu,
                  style: TextButton.styleFrom(
                      minimumSize: const Size(54, 44),
                      padding: EdgeInsets.zero),
                  child: Text(_label(_rate),
                      style: p
                          .style('ui/body', p.inverse)
                          .copyWith(fontSize: 15))),
              SizedBox.square(
                  dimension: 44,
                  child: Tool('More', 'Voice and playback', _playbackMenu,
                      key: playbackAnchor, color: p.gold)),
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
  _Wave(this.track, this.fraction, this.gold, this.ink);
  @override
  void paint(Canvas canvas, Size size) {
    final rows = track?.rows;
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
      final weight = 10 * text.length / (text.length + 65);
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
      old.track != track ||
      old.fraction != fraction ||
      old.gold != gold ||
      old.ink != ink;
}
