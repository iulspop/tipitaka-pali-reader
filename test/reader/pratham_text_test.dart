import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/pratham_text.dart';

void main() {
  const lex = {'mettābhāvanā', 'suttaṃ', 'saṅkhittena', 'vuttañhetaṃ'};
  test('It 27 heading and numbering stay on the local voice', () {
    expect(prathamText('7. Mettābhāvanāsuttaṃ', lex), 'mettābhāvanā suttaṃ');
    expect(prathamText('27. ‘‘Vuttañhetaṃ', lex), 'vuttañhetaṃ');
  });
  test('prefer exact entries, use only attested alternatives', () {
    expect(prathamText('Saṃkhittena.', lex), 'saṅkhittena.');
    expect(
        prathamText('Saṃkhittena.', {...lex, 'saṃkhittena'}), 'saṃkhittena.');
    expect(prathamText('Mettābhāvanāsuttaṃ', {...lex, 'mettābhāvanāsuttaṃ'}),
        'mettābhāvanāsuttaṃ');
    expect(prathamText('aññāsuttaṃ', lex), 'aññāsuttaṃ');
  });
}
