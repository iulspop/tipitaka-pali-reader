part of 'workspace.dart';

enum _TabTarget { current, foreground, background }

_TabTarget _linkTarget({bool address = false}) {
  final keys = HardwareKeyboard.instance;
  if (_isMacOS ? keys.isMetaPressed : keys.isControlPressed) {
    return keys.isShiftPressed ? _TabTarget.foreground : _TabTarget.background;
  }
  if (address && keys.isAltPressed) return _TabTarget.foreground;
  return _TabTarget.current;
}

extension _TabKeys on _WorkspaceState {
  void setTabMenu(bool enabled) {
    if (!_isMacOS || !ReaderWindows.enabled) {
      return;
    }
    const menu = MethodChannel('tpr/tab_menu');
    menu.setMethodCallHandler(enabled
        ? (call) async {
            final command = call.method;
            final key = switch (command) {
              'new' || 'restore' => LogicalKeyboardKey.keyT,
              'close' || 'closeWindow' => LogicalKeyboardKey.keyW,
              'newWindow' => LogicalKeyboardKey.keyN,
              'search' => LogicalKeyboardKey.keyA,
              'address' => LogicalKeyboardKey.keyL,
              'find' => LogicalKeyboardKey.keyF,
              'next' => LogicalKeyboardKey.arrowRight,
              'previous' => LogicalKeyboardKey.arrowLeft,
              _ => LogicalKeyboardKey.findKeyByKeyId(command.codeUnitAt(0))
            };
            if (key != null && mounted) {
              dispatchTabKey(key,
                  command: true,
                  ctrl: false,
                  shift: const {'search', 'restore', 'closeWindow'}
                      .contains(command),
                  alt: command == 'next' || command == 'previous');
            }
          }
        : null);
    menu.invokeMethod<void>('enabled', enabled);
  }

  void cycleTab(int delta) {
    final visible =
        s.tabs.where((d) => d == s.tab || !s.folded.contains(d.group)).toList();
    s.select(visible[(visible.indexOf(s.tab) + delta) % visible.length]);
  }

  Future<void> windowAction({required bool close}) async {
    try {
      if (close) {
        await s.flush();
        await windowManager.ensureInitialized();
        await windowManager.close();
      } else {
        await ReaderWindows.newWindow(s);
      }
    } catch (_) {
      if (mounted) {
        message(close
            ? 'Unable to close this window.'
            : 'Unable to open another window.');
      }
    }
  }

  // Listen before text fields and focus traversal. The address and tab
  // palettes each use their own route outside the workspace focus tree.
  KeyEventResult handleTabKey(KeyEvent event) {
    if (!mounted ||
        event is! KeyDownEvent ||
        !(_isMacOS || _isWindows || _isLinux)) {
      return KeyEventResult.ignored;
    }
    final k = HardwareKeyboard.instance;
    final key = event.logicalKey;
    // The browser listener handles these shortcuts before Flutter.
    if (kIsWeb && (key == LogicalKeyboardKey.keyF ||
        key == LogicalKeyboardKey.keyB ||
        (key == LogicalKeyboardKey.keyT || key == LogicalKeyboardKey.keyW) &&
            !k.isShiftPressed)) {
      return KeyEventResult.ignored;
    }
    final mac = _isMacOS;
    final ctrl = k.isControlPressed && !k.isMetaPressed;
    final command = mac ? k.isMetaPressed && !k.isControlPressed : ctrl;
    final shift = k.isShiftPressed, alt = k.isAltPressed;
    return dispatchTabKey(key,
        command: command, ctrl: ctrl, shift: shift, alt: alt);
  }

  KeyEventResult dispatchTabKey(LogicalKeyboardKey key,
      {required bool command,
      required bool ctrl,
      required bool shift,
      required bool alt}) {
    final mac = _isMacOS;
    if (!command && !ctrl && !alt) return KeyEventResult.ignored;
    if ((command || ctrl) && shift && !alt && key == LogicalKeyboardKey.keyB && !phone) {
      s.toggleBookmarks();
      return KeyEventResult.handled;
    }
    final inPopup = paletteOpen || tabSearchOpen;
    // Accept Ctrl+F on Mac keyboards as well as the platform shortcut.
    if ((command || ctrl) &&
        !shift &&
        !alt &&
        key == LogicalKeyboardKey.keyF &&
        !inPopup &&
        !loc.searching &&
        section != null &&
        lines.isNotEmpty) {
      final finder = documentFindKey.currentState;
      if (finder != null) {
        finder.focusSearch();
      } else if (ModalRoute.of(context)?.isCurrent == true) {
        openFindBar();
      } else {
        return KeyEventResult.ignored;
      }
      return KeyEventResult.handled;
    }
    if (!inPopup && ModalRoute.of(context)?.isCurrent != true) {
      return KeyEventResult.ignored;
    }

    if (alt &&
        !command &&
        !ctrl &&
        !shift &&
        !inPopup &&
        !loc.searching &&
        (key == LogicalKeyboardKey.arrowUp ||
            key == LogicalKeyboardKey.arrowDown)) {
      final focus = FocusManager.instance.primaryFocus?.context;
      // A passage can retain read-only text focus after a context click.
      final field = focus?.findAncestorWidgetOfExactType<EditableText>();
      if (field?.readOnly == false || lines.isEmpty || section == null) {
        return KeyEventResult.ignored;
      }
      final next = key == LogicalKeyboardKey.arrowDown;
      if (continuous) {
        unawaited(moveInFlow(next));
      } else {
        final target = next ? documentRange?.next : documentRange?.previous;
        if (target == null) return KeyEventResult.ignored;
        goDocument(target);
      }
      return KeyEventResult.handled;
    }
    VoidCallback? action;
    if (ctrl && !alt && key == LogicalKeyboardKey.tab) {
      action = () => cycleTab(shift ? -1 : 1);
    } else if (ctrl &&
        !alt &&
        (key == LogicalKeyboardKey.pageUp ||
            key == LogicalKeyboardKey.pageDown)) {
      final delta = key == LogicalKeyboardKey.pageUp ? -1 : 1;
      action = shift
          ? () => s.move(s.tab, s.selected + delta)
          : () => cycleTab(delta);
    } else if (command && !alt) {
      if (!shift && key == LogicalKeyboardKey.keyB && !immersive) {
        action = toggleLibrary;
      } else if (key == LogicalKeyboardKey.keyT) {
        action = shift
            ? () {
                if (s.closed.isNotEmpty) s.restore(s.closed.first);
              }
            : () => s.search(newTab: true);
      } else if (key == LogicalKeyboardKey.keyW) {
        action = shift
            ? (ReaderWindows.enabled ? () => windowAction(close: true) : null)
            : () => s.close(s.tab);
      } else if (shift &&
          key == LogicalKeyboardKey.keyA &&
          !phone &&
          !immersive) {
        action = tabSearchOpen ? () {} : tabs;
      } else if (!shift &&
          key == LogicalKeyboardKey.keyN &&
          ReaderWindows.enabled) {
        action = () => windowAction(close: false);
      } else if (!shift &&
          (key == LogicalKeyboardKey.keyL || key == LogicalKeyboardKey.keyK)) {
        if (paletteOpen) return KeyEventResult.ignored;
        action = showPalette;
      } else if (!shift && key == LogicalKeyboardKey.f4 && ctrl) {
        action = () => s.close(s.tab);
      } else if (mac &&
          (key == LogicalKeyboardKey.bracketLeft ||
              key == LogicalKeyboardKey.bracketRight)) {
        final forward = key == LogicalKeyboardKey.bracketRight;
        action = shift
            ? () => cycleTab(forward ? 1 : -1)
            : forward
                ? s.forward
                : s.back;
      } else if (!shift) {
        const digits = [
          LogicalKeyboardKey.digit1,
          LogicalKeyboardKey.digit2,
          LogicalKeyboardKey.digit3,
          LogicalKeyboardKey.digit4,
          LogicalKeyboardKey.digit5,
          LogicalKeyboardKey.digit6,
          LogicalKeyboardKey.digit7,
          LogicalKeyboardKey.digit8,
          LogicalKeyboardKey.digit9
        ];
        final index = digits.indexOf(key);
        if (index >= 0) {
          final target =
              index == 8 ? s.tabs.last : s.tabs.elementAtOrNull(index);
          if (target != null) action = () => s.select(target);
        }
      }
    }
    if (!shift &&
        (key == LogicalKeyboardKey.arrowRight ||
            key == LogicalKeyboardKey.arrowLeft)) {
      final forward = key == LogicalKeyboardKey.arrowRight;
      if (mac && command && alt) {
        action = () => cycleTab(forward ? 1 : -1);
      } else if ((mac && command && !alt) || (!command && !ctrl && alt)) {
        final focus = FocusManager.instance.primaryFocus?.context;
        if (focus?.findAncestorWidgetOfExactType<EditableText>() == null &&
            !inPopup) {
          action = forward ? s.forward : s.back;
        }
      }
    }
    if (action == null) return KeyEventResult.ignored;
    if (inPopup) Navigator.of(scaffold.currentContext!).pop();
    action();
    return KeyEventResult.handled;
  }
}
