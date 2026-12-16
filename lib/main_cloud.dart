import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'reader/cloud_corpus.dart';
import 'reader/corpus.dart';
import 'reader/indexing_pilot.dart';
import 'reader/pack_cache_io.dart'
    if (dart.library.js_interop) 'reader/pack_cache_web.dart';
import 'reader/pack_store.dart';
import 'reader/workspace.dart';
import 'services/prefs.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Prefs.init();
  runApp(const MaterialApp(debugShowCheckedModeBanner: false, home: _Start()));
}

class _Start extends StatefulWidget {
  const _Start();
  @override
  State<_Start> createState() => _StartState();
}

class _StartState extends State<_Start> {
  Place? initialPlace;
  final client = http.Client();
  late Future<CloudCorpus> future = load();
  Future<CloudCorpus> load({bool reconnect = false}) async {
    const url = String.fromEnvironment('TPR_CONTENT_URL');
    if (!kIsWeb && url.isEmpty) throw StateError('Set TPR_CONTENT_URL');
    final base = Uri.base.resolve(url.isEmpty ? '/content/' : url);
    final store = PackStore(base, await PackCache.open(), client);
    final key = 'offline.${store.key}';
    if (reconnect) await Prefs.instance.setBool(key, false);
    store.offline = Prefs.instance.getBool(key) ?? false;
    final corpus = CloudCorpus(store);
    await corpus.load();
    final citation =
        kIsWeb ? Uri.base.queryParameters['read']?.toLowerCase() : null;
    if (citation != null && citation.isNotEmpty) {
      final heading =
          corpus.headings.where((r) => r['sc_id'] == citation).firstOrNull;
      if (heading != null) initialPlace = Place.from(heading);
    } else if (kIsWeb && const bool.fromEnvironment('TPR_INDEXING_PILOT')) {
      initialPlace = (await pilotDocument(corpus, Uri.base.path))?.place;
    }
    if (!store.localOnly) {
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
        return Scaffold(
            backgroundColor: const Color(0xfffffdf6),
            body: Center(
                child: snapshot.hasError
                    ? TextButton(
                        onPressed: () =>
                            setState(() => future = load(reconnect: true)),
                        child: const Text(
                            'Library unavailable. Reconnect and retry'))
                    : const CircularProgressIndicator(
                        color: Color(0xff8a4319))));
      });
}
