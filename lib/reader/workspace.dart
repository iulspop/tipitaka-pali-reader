import '../observability/operation.dart';
import 'dart:ui' as ui;
import 'clip_audio.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:file_picker/file_picker.dart' show FilePicker, FileType;
import 'package:window_manager/window_manager.dart'
    show windowManager, TitleBarStyle;
import 'package:flutter/semantics.dart' show OrdinalSortKey;
import 'package:flutter/rendering.dart'
    show RenderRepaintBoundary, ScrollDirection, SelectedContent, RenderEditable, RenderParagraph, RenderProxyBox;
import 'dart:async';
import 'dart:convert';
import 'package:crypto/crypto.dart' show sha256;
import 'recent_speech.dart';
import 'script_fonts.dart';
import 'package:flutter/foundation.dart' show defaultTargetPlatform, kIsWeb;
import 'dart:io' show Platform;
import 'cloud_corpus.dart';
import 'cloud_audio.dart';
import 'passage_actions.dart';
import 'narration_store.dart';
import 'reflections.dart';
import 'offline_packs.dart';
import 'dart:math' as math;
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:share_plus/share_plus.dart';
import 'package:scrollable_positioned_list/scrollable_positioned_list.dart';
import 'package:flutter_widget_from_html_core/flutter_widget_from_html_core.dart';
import 'native_reader.dart' if (dart.library.js_interop) 'browser_reader.dart';
export 'native_reader.dart' if (dart.library.js_interop) 'browser_reader.dart'
    show ReaderHome;
import '../services/language_names.dart';
import '../services/prefs.dart';
import '../utils/pali_script.dart';
import '../utils/pali_script_converter.dart';
import '../utils/font_utils.dart';
import 'appearance.dart';
import 'reader_info.dart';
import 'corpus.dart';
import 'reading_address.dart';
import 'pali_quotes.dart';
import 'native_link.dart' show originalAppLink;
import 'route_scripts.dart';
import 'library_names.dart';
import 'session.dart';
import '../services/tts/tts_plan.dart';
import 'speech_map.dart';
import 'voice.dart';
import 'eleven.dart';
import 'eleven_native.dart' if (dart.library.js_interop) 'eleven_web.dart';
import 'package:url_launcher/url_launcher.dart' show launchUrl;
import 'native_voice.dart' if (dart.library.js_interop) 'browser_voice.dart';
import 'windows.dart';
import 'tpr_design_tokens.dart';

part 'navigation.dart';
part 'reader_chat.dart';
part 'lacquer.dart';
part 'tab_search.dart';
part 'tab_shortcuts.dart';
part 'discovery.dart';
part 'mobile_library.dart';
part 'mobile_tabs.dart';
part 'mobile_search.dart';
part 'document_find.dart';
part 'page_find.dart';
part 'floating_contents.dart';
part 'palette.dart';
part 'new_tab.dart';
part 'reading.dart';
part 'preview_handoff.dart';
part 'browser_history.dart';
part 'study_view.dart';
part 'passage_selection.dart';
part 'document_scrollbar.dart';
part 'tools.dart';
part 'bookmarks.dart';
part 'listening.dart';
part 'reading_clip.dart';
part 'voice_menu.dart';
part 'eleven_menu.dart';
part 'reader_menus.dart';
part 'footnotes.dart';
part 'desktop_entry.dart';
part 'dictionary_margin.dart';

bool get _isMacOS =>
    kIsWeb ? defaultTargetPlatform == TargetPlatform.macOS : Platform.isMacOS;
bool get _isWindows => kIsWeb
    ? defaultTargetPlatform == TargetPlatform.windows
    : Platform.isWindows;
bool get _isLinux =>
    kIsWeb ? defaultTargetPlatform == TargetPlatform.linux : Platform.isLinux;

/// Retain a link delivered during startup until the corpus is attached.
final pendingReaderLink =
    ValueNotifier<({ReadingAddress? address, String book, int page, String excerpt})?>(null);

List<String> readerLanguages(Corpus corpus) =>
    corpus is CloudCorpus ? corpus.languages : installedReaderLanguages;

const readerAudioUrl = String.fromEnvironment('TPR_AUDIO_URL',
    defaultValue: 'https://tpr-audio.polyanova.workers.dev');

class Workspace extends StatefulWidget {
  final bool enableReadingClips;
  final String audioUrl;
  final Corpus corpus;
  final Place? initialPlace;
  final ReaderVoice? Function(VoicePack) voiceFactory;
  final ElevenReader Function() elevenFactory;
  const Workspace(
      {required this.corpus,
      this.enableReadingClips = false,
      this.audioUrl = '',
      this.initialPlace,
      this.voiceFactory = createLocalVoice,
      this.elevenFactory = createEleven,
      super.key});
  @override
  State<Workspace> createState() => _WorkspaceState();
}

class _WorkspaceState extends State<Workspace> with WidgetsBindingObserver {
  Corpus get corpus => widget.corpus;
  Timer? cursorTimer;
  VoidCallback? stopHistory;
  Location? browserLocation;
  late final s = Session(Prefs.instance, window: ReaderWindows.secondary,
      localTrail: _pilotBrowser ? browserTrail : null,
      saveTrail: _pilotBrowser ? saveBrowserTrail : null);
  Location get loc => s.current;
  List<String> get documentLanguages =>
      isChantingBook(loc.place.book) ? const ['en'] : readerLanguages(corpus);
  final tabSearchKey = GlobalKey();
  final librarySettingsKey = GlobalKey<PopupMenuButtonState<_LibraryAction>>();
  final scaffold = GlobalKey<ScaffoldState>();
  final addressAnchor = GlobalKey();
  final menuAnchors = {
    for (final key in ['Reading layout', 'Appearance', 'Bookmark', 'More'])
      key: GlobalKey()
  };
  double get baseMargin => wide && loc.layout != Layout.split ? 38 : 25;
  bool paletteOpen = false, tabSearchOpen = false;
  final newTabs = Expando<_TabPage>();
  final chatUnread = ValueNotifier(false);
  String? selectedQuote;
  String? selectionInput;
  RecentSpeech? recentSpeech;
  bool newTabLibrary = false;
  final searchTrails = Expando<_SearchTrail>();
  bool get mobileSearch => kIsWeb && phone && loc.searching && !blankTab && loc.page == null;
  bool get blankTab => loc.searching && loc.title == 'New tab';
  final branches = <Branch>{};
  final nikayaRows = <Branch, List<Branch>>{};
  final loadingNikayas = <Branch, Future<List<Branch>>>{};
  Branch? section, linkedFrom;
  DocumentRange? documentRange, companionRange;
  bool continuous = false;
  // The opening heading may already be displayed above the scroll view.
  // Decide once per load so tracking a new section never resizes row one.
  Passage? promotedHeading;
  Branch? openingDocument;
  Map<String, Branch> flowTitles = const {};
  Future<Map<String, Branch>> titlesForBook(String book) async {
    final tree = await corpus.tree(book);
    return {
      for (final node in tree)
        if (node.place != null && (node.level == 0 || node.isLibraryDocument))
          node.place!.key: node
    };
  }

  void identifyOpening(Branch? branch) {
    if (flowTitles.isNotEmpty) {
      // Continuous titles belong to their passage, even after prepending.
      openingDocument = null;
      promotedHeading = null;
      return;
    }
    final first = lines.first;
    final doc = branch?.libraryEntry;
    openingDocument = doc != null &&
            doc.place?.key == first.place.key &&
            (doc.isLibraryDocument || doc.level == 0)
        ? doc
        : null;
    promotedHeading = first.heading &&
            (first.pali == branch?.label ||
                openingDocument != null &&
                    libraryLabel(first.pali) ==
                        libraryLabel(openingDocument!.label))
        ? first
        : null;
  }

  bool library = true, immersive = false;
  late Paper p;
  double width = 0;
  bool get phone => width < 600;
  bool get wide => width >= 1100;
  bool entryOpen = false;
  double get dictionaryWidth => entryOpen ? 411 : 334;
  bool get fitsLibrary =>
      lookup == null || width >= math.max(1180, dictionaryWidth + 800);
  static const _libraryWidthKey = 'reader.library.width';
  static const _defaultLibraryWidth = 384.0;
  late double preferredLibraryWidth =
      s.prefs.getDouble(_libraryWidthKey) ?? _defaultLibraryWidth;
  double? libraryDragOffset;
  bool overLibraryEdge = false;

  // Temporarily shrink the pane for a narrow window or an open dictionary.
  double constrainedLibraryWidth(double value) {
    final available = width - (lookup == null ? 0 : dictionaryWidth);
    return value.clamp(280.0, math.max(280.0, available - 480.0));
  }

  double get libraryWidth => constrainedLibraryWidth(preferredLibraryWidth);
  bool get pinned =>
      wide &&
      (blankTab ? newTabLibrary : library) &&
      fitsLibrary &&
      loc.layout != Layout.split;
  final indexScroll = ItemScrollController();
  final bookmarkBranches = Expando<Future<Branch>>();
  _PageFind? pageFind;
  String lastFindQuery = '';
  final documentFindKey = GlobalKey<_DocumentFindState>();
  bool libraryFiltering = false;
  int treeReset = 0;
  int libraryPosition = 0;
  // Reveal a few preceding rows without leaving a blank gap above the roots.
  int get libraryStart => math.max(
      0,
      libraryPosition -
          ((MediaQuery.sizeOf(context).height - 200) / 130)
              .floor()
              .clamp(0, 8));
  final treeInput = TextEditingController();
  Timer? treeFilter;
  Set<Branch>? filtered;
  final filterExpanded = <Branch>{};
  int filterRequest = 0;
  int? savedTreeIndex;
  final treePositions = ItemPositionsListener.create();
  int revision = 0;
  Location? displayed;
  List<Passage> lines = [], partners = [];
  final extending = <bool>{};
  final exhausted = <(bool, bool), String>{};
  bool partialDocument = false;
  double windowAlignment = 0;
  bool Function()? hasActiveSelection;
  final prependAnchor = <bool, int>{};
  final paired = <String, List<Passage>>{};
  String? error, word;
  String? occurrence;
  int occurrenceStart = -1;
  bool looking = false;
  bool lookupFailed = false;
  List<Entry>? lookup;
  late ItemScrollController scroll, secondary;
  late ScrollOffsetController primaryPixels, secondaryPixels;
  final firstRow = GlobalKey(), firstCompanionRow = GlobalKey();

  // Store a fraction of the first visible sentence so a type size or viewport
  // change between visits does not reuse an obsolete pixel distance.
  void restoreProgress(int ticket, bool other) {
    final fraction = other ? loc.companionProgress : loc.progress;
    if (fraction <= 0) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          ticket != revision ||
          !(other ? secondary : scroll).isAttached) {
        return;
      }
      final height =
          (other ? firstCompanionRow : firstRow).currentContext?.size?.height;
      if (height != null && height > 0) {
        (other ? secondaryPixels : primaryPixels).animateScroll(
            offset: fraction * height,
            duration: const Duration(microseconds: 1));
      }
    });
  }

  late ItemPositionsListener positions, otherPositions;
  final additionalText = Expando<String>();
  final studyLocations = Expando<_StudyView>();
  Script get script => study?.script ?? listOfScripts
      .firstWhere((i) => i.localeCode == Prefs.currentScriptLanguage,
          orElse: () =>
              listOfScripts.firstWhere((i) => i.script == Script.roman))
      .script;
  String get mainTranslation =>
      readerLanguages(corpus).contains(s.mainTranslation)
          ? s.mainTranslation
          : 'en';
  LibraryNames get names =>
      LibraryNames(corpus, mainTranslation, script, s.translatedTree);
  Future<void> loadTitles() async {
    await corpus.prepareTitles(mainTranslation);
    refresh();
    if (mounted &&
        s.translatedTree &&
        corpus.translatedTitles[mainTranslation] == null) {
      message('Translated titles unavailable. Showing Pāḷi.');
    }
  }

  final speech = FlutterTts();
  late final systemSpeech = createSystemSpeech(speech);
  late final eleven = widget.elevenFactory();
  late final narrationStore = widget.audioUrl == readerAudioUrl && managedAudio
      ? NarrationStore(widget.audioUrl, eleven.client, () => offlineSpeech,
          open: null, // Streaming only. Keep the in-memory playback buffer.
          compact: !kIsWeb || Uri.base.queryParameters['audio'] != 'pcm')
      : null;
  late final cloudAudio =
      CloudAudio(widget.audioUrl, eleven.client, store: narrationStore);
  final completionLabel = ValueNotifier<(String, String?)?>(null);
  bool get managedAudio => widget.audioUrl.isNotEmpty;
  bool get cloudGeorge =>
      managedAudio &&
      !offlineSpeech &&
      (_speechLanguage.isEmpty || _speechLanguage == 'en') &&
      (Prefs.instance.getBool('reader.george') ?? true);
  bool get offlineSpeech =>
      corpus is CloudCorpus && (corpus as CloudCorpus).store.localOnly;
  bool get reciting =>
      (!kIsWeb && s.chant) || isChantingBook(loc.place.book);
  bool get elevenAvailable => eleven.connected && !offlineSpeech;

  // A shared legacy preset cannot tell us which language may be sent online.
  // Require a separate choice for each language, keeping the local fallback.
  Narrator? narratorFor(String language) {
    if (managedAudio) {
      return cloudGeorge && (language == TtsPlan.pali || language == 'en')
          ? Narrator.george
          : null;
    }
    if (!elevenAvailable || (language != TtsPlan.pali && language != 'en')) {
      return null;
    }
    final saved = Prefs.instance.getString(Narrator.preference(language));
    return Narrator.values.where((v) => v.name == saved).firstOrNull;
  }

  late final Map<VoicePack, ReaderVoice> localVoices;
  String? lastNarrator;
  int? preparingSpeech;
  bool get preparingGeorge => playing && preparingSpeech == speechId;
  VoicePack? installedPack(String language) {
    if (managedAudio) return null;
    final saved = Prefs.instance.getString('reader.voice.$language');
    final installed = localVoices.keys
        .where((v) => v.language == language && localVoices[v]!.installed);
    return installed.where((v) => v.name == saved).firstOrNull ??
        installed.firstOrNull;
  }

  final playerAnchor = GlobalKey();
  _Track? track;
  double? seekPreview;
  static const playbackModeKey = 'reader.playbackMode';

  bool supportsEnding(_Ending mode) => switch (mode) {
        _Ending.section => track?.starts.isNotEmpty ?? false,
        _Ending.next => !isChantingBook(
            track?.rows.firstOrNull?.place.book ?? loc.place.book),
        _ => true,
      };

  // A document without sections must not erase the user's repeat preference.
  _Ending get ending {
    final saved = s.prefs.getString(playbackModeKey);
    final mode = _Ending.values.asNameMap()[saved] ?? _Ending.stop;
    return supportsEnding(mode) ? mode : _Ending.stop;
  }

  bool playing = false, player = false;
  bool _detached = false;
  bool get follow => s.followPlayback && !_detached;
  double manualTravel = 0;
  bool userScrolling = false;
  bool locatingWord = false;
  void detachPlayback() {
    if (!player || !follow) return;
    _detached = true;
    refresh();
  }

  void resetFollow() {
    _detached = false;
    locatingWord = false;
    manualTravel = 0;
    userScrolling = false;
  }

  bool pausedForLookup = false;
  int spokenPart = 0;
  String? activeVoice;
  String? playbackLanguage;
  bool restoreBrowserMenu = false;
  String get paliVoice =>
      Prefs.instance.getString(ttsPaliVoicePref) ?? (_isWindows ? 'hi' : 'kn');
  int speaking = 0, offset = 0, end = 0, speechId = 0;
  Gloss? marginGloss;
  int hoverRequest = 0;
  final glossCache = <String, Future<Gloss?>>{};
  OverlayEntry? preview;
  late final VoidCallback removeReaderKeyListener;
  @override
  void initState() {
    super.initState();
    if (kIsWeb && BrowserContextMenu.enabled) {
      restoreBrowserMenu = true;
      unawaited(BrowserContextMenu.disableContextMenu());
    }
    localVoices = {
      for (final pack in VoicePack.values)
        if (widget.voiceFactory(pack) case final voice?) pack: voice
    };
    WidgetsBinding.instance.addObserver(this);
    FocusManager.instance.addEarlyKeyEventHandler(handleTabKey);
    removeReaderKeyListener = listenForReaderKeys((key, shift) =>
        mounted && dispatchTabKey(key,
            command: true, ctrl: false, shift: shift, alt: false) ==
            KeyEventResult.handled);
    // A dismissed menu may leave focus on the route rather than the reader.
    FocusManager.instance.addEarlyKeyEventHandler(handlePlaybackKey);
    setTabMenu(true);
    final target = widget.initialPlace;
    if (_pilotBrowser) {
      final existing = entry(browserEntry);
      if (existing != null && target != null &&
          workRegistry.at(existing.place) == workRegistry.at(target)) {
        existing.place = target;
      }
    }
    final page = kIsWeb ? Uri.base.queryParameters['page'] : null;
    if (kIsWeb && readerChatAvailable) {
      listenReaderChat((value) {
        if (mounted) chatUnread.value = value;
      });
    }
    if (target == null && ReaderPage.values.any((v) => v.name == page)) {
      s.openPage(ReaderPage.values.byName(page!));
    } else if (target != null && (loc.searching || loc.place.key != target.key)) {
      open(target, newTab: !blankTab);
    }
    if (kIsWeb && target != null && const bool.fromEnvironment('TPR_INDEXING_PILOT')) {
      configureStudy(target);
    }
    if (kIsWeb) recentTabs.add(s.tab);
    startHistory();
    s.addListener(update);
    unawaited(loadTitles());
    pendingReaderLink.addListener(receiveLink);
    if (pendingReaderLink.value != null) receiveLink();
    // Carry forward the active reading choice from older sessions.
    if (s.readingLayout == null &&
        !loc.searching &&
        !loc.standalone &&
        (loc.layout != Layout.single || loc.language.isNotEmpty)) {
      s.setReadingLayout(ReadingLayout(loc.layout,
          language: loc.language,
          second: loc.companionLanguage,
          fraction: loc.fraction,
          category: loc.related.isEmpty
              ? ''
              : corpus.records[loc.related]?['category'] as String? ?? ''));
    } else if (s.readingLayout == null &&
        !loc.standalone &&
        readerLanguages(corpus).contains(mainTranslation)) {
      // Seed only when the companion exists. Never replace an explicit
      // single-text layout or force a translation download on native devices.
      s.setReadingLayout(
          ReadingLayout(Layout.interleaved, second: mainTranslation));
    }
    final initialLoad = reload(reveal: true);
    if (kIsWeb && blankTab) {
      unawaited(initialLoad.then((_) async {
        await WidgetsBinding.instance.endOfFrame;
        if (!mounted) return;
        connectHomeSearch(error != null ? null : (query, start, end) {
          if (!mounted || !blankTab) return;
          s.open(Location(loc.place, 'Search')
            ..searching = true
            ..query = query
            ..initialSelection = (start, end));
        });
      }));
    }
    if (kIsWeb && const bool.fromEnvironment('TPR_INDEXING_PILOT') &&
        readingPreviewCursor() != null) {
      unawaited(handoffPreview(initialLoad));
    }
    if (const bool.fromEnvironment('TPR_OBSERVE')) {
      unawaited(initialLoad.then((_) async {
        await WidgetsBinding.instance.endOfFrame;
        if (mounted) observe('ready', error == null ? 'success' : 'failure');
      }));
    }
    if (page == 'feedback') {
      // Let the positioned list publish the visible rows after restoring scroll.
      unawaited(initialLoad.then((_) async {
        if (!mounted) return;
        await WidgetsBinding.instance.endOfFrame;
        if (mounted && lines.isNotEmpty) await WidgetsBinding.instance.endOfFrame;
        if (mounted) openConversation();
      }));
    }
    ReaderWindows.restore();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed &&
        (_pilotBrowser || ReaderWindows.enabled)) {
      final previousVariants = s.variants;
      Prefs.instance.reload().then((_) {
        if (!mounted) return;
        final variantsChanged = previousVariants != s.variants;
        if (!ReaderWindows.enabled && !variantsChanged) return;
        if (ReaderWindows.enabled) {
          s.refreshSaved();
          unawaited(loadTitles());
        }
        final layoutChanged = ReaderWindows.enabled &&
            (continuous != s.continuousFlow ||
                appliedLayout != s.prefs.getString(Session.layoutKey));
        // A display change in another tab must not stop active audio.
        if (!loc.searching && (layoutChanged || (variantsChanged && !player))) {
          reload();
        }
        refresh();
      });
    } else if (state != AppLifecycleState.resumed) {
      s.flush();
      // Switching windows or minimizing the reader should leave audio running.
      if (playing &&
          ((!kIsWeb && state == AppLifecycleState.paused) ||
              state == AppLifecycleState.detached)) {
        pause();
      }
    }
  }

  @override
  void dispose() {
    revision++;
    completionLabel.dispose();
    chatUnread.dispose();
    if (restoreBrowserMenu) unawaited(BrowserContextMenu.enableContextMenu());
    treeFilter?.cancel();
    treeInput.dispose();
    hoverRequest++;
    preview?.remove();
    if (player) {
      speechId++;
      cloudAudio.cancelPackets();
      stopEngine();
    }
    systemSpeech?.stop(clear: true);
    eleven.dispose();
    for (final voice in localVoices.values) {
      voice.dispose();
    }
    WidgetsBinding.instance.removeObserver(this);
    cursorTimer?.cancel();
    stopHistory?.call();
    pendingReaderLink.removeListener(receiveLink);
    setTabMenu(false);
    FocusManager.instance.removeEarlyKeyEventHandler(handleTabKey);
    removeReaderKeyListener();
    FocusManager.instance.removeEarlyKeyEventHandler(handlePlaybackKey);
    s.removeListener(update);
    s.dispose();
    super.dispose();
  }

  int linkTicket = 0;
  Future<void> receiveLink() async {
    final request = pendingReaderLink.value;
    if (request == null) return;
    final ticket = ++linkTicket;
    pendingReaderLink.value = null;
    if (request.address case final address?) {
      final target = address.from ?? Place(address.work.book, address.work.start);
      if (!corpus.books.containsKey(target.book) ||
          (await corpus.read(target, count: 1)).firstOrNull?.place.key != target.key) {
        if (mounted && ticket == linkTicket) message('This passage is unavailable.');
        return;
      }
      if (!mounted || ticket != linkTicket) return;
      final q = address.options;
      final languages = isChantingBook(target.book)
          ? const ['en']
          : readerLanguages(corpus);
      final layers = q.containsKey('primary')
          ? ['pi', q['primary']!, if (q.containsKey('secondary')) q['secondary']!]
          : address.language != null
              ? [address.language!]
              : ['pi', if (languages.contains('en')) 'en'];
      final layout = q['layout'] ?? (layers.length == 1 ? 'single' : 'interleaved');
      if (layout == 'single' && layers.length > 1) layers.removeRange(1, layers.length);
      final widths = q['widths']?.split(',').map(int.parse).toList() ??
          List.filled(layers.length, 1);
      final available = layers.every((l) => l == 'pi' || languages.contains(l)) &&
          widths.length == layers.length &&
          (address.language == null || layers.contains(address.language)) &&
          (q['script'] == null || routeScripts.containsKey(q['script']!.toLowerCase()));
      final location = Location(target, corpus.books[target.book]!.label);
      if (available) {
        final view = _StudyView(address, {
          'languages': layers, 'layout': layout, 'widths': widths,
          'status': 'none', 'spans': const [], 'revisions': const {},
        });
        studyLocations[location] = view;
        view.apply(location);
      }
      scaffold.currentState?.closeDrawer();
      s.open(location, newTab: !blankTab);
      if (!available || q.keys.any(const {'theme', 'mark', 'sel', 'to'}.contains) ||
          address.edition != null) {
        final web = address.uri.replace(scheme: 'https', host: 'tipitakapalireader.org',
            path: '/web${address.uri.path}');
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: const Text('Opened the passage. The complete shared view is available on the web.'),
          action: SnackBarAction(label: 'Open in browser', onPressed: () => launchUrl(web))));
      }
      return;
    }
    final place = await corpus.fromPage(request.book, request.page);
    if (!mounted || ticket != linkTicket) return;
    if (place == null || !corpus.books.containsKey(place.book)) {
      message('This book is unavailable.');
      return;
    }
    Place? exact;
    if (request.excerpt.trim().isNotEmpty) {
      final lines = await corpus.read(place, count: 40);
      final next = await corpus.fromPage(request.book, request.page + 1);
      exact = lines.takeWhile((line) => next == null || line.place.key != next.key)
          .where((line) => line.pali.contains(request.excerpt.trim()))
          .singleOrNull?.place;
    }
    if (mounted && ticket == linkTicket) {
      open(exact ?? place, newTab: !blankTab);
      if (exact == null) message('Approximate position from an earlier page reference.');
    }
  }

  void refresh() {
    if (mounted) setState(() {});
  }

  final recentTabs = <Document>[];

  void update() {
    syncHistory();
    if (kIsWeb && recentTabs.firstOrNull != s.tab) {
      recentTabs.removeWhere((d) => d == s.tab || !s.tabs.contains(d));
      recentTabs.insert(0, s.tab);
    }
    if (displayed != loc) {
      reload();
    } else {
      refresh();
    }
  }

  void message(String text) {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
    }
  }

  void open(Place place,
      {bool newTab = false, String? language, bool standalone = false}) {
    scaffold.currentState?.closeDrawer();
    s.open(
        Location(place, corpus.books[place.book]?.label ?? place.book)
          ..standalone = standalone || s.needsStandalone(language)
          ..language = language ?? '',
        newTab: newTab);
  }

  void clearWord() {
    word = null;
    entryOpen = false;
    lookup = null;
    hidePreview();
    refresh();
  }

  void hidePreview() {
    hoverRequest++;
    preview?.remove();
    preview = null;
  }

  void back() {
    if (!dismissReaderLayer()) s.back();
  }

  bool dismissReaderLayer() {
    if (entryOpen && wide) {
      entryOpen = false;
      refresh();
    } else if (word != null) {
      clearWord();
    } else if (immersive) {
      immersive = false;
      refresh();
    } else {
      return false;
    }
    return true;
  }

  int sectionRequest = 0;
  Branch? pendingSection;
  final contentsKey = GlobalKey<_FloatingContentsState>();

  void escape() {
    if (pageFind != null) return closeFindBar();
    if (scaffold.currentState?.isDrawerOpen == true) {
      scaffold.currentState!.closeDrawer();
    } else if (contentsKey.currentState?.open == true) {
      contentsKey.currentState!.close();
    } else if (preview != null) {
      hidePreview();
    } else {
      dismissReaderLayer();
    }
  }

  void passageActivity(bool other, {bool moving = false}) {
    if (!const bool.fromEnvironment('TPR_OBSERVE')) return;
    final place = other ? loc.companion : loc.place;
    if (place != null) {
      observe('passage', moving ? 'move' : 'interact',
          {'document': corpus.activityDocument(place), 'other': other});
    }
  }

  String? appliedLayout;
  Future<void> reload({bool reveal = false}) async {
    pageFind = null;
    lastFindQuery = '';
    observe('passage', 'leave');
    selectedQuote = null;
    recentSpeech = null;
    continuous = s.continuousFlow;
    documentRange = companionRange = null;
    appliedLayout = s.prefs.getString(Session.layoutKey);
    final layout = s.readingLayout ??
        (isChantingBook(loc.place.book)
            ? const ReadingLayout(Layout.interleaved, second: 'en')
            : null);
    layout?.apply(loc, corpus, documentLanguages);
    final ticket = ++revision;
    if (player) stop();
    hidePreview();
    entryOpen = false;
    lookup = null;
    word = null;
    error = null;
    immersive = false;
    displayed = loc;
    section =
        pendingSection?.place?.key == loc.place.key ? pendingSection : null;
    pendingSection = null;
    linkedFrom = null;
    promotedHeading = null;
    openingDocument = null;
    flowTitles = const {};
    lines = [];
    partners = [];
    paired.clear();
    extending.clear();
    exhausted.clear();
    partialDocument = false;
    windowAlignment = 0;
    hasActiveSelection = null;
    prependAnchor.clear();
    primaryPixels = ScrollOffsetController();
    secondaryPixels = ScrollOffsetController();
    scroll = ItemScrollController();
    secondary = ItemScrollController();
    positions = ItemPositionsListener.create();
    otherPositions = ItemPositionsListener.create();
    positions.itemPositions.addListener(() => trackReading(ticket, false));
    otherPositions.itemPositions.addListener(() => trackReading(ticket, true));
    refresh();
    if (loc.searching) return;
    final observedOpen = ReaderOperation('document.open', {
      'entry_point': loc.pendingLibraryOpen
          ? 'library'
          : reveal
              ? 'direct'
              : 'navigation',
    });
    loc.pendingLibraryOpen = false;
    try {
      await Future.wait({loc.language, loc.companionLanguage, activeSecondary}
          .map(ScriptFonts.translation));
      if (!mounted || ticket != revision) return;
      if (study?.script case final requested?) {
        await ScriptFonts.ensure(requested);
        if (!mounted || ticket != revision) return;
      }
      final here = loc.place;
      final branch = await corpus.at(here);
      if (!mounted || ticket != revision) return;
      final source = loc.librarySource;
      if (source != null && corpus.related(source.book).contains(here.book)) {
        final tree = await corpus.tree(source.book);
        if (!mounted || ticket != revision) return;
        linkedFrom = tree
            .where((b) => b.isDocument && b.place?.key == source.key)
            .firstOrNull;
      }
      if (!continuous) {
        final range = await DocumentRange.resolve(corpus, here);
        if (!mounted || ticket != revision) return;
        documentRange = range;
      } else if (loc.layout != Layout.split) {
        final titles = await titlesForBook(here.book);
        if (!mounted || ticket != revision) return;
        flowTitles = titles;
      }
      section = branch;
      loc.title = branch.path
          .lastWhere((b) => b.isDocument, orElse: () => branch)
          .title;
      // A title click must not expand the selected item itself. Open only
      // missing ancestors and preserve all existing branch choices.
      final path = (linkedFrom ?? branch).path;
      // A newly resolved tab may have populated a previously unseen branch.
      final document = (linkedFrom ?? branch).libraryEntry;
      if (document.ref.isNotEmpty && path.length > 2) {
        final nikaya = path[2];
        final cached = nikayaRows[nikaya];
        if (cached != null && !cached.contains(document)) {
          nikayaRows.remove(nikaya);
        }
      }
      branches.addAll(path.take(path.length - 1));
      if (linkedFrom != null || reveal) branches.add(linkedFrom ?? branch);
      if (s.history.isNotEmpty && s.history.first.place.key == here.key) {
        s.history.first.title = loc.title;
      }
      final rows = await readPane(here, false,
          reset: true,
          language:
              loc.language.isNotEmpty ? loc.language : loc.companionLanguage,
          variants: s.variants);
      if (ticket != revision) return;
      if (rows.isEmpty) {
        error = 'No text at this location.';
      } else {
        if (loc.layout != Layout.single) await loadPair(rows, ticket);
        if (ticket != revision) return;
        if (loc.layout == Layout.split && partners.isEmpty) {
          loc.layout = Layout.single;
          loc.related = '';
          loc.companionLanguage = '';
          loc.companion = null;
          loc.companionProgress = 0;
        }
        lines = rows;
        identifyOpening(branch);
        if (partialDocument) unawaited(completeWindow(ticket, here));
        restoreProgress(ticket, false);
        if (loc.layout == Layout.split) restoreProgress(ticket, true);
      }
      refresh();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        observedOpen.end(!mounted || ticket != revision ? 'cancel' : rows.isEmpty ? 'failure' : 'success',
            {'document': corpus.activityDocument(here)});
      });
      if (pinned && filtered == null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted ||
              ticket != revision ||
              !pinned ||
              filtered != null ||
              !indexScroll.isAttached) {
            return;
          }
          final visible = treePositions.itemPositions.value.any((item) =>
              item.index == libraryPosition &&
              item.itemLeadingEdge < 1 &&
              item.itemTrailingEdge > 0);
          if (!visible) {
            indexScroll.jumpTo(index: libraryStart);
          }
        });
      }
    } catch (e) {
      observedOpen.end('failure');
      if (ticket == revision) {
        error = 'Could not load this passage.';
        debugPrint('$e');
        refresh();
      }
    } finally {
      if (!mounted || ticket != revision) observedOpen.end('cancel');
    }
  }

  bool measuredPosition = false;
  void trackReading(int ticket, bool other) {
    if (ticket != revision || !mounted) return;
    final items = other ? partners : lines;
    final visible = (other ? otherPositions : positions)
        .itemPositions
        .value
        .where((i) =>
            i.index > 0 && i.index <= items.length && i.itemTrailingEdge > 0);
    if (visible.isEmpty) return;
    if (_pilotBrowser && !other && !measuredPosition && widget.initialPlace != null) {
      final target = visible.where((v) => v.itemLeadingEdge < 1 &&
          items[v.index-1].place.key == widget.initialPlace!.key).firstOrNull;
      if (target != null) {
        measuredPosition = true;
        markReaderPosition(target.itemLeadingEdge);
      }
    }
    if (wide && !other && loc.language.isEmpty) {
      final onScreen = visible
          .where((i) => i.itemLeadingEdge < 1)
          .map((i) => items[i.index - 1]);
      final source = corpus;
      if (source is CloudCorpus) source.warmVisibleGlosses(onScreen);
      warmGlosses(onScreen.map((row) => row.pali));
    }
    final first = visible.reduce((a, b) => a.index < b.index ? a : b);
    // A collapsed heading occupies no pixels. Keep it as the address at
    // the top until the reader actually scrolls into the following row.
    final atOpening = !other &&
        promotedHeading == items.first &&
        (!_pilotBrowser || loc.place.key == items.first.place.key) &&
        first.index == 2 &&
        first.itemLeadingEdge >= -1e-6;
    final place = items[atOpening ? 0 : first.index - 1].place;
    final span = first.itemTrailingEdge - first.itemLeadingEdge;
    final fraction =
        span > 0 ? (-first.itemLeadingEdge / span).clamp(0.0, 1.0) : 0.0;
    final previous = other ? loc.companionProgress : loc.progress;
    if (other) {
      loc.companionProgress = fraction;
    } else {
      loc.progress = fraction;
    }
    if ((other ? loc.companion : loc.place)?.key == place.key) {
      if ((fraction - previous).abs() > .0001) s.changed(notify: false);
      return;
    }
    if (other) {
      loc.companion = place;
      passageActivity(true, moving: true);
    } else {
      loc.place = place;
      settleCursor();
      passageActivity(false, moving: true);
      corpus.at(place).then((b) {
        if (mounted &&
            revision == ticket &&
            loc.place.key == place.key &&
            section != b) {
          section = b;
          loc.title = b.path
              .lastWhere((node) => node.isDocument, orElse: () => b)
              .title;
          refresh();
        }
      });
    }
    s.changed(notify: false);
  }

  // Keep selections inside one pane. The reading surface owns its own
  // selection gestures and context menu for dictionary and playback actions.
  Widget selectable(Widget child) =>
      kIsWeb ? SelectionArea(child: child) : child;

  @override
  Widget build(BuildContext context) {
    width = MediaQuery.sizeOf(context).width;
    p = Paper.resolve(context, s.mode);
    if (kIsWeb) syncBrowserTheme(p.page);

    return Theme(
        data: p.theme,
        child: Builder(
            builder: (ctx) => CallbackShortcuts(
                    bindings: {
                      const SingleActivator(LogicalKeyboardKey.escape): escape,
                    },
                    child: Focus(
                        autofocus: true,
                        child: PopScope(
                            canPop: !s.canBack && word == null && !immersive,
                            onPopInvokedWithResult: (didPop, _) {
                              if (!didPop) back();
                            },
                            child: Scaffold(
                                key: scaffold,
                                onDrawerChanged: (open) {
                                  if (kIsWeb && open) observe('passage', 'leave');
                                },
                                floatingActionButton: kIsWeb && wide && !immersive
                                    ? Padding(
                                        padding: EdgeInsets.only(
                                            right: 8,
                                            bottom: player && width < 1280 ? 86 : 8),
                                        child: chatButton())
                                    : null,
                                drawer: wide &&
                                        loc.layout != Layout.split &&
                                        fitsLibrary
                                    ? null
                                    : kIsWeb && phone
                                    ? Drawer(
                                        width: width,
                                        shape: const RoundedRectangleBorder(),
                                        backgroundColor: p.page,
                                        child: SafeArea(child: _MobileLibrary(this)))
                                    : Drawer(
                                        backgroundColor: p('surface/library'),
                                        child: SafeArea(child: libraryView())),
                                body: SafeArea(
                                    child: Column(children: [
                                  if (!phone && !immersive) header(),
                                  if (!phone && !immersive && s.showBookmarks) bookmarkBar(),
                                  Expanded(
                                      child: workspacePanes([
                                    if (pinned && !immersive)
                                      SizedBox(
                                          width: libraryWidth,
                                          child: libraryView()),
                                    Expanded(
                                        key: const ValueKey("Reading area"),
                                        child: loc.page != null
                                            ? selectable(ReaderInfo(
                                                key: ObjectKey(loc),
                                                paper: p,
                                                divider: leafDivider(0),
                                                feedback: openConversation))
                                            : blankTab
                                            ? selectable(_NewTab(
                                                key: ObjectKey(loc),
                                                corpus: corpus,
                                                session: s,
                                                names: names,
                                                divider: leafDivider(0),
                                                page: newTabs[loc] ??=
                                                    _TabPage(s),
                                                documents: simplifiedRows,
                                                onOpen: open))
                                            : mobileSearch
                                                ? _MobileSearch(this, key: ObjectKey(loc))
                                            : loc.searching
                                                ? selectable(Discovery(
                                                    onSearch: () => syncHistory(cursor: true),
                                                    names: names,
                                                    key: ObjectKey(loc),
                                                    corpus: corpus,
                                                    session: s,
                                                    onOpen: open))
                                                : Stack(
                                                    // Section jumps create a history location but keep the same loaded reader.
                                                    key: kIsWeb && phone ? ValueKey(revision) : null,
                                                    fit: StackFit.expand,
                                                    children: [
                                                        if (kIsWeb && phone)
                                                          Semantics(container: true, explicitChildNodes: true, child: reader())
                                                        else
                                                          reader(),
                                                        if (wide &&
                                                            !immersive &&
                                                            !pinned &&
                                                            s.showMinimap &&
                                                            section != null &&
                                                            error == null)
                                                          floatingContents(
                                                              section!),
                                                        if (player &&
                                                            wide &&
                                                            !immersive)
                                                          Positioned(
                                                              bottom: 24,
                                                              left: 8,
                                                              right: 8,
                                                              child: Center(
                                                                  child:
                                                                      _desktopPlayer())),
                                                        if (pageFind case final find?)
                                                          Positioned(
                                                            right: 12, top: 8, left: 12,
                                                            child: Align(alignment: Alignment.topRight,
                                                              child: SizedBox(width: 380,
                                                                child: Semantics(
                                                                  container: true,
                                                                  explicitChildNodes: true,
                                                                  sortKey: const OrdinalSortKey(-1),
                                                                  child: _FindBar(this, find, key: find.key)))))
                                                      ])),
                                    if (wide && lookup != null)
                                      SizedBox(
                                          width: dictionaryWidth,
                                          child: selectable(definition(ctx, true)))
                                  ])),
                                  if (!wide && lookup != null)
                                    selectable(definition(ctx, false)),
                                  if (player && !phone && !wide && !immersive)
                                    Padding(
                                      padding: const EdgeInsets.fromLTRB(8, 8, 8, 12),
                                      child: _desktopPlayer(),
                                    ),
                                  if (phone && player && !immersive && !mobileSearch)
                                    miniPlayer(),
                                  if (phone && !immersive && !mobileSearch) footer(),
                                ]))))))));
  }
}
