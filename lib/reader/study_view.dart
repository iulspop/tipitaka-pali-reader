part of 'workspace.dart';

/// Presentation belongs to the incoming location, never to the user's defaults.
class _StudyView {
  final ReadingAddress route;
  final List<String> layers;
  final List<int> widths;
  final String layout;
  final Script? script;
  final Map<String, String> revisions;
  final Map<String, String> extra;
  final List<Map> spans;
  final String status;
  bool dismissed = false;
  bool useAudioHint = true;
  List<String>? get audioHint {
    final requested = route.options['listen'];
    if (!useAudioHint || requested == null) return null;
    return requested
        .split(',')
        .map((l) => l == 'pi' ? TtsPlan.pali : l)
        .toList();
  }

  _StudyView(this.route, Map data)
      : status = data['status'],
        layers = List<String>.from(data['languages']),
        layout = data['layout'],
        widths = List<int>.from(data['widths']),
        extra = Map<String, String>.from(data['extra'] ?? {}),
        script = routeScripts[route.options['script']?.toLowerCase()],
        spans = List<Map>.from(data['spans']),
        revisions = Map<String, String>.from(data['revisions']);

  bool get explicit =>
      route.language != null ||
      route.options.containsKey('listen') ||
      route.options.containsKey('sel') ||
      route.options.keys.any((key) =>
          const {'primary', 'secondary', 'layout', 'widths'}.contains(key));
  bool get parallel => layout == 'columns' || layout == 'split';

  void apply(Location location) {
    if (!explicit) return;
    location
      ..standalone = true
      ..layout = layers.length > 1 ? Layout.interleaved : Layout.single
      ..related = ''
      ..language = layers.first == 'pi' ? '' : layers.first
      ..companionLanguage = layers.length > 1 ? layers[1] : ''
      ..companion = null;
  }

  Iterable<(int, int)> marks(Passage line, String language) sync* {
    if (dismissed) return;
    final text = language.isEmpty ? line.pali : line.translation;
    for (final mark in spans) {
      if (mark['id'] == passageAnchor(line.place) &&
          mark['lang'] == (language.isEmpty ? 'pi' : language) &&
          mark['text'] == text) {
        yield (mark['left'] as int, mark['right'] as int);
      }
    }
  }
}

extension _StudyPresentation on _WorkspaceState {
  _StudyView? get study => studyLocations[loc];

  Uri? passageLink(Mark mark) {
    final view = study;
    final work = workRegistry.at(mark.place);
    if (work == null || !work.published) return null;
    final anchor = passageAnchor(mark.place);
    // Fragments alone never reach the preview server. Give long volumes
    // a server-visible start too, retaining the fragment for older clients.
    final plain = Uri.https(readerShareHost, work.path,
        work.key.startsWith('vol/') ? {'from': anchor} : null)
        .replace(fragment: anchor);
    if (mark.excerpt.isEmpty || mark.document) return plain;
    final selections = mark.spans.isNotEmpty
        ? mark.spans
        : {
            '${mark.place.key}/${mark.language}': [
              mark.start,
              mark.start + mark.excerpt.length
            ]
          };
    if (selections.length > 32) return plain;
    final parts = <Map<String, Object>>[];
    for (final entry in selections.entries) {
      final key = entry.key.split('/');
      final passage =
          lines.where((line) => line.place.key == key.first).firstOrNull;
      if (passage == null || !work.contains(passage.place)) {
        return plain;
      }
      final lang = key.last.isEmpty ? 'pi' : key.last;
      final value = lang == 'pi'
          ? passage.pali
          : lang == activeSecondary
              ? extraTranslation(passage) ?? ''
              : passage.translation;
      final bounds = entry.value;
      if (bounds.first < 0 ||
          bounds.last > value.length ||
          bounds.first >= bounds.last) {
        return plain;
      }
      final selected = value.substring(bounds.first, bounds.last);
      if (!mark.excerpt.contains(selected) &&
          !(lang == 'pi' && mark.excerpt.contains(tightenPaliQuotes(selected)))) {
        return plain;
      }
      parts.add({
        'id': passageAnchor(passage.place),
        'lang': lang,
        'text': value,
        'start': bounds.first,
        'end': bounds.last
      });
    }
    if (kIsWeb &&
        view != null &&
        view.route.work.key == work.key &&
        parts.every((part) => view.revisions.containsKey(part['lang']))) {
      final result = readingSelectionLink(jsonEncode(parts));
      if (result != null) return Uri.parse(result);
    }
    // In-app navigation has no server snapshot. Bind each range to the
    // exact source line and count Unicode scalars in its original spelling.
    if (parts.isEmpty || parts.length > 32) return plain;
    final selectors = <String>[];
    final translations = <String>{};
    for (final part in parts) {
      final value = part['text'] as String;
      final lang = part['lang'] as String;
      if (lang != 'pi') translations.add(lang);
      int point(String k) => value.substring(0, part[k] as int).runes.length;
      final digest =
          sha256.convert(utf8.encode(value)).toString().substring(0, 40);
      selectors.add(
          "${part['id']}:$lang:${point('start')}-${point('end')}:line-$digest");
    }
    if (translations.length > 2) return plain;
    final first = parts.first['id'] as String;
    final link = plain.replace(fragment: first, queryParameters: {
      'from': first,
      'sel': selectors.join(','),
      if (translations.isNotEmpty) 'primary': translations.first,
      if (translations.length == 2) 'secondary': translations.last,
    });
    return fitsReaderLink(link) ? link : plain;
  }

  void configureStudy(Place target) {
    final raw = readingPreviewView;
    if (raw == null) return;
    final data = jsonDecode(raw) as Map;
    final route = ReadingAddress.parse(Uri.parse(data['url'] as String));
    if (route == null || !route.work.contains(target)) return;
    final view = _StudyView(route, data)..dismissed = data['dismissed'] == true;
    studyLocations[loc] = view;
    loc.progress = 0;
    view.apply(loc);
  }

  String get activeSecondary {
    if (loc.layout != Layout.interleaved ||
        loc.language.isNotEmpty ||
        loc.related.isNotEmpty ||
        loc.companionLanguage.isEmpty) {
      return '';
    }
    final view = study;
    if (view != null && view.explicit) {
      return view.layers.length == 3 ? view.layers.last : '';
    }
    final lang = s.secondaryTranslation;
    return lang != loc.companionLanguage && documentLanguages.contains(lang)
        ? lang
        : '';
  }

  String? extraTranslation(Passage row) =>
      study?.extra[passageAnchor(row.place)] ?? additionalText[row];

  List<(int, int, Mark)> annotationsFor(Passage row, String edition) => [
        for (final m in s.saved)
          if (m.rangeFor(row.place, edition) case final range?)
            (range.$1, range.$2, m)
      ];

  // Only offer to keep a shared selection if all its original offsets still
  // identify the verified wording in the loaded reader.
  Mark? sharedMark(List<Map> spans) {
    final result = _PassageQuote();
    final byId = {for (final row in lines) passageAnchor(row.place): row};
    for (final span in spans) {
      final row = byId[span['id']];
      if (row == null) return null;
      final lang = span['lang'] == 'pi' ? '' : span['lang'] as String;
      final text = lang.isEmpty
          ? row.pali
          : lang == activeSecondary
              ? extraTranslation(row)
              : row.translation;
      final start = span['left'] as int, end = span['right'] as int;
      if (text == null ||
          text != span['text'] ||
          start < 0 ||
          end > text.length ||
          start >= end ||
          result.spans.containsKey('${row.place.key}/$lang')) {
        return null;
      }
      result.add(row, lang, text.substring(start, end), start, end);
    }
    return result.spans.isEmpty ? null : result.asMark(loc.title);
  }

  Widget sharedActions(_StudyView view) {
    final quote = sharedMark(view.spans);
    final link = hasClipEditor && quote != null ? quoteLink(quote) : null;
    void dismiss() {
      view.dismissed = true;
      refresh();
    }

    return Padding(
        padding: const EdgeInsets.only(top: 12),
        child: Wrap(
            spacing: 12,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              if (quote != null)
                FilledButton.icon(
                    onPressed: () {
                      dismiss();
                      keepHighlight(quote, markFields(quote));
                    },
                    icon: Glyph('Highlight', color: p.page, size: 17),
                    label: const Text('Keep highlight')),
              if (quote != null && link != null)
                TextButton.icon(
                    onPressed: () => previewClip(link, quote, 'selection'),
                    icon: const Icon(Icons.movie_outlined, size: 18),
                    label: const Text('Clip')),
              TextButton(onPressed: dismiss, child: const Text('Dismiss')),
            ]));
  }

  Widget studyRow(
      Passage passage, int index, List<Widget> cells, double available) {
    final view = study;
    Widget vertical() =>
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: cells);
    final secondary = activeSecondary;
    if (secondary.isNotEmpty) {
      final text = extraTranslation(passage);
      if (cells.length == 1) cells.add(const SizedBox.shrink());
      final parallel = view?.parallel == true && available >= 880;
      cells.add(text == null || text.isEmpty
          ? const SizedBox.shrink()
          : Padding(
              padding: EdgeInsets.only(
                  top: 6, left: parallel || s.centerText ? 0 : 15),
              child: _Line(
                  text: text,
                  center: s.centerText,
                  order: index * 3 + 2,
                  script: Script.roman,
                  railInset: null,
                  selected: -1,
                  speaking: null,
                  onWord: null,
                  onRead: null,
                  onHover: null,
                  onLeave: hidePreview,
                  annotations: annotationsFor(passage, secondary),
                  marks: readerMarks(
                      Passage(passage.place, passage.pali, translation: text),
                      secondary),
                  onSelection: (value, start) =>
                      selection(passage, value, start, language: secondary),
                  style: alongsideStyle.copyWith(
                      fontFamily: ScriptFonts.translationFamily(secondary) ??
                          'TPR Serif',
                      fontStyle:
                          ScriptFonts.translationFamily(secondary) == null
                              ? FontStyle.italic
                              : FontStyle.normal))));
    }
    if (view == null || loc.layout != Layout.interleaved) return vertical();
    if (view.parallel &&
        available >= 880 &&
        cells.length == view.widths.length) {
      return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        for (final (i, cell) in cells.indexed)
          Expanded(
              flex: view.widths[i],
              child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  child: cell))
      ]);
    }
    return vertical();
  }
}
