import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/appearance.dart';
import 'package:tipitaka_pali/reader/tpr_design_tokens.dart';

void main() {
  for (final mode in TprMode.values) {
    testWidgets('Library control is accessible in ${mode.name}',
        (tester) async {
      final semantics = tester.ensureSemantics();
      var opened = false;
      final paper = Paper(mode);
      await tester.pumpWidget(MaterialApp(
        theme: paper.theme,
        home: Scaffold(body: Tool('Library', 'Library', () => opened = true)),
      ));
      await tester.pumpAndSettle();
      final control = find.byTooltip('Library');
      expect(tester.getSize(control).shortestSide, greaterThanOrEqualTo(44));
      expect(Theme.of(tester.element(control)).scaffoldBackgroundColor,
          paper.page);
      await tester.tap(control);
      expect(opened, isTrue);
      semantics.dispose();
    });
  }
}
