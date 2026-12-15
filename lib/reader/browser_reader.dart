import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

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
