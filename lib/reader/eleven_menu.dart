part of 'workspace.dart';

class _ElevenMenu extends StatefulWidget {
  final _WorkspaceState reader;
  final String? language;
  final VoidCallback? onChanged;
  const _ElevenMenu({required this.reader, this.language, this.onChanged});
  @override
  State<_ElevenMenu> createState() => _ElevenMenuState();
}

class _ElevenMenuState extends State<_ElevenMenu> {
  _WorkspaceState get reader => widget.reader;
  ElevenReader get engine => reader.eleven;
  final keyInput = TextEditingController();
  Narrator? preview;
  String? error;
  int ticket = 0;

  @override
  void dispose() {
    ticket++;
    keyInput.clear();
    keyInput.dispose();
    super.dispose();
  }

  void reset() {
    ticket++;
    engine.stop();
    error = null;
    preview = null;
  }

  void connect() {
    final key = keyInput.text.trim();
    if (key.isEmpty || RegExp(r'\s').hasMatch(key)) {
      setState(() => error = 'Paste your personal ElevenLabs key.');
      return;
    }
    setState(() {
      reset();
      engine.connect(key);
      keyInput.clear();
    });
  }

  Future<void> listen(Narrator voice) async {
    final stop = preview == voice;
    setState(() {
      reset();
      if (!stop) preview = voice;
    });
    if (stop) return;
    final current = ticket;
    try {
      if (engine.connected) {
        final pali = widget.language == TtsPlan.pali;
        if (!mounted || current != ticket || !engine.connected) return;
        await engine.speak(voice,
            pali ? 'Sabbe sattā sukhitā hontu.' : 'May all beings be happy.',
            pali: pali,
            chanting: reader.reciting,
            rate: 1,
            highlight: (_, __) {});
      } else {
        await engine.demo(voice);
      }
    } catch (e) {
      if (mounted && current == ticket) {
        error = e is ElevenError ? e.message : 'Preview unavailable.';
      }
    } finally {
      if (mounted && current == ticket) setState(() => preview = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = reader.p;
    final label =
        p.style('ui/label', p.muted).copyWith(fontSize: 13, height: 1.4);
    final action = label.copyWith(color: p.action);
    final language = widget.language;
    final selected = language == null ? null : reader.narratorFor(language);
    if (reader.offlineSpeech) {
      return Padding(
          padding: const EdgeInsets.only(bottom: 24),
          child: Text(
              'ElevenLabs needs an internet connection. Turn off offline reading to use it.',
              style: label));
    }
    return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (language != null || !engine.connected) ...[
            Text(language == null ? 'Free voice demos' : 'ElevenLabs',
                style: label),
            const SizedBox(height: 6),
            for (final v in Narrator.values)
              Row(children: [
                IconButton(
                    tooltip:
                        preview == v ? 'Stop preview' : 'Preview ${v.label}',
                    onPressed: () => listen(v),
                    icon: Glyph(preview == v ? 'Pause' : 'Play',
                        color: p.action, size: 18)),
                const SizedBox(width: 6),
                Expanded(
                    child: Semantics(
                        selected: v == selected,
                        child: InkWell(
                            onTap: () {
                              if (language == null) {
                                listen(v);
                                return;
                              }
                              setState(reset);
                              Prefs.instance.setString(
                                  Narrator.preference(language), v.name);
                              widget.onChanged!();
                            },
                            child: Padding(
                                padding:
                                    const EdgeInsets.symmetric(vertical: 8),
                                child: Row(children: [
                                  Expanded(
                                      child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                        Text(v.label,
                                            style: p
                                                .style(
                                                    'pair/pali',
                                                    v == selected
                                                        ? p.action
                                                        : p.ink)
                                                .copyWith(fontSize: 19)),
                                        Text(
                                            engine.custom(v) != null
                                                ? '${v.description} · Custom'
                                                : v.description,
                                            style: label),
                                      ])),
                                  if (v == selected)
                                    Glyph('Check', color: p.action, size: 17)
                                ])))))
              ]),
            if (language != null)
              Text(
                  'George uses credits for up to 10,000 characters at once. Select George for both languages to narrate them together.',
                  style: label),
            if (language == 'en')
              Text(
                  'English uses the stock or custom voice. Pronunciation presets apply to Pāḷi only.',
                  style: label),
            if (selected != null)
              Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton(
                      onPressed: () async {
                        setState(reset);
                        await showDialog<void>(
                            context: context,
                            builder: (_) => _ChantSample(engine, selected));
                        if (mounted) setState(() {});
                      },
                      child: Text('Customize ${selected.label}')))
          ],
          if (error != null)
            Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(error!, style: action)),
          if (language == null && engine.connected) ...[
            const SizedBox(height: 6),
            Text(
                'Choose a voice separately for Pāḷi and English under Voice and speed. George generates up to 10,000 characters at once. Other voices prepare up to two sentences ahead. Previews also use credits.',
                style: label),
            Row(children: [
              Expanded(child: Text('Enabled for this session', style: action)),
              TextButton(
                  onPressed: () => setState(() {
                        reset();
                        engine.disconnect();
                      }),
                  child: const Text('Disconnect'))
            ])
          ] else if (language == null) ...[
            const SizedBox(height: 6),
            Text(
                'Add your key to include ElevenLabs in each voice list. Only selected languages send text and use credits. The key stays in memory until you disconnect or reload.',
                style: label),
            const SizedBox(height: 12),
            TextField(
                controller: keyInput,
                obscureText: true,
                autocorrect: false,
                enableSuggestions: false,
                enableIMEPersonalizedLearning: false,
                onSubmitted: (_) => connect(),
                style: label.copyWith(color: p.ink),
                decoration: const InputDecoration(
                    hintText: 'Personal API key',
                    isDense: true,
                    border: OutlineInputBorder())),
            const SizedBox(height: 8),
            Wrap(alignment: WrapAlignment.spaceBetween, children: [
              TextButton(
                  onPressed: () => launchUrl(Uri.parse(
                      'https://elevenlabs.io/app/developers/api-keys')),
                  child: const Text('Get a key')),
              FilledButton(
                  onPressed: connect, child: const Text('Use ElevenLabs'))
            ])
          ],
          const SizedBox(height: 15)
        ]);
  }
}

class _ChantSample extends StatefulWidget {
  final ElevenReader engine;
  final Narrator preset;
  const _ChantSample(this.engine, this.preset);

  @override
  State<_ChantSample> createState() => _ChantSampleState();
}

class _ChantSampleState extends State<_ChantSample> {
  final name = TextEditingController();
  final id = TextEditingController();
  bool consent = false, busy = false, recording = false;
  String? filename, status;
  List<int>? bytes;

  @override
  void initState() {
    super.initState();
    id.text = widget.engine.custom(widget.preset) ?? '';
  }

  @override
  void dispose() {
    name.dispose();
    id.dispose();
    super.dispose();
  }

  Future<void> pick() async {
    try {
      final result = await FilePicker.platform.pickFiles(
          type: FileType.custom,
          allowedExtensions: const ['wav', 'mp3', 'm4a'],
          withData: true);
      if (!mounted || result == null) return;
      final file = result.files.single;
      setState(() {
        consent = false;
        bytes = file.size <= ElevenReader.sampleLimit ? file.bytes : null;
        filename = bytes == null ? null : file.name;
        status = bytes == null ? 'Choose a readable file up to 20 MB.' : null;
      });
    } catch (_) {
      if (mounted) setState(() => status = 'Could not open the recording.');
    }
  }

  Future<void> apply() async {
    setState(() {
      busy = true;
      status = null;
    });
    try {
      if (recording) {
        final created = await widget.engine.createVoice(
            name.text, filename!.split('.').last.toLowerCase(), bytes!,
            consent: consent);
        if (!mounted) return;
        id.text = created.id;
        recording = false;
        bytes = null;
        filename = null;
        consent = false;
        if (created.verify) {
          setState(() => status =
              'Complete verification in ElevenLabs before using this voice. Keep the ID to reconnect later.');
          return;
        }
      }
      widget.engine.assign(widget.preset, id.text.trim());
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() => status = e is ElevenError
            ? e.message
            : 'Check My Voices in ElevenLabs before retrying.');
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    return PopScope(
        canPop: !busy,
        child: AlertDialog(
            backgroundColor: p.note,
            title: Text(widget.preset.label,
                style: p.style('reader/section-mobile', p.action)),
            content: SizedBox(
                width: 320,
                child: SingleChildScrollView(
                    child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                      Text('Stock voice · ${widget.preset.stockName}',
                          style: p.style('ui/label', p.muted)),
                      if (!recording) ...[
                        Text(
                            'Use a voice from your ElevenLabs account for this preset until you disconnect.',
                            style: p.style('ui/label', p.muted)),
                        TextField(
                            controller: id,
                            enabled: !busy,
                            autocorrect: false,
                            decoration:
                                const InputDecoration(labelText: 'Voice ID')),
                        TextButton(
                            onPressed: busy
                                ? null
                                : () => launchUrl(Uri.parse(
                                    'https://elevenlabs.io/app/voice-lab')),
                            child: const Text('Open My Voices')),
                        TextButton(
                            onPressed: busy
                                ? null
                                : () => setState(() {
                                      recording = true;
                                      status = null;
                                    }),
                            child: const Text('Create from a recording')),
                        if (widget.engine.custom(widget.preset) != null)
                          TextButton(
                              onPressed: busy
                                  ? null
                                  : () {
                                      widget.engine.assign(widget.preset, null);
                                      Navigator.pop(context);
                                    },
                              child: Text('Restore ${widget.preset.stockName}'))
                      ] else ...[
                        Text(
                            'Use a clear solo chant without music. The voice may capture the chanter’s sound, but melody and rhythm can vary.',
                            style: p.style('ui/label', p.muted)),
                        TextField(
                            controller: name,
                            enabled: !busy,
                            decoration:
                                const InputDecoration(labelText: 'Voice name')),
                        TextButton(
                            onPressed: busy ? null : pick,
                            child: Text(filename ?? 'Choose MP3, WAV or M4A',
                                overflow: TextOverflow.ellipsis)),
                        Text(
                            'Creating a voice uploads this file to ElevenLabs and saves the clone in your account. Requires Instant Voice Cloning and a key with voice creation access.',
                            style: p.style('ui/label', p.muted)),
                        CheckboxListTile(
                            value: consent,
                            contentPadding: EdgeInsets.zero,
                            controlAffinity: ListTileControlAffinity.leading,
                            title: Text(
                                'I have the recording rights and the chanter’s permission to clone this voice.',
                                style: p.style('ui/label', p.ink)),
                            onChanged: busy
                                ? null
                                : (v) => setState(() => consent = v == true))
                      ],
                      if (status != null)
                        Text(status!, style: p.style('ui/label', p.action)),
                      if (busy) const LinearProgressIndicator()
                    ]))),
            actions: [
              TextButton(
                  onPressed: busy ? null : () => Navigator.pop(context),
                  child: const Text('Cancel')),
              FilledButton(
                  onPressed: busy || (recording && (!consent || bytes == null))
                      ? null
                      : apply,
                  child: Text(recording ? 'Upload and create' : 'Use voice'))
            ]));
  }
}
