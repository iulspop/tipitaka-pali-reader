part of 'workspace.dart';

extension _PreviewHandoff on _WorkspaceState {
  Future<void> handoffPreview(Future<void> initialLoad) async {
    await initialLoad;
    final original = widget.initialPlace;
    if (!mounted || original == null || error != null) {
      finishReadingPreview(false);
      return;
    }
    final work = workRegistry.at(original);
    if (work == null) return finishReadingPreview(false);
    var ticket = revision;
    var expected = original;
    var progress = 0.0;
    var frames = 0;
    String? previewTicket;
    (int, double, double, Size)? geometry;
    while (mounted && ticket == revision) {
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted || ticket != revision) break;
      final cursor = readingPreviewCursor();
      if (cursor == null) return;
      if (cursor.dismissed && study?.dismissed == false) {
        study!.dismissed = true;
        refresh();
        geometry = null;
        continue;
      }
      if (previewTicket != cursor.ticket) {
        previewTicket = cursor.ticket;
        geometry = null;
      }
      if (cursor.hold) {
        geometry = null;
        await Future<void>.delayed(const Duration(milliseconds: 120));
        continue;
      }
      final next = cursor.anchor.isEmpty
          ? original
          : ReadingAddress.parse(Uri(path: work.path, fragment: cursor.anchor))
              ?.from;
      if (next == null) break;
      if (next.key != expected.key ||
          (progress - cursor.progress).abs() > .01) {
        expected = next;
        progress = cursor.progress;
        loc.place = next;
        loc.progress = progress;
        final load = reload();
        ticket = revision;
        await load;
        if (error != null) break;
        frames = 0;
        geometry = null;
        continue;
      }
      // PositionedList publishes geometry after layout. A loading frame
      // alone does not prove that the requested text is on screen.
      final index = lines.indexWhere((p) => p.place.key == expected.key);
      if (++frames > 120 || index < 0) break;
      final row = positions.itemPositions.value
          .where((item) =>
              (item.index == index + 1 ||
                  (index == 0 &&
                      item.index == 0 &&
                      promotedHeading == lines.first)) &&
              item.itemLeadingEdge < 1 &&
              item.itemTrailingEdge > 0)
          .firstOrNull;
      if (row == null) {
        geometry = null;
        continue;
      }
      final current = (
        row.index,
        row.itemLeadingEdge,
        row.itemTrailingEdge,
        MediaQuery.sizeOf(context)
      );
      final stable = geometry == current;
      geometry = current;
      if (frames >= 3 && stable) {
        if (readingPreviewCursor() != cursor) continue;
        // The heading and first row can both be visible at the opening.
        // Commit the verified target before subsequent scroll notifications.
        loc.place = expected;
        loc.progress = progress;
        // The preview can hand a deliberate save to the reader. Only save a
        // range checked against the loaded text. Incoming URLs alone never save.
        final intent = cursor.intent;
        if (intent != null && intent.startsWith('highlight:')) {
          final spans = List<Map>.from(jsonDecode(intent.substring(10)));
          final quote = sharedMark(spans);
          if (quote == null) {
            message('Could not match the highlight. Select the passage again.');
          } else {
            keepHighlight(quote, markFields(quote));
          }
        }
        finishReadingPreview(true);
        if (cursor.intent == 'appearance') appearance();
        if (cursor.intent == 'library') toggleLibrary();
        if (cursor.intent == 'sections') nearby();
        if (cursor.intent == 'voice') unawaited(_voiceMenu(_VoicePage.playback, anchored: false));
        if (cursor.intent == 'tabs') tabs();
        if (cursor.intent == 'feedback') openConversation();
        if (cursor.intent == 'more') more();
        if (intent == 'layout') layoutMenu();
        if (intent == 'bookmark') save('Bookmark');
        if (intent == 'new-tab') s.search(newTab: true);
        if (intent == 'close-tab') s.close(s.tab);
        if (intent == 'back' && s.canBack) back();
        if (intent == 'library-settings') {
          librarySettingsKey.currentState?.showButtonMenu();
        }
        if (intent != null && intent.startsWith('companion:')) {
          final doc = section?.libraryEntry;
          final index = int.tryParse(intent.substring('companion:'.length));
          final ref = index == null || index < 0
              ? null
              : corpus.related(original.book).elementAtOrNull(index);
          if (doc != null && doc.place?.book == original.book && ref != null) {
            unawaited(openLibraryCompanion(doc, ref, _TabTarget.current));
          }
        }
        if (expected.key != original.key) syncHistory(cursor: true);
        unawaited(s.flush());
        if (study?.status == 'unavailable') {
          message(
              'The wording has changed. Showing the passage without a highlight.');
        }
        return;
      }
    }
    finishReadingPreview(false);
  }
}
