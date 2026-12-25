import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'reader/appearance.dart';
import 'reader/native_reader.dart'
    if (dart.library.js_interop) 'reader/browser_reader.dart'
    show initialPaperName, ownReaderHistory, previewDigest, finishReadingPreview, connectHomeSearch;
import 'reader/tpr_design_tokens.dart';
import 'reader/cloud_corpus.dart';
import 'reader/corpus.dart';
import 'reader/indexing_pilot.dart';
import 'reader/pack_cache_io.dart'
    if (dart.library.js_interop) 'reader/pack_cache_web.dart';
import 'reader/pack_store.dart';
import 'reader/workspace.dart';
import 'reader/script_fonts.dart';
import 'services/prefs.dart';

Future<void> main() async {
  // Flutter can normalize the browser route before the catalog finishes.
  final raw = Uri.base;
  final incoming = raw.path.startsWith('/web/read/')
      ? raw.replace(path: raw.path.substring(4)) : raw;
  if (kIsWeb && const bool.fromEnvironment('TPR_INDEXING_PILOT')) {
    ownReaderHistory();
  }
  WidgetsFlutterBinding.ensureInitialized();
  await Prefs.init();
  runApp(MaterialApp(
      title: 'Tipiṭaka Pāḷi Reader',
      debugShowCheckedModeBanner: false,
      home: _Start(incoming)));
}

class _Start extends StatefulWidget {
  final Uri incoming;
  const _Start(this.incoming);
  @override
  State<_Start> createState() => _StartState();
}

class _StartState extends State<_Start> {
  final initialMode = TprMode.values.asNameMap()[initialPaperName];
  Place? initialPlace;
  final client = http.Client();
  late Future<CloudCorpus> future = load();
  Future<CloudCorpus> load({bool reconnect = false}) async {
    const url = String.fromEnvironment('TPR_CONTENT_URL');
    if (!kIsWeb && url.isEmpty) throw StateError('Set TPR_CONTENT_URL');
    final base = Uri.base.resolve(url.isEmpty ? '/content/' : url);
    final store = PackStore(base, await PackCache.open(), client,
        requireMatch: previewDigest != null,
        releaseDigest: kIsWeb && url.isEmpty
            ? previewDigest ?? const String.fromEnvironment('TPR_RELEASE_DIGEST')
            : '');
    final key = 'offline.${store.key}';
    if (reconnect) await Prefs.instance.setBool(key, false);
    store.offline = Prefs.instance.getBool(key) ?? false;
    final corpus = CloudCorpus(store);
    await Future.wait([corpus.load(), ScriptFonts.restore()]);
    final citation =
        kIsWeb ? widget.incoming.queryParameters['read']?.toLowerCase() : null;
    if (kIsWeb && const bool.fromEnvironment('TPR_INDEXING_PILOT') &&
        widget.incoming.path.startsWith('/read/')) {
      initialPlace = await pilotLocation(corpus, widget.incoming);
    } else if (citation != null && citation.isNotEmpty) {
      final heading =
          corpus.headings.where((r) => r['sc_id'] == citation).singleOrNull;
      if (heading != null) initialPlace = Place.from(heading);
    } else if (kIsWeb && const bool.fromEnvironment('TPR_INDEXING_PILOT')) {
      initialPlace = await pilotLocation(corpus, widget.incoming);
    }
    // Web search fetches the matching shards via indexedPassages on demand.
    if ((!kIsWeb || const bool.fromEnvironment('TPR_EAGER_SEARCH')) &&
        !store.localOnly) {
      unawaited(corpus
          .download(corpus.packs(index: true),
              cancelled: () => !mounted || store.localOnly)
          .catchError((Object error) {
        debugPrint('Index download paused: ${error.runtimeType}');
      }));
    }
    return corpus;
  }

  @override
  void dispose() {
    client.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder(
      future: future,
      builder: (context, snapshot) {
        if (snapshot.hasData) {
          return Workspace(
              audioUrl: readerAudioUrl,
              corpus: snapshot.requireData,
              initialPlace: initialPlace);
        }
        if (snapshot.hasError) {
          if (previewDigest != null) finishReadingPreview(false);
          connectHomeSearch(null);
        }
        final paper = Paper.resolve(context, initialMode);
        return Scaffold(
            backgroundColor: paper.page,
            body: Center(
                child: snapshot.hasError
                    ? TextButton(
                        style:
                            TextButton.styleFrom(foregroundColor: paper.action),
                        onPressed: () =>
                            setState(() => future = load(reconnect: true)),
                        child: const Text(
                            'Library unavailable. Reconnect and retry'))
                    : CircularProgressIndicator(color: paper.action)));
      });
}
