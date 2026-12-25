part of 'workspace.dart';

const _pilotBrowser = kIsWeb && bool.fromEnvironment('TPR_INDEXING_PILOT');

extension _BrowserHistory on _WorkspaceState {
  Location? entry(String? id) {
    if (id == null) return null;
    for (final tab in s.tabs) {
      final index = tab.trail.indexWhere((l) => l.entryId == id);
      if (index < 0) continue;
      s.selected = s.tabs.indexOf(tab);
      tab.index = index;
      s.folded.remove(tab.group);
      return tab.current;
    }
    return null;
  }

  void startHistory() {
    if (!_pilotBrowser) return;
    stopHistory = watchBrowserEntries((id) {
      cursorTimer?.cancel();
      final restored = entry(id);
      if (restored == null) return false;
      browserLocation = restored;
      s.changed();
      return true;
    }, () => s.flush());
    syncHistory(initial: true);
  }

  void syncHistory({bool initial = false, bool cursor = false}) {
    if (!_pilotBrowser || !mounted) return;
    final changed = browserLocation != loc;
    if (!changed && !cursor) return;
    cursorTimer?.cancel();
    browserLocation = loc;
    final work = loc.searching ? null : workRegistry.at(loc.place);
    var url = '/';
    if (loc.searching && loc.page == null && loc.query.trim().isNotEmpty) {
      final filters = {
        if (loc.exact) 'marks': 'exact',
        if (loc.paliOnly) 'lang': 'pi'
        else if (loc.searchLanguage.isNotEmpty) 'lang': loc.searchLanguage,
        if (loc.titlesOnly) 'in': 'titles'
        else if (loc.passagesOnly) 'in': 'passages',
        if (loc.scope.isNotEmpty) 'volume': loc.scope
        else if (loc.searchCollection.isNotEmpty) 'category': loc.searchCollection,
        if (loc.aligned) 'view': 'concordance',
        if (loc.aligned && loc.following) 'sort': 'following',
      };
      url = Uri(path: '/search', queryParameters: {
        'q': loc.query.trim(),
        if (filters.isNotEmpty) 'advanced': '1',
        ...filters,
      }).toString();
    }
    if (work != null && work.published) {
      final route = study?.route;
      final uri =
          route?.work.key == work.key ? route!.uri : Uri(path: work.path);
      // Commas delimit ordered layers and widths in shared links.
      url = uri.toString().replaceAll('%2C', ',');
      if (!initial || route == null) {
        final options = Map.of(uri.queryParameters);
        if (study?.explicit != true && activeSecondary.isNotEmpty) {
          options['primary'] = loc.companionLanguage;
          options['secondary'] = activeSecondary;
        }
        if (route?.from?.key != loc.place.key) {
          for (final key in ['from', 'to', 'mark', 'src', 'sel']) {
            options.remove(key);
          }
        }
        url = Uri(
                path: uri.path,
                queryParameters: options.isEmpty ? null : options,
                fragment: passageAnchor(loc.place))
            .toString();
      }
    }
    if (Uri.base.path.startsWith('/web/read/') && url.startsWith('/read/')) {
      url = '/web$url';
    }
    loc.entryId ??=
        '${DateTime.now().microsecondsSinceEpoch}-${identityHashCode(loc)}';
    writeBrowserEntry(loc.entryId!, url, !initial && changed);
    if (changed) unawaited(s.flush());
  }

  void settleCursor() {
    if (!_pilotBrowser || readingPreviewView != null) return;
    cursorTimer?.cancel();
    cursorTimer = Timer(
        const Duration(milliseconds: 400), () => syncHistory(cursor: true));
  }
}
