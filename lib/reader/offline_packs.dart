import 'package:flutter/material.dart';
import '../services/prefs.dart';
import '../services/language_names.dart';
import 'cloud_corpus.dart';

class OfflinePacks extends StatefulWidget {
  final CloudCorpus corpus;
  final String book, language;
  const OfflinePacks(this.corpus, this.book, this.language, {super.key});
  @override
  State<OfflinePacks> createState() => _OfflinePacksState();
}

class _OfflinePacksState extends State<OfflinePacks> {
  String? active;
  String status = '';
  double fraction = 0;
  bool cancelled = false;
  late Future<void> maps = widget.corpus.prepareDownloads();
  @override
  Widget build(BuildContext context) {
    final corpus = widget.corpus;
    final store = corpus.store;
    return FutureBuilder<void>(
      future: maps,
      builder: (context, snapshot) => Column(children: [
        SwitchListTile(
          title: const Text('Offline mode'),
          subtitle: const Text('Use only content stored on this device.'),
          value: store.offline,
          onChanged: active != null ? null : (v) {
            setState(() {
              store.offline = v;
              maps = corpus.prepareDownloads();
            });
            Prefs.instance.setBool('offline.${store.key}', v);
          }),
        if (!store.localOnly)
          if (snapshot.connectionState != ConnectionState.done)
            const LinearProgressIndicator()
          else if (snapshot.hasError)
            TextButton(onPressed: () => setState(() => maps = corpus.prepareDownloads()),
                child: const Text('Retry loading download sizes'))
          else
            choices(corpus)
      ]));
  }

  Widget choices(CloudCorpus corpus) {
    final store = corpus.store;
    Widget choice(String name, Iterable<List> refs) {
      final size = refs.fold<int>(0, (n, r) => n + (r[1] as int));
      return ListTile(
          title: Text(name),
          subtitle: Text('${(size / 1000000).toStringAsFixed(1)} MB'),
          trailing: active == name
              ? CircularProgressIndicator(value: fraction)
              : const Icon(Icons.download_outlined),
          onTap: active != null || store.offline
              ? null
              : () async {
                  setState(() {
                    status = '';
                    active = name;
                    fraction = 0;
                    cancelled = false;
                  });
                  try {
                    await corpus.download(refs,
                        cancelled: () => !mounted || cancelled,
                        progress: (done, total) {
                          if (mounted &&
                              (done / total - fraction > .01 ||
                                  done == total)) {
                            setState(() => fraction = done / total);
                          }
                        });
                    status = cancelled
                        ? 'Paused. Select again to resume.'
                        : '$name is available offline.';
                  } catch (_) {
                    status = 'Download interrupted. Select again to retry.';
                  }
                  if (mounted) setState(() => active = null);
                });
    }

    return Column(children: [
      if (active != null)
        TextButton(
            onPressed: () => cancelled = true,
            child: const Text('Pause download')),
      if (status.isNotEmpty) Text(status),
      if (corpus.volumes.containsKey(widget.book))
        choice(corpus.books[widget.book]?.label ?? widget.book,
            corpus.packs(book: widget.book, language: widget.language)),
      choice('Pāḷi search index', corpus.packs(index: true)),
      choice('Digital Pāḷi Dictionary', corpus.packs(dictionary: true)),
      for (final lang in corpus.languages)
        choice(languageName(lang), [
          ...corpus.packs(language: lang, index: true),
          if (corpus.manifest['translationGroups']?[lang] case final Map group)
            ...List<List>.from(group['packs'])
          else
            for (final volume in corpus.volumes.values)
              for (final block in volume[1])
                if (block[4][lang] case final List ref) ref
        ]),
      choice('Entire library', corpus.packs(all: true))
    ]);
  }
}
