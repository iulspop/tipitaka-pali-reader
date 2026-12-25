import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'tpr_design_tokens.dart';
import 'script_fonts.dart';
import '../l10n/app_localizations.dart';

String readerLabel(BuildContext context, String label) {
  final strings = Localizations.of<AppLocalizations>(context, AppLocalizations);
  if (strings == null) return label;
  final material = MaterialLocalizations.of(context);
  return switch (label) {
    'Library' => strings.library,
    'Bookmark' => strings.bookmark,
    'Settings' => strings.settings,
    'Search' => strings.search,
    'Dictionary' => strings.dictionary,
    'Close' => strings.close,
    'Clear' => strings.clear,
    'Clear history' => strings.clearHistory,
    'Share' => strings.share,
    'Back' => material.backButtonTooltip,
    'More' => material.moreButtonTooltip,
    'Save' => strings.save,
    'Copy' => strings.copy,
    _ => label,
  };
}

class Paper extends ThemeExtension<Paper> {
  final TprMode mode;
  const Paper(this.mode);
  factory Paper.resolve(BuildContext context, TprMode? preference) =>
      Paper(MediaQuery.highContrastOf(context)
          ? TprMode.highContrast
          : preference ??
              (MediaQuery.platformBrightnessOf(context) == Brightness.dark
                  ? TprMode.night
                  : TprMode.paper));
  Color call(String key) => TprTokens.colors[mode]![key]!;
  Color get ink => this('text/primary');
  Color get muted => this('text/secondary');
  Color get action => this('text/action');
  Color get page => this('surface/reader');
  Color get note => this('surface/note');
  Color get bar => this('surface/toolbar');
  Color get tabs => this('surface/tabs');
  Color get inverse => this('text/inverse');
  Color get gold => this('text/on-toolbar-accent');
  Color get selected => this('surface/selection');
  Color get rule => this('rule/decorative');
  TextStyle style(String name, [Color? color]) {
    final style = TprTokens.type[name]!;
    if (ScriptFonts.deferLiterata && style.fontFamily == 'Literata') {
      ScriptFonts.previewLiterata();
    }
    return style.copyWith(color: color ?? ink);
  }
  @override
  Paper copyWith({TprMode? mode}) => Paper(mode ?? this.mode);
  @override
  Paper lerp(Paper? other, double t) => t < .5 ? this : other ?? this;
  ThemeData get theme {
    final scheme = ColorScheme.fromSeed(
            seedColor: action,
            brightness:
                mode == TprMode.night ? Brightness.dark : Brightness.light)
        .copyWith(
            primary: this('surface/primary'),
            onPrimary: this('text/on-primary'),
            surface: page,
            onSurface: ink,
            onSurfaceVariant: muted,
            surfaceContainerLow: note,
            surfaceContainerHigh: note,
            outline: this('border/control'),
            error: this('text/error'));
    return ThemeData(
        colorScheme: scheme,
        extensions: [this],
        fontFamily: 'Inter',
        scaffoldBackgroundColor: page,
        dividerColor: rule,
        hoverColor: this('surface/hover'),
        focusColor: selected,
        textSelectionTheme: TextSelectionThemeData(
            selectionColor: selected,
            cursorColor: action,
            selectionHandleColor: action),
        inputDecorationTheme: InputDecorationTheme(
            filled: true,
            fillColor: note,
            border:
                OutlineInputBorder(borderRadius: BorderRadius.circular(10))),
        listTileTheme: ListTileThemeData(
            iconColor: action,
            textColor: ink,
            titleTextStyle: style('ui/body')),
        iconTheme: IconThemeData(color: action, size: 20),
        bottomSheetTheme: BottomSheetThemeData(
            backgroundColor: page, surfaceTintColor: Colors.transparent),
        dialogTheme: DialogThemeData(
            backgroundColor: page,
            titleTextStyle: style('reader/section-mobile', action)));
  }
}

extension ReaderTheme on BuildContext {
  Paper get paper => Theme.of(this).extension<Paper>()!;
}

class Glyph extends StatelessWidget {
  final String name;
  final Color? color;
  final double size;
  const Glyph(this.name, {this.color, this.size = 20, super.key});
  @override
  Widget build(BuildContext context) =>
      SvgPicture.asset('docs/design-system/icons/$name.svg',
          width: size,
          height: size,
          excludeFromSemantics: true,
          matchTextDirection:
              const {'Back', 'Forward', 'Next', 'Previous'}.contains(name),
          colorFilter:
              ColorFilter.mode(color ?? context.paper.action, BlendMode.srcIn));
}

class Tool extends StatelessWidget {
  final String icon, label;
  final VoidCallback? action;
  final Color? color;
  const Tool(this.icon, this.label, this.action, {this.color, super.key});
  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    return IconButton(
        tooltip: readerLabel(context, label),
        onPressed: action,
        style: ButtonStyle(
            minimumSize: const WidgetStatePropertyAll(Size.square(44)),
            padding: const WidgetStatePropertyAll(EdgeInsets.zero),
            side: WidgetStateProperty.resolveWith((s) =>
                s.contains(WidgetState.focused)
                    ? BorderSide(width: 2, color: color ?? p.action)
                    : BorderSide.none)),
        icon: Glyph(icon, color: action == null ? p.muted : color));
  }
}
