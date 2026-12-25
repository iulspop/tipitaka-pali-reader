part of 'workspace.dart';

enum _VoicePage {
  playback('Voice and playback', 364),
  voices('Voice and speed', 396),
  eleven('ElevenLabs', 404),
  speed('Reading speed', 386),
  languages('Read aloud', 326),
  ending('Playback mode', 326),
  english('English voices', 396),
  pali('Pāḷi voice', 364),
  fallback('System fallback', 326),
  preview('Voice preview', 396);

  const _VoicePage(this.title, this.width);
  final String title;
  final double width;
}

bool get _playbackReportingEnabled {
  final live = observe('playbackPreference', '');
  if (live == '0' || live == '1') return live == '1';
  final saved = live == 'default'
      ? null
      : Prefs.instance.getBool('reader.playbackStats');
  return saved ??
      (const bool.fromEnvironment('TPR_PLAYBACK_STATS_DEFAULT') &&
          observe('reportingDefault', '') == '1');
}

extension _VoiceMenu on _WorkspaceState {
  bool get _guide =>
      isChantingBook(track?.rows.firstOrNull?.place.book ?? loc.place.book);
  Future<void> _voiceMenu(_VoicePage start, {bool anchored = true}) async {
    if (playing && start != _VoicePage.speed) pause();
    final stack = [start];
    VoicePack? sample;
    void stopPreview() {
      final voice = localVoices[sample];
      if (voice != null && voice.previewing) voice.stop();
    }

    final record = await showGeneralDialog<bool>(
        context: scaffold.currentContext!,
        barrierDismissible: true,
        barrierLabel: 'Dismiss',
        barrierColor: Colors.transparent,
        transitionDuration: const Duration(milliseconds: 100),
        pageBuilder: (c, _, __) => StatefulBuilder(builder: (context, change) {
              final page = stack.last;
              void push(_VoicePage next) {
                if (page == _VoicePage.pali || page == _VoicePage.english) {
                  eleven.stop();
                }
                change(() => stack.add(next));
              }

              void back() {
                if (page == _VoicePage.preview) stopPreview();
                if (page != _VoicePage.speed) eleven.stop();
                change(stack.removeLast);
              }

              void previewVoice(VoicePack pack) {
                sample = pack;
                push(_VoicePage.preview);
                localVoices[pack]!.preview();
              }

              final size = MediaQuery.sizeOf(context);
              final box = anchored
                  ? playerAnchor.currentContext?.findRenderObject()
                      as RenderBox?
                  : null;
              final edge = box?.localToGlobal(Offset(box.size.width, 0));
              final w = math.min(page.width, size.width - 24);
              final bottom = edge == null
                  ? 12.0
                  : math.max(12.0, size.height - edge.dy + 19);
              final night = p.mode == TprMode.night;
              final surface = night ? const Color(0xff231d18) : p.note;
              final panel = Theme(
                  data: p.theme,
                  child: Material(
                      key: ValueKey(page),
                      color: surface,
                      elevation: 10,
                      shadowColor: Colors.black38,
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(18),
                          side: BorderSide(
                              color: night ? const Color(0xff4a3d31) : p.rule)),
                      child: ConstrainedBox(
                          constraints: BoxConstraints(
                              maxHeight:
                                  math.max(0, size.height - bottom - 12)),
                          child: SingleChildScrollView(
                              child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 24),
                                  child: Column(
                                      mainAxisSize: MainAxisSize.min,
                                      crossAxisAlignment:
                                          CrossAxisAlignment.stretch,
                                      children: [
                                        _voiceHeader(
                                            page,
                                            stack.length > 1 ? back : null,
                                            () => Navigator.pop(c)),
                                        if (player && cloudGeorge && !offlineSpeech &&
                                            track != null && narrationStore != null &&
                                            (page == _VoicePage.speed || page == _VoicePage.playback))
                                          _DocumentProgress(narrationStore!, track!.audioPlan.id, completionLabel,
                                              key: ValueKey(track!.audioPlan.id)),
                                        if (page == _VoicePage.speed)
                                          _speedControls()
                                        else
                                          ListenableBuilder(
                                              listenable: Listenable.merge(
                                                  localVoices.values.toList()),
                                              builder: (_, __) => _voiceBody(
                                                  page,
                                                  push,
                                                  change,
                                                  previewVoice,
                                                  sample))
                                      ]))))));
              final playerRect = box == null
                  ? null
                  : box.localToGlobal(Offset.zero) & box.size;
              return Stack(children: [
                Positioned.fill(
                    child: IgnorePointer(
                        child: CustomPaint(
                            painter: _VoiceShade(playerRect, night)))),
                if (edge == null)
                  Center(child: SizedBox(width: w, child: panel))
                else
                  Positioned(
                      left: (edge.dx - w).clamp(12.0, size.width - w - 12),
                      bottom: bottom,
                      width: w,
                      child: panel)
              ]);
            }));
    stopPreview();
    if (start != _VoicePage.speed) eleven.stop();
    if (record == true && mounted && lines.isNotEmpty) {
      if (!player) {
        speaking = lines
            .indexWhere((r) => r.place.key == loc.place.key)
            .clamp(0, lines.length - 1);
        spokenPart = offset = end = 0;
        activeVoice = spokenLanguages.first;
        player = true;
        refresh();
      }
      final settings = await showDialog<bool>(
        context: scaffold.currentContext!,
        barrierDismissible: false,
        builder: (_) => _ReadingClip(this),
      );
      if (settings == true && mounted) voiceSettings();
    }
  }

  Widget _voiceHeader(_VoicePage page, VoidCallback? back, VoidCallback done) {
    return ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 64),
        child: Row(children: [
          if (back != null)
            InkWell(
                key: const ValueKey('Voice back'),
                onTap: back,
                child: SizedBox(
                    width: 24,
                    height: 44,
                    child: Align(
                        alignment: Alignment.centerLeft,
                        child: Semantics(
                            label: 'Back',
                            child: Glyph('Back', color: p.action, size: 18))))),
          Expanded(
              child: Text(page.title,
                  style: p
                      .style('reader/section-mobile', p.action)
                      .copyWith(fontSize: 25))),
          TextButton(
              style: TextButton.styleFrom(
                  padding: EdgeInsets.zero,
                  alignment: Alignment.centerRight,
                  minimumSize: const Size(44, 44)),
              onPressed: done,
              child: Text('Done',
                  style: p.style('ui/label', p.action).copyWith(fontSize: 14)))
        ]));
  }

  Widget _voiceBody(
      _VoicePage page,
      ValueChanged<_VoicePage> push,
      StateSetter change,
      ValueChanged<VoicePack> previewVoice,
      VoicePack? sample) {
    final night = p.mode == TprMode.night;
    final accent = night ? const Color(0xfff2cb8c) : p.action;
    final muted = night ? const Color(0xffb9ac99) : p.muted;
    final tint = night ? const Color(0xff372c21) : p.selected;
    final line = night ? const Color(0xff4a3d31) : p.rule;
    final lang =
        loc.related.isEmpty || loc.language.isNotEmpty ? _speechLanguage : '';
    final translation = lang.isEmpty ? 'English' : languageName(lang);
    final englishCloud = narratorFor('en');
    final paliCloud = narratorFor(TtsPlan.pali);
    final english = englishCloud == null ? installedPack('en') : null;
    final pali = paliCloud == null ? installedPack(TtsPlan.pali) : null;
    final fallback = TtsPlan.paliVoices[paliVoice]?.name ?? 'Kannada';
    final languages = spokenLanguages;
    final read = languages.length > 1
        ? 'Both'
        : languages.first == TtsPlan.pali
            ? 'Pāḷi'
            : translation;
    final choices = [
      'Pāḷi',
      if (lang.isNotEmpty) ...['Both', translation]
    ];
    void select(String label) {
      change(() {
        playbackLanguage = null;
        study?.useAudioHint = false;
        Prefs.ttsLanguages = [
          if (label == 'Both' || label == 'Pāḷi') TtsPlan.pali,
          if (label != 'Pāḷi') lang
        ];
        spokenPart = offset = end = 0;
        activeVoice = spokenLanguages.first;
        refresh();
      });
    }

    Widget ui(String text, {Color? color, double size = 14}) => Text(text,
        style: p.style('ui/label', color ?? accent).copyWith(fontSize: size),
        maxLines: 1,
        overflow: TextOverflow.ellipsis);
    Widget serif(String text, {double size = 18, Color? color}) => Text(text,
        style: p.style('pair/pali', color ?? p.ink).copyWith(fontSize: size),
        maxLines: 1,
        overflow: TextOverflow.ellipsis);
    Widget rule() => Divider(height: 1, thickness: 1, color: line);
    Widget column(List<Widget> children) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: children);
    Widget arrow() => Glyph('Forward', size: 18, color: accent);
    Widget link(_VoicePage next, String value,
            {double height = 49, String? title}) =>
        InkWell(
            onTap: () => push(next),
            child: SizedBox(
                height: height,
                child: Row(children: [
                  Flexible(
                      fit: FlexFit.tight,
                      child: title == null
                          ? serif(next.title,
                              size: next == _VoicePage.voices ? 19 : 18)
                          : ui(title)),
                  if (value.isNotEmpty) ...[
                    ui(value),
                    const SizedBox(width: 8)
                  ],
                  arrow()
                ])));
    Widget option(String name, bool selected, VoidCallback onTap) => Semantics(
        selected: selected,
        child: InkWell(
            onTap: onTap,
            child: SizedBox(
                height: 49,
                child: Row(children: [
                  Expanded(
                      child: serif(name, color: selected ? accent : p.ink)),
                  if (selected) Glyph('Check', color: accent, size: 17)
                ]))));
    Widget options(List<Widget> items) => column([
          for (final item in items) ...[if (item != items.first) rule(), item],
          const SizedBox(height: 13)
        ]);
    Widget summary(String label, String model, _VoicePage next) => Expanded(
        child: InkWell(
            onTap: () => push(next),
            child: SizedBox(
                height: 61,
                child: column([
                  ui(label, color: muted, size: 13),
                  ui(model, size: 15)
                ]))));
    final paliName = paliCloud?.label ?? pali?.model ?? fallback;
    final englishName = englishCloud?.label ?? english?.model ?? 'System voice';
    Widget playButton(VoicePack? pack, _VoicePage details) {
      final voice = localVoices[pack];
      final running = voice?.previewing == true;
      return IconButton(
          tooltip: pack == null
              ? 'Choose voice'
              : running
                  ? 'Stop preview'
                  : 'Preview ${pack.model}',
          style: IconButton.styleFrom(
              backgroundColor: tint,
              foregroundColor: accent,
              minimumSize: const Size.square(38),
              padding: EdgeInsets.zero),
          icon: Glyph(
              pack == null
                  ? 'Settings'
                  : running
                      ? 'Pause'
                      : 'Play',
              color: accent,
              size: 19),
          onPressed: () {
            if (pack == null) {
              push(details);
            } else if (page == _VoicePage.preview) {
              voice!.preview();
            } else {
              previewVoice(pack);
            }
          });
    }

    Widget voiceRow(bool primary) {
      final next = primary ? _VoicePage.pali : _VoicePage.english;
      return SizedBox(
          height: 83,
          child: Row(children: [
            playButton(primary ? pali : english, next),
            const SizedBox(width: 14),
            Expanded(
                child: InkWell(
                    onTap: () => push(next),
                    child: Row(children: [
                      Expanded(
                          child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                            ui(primary ? 'Pāḷi' : 'English',
                                size: 13, color: muted),
                            serif(primary ? paliName : englishName, size: 20)
                          ])),
                      arrow()
                    ]))),
            const SizedBox(width: 16),
            Material(
                color: tint,
                borderRadius: BorderRadius.circular(20),
                child: InkWell(
                    borderRadius: BorderRadius.circular(20),
                    onTap: () => push(_VoicePage.speed),
                    child: SizedBox(
                        width: 91,
                        height: 36,
                        child: Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              ui(_label(primary ? s.speed : Prefs.ttsSpeed)),
                              const SizedBox(width: 7),
                              Glyph('Expand', color: accent, size: 17)
                            ]))))
          ]));
    }

    Widget packRow(VoicePack pack) {
      final voice = localVoices[pack]!;
      final primary = pack.language == TtsPlan.pali;
      final preferred = primary ? pali : english;
      final preferenceKey = 'reader.voice.${pack.language}';
      final size = pack == VoicePack.qwen
          ? '3.08 GB'
          : '${(pack.bytes / 1000000).round()} MB';
      final progress = voice.progress;
      final selected = pack == preferred;
      return column([
        SizedBox(
            height: 86,
            child: Row(children: [
              if (voice.installed) ...[
                playButton(pack, page),
                const SizedBox(width: 12)
              ],
              Expanded(
                  child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                    serif(pack.model, size: 20),
                    ui(primary && selected ? 'Preferred voice' : size,
                        color: muted, size: 13)
                  ])),
              if (progress != null)
                ui(progress == 1
                    ? 'Installing…'
                    : progress == 0
                        ? 'Preparing…'
                        : '${(progress * 100).floor()}%')
              else if (!voice.installed)
                TextButton.icon(
                    icon: const Glyph('Download', size: 18),
                    label: ui('Download'),
                    onPressed: () {
                      if (preferred != null) {
                        Prefs.instance.setString(preferenceKey, preferred.name);
                      }
                      voice.download();
                    })
              else ...[
                if (selected)
                  Glyph('Check', color: accent, size: 17)
                else
                  TextButton(
                      onPressed: () => change(() {
                            eleven.stop();
                            Prefs.instance
                                .remove(Narrator.preference(pack.language));
                            Prefs.instance.setString(preferenceKey, pack.name);
                          }),
                      child: ui('Use')),
                PopupMenuButton<String>(
                    tooltip: 'Manage ${pack.model}',
                    icon: Glyph('More', color: accent, size: 18),
                    onSelected: (_) => voice.remove(),
                    itemBuilder: (_) => [
                          PopupMenuItem(
                              value: 'remove',
                              enabled: !voice.previewing,
                              child: Text('Remove ${pack.model}'))
                        ])
              ]
            ])),
        if (progress != null)
          LinearProgressIndicator(
              value: progress == 1 || progress == 0 ? null : progress),
        if (pack == VoicePack.qwen && !voice.installed)
          Text('Apple silicon · also installs a private Python runtime.',
              style: p.style('ui/label', muted)),
        if (voice.error != null)
          Text(voice.error!, style: p.style('ui/label', accent))
      ]);
    }

    Widget onlineChoices(String language) => _ElevenMenu(
        reader: this, language: language, onChanged: () => change(() {}));

    Widget deviceChoice(String language, String label) => option(
        label,
        narratorFor(language) == null,
        () => change(() {
              eleven.stop();
              Prefs.instance.remove(Narrator.preference(language));
            }));

    Widget followOption() => SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: serif('Follow playback'),
        value: s.followPlayback,
        onChanged: (enabled) => change(() {
              s.followPlayback = enabled;
              if (enabled && player) locatePlayback();
              refresh();
            }));

    if (managedAudio &&
        (page == _VoicePage.playback || page == _VoicePage.voices)) {
      void choose(bool george) => change(() {
            Prefs.instance.setBool('reader.george', george);
            refresh();
          });
      return column([
        if ((lang.isEmpty || lang == 'en') && !offlineSpeech)
          option('George', cloudGeorge, () => choose(true)),
        option('Device voice', !cloudGeorge, () => choose(false)),
        followOption(),
        rule(),
        if (choices.length > 1) link(_VoicePage.languages, read),
        link(
            _VoicePage.speed,
            languages.length > 1 && s.speed != Prefs.ttsSpeed
                ? '${_label(s.speed)} · ${_label(Prefs.ttsSpeed)}'
                : _label(languages.first == TtsPlan.pali
                    ? s.speed
                    : Prefs.ttsSpeed)),
        link(
            _VoicePage.ending,
            switch (ending) {
              _Ending.stop => 'Stop',
              _Ending.section => 'Repeat section',
              _Ending.repeat => 'Repeat',
              _Ending.next => 'Continue'
            }),
        if (!cloudGeorge && languages.contains(TtsPlan.pali))
          link(_VoicePage.fallback, fallback),
        if (widget.enableReadingClips && cloudGeorge && lines.isNotEmpty) ...[
          rule(),
          TextButton(
              onPressed: () =>
                  Navigator.of(scaffold.currentContext!, rootNavigator: true)
                      .pop(true),
              child: const Text('Record reading clip')),
        ],
        const SizedBox(height: 8)
      ]);
    }
    switch (page) {
      case _VoicePage.eleven:
        return _ElevenMenu(reader: this);
      case _VoicePage.playback:
        return column([
          link(_VoicePage.languages, read),
          followOption(),
          link(
              _VoicePage.ending,
              switch (ending) {
                _Ending.stop => 'Stop',
                _Ending.section => 'Repeat section',
                _Ending.repeat => 'Repeat',
                _Ending.next => 'Continue'
              }),
          const SizedBox(height: 5),
          rule(),
          const SizedBox(height: 5),
          link(_VoicePage.voices, '', height: 52),
          if (localVoices.isNotEmpty || elevenAvailable)
            Row(children: [
              summary('Pāḷi', paliName, _VoicePage.pali),
              summary('English', englishName, _VoicePage.english)
            ])
          else
            link(_VoicePage.eleven, 'Explore'),
          if (widget.enableReadingClips && player) ...[
            const SizedBox(height: 8),
            rule(),
            InkWell(
              onTap: () =>
                  Navigator.of(scaffold.currentContext!, rootNavigator: true)
                      .pop(true),
              child: SizedBox(
                  height: 52,
                  child: Row(children: [
                    Expanded(child: serif('Record reading clip')),
                    ui('MP4'),
                    const SizedBox(width: 8),
                    arrow(),
                  ])),
            )
          ]
        ]);
      case _VoicePage.languages:
        return options([
          for (final name in choices)
            option(name == 'Both' ? 'Pāḷi and $translation' : name,
                read == name, () => select(name))
        ]);
      case _VoicePage.ending:
        return options([
          for (final mode in _Ending.values)
            if (supportsEnding(mode))
              option(
                  switch (mode) {
                    _Ending.stop => 'Stop',
                    _Ending.section => 'Repeat this section',
                    _Ending.repeat =>
                      _guide ? 'Repeat this book' : 'Repeat this sutta',
                    _Ending.next => 'Continue to next sutta',
                  },
                  ending == mode,
                  () => change(() {
                        s.prefs.setString(
                            _WorkspaceState.playbackModeKey, mode.name);
                        refresh();
                      }))
        ]);
      case _VoicePage.fallback:
        return options([
          for (final entry in TtsPlan.paliVoices.entries)
            option(entry.value.name, paliVoice == entry.key,
                () => change(() => Prefs.ttsPaliVoice = entry.key))
        ]);
      case _VoicePage.voices:
        return column([
          const SizedBox(height: 6),
          if (choices.length > 1)
            Container(
                height: 42,
                padding: const EdgeInsets.all(3),
                decoration: BoxDecoration(
                    color: p.page, borderRadius: BorderRadius.circular(12)),
                child: Row(children: [
                  for (final name in choices)
                    Expanded(
                        child: Semantics(
                            selected: read == name,
                            child: InkWell(
                                onTap: () => select(name),
                                child: Container(
                                    alignment: Alignment.center,
                                    decoration: BoxDecoration(
                                        borderRadius: BorderRadius.circular(9),
                                        color: read == name
                                            ? (night
                                                ? const Color(0xff5a4129)
                                                : p.selected)
                                            : null),
                                    child: ui(name, color: p.ink)))))
                ])),
          const SizedBox(height: 9),
          if (localVoices.isNotEmpty || elevenAvailable) ...[
            voiceRow(true),
            rule(),
            voiceRow(false),
            rule(),
          ] else ...[
            link(_VoicePage.speed, ''),
            link(_VoicePage.fallback, fallback),
            rule(),
          ],
          if (elevenAvailable &&
              lang == 'en' &&
              (paliCloud != Narrator.george ||
                  englishCloud != Narrator.george ||
                  read != 'Both'))
            TextButton(
                onPressed: () {
                  eleven.stop();
                  for (final language in [TtsPlan.pali, 'en']) {
                    Prefs.instance.setString(
                        Narrator.preference(language), Narrator.george.name);
                  }
                  select('Both');
                },
                child: const Text('Use George for Pāḷi and English')),
          if (widget.enableReadingClips && usesGeorge && lines.isNotEmpty)
            FilledButton(
                onPressed: () =>
                    Navigator.of(scaffold.currentContext!, rootNavigator: true)
                        .pop(true),
                child: const Text('Record reading clip')),
          link(
              _VoicePage.eleven,
              offlineSpeech
                  ? 'Offline'
                  : elevenAvailable
                      ? 'Connected'
                      : 'Connect'),
          const SizedBox(height: 12)
        ]);
      case _VoicePage.pali:
        return column([
          if (elevenAvailable) ...[
            onlineChoices(TtsPlan.pali),
            rule(),
            ui('On device', color: muted, size: 13),
            if (installedPack(TtsPlan.pali) == null)
              deviceChoice(TtsPlan.pali, 'System voice'),
          ],
          for (final pack in [VoicePack.ashoka, VoicePack.pali])
            if (localVoices.containsKey(pack)) ...[
              packRow(pack),
              if (pack == VoicePack.ashoka && !localVoices[pack]!.installed)
                Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Text(
                        'Sinhala pronunciation · runs offline on this device.',
                        style: p.style('ui/label', muted))),
              rule()
            ],
          link(_VoicePage.fallback, fallback),
          Text(
              installedPack(TtsPlan.pali) == null
                  ? 'Used for Pāḷi without an offline voice.'
                  : 'Used when ${installedPack(TtsPlan.pali)!.model} can’t read a line.',
              style: p.style('ui/label', muted)),
          const SizedBox(height: 30)
        ]);
      case _VoicePage.english:
        final packs = [
          VoicePack.supertonic,
          VoicePack.qwen,
          VoicePack.pocket,
          VoicePack.english
        ].where(localVoices.containsKey);
        return column([
          if (elevenAvailable) ...[
            onlineChoices('en'),
            rule(),
            ui('On device', color: muted, size: 13),
            if (installedPack('en') == null) deviceChoice('en', 'System voice'),
          ],
          if (packs.isNotEmpty) ...[
            for (final pack in packs) ...[rule(), packRow(pack)]
          ],
          const SizedBox(height: 12)
        ]);
      case _VoicePage.preview:
        final pack = sample!;
        final voice = localVoices[pack]!;
        return column([
          serif(pack.model, size: 22),
          const SizedBox(height: 8),
          Text('“${pack.sample}”',
              style: p
                  .style('reader/section-mobile', muted)
                  .copyWith(fontSize: 17)),
          const SizedBox(height: 20),
          Row(children: [
            playButton(pack, page),
            const SizedBox(width: 16),
            Expanded(
                child: CustomPaint(
                    size: const Size(double.infinity, 44),
                    painter: _Wave(
                        null,
                        voice.previewing ? voice.previewPosition : 0,
                        accent,
                        p.ink,
                        sample: pack.sample)))
          ]),
          if (voice.error != null) Text(voice.error!),
          const SizedBox(height: 26)
        ]);
      case _VoicePage.speed:
        return _speedControls();
    }
  }
}

class _VoiceShade extends CustomPainter {
  final Rect? player;
  final bool night;
  _VoiceShade(this.player, this.night);
  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()
      ..fillType = PathFillType.evenOdd
      ..addRect(Offset.zero & size);
    if (player != null) {
      path.addRRect(
          RRect.fromRectAndRadius(player!, const Radius.circular(28)));
    }
    canvas.drawPath(path,
        Paint()..color = Colors.black.withValues(alpha: night ? 0.52 : 0.15));
  }

  @override
  bool shouldRepaint(_VoiceShade old) =>
      player != old.player || night != old.night;
}

class _DocumentProgress extends StatefulWidget {
  final NarrationStore store;
  final String id;
  final ValueNotifier<(String, String?)?> label;
  const _DocumentProgress(this.store, this.id, this.label, {super.key});

  @override
  State<_DocumentProgress> createState() => _DocumentProgressState();
}

class _DocumentProgressState extends State<_DocumentProgress> {
  Timer? timer;
  @override
  void initState() {
    super.initState();
    unawaited(refresh());
  }

  Future<void> refresh() async {
    final value = await widget.store.completion(widget.id);
    if (!mounted) return;
    widget.label.value = (widget.id, value);
    if (value?.startsWith('Ready') != true) {
      timer = Timer(Duration(seconds: value == null ? 30 : 10), refresh);
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
      valueListenable: widget.label,
      builder: (_, label, __) {
        if (label == null || label.$1 != widget.id || label.$2 == null) {
          return const SizedBox.shrink();
        }
        return Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Text(label.$2!, style: Theme.of(context).textTheme.bodySmall));
      });
}
