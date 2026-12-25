import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:flutter/material.dart';
import '../services/database/database_helper.dart';
import '../services/language_installer.dart';
import '../services/prefs.dart';
import 'appearance.dart';
import 'corpus.dart';
import 'session.dart';
import 'windows.dart';
import 'workspace.dart' show Workspace, readerAudioUrl;

String publishedQuote(String text) => text;
bool get hasClipEditor => false;
bool get canShareWithAssistant => false;
void shareWithAssistant(Uri? link) {}
Future<void> openClipEditor(String url, String text, String entry, String citation, Map<String,List<String>>? saved) async {}

String? get initialPaperName => null;

bool get browserHidden => false;

VoidCallback listenForReaderKeys(bool Function(LogicalKeyboardKey key, bool shift) open) => () {};

List<String> get installedReaderLanguages => DatabaseHelper.installedLanguages;
bool get localSearchReady => DatabaseHelper.sentenceSearchAvailable;

void syncBrowserTheme(Color page) {}

class BrowserMenuAction extends StatelessWidget {
  final Widget child;
  const BrowserMenuAction(
      {super.key,
      required String label,
      required VoidCallback onPressed,
      required this.child});
  @override
  Widget build(BuildContext context) => child;
}

class ReaderHome extends StatefulWidget {
  final WidgetBuilder fallback;
  const ReaderHome({required this.fallback, super.key});
  @override
  State<ReaderHome> createState() => _ReaderHomeState();
}

class _ReaderHomeState extends State<ReaderHome> {
  late Future<Corpus?> pending = load();
  Future<Corpus?> load() async {
    final db = await DatabaseHelper().database;
    if (!DatabaseHelper.sentenceDataAvailable) return null;
    final corpus = Corpus(db);
    await corpus.load();
    if (ReaderWindows.secondary == null) {
      try {
        await Session(Prefs.instance)
            .importLegacy(corpus, restoreTabs: Prefs.restoreTabs);
      } catch (error) {
        debugPrint('Reader import failed: ${error.runtimeType}');
      }
    }
    return corpus;
  }

  @override
  Widget build(BuildContext context) => FutureBuilder(
      future: pending,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return Scaffold(
              body: Center(
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
            const Text('Could not load the library.'),
            TextButton(
                onPressed: () => setState(() {
                      pending = load();
                    }),
                child: const Text('Retry')),
            TextButton(
                onPressed: () => Navigator.push(
                    context, MaterialPageRoute(builder: widget.fallback)),
                child: const Text('Open original reader'))
          ])));
        }
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        return snapshot.data == null
            ? widget.fallback(context)
            : Workspace(corpus: snapshot.data!, audioUrl: readerAudioUrl);
      });
}

Widget nativeDownloads() => Column(children: [
      for (final lang in LanguageInstaller.available) _Download(lang)
    ]);

class _Download extends StatefulWidget {
  final LanguageOption language;
  const _Download(this.language);
  @override
  State<_Download> createState() => _DownloadState();
}

class _DownloadState extends State<_Download> {
  String? step;
  bool busy = false;
  Future<void> install() async {
    setState(() {
      busy = true;
      step = 'Starting';
    });
    try {
      await LanguageInstaller.install(widget.language, onStep: (s, v, msg) {
        if (mounted) setState(() => step = s.label);
      });
    } catch (_) {
      step = 'Download failed · Retry';
    }
    if (mounted) setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final installed = LanguageInstaller.isInstalled(widget.language.code);
    return ListTile(
        title: Text(widget.language.name),
        subtitle: Text(installed ? 'Installed' : step ?? 'Download'),
        onTap: installed || busy ? null : install,
        trailing: busy
            ? const CircularProgressIndicator()
            : Glyph(installed ? 'Check' : 'Download'));
  }
}

bool get readerChatAvailable => false;
void showReaderChat(String context, List<int>? clip) {}
void listenReaderChat(void Function(bool) callback) {}

({String anchor, double progress, bool hold, String? intent, bool dismissed, String? ticket})? readingPreviewCursor() => null;
void connectHomeSearch(void Function(String, int, int)? search) {}

void finishReadingPreview(bool visible) {}

String? get readingPreviewView => null;
String? readingSelectionLink(String payload) => null;

String? get browserTrail => null;
bool saveBrowserTrail(String data) => false;
String? get browserEntry => null;
void writeBrowserEntry(String id,String path,bool push) {}
VoidCallback watchBrowserEntries(bool Function(String) restore,VoidCallback flush)=>(){};

void ownReaderHistory() {}

String? get previewDigest => null;
void markReaderPosition(double leading) {}
