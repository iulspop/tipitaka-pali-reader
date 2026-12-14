import 'dart:async';
import 'package:desktop_multi_window/desktop_multi_window.dart';
import 'package:uuid/uuid.dart';
import '../services/prefs.dart';
import 'session.dart';

/// Each desktop engine owns one navigation history. Only the first engine
/// updates the list of windows to reopen on the next application start.
class ReaderWindows {
  static const registry = 'reader.windows.v1';
  static const prefix = 'reader:';
  static bool enabled = false;
  static String? secondary;
  static StreamSubscription<void>? subscription;
  static Future<bool> initialize() async {
    final current = await WindowController.fromCurrentEngine();
    enabled = true;
    if (!current.arguments.startsWith(prefix)) return false;
    secondary = current.arguments.substring(prefix.length);
    return true;
  }

  static Future<void> show(String id) async {
    await WindowController.create(
        WindowConfiguration(arguments: '$prefix$id', hiddenAtLaunch: false));
  }

  static Future<void> restore() async {
    if (!enabled || secondary != null || subscription != null) return;
    final ids = Prefs.instance.getStringList(registry) ?? [];
    for (final id in ids) {
      await show(id);
    }
    subscription = onWindowsChanged.listen((_) async {
      final windows = await WindowController.getAll();
      await Prefs.instance.setStringList(registry, [
        for (final w in windows)
          if (w.arguments.startsWith(prefix))
            w.arguments.substring(prefix.length)
      ]);
    });
  }

  static Future<void> newWindow(Session source) => _create(null, source);

  static Future<void> detach(Document document, Session source) async {
    await _create(document, source);
    source.close(document);
  }

  static Future<void> _create(Document? document, Session source) async {
    final id = const Uuid().v4();
    final next = Session(Prefs.instance, window: id);
    if (document == null) {
      next.current
        ..title = 'New tab'
        ..searching = true;
    } else {
      next.tabs
        ..clear()
        ..add(document);
    }
    next.mode = source.mode;
    next.scale = source.scale;
    next.leading = source.leading;
    next.hint = false;
    await next.flush();
    await show(id);
  }
}
