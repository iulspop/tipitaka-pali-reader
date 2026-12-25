import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import '../services/prefs.dart';
import '../utils/font_utils.dart';
import '../utils/pali_script_converter.dart';

/// Only the isolated web build stages these families as ordinary assets.
/// Keep Flutter's normal registration for installed apps and development.
class ScriptFonts {
  static const enabled = kIsWeb && bool.fromEnvironment('TPR_LAZY_FONTS');
  static const deferLiterata =
      enabled && bool.fromEnvironment('TPR_DEFER_LITERATA');
  static final _loads = <String, Future<void>>{};
  static Future<Map>? _catalog;

  static Future<Map> _readCatalog() async {
    try {
      return jsonDecode(await rootBundle.loadString('script-fonts.json'))
          as Map;
    } catch (_) {
      _catalog = null;
      rethrow;
    }
  }

  static Future<void> restore() async {
    if (!enabled) return;
    final script = listOfScripts
            .where((item) => item.localeCode == Prefs.currentScriptLanguage)
            .firstOrNull
            ?.script ??
        Script.roman;
    try {
      await ensure(script);
    } catch (_) {
      // A missing asset on offline restart must not prevent opening the library.
      debugPrint('Using fallback for ${script.name}');
    }
  }

  static Future<void> ensure(Script script) async {
    if (!enabled) return;
    if (script == Script.roman &&
        !Prefs.instance.containsKey(romanFontNamePref)) {
      return;
    }
    final family = FontUtils.getfontName(script: script);
    if (family == 'Literata' && deferLiterata) return literata();
    if (family == null ||
        const {'Gentium Plus', 'TPR Serif', 'Literata', 'Inter', 'Roboto'}
            .contains(family)) {
      return;
    }
    try {
      await _loads.putIfAbsent(family, () => _register(family));
    } catch (_) {
      _loads.remove(family);
      rethrow;
    }
  }

  static String? translationFamily(String? language) => const {
    'zh': 'TPR Chinese',
    'ja': 'NotoSerifJP',
    'ko': 'NotoSerifKR',
    'bn': 'NotoSansBengali',
    'km': 'NotoSansKhmer',
    'ta': 'NotoSansTamil',
    'si': 'NotoSansSinhala',
    'my': 'Pyidaungsu',
    'th': 'Sarabun',
    'lo': 'Lao Pali Regular',
    'hi': 'NotoSansDevanagari',
    'mr': 'NotoSansDevanagari',
    'ne': 'NotoSansDevanagari',
  }[language];

  static Future<void> translation(String? language) async {
    final family = translationFamily(language);
    if (!enabled || family == null) return;
    try {
      await _loads.putIfAbsent(family, () => _register(family));
    } catch (_) {
      _loads.remove(family);
      debugPrint('Using device fallback for $family');
    }
  }

  static Future<void> literata() async {
    if (!deferLiterata) return;
    try {
      await _loads.putIfAbsent('Literata', () => _register('Literata'));
    } catch (_) {
      _loads.remove('Literata');
      rethrow;
    }
  }

  static void previewLiterata() {
    if (!deferLiterata || _loads.containsKey('Literata')) return;
    literata().catchError((Object _) {
      debugPrint('Literata unavailable. Using fallback.');
    });
  }

  static Future<void> _register(String family) async {
    final catalog = await (_catalog ??= _readCatalog());
    final files = catalog[family.toLowerCase()] as List?;
    if (files == null) return;
    final loader = FontLoader(family);
    for (final file in files.cast<String>()) {
      loader.addFont(rootBundle.load(file));
    }
    await loader.load();
  }
}
