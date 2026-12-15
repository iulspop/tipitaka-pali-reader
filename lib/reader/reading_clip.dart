part of 'workspace.dart';

enum _ClipPhase {
  preview,
  starting,
  recording,
  ending,
  encoding,
  ready,
  saving,
  error
}

class _ReadingClip extends StatefulWidget {
  const _ReadingClip(this.reader);
  final _WorkspaceState reader;

  @override
  State<_ReadingClip> createState() => _ReadingClipState();
}

class _ReadingClipState extends State<_ReadingClip> {
  _WorkspaceState get reader => widget.reader;
  final recorder = ClipRecorder();
  final boundary = GlobalKey();
  final clock = Stopwatch();
  Timer? timer;
  var phase = _ClipPhase.preview;
  String? error;
  bool capturing = false;
  bool closed = false;
  late Passage row;
  late String title;
  String sectionTitle = '';
  late String language;
  int from = 0, to = 0;
  int seconds = 0;
  int? sentencesLeft;

  bool sentenceEnded() {
    if (!mounted || closed || !recording || sentencesLeft == null) return false;
    if (sentencesLeft == 2) {
      setState(() => sentencesLeft = 1);
      return false;
    }
    return true;
  }

  bool get recording => phase == _ClipPhase.recording;

  @override
  void initState() {
    super.initState();
    row = reader.lines[reader.speaking.clamp(0, reader.lines.length - 1)];
    updateTitles();
    if (kIsWeb &&
        reader.spokenLanguages
            .any((lang) => reader.narratorFor(lang) == null)) {
      error =
          'Choose an ElevenLabs voice in Voice and speed for each spoken language. Browser system voices cannot be recorded.';
    }
    if (!kIsWeb &&
        (_isWindows || _isLinux) &&
        reader.spokenLanguages.any((lang) =>
            reader.narratorFor(lang) == null &&
            reader.installedPack(lang) == null)) {
      error =
          'Choose a downloaded voice or ElevenLabs for each spoken language to record a clip.';
    }
    language = reader.activeVoice ?? reader.spokenLanguages.first;
    from = reader.offset;
    to = reader.end;
  }

  void updateTitles() {
    final track = reader.track;
    final playing = track != null && track.index.containsKey(row.place.key);
    final document = playing ? track.document : reader.section?.libraryEntry;
    title = document == null ? reader.loc.title : reader.names.title(document);
    sectionTitle = '';
    if (document == null) return;
    final outline = playing ? track.outline : _outline(document);
    final index = _activeSection(outline, row.place);
    if (index < 0) return;
    final heading = reader.names.branch(outline[index].$1).trim();
    if (heading != reader.names.branch(document).trim() && heading != title) {
      sectionTitle = heading;
    }
  }

  void detach() {
    timer?.cancel();
    ClipAudio.clear();
    clock.stop();
    if (reader.mounted && reader.playing) reader.pause();
  }

  @override
  void dispose() {
    timer?.cancel();
    ClipAudio.clear();
    unawaited(recorder.discard().catchError((_) {}));
    super.dispose();
  }

  void fail(String message) {
    if (!mounted || closed) return;
    detach();
    setState(() {
      phase = _ClipPhase.error;
      error = message;
    });
  }

  Future<void> start() async {
    setState(() => phase = _ClipPhase.starting);
    try {
      Future<void> begin() async {
        if (!mounted || closed) return;
        await recorder.begin();
        if (!mounted || closed) return;
        await capture();
        if (!mounted || closed || phase != _ClipPhase.starting) return;
        recorder.listen();
        ClipAudio.failed = () =>
            fail('This voice could not be recorded. Try a different voice.');
        clock.start();
        setState(() => phase = _ClipPhase.recording);
        timer = Timer.periodic(const Duration(milliseconds: 60), (_) => tick());
      }

      if (reader.usesGeorge) {
        await reader.play(
            stopAfterSentence: sentenceEnded, beforeNarration: begin);
      } else {
        await begin();
        if (!mounted || closed || !recording) return;
        await reader.play(stopAfterSentence: sentenceEnded);
      }
      if (mounted && !closed && phase == _ClipPhase.starting) {
        fail('No narration available at this position.');
      }
      if (mounted && !closed && recording) await finish(smooth: true);
    } on ElevenError catch (e) {
      fail(e.message);
    } catch (e) {
      fail(e is PlatformException
          ? e.message ?? 'Recording failed.'
          : 'Recording unavailable.');
    }
  }

  // Write only changes to the portrait view. The encoder holds each frame
  // until the next word, without storing repeated images during long pauses.
  void tick() {
    if (!mounted || !recording || !reader.mounted) return;
    final elapsed = clock.elapsed.inSeconds;
    if (seconds != elapsed) setState(() => seconds = elapsed);
    if (capturing) return;
    final current = reader.lines.elementAtOrNull(reader.speaking);
    final lang = reader.activeVoice;
    if (current == null || lang == null || current.chantMetadata) return;
    if (current == row &&
        from == reader.offset &&
        to == reader.end &&
        language == lang) {
      return;
    }
    setState(() {
      if (row != current) {
        row = current;
        updateTitles();
      }
      from = reader.offset;
      to = reader.end;
      language = lang;
    });
    unawaited(capture());
  }

  bool get canCapture =>
      mounted &&
      !closed &&
      (recording || phase == _ClipPhase.starting || phase == _ClipPhase.ending);

  Future<void> capture() async {
    capturing = true;
    try {
      await WidgetsBinding.instance.endOfFrame;
      if (!canCapture) {
        return;
      }
      final box =
          boundary.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final image = await box.toImage(pixelRatio: 2);
      try {
        final bytes = await image.toByteData(
            format: recorder.png
                ? ui.ImageByteFormat.png
                : ui.ImageByteFormat.rawRgba);
        if (!canCapture) {
          return;
        }
        final written = await recorder.frame(Uint8List.sublistView(bytes!));
        if (written != true) {
          if (phase == _ClipPhase.starting) {
            throw StateError('Frame unavailable');
          }
          to = -1; // Retry on the next tick if the encoder was busy.
        }
      } finally {
        image.dispose();
      }
    } catch (_) {
      if (canCapture) {
        fail('Could not record the reading view.');
      }
    } finally {
      capturing = false;
    }
  }

  Future<void> finish({bool smooth = false}) async {
    if (!recording) return;
    if (smooth) {
      // Let the last audio buffer drain and hold the text without an underline.
      timer?.cancel();
      setState(() {
        phase = _ClipPhase.ending;
        from = to = 0;
      });
      while (capturing && canCapture) {
        await Future<void>.delayed(const Duration(milliseconds: 16));
      }
      if (!canCapture) return;
      await capture();
      await Future<void>.delayed(const Duration(milliseconds: 550));
      if (!canCapture) return;
    }
    setState(() => phase = _ClipPhase.encoding);
    detach();
    try {
      await recorder.finish();
      if (!mounted || closed) return;
      setState(() => phase = _ClipPhase.ready);
      if (!kIsWeb) await save();
    } on PlatformException catch (e) {
      fail(e.message ?? 'Could not create MP4.');
    } catch (_) {
      fail('Could not create MP4.');
    }
  }

  Future<void> save() async {
    setState(() {
      phase = _ClipPhase.saving;
      error = null;
    });
    try {
      final saved = await recorder.save();
      if (!mounted || closed) return;
      if (saved == true) {
        Navigator.pop(context);
        reader.message(kIsWeb ? 'Download started.' : 'Reading clip saved.');
        return;
      }
    } on PlatformException catch (e) {
      error = e.message ?? 'Choose another destination.';
    } catch (_) {
      error = 'Could not save MP4. Try another destination.';
    }
    if (mounted) setState(() => phase = _ClipPhase.ready);
  }

  Widget passage(bool pali) {
    final paper = reader.p;
    final active = (language == TtsPlan.pali) == pali;
    final text = pali ? row.pali : row.translation;
    final script = reader.script;
    String display(String part) => pali && script != Script.roman
        ? PaliScript.getScriptOf(script: script, romanText: part)
        : part;
    final start = active ? from.clamp(0, text.length) : 0;
    final end = active ? to.clamp(start, text.length) : 0;
    final style = paper
        .style(pali ? 'pair/pali' : 'pair/translation',
            active ? paper.ink : paper.muted)
        .copyWith(
            fontFamily: pali
                ? (script == Script.roman
                    ? 'Gentium Plus'
                    : FontUtils.getfontName(script: script))
                : null,
            fontSize: pali ? 26 : 22,
            height: 1.32);
    return Text.rich(
        TextSpan(style: style, children: [
          TextSpan(text: display(text.substring(0, start))),
          TextSpan(
              text: display(text.substring(start, end)),
              style: TextStyle(
                  color: paper.action,
                  decoration: TextDecoration.underline,
                  decorationColor: paper.action)),
          TextSpan(text: display(text.substring(end))),
        ]),
        textAlign: TextAlign.center);
  }

  Widget portrait() {
    final paper = reader.p;
    final languages = reader.spokenLanguages;
    final pi = row.pali.isNotEmpty && languages.contains(TtsPlan.pali);
    final en =
        row.translation.isNotEmpty && languages.any((l) => l != TtsPlan.pali);
    return RepaintBoundary(
        key: boundary,
        child: SizedBox(
            width: 360,
            height: 640,
            child: ColoredBox(
                color: paper.page,
                child: Padding(
                    padding: const EdgeInsets.fromLTRB(26, 38, 26, 28),
                    child: Column(children: [
                      for (final label in [
                        title,
                        if (sectionTitle.isNotEmpty) sectionTitle
                      ]) ...[
                        if (label != title) const SizedBox(height: 8),
                        Text(label,
                            textAlign: TextAlign.center,
                            maxLines: 3,
                            overflow: TextOverflow.ellipsis,
                            style: paper
                                .style('reader/section-mobile', paper.action)
                                .copyWith(fontSize: 24, height: 1.18)),
                      ],
                      const SizedBox(height: 22),
                      reader.leafDivider(0),
                      Expanded(
                          child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 22),
                              child: FittedBox(
                                  fit: BoxFit.scaleDown,
                                  child: SizedBox(
                                      width: 308,
                                      child: Column(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            if (pi || !en) passage(true),
                                            if (pi && en)
                                              const SizedBox(height: 20),
                                            if (en) passage(false)
                                          ]))))),
                      Text('Tipiṭaka Pāḷi Reader',
                          style: paper
                              .style('ui/label', paper.muted)
                              .copyWith(fontSize: 13)),
                    ])))));
  }

  @override
  Widget build(BuildContext context) {
    final p = reader.p;
    final time =
        '${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}';
    final label = switch (phase) {
      _ClipPhase.preview => 'Record clip',
      _ClipPhase.recording => 'Finish now · $time',
      _ClipPhase.ending => 'Finishing…',
      _ClipPhase.ready => 'Save MP4',
      _ClipPhase.starting =>
        reader.usesGeorge ? 'Preparing George…' : 'Starting…',
      _ClipPhase.encoding => 'Creating MP4…',
      _ClipPhase.saving => 'Saving…',
      _ClipPhase.error => 'Recording stopped',
    };
    return PopScope<bool>(
        onPopInvokedWithResult: (didPop, _) {
          if (didPop) {
            closed = true;
            detach();
          }
        },
        child: Theme(
            data: p.theme,
            child: Dialog(
                backgroundColor: p.note,
                insetPadding: const EdgeInsets.all(16),
                child: SizedBox(
                    width: 396,
                    height: 764,
                    child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(children: [
                          Expanded(
                              child: FittedBox(
                                  fit: BoxFit.contain,
                                  child: ClipRRect(
                                      borderRadius: BorderRadius.circular(12),
                                      child: MediaQuery.withNoTextScaling(
                                          child: portrait())))),
                          const SizedBox(height: 12),
                          if (recording)
                            FittedBox(
                                fit: BoxFit.scaleDown,
                                child: Row(children: [
                                  if (sentencesLeft == null) ...[
                                    OutlinedButton(
                                        onPressed: () =>
                                            setState(() => sentencesLeft = 1),
                                        child:
                                            const Text('After this sentence')),
                                    const SizedBox(width: 8),
                                    OutlinedButton(
                                        onPressed: () =>
                                            setState(() => sentencesLeft = 2),
                                        child:
                                            const Text('After next sentence')),
                                  ] else ...[
                                    Text(
                                        sentencesLeft == 1
                                            ? 'Finishing after this sentence'
                                            : 'Finishing after the next sentence',
                                        style: p.style('ui/label', p.action)),
                                    TextButton(
                                        onPressed: () => setState(
                                            () => sentencesLeft = null),
                                        child: const Text('Undo')),
                                  ]
                                ]))
                          else if (phase == _ClipPhase.starting &&
                              reader.usesGeorge)
                            _GeorgeWait(color: p.muted)
                          else
                            Text(
                                error ??
                                    (reader.usesGeorge &&
                                            phase == _ClipPhase.preview
                                        ? reader.managedAudio
                                            ? 'George · Creative · Portrait MP4'
                                            : 'George · Creative · Up to 10,000 characters using your ElevenLabs credits'
                                        : 'Portrait MP4  ·  720 × 1280  ·  Narration only'),
                                style: p
                                    .style('ui/label', p.muted)
                                    .copyWith(fontSize: 13),
                                textAlign: TextAlign.center),
                          const SizedBox(height: 10),
                          Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                TextButton(
                                    onPressed: phase == _ClipPhase.saving
                                        ? null
                                        : () => Navigator.pop(context),
                                    child: Text(
                                        recording || phase == _ClipPhase.ready
                                            ? 'Discard'
                                            : 'Close')),
                                if (phase == _ClipPhase.preview &&
                                    error != null)
                                  Flexible(
                                      child: FilledButton(
                                          onPressed: () =>
                                              Navigator.pop(context, true),
                                          child: const Text('Voice and speed')))
                                else
                                  Flexible(
                                      child: FilledButton.icon(
                                          icon: Icon(
                                              recording
                                                  ? Icons.stop_rounded
                                                  : phase == _ClipPhase.ready
                                                      ? Icons.download_rounded
                                                      : Icons
                                                          .fiber_manual_record,
                                              size: 16),
                                          onPressed: switch (phase) {
                                            _ClipPhase.preview => start,
                                            _ClipPhase.recording => finish,
                                            _ClipPhase.ready => save,
                                            _ => null,
                                          },
                                          label: FittedBox(
                                              fit: BoxFit.scaleDown,
                                              child: Text(label))))
                              ])
                        ]))))));
  }
}
