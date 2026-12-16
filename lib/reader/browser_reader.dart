import 'dart:js_interop';
import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

bool get browserHidden => web.document.hidden;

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
