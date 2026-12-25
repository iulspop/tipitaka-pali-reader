part of 'workspace.dart';

extension _ReaderChat on _WorkspaceState {
  Passage? _feedbackPassage() {
    if (loc.searching || loc.page != null || lines.isEmpty) return null;
    bool readable(Passage p) =>
        p.pali.trim().isNotEmpty || p.translation.trim().isNotEmpty;
    if (player &&
        speaking >= 0 &&
        speaking < lines.length &&
        readable(lines[speaking])) {
      return lines[speaking];
    }
    // Index zero is the title. A promoted heading can have zero height.
    int? first;
    for (final row in positions.itemPositions.value) {
      final i = row.index - 1;
      if (i < 0 ||
          i >= lines.length ||
          row.itemTrailingEdge <= 0 ||
          row.itemLeadingEdge >= 1 ||
          row.itemTrailingEdge <= row.itemLeadingEdge ||
          !readable(lines[i])) continue;
      if (first == null || i < first) first = i;
    }
    if (first != null) return lines[first];
    // Before layout, use the current address, never a random prefetched row.
    return lines
        .where((p) => p.place.key == loc.place.key && readable(p))
        .firstOrNull;
  }

  void reportCredits() {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      duration: const Duration(seconds: 18),
      content: const Text('TPR has run out of narration credits. New recordings are paused. Using device speech for missing passages.'),
      action: SnackBarAction(
        label: 'Report issue',
        onPressed: () => openConversation(creditReport: true),
      ),
    ));
  }

  void openConversation({bool creditReport = false}) {
    if (!mounted) return;
    if (!readerChatAvailable) {
      message('Messaging is unavailable. Please refresh the reader.');
      return;
    }
    unawaited(s.prefs.setBool('reader.chat.seen', true));
    final selection = selectedQuote?.trim();
    final quote = selection != null && selection.isNotEmpty ? selection : null;
    final line = quote == null ? _feedbackPassage() : null;
    final passage = quote ??
        [line?.pali, line?.translation]
            .whereType<String>()
            .where((s) => s.trim().isNotEmpty)
            .join('\n');
    final context = <String, Object>{
      'theme': p.mode.name,
      if (creditReport) 'creditReport': true,
      'title': loc.searching ? '' : loc.title,
      'passage': passage.runes.take(1300).map(String.fromCharCode).join(),
      if (line != null) 'location': line.place.key,
      'details': [
        if (player && lastNarrator != null) 'Voice · $lastNarrator',
        if (player) 'Languages · ${spokenLanguages.join(' / ')}',
        if (player)
          'Speed · ${activeVoice == TtsPlan.pali ? s.speed : Prefs.ttsSpeed}×',
        'Layout · ${loc.layout.name}',
      ].join('\n'),
    };
    selectedQuote = null;
    showReaderChat(
        jsonEncode(context),
        player && (lastNarrator?.contains('George') ?? false)
            ? recentSpeech?.excerpt
            : null);
    refresh();
  }

  Widget chatButton({bool compact = false}) {
    final label = !compact && !(s.prefs.getBool('reader.chat.seen') ?? false);
    return ValueListenableBuilder<bool>(
        valueListenable: chatUnread,
        builder: (context, unread, _) {
          final icon = Badge(
              isLabelVisible: unread,
              backgroundColor: p.action,
              child: Icon(Icons.chat_bubble_outline_rounded,
                  size: compact ? 21 : 24,
                  color: compact ? p.action : p.inverse));
          return Tooltip(
              message: unread ? 'New reply from Iuliu' : 'Message Iuliu',
              child: Material(
                  color: compact ? Colors.transparent : p.bar,
                  elevation: compact ? 0 : 4,
                  shape: const StadiumBorder(),
                  clipBehavior: Clip.antiAlias,
                  child: InkWell(
                      onTap: openConversation,
                      child: SizedBox(
                          height: compact ? 44 : 52,
                          width: compact
                              ? 44
                              : label
                                  ? 136
                                  : 52,
                          child: Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                icon,
                                if (label) ...[
                                  const SizedBox(width: 10),
                                  Text('Feedback',
                                      style: p.style('ui/body', p.inverse))
                                ]
                              ])))));
        });
  }
}
