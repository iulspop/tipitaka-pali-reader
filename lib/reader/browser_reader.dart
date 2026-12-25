import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'dart:js_interop';
import 'dart:ui_web' as ui_web;
import 'dart:typed_data';
import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

// The query stays in the form until explicit submission to a mounted reader.
void connectHomeSearch(void Function(String, int, int)? search) {
  final home = web.document.getElementById('instant-home');
  if (home == null) return;
  if (search == null) {
    home.dispatchEvent(web.Event('tpr-home-error'));
    return;
  }
  var consumed = false;
  home.addEventListener('tpr-home-submit', ((web.Event event) {
    final input = home.querySelector('input') as web.HTMLInputElement?;
    final token = home.getAttribute('data-submit');
    if (consumed || input == null || token == null || !home.isConnected) return;
    consumed = true;
    final query = input.value;
    search(query, input.selectionStart ?? query.length, input.selectionEnd ?? query.length);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (home.isConnected && home.getAttribute('data-submit') == token) {
        home.dispatchEvent(web.Event('tpr-home-ack'));
      }
    });
  }).toJS);
  home.dispatchEvent(web.Event('tpr-home-ready'));
}

@JS('tprPublishedQuote')
external JSString _publishedQuote(JSString url);

String publishedQuote(String text) {
  if (!hasClipEditor) return text;
  final last = text.lastIndexOf('\n') + 1;
  final url = text.substring(last);
  if (!url.startsWith('https://palireader.org/read/')) return text;
  try {
    return text.substring(0, last) + _publishedQuote(url.toJS).toDart;
  } catch (_) {
    return text;
  }
}

@JS('tprOpenClip')
external JSPromise<JSAny?> _openClip(JSString url, JSString text, JSString entry, JSString citation, JSAny? saved);
bool get hasClipEditor => web.document.querySelector('script[src="/sharing.js"]') != null;
Future<void> openClipEditor(String url, String text, String entry, String citation, Map<String,List<String>>? saved) async {
  await _openClip(url.toJS, text.toJS, entry.toJS, citation.toJS, saved.jsify()).toDart;
}

String? get initialPaperName => web.document.documentElement?.getAttribute('data-paper');

bool get browserHidden => web.document.hidden;

// Flutter's view may not have keyboard focus on the first page load.
VoidCallback listenForReaderKeys(bool Function(LogicalKeyboardKey key, bool shift) open) {
  final nav = web.window.navigator;
  if (RegExp('Android|iPhone|iPad|iPod').hasMatch(nav.userAgent) ||
      (nav.userAgent.contains('Macintosh') && nav.maxTouchPoints > 1)) {
    return () {};
  }
  final listener = ((web.KeyboardEvent event) {
    if (event.defaultPrevented || event.isComposing ||
        event.ctrlKey == event.metaKey || event.altKey ||
        web.document.querySelector('dialog[open]') != null) {
      return;
    }
    final key = switch (event.key.toLowerCase()) {
      'b' => LogicalKeyboardKey.keyB,
      't' || 'w' when !event.shiftKey && event.cancelable &&
          (event.metaKey || !nav.userAgent.contains('Macintosh')) =>
        event.key.toLowerCase() == 't' ? LogicalKeyboardKey.keyT : LogicalKeyboardKey.keyW,
      'f' when !event.shiftKey => LogicalKeyboardKey.keyF,
      _ => null,
    };
    if (key == null) return;
    if (key != LogicalKeyboardKey.keyF && event.repeat) {
      event.preventDefault();
      return;
    }
    if (open(key, event.shiftKey)) event.preventDefault();
  }).toJS;
  web.window.addEventListener('keydown', listener, true.toJS);
  return () => web.window.removeEventListener('keydown', listener, true.toJS);
}

List<String> get installedReaderLanguages => const [];
bool get localSearchReady => false;
Widget nativeDownloads() => const SizedBox.shrink();

Color? _browserPage;

void syncBrowserTheme(Color page) {
  if (_browserPage == page) return;
  _browserPage = page;
  final color = '#${page.toARGB32().toRadixString(16).substring(2)}';
  final document = web.document;
  // Safari can sample the page background behind its translucent controls.
  (document.documentElement as web.HTMLElement).style
    ..backgroundColor = color
    ..setProperty(
        'color-scheme', page.computeLuminance() < .5 ? 'dark' : 'light');
  document.body?.style.backgroundColor = color;
  final theme = document.querySelector('meta[name="theme-color"]') ??
      (web.HTMLMetaElement()..name = 'theme-color');
  theme.setAttribute('content', color);
  if (!theme.isConnected) document.head?.appendChild(theme);
}

// Keep Flutter's menu layout, but let Safari deliver the user's activation
// directly to a button, including the gesture needed to unlock web audio.
class BrowserMenuAction extends StatefulWidget {
  final Widget child;
  final String label;
  final VoidCallback onPressed;
  const BrowserMenuAction(
      {super.key,
      required this.label,
      required this.onPressed,
      required this.child});

  @override
  State<BrowserMenuAction> createState() => _BrowserMenuActionState();
}

class _BrowserMenuActionState extends State<BrowserMenuAction> {
  @override
  Widget build(BuildContext context) => Stack(children: [
        widget.child,
        Positioned.fill(
            child: HtmlElementView.fromTagName(
          tagName: 'button',
          isVisible: false,
          onElementCreated: (element) {
            final button = element as web.HTMLButtonElement;
            button.type = 'button';
            button.setAttribute('aria-label', widget.label);
            button.style.cssText =
                'width:100%;height:100%;border:0;background:transparent;'
                'padding:0;appearance:none;touch-action:manipulation;cursor:pointer;';
            // Preserve the focused selection until the click is dispatched.
            button.onmousedown =
                ((web.Event event) => event.preventDefault()).toJS;
            button.onclick = ((web.Event event) {
              if (mounted) widget.onPressed();
            }).toJS;
          },
        )),
      ]);
}

@JS('tprMessages')
external JSObject? get _chat;
bool get readerChatAvailable => _chat != null;

@JS('tprMessages.open')
external void _openChat(String context, JSUint8Array? clip);
@JS('tprMessages.listen')
external void _listenChat(JSFunction callback);
void showReaderChat(String context, Uint8List? clip) =>
    _openChat(context, clip?.toJS);
void listenReaderChat(void Function(bool) callback) =>
    _listenChat(callback.toJS);

({String anchor, double progress, bool hold, String? intent, bool dismissed, String? ticket})? readingPreviewCursor() {
  final panel = web.document.getElementById('preview');
  if (panel == null) return null;
  panel.dispatchEvent(web.Event('tpr-snapshot'));
  return (
    anchor: panel.getAttribute('data-cursor') ?? '',
    ticket: panel.getAttribute('data-ticket'),
    progress: double.tryParse(panel.getAttribute('data-progress') ?? '') ?? 0,
    intent: panel.getAttribute('data-intent'),
    dismissed: panel.getAttribute('data-dismissed') == 'true',
    hold: panel.getAttribute('data-hold') == 'true',
  );
}

void finishReadingPreview(bool visible) {
  web.document.getElementById('preview')?.dispatchEvent(
      web.Event(visible ? 'tpr-visible' : 'tpr-unavailable'));
}

String? get readingPreviewView =>
    web.document.querySelector('#preview article')?.getAttribute('data-view');

@JS('tprSelectionLink')
external String? readingSelectionLink(String payload);

@JS('tprAssistantSelection')
external JSFunction? get _assistantSelection;

bool get canShareWithAssistant => _assistantSelection != null;

void shareWithAssistant(Uri? link) {
  _assistantSelection?.callAsFunction(null, link?.toString().toJS);
}

// A pilot window owns its own trail, including when a browser duplicates
// sessionStorage into a new window. Preferences and bookmarks remain shared.
String? get browserTrail {
  try { return web.window.sessionStorage.getItem('tpr.trail'); } catch (_) { return null; }
}
bool saveBrowserTrail(String data) {
  try {web.window.sessionStorage.setItem('tpr.trail',data);return true;} catch (_) {return false;}
}

String? get browserEntry {
  final saved = web.document.getElementById('preview')?.getAttribute('data-entry');
  if (saved != null) return saved;
  final state=web.window.history.state.dartify();
  return state is Map && state['tpr'] is String ? state['tpr'] as String : null;
}
void writeBrowserEntry(String id,String path,bool push) {
  final history=web.window.history;
  final state=history.state.dartify();
  final next={if(state is Map)...state,'tpr':id}.jsify();
  if(push){history.pushState(next,'',path);}else{history.replaceState(next,'',path);}
}
VoidCallback watchBrowserEntries(bool Function(String) restore,VoidCallback flush){
  final pop=((web.Event event){
    final id=browserEntry;
    if(id==null)return;
    event.stopImmediatePropagation();
    if(!restore(id))web.window.location.reload();
  }).toJS;
  final save=((web.Event _) => flush()).toJS;
  web.window.addEventListener('popstate',pop,true.toJS);
  web.window.addEventListener('pagehide',save);
  return (){
    web.window.removeEventListener('popstate',pop,true.toJS);
    web.window.removeEventListener('pagehide',save);
  };
}

// The reader owns hash anchors and back/forward in pilot builds.
void ownReaderHistory() => ui_web.urlStrategy = null;

String? get previewDigest => web.document.querySelector('meta[name="reader-manifest"]')?.getAttribute('content');
void markReaderPosition(double leading) {
  web.window.performance.mark('tpr.reader.position', web.PerformanceMarkOptions(detail: leading.toJS));
}
