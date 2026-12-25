import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/observability/fields.g.dart';
import 'package:tipitaka_pali/observability/operation.dart';

void main() {
  test('manual observation contracts reject arbitrary values before interop',
      () {
    expect(
        validObservation('begin', 'narration.start',
            {'entry_point': 'selection', 'requested_voice': 'george'}),
        isTrue);
    expect(validObservation('point', 'selection.action', {'action': 'copy'}),
        isTrue);
    expect(
        validObservation(
            'end', 'token', {'outcome': 'success', 'codec': 'opus'}),
        isTrue);
    expect(validObservation('point', 'search.execute', {'text': 'sensitive'}),
        isFalse);
    expect(validObservation('begin', 'generation.attempt', {}), isFalse);
    expect(
        validObservation('end', 'token', {'error_code': 'free text'}), isFalse);
    expect(validObservation('end', 'token', {'retry_count': -1}), isFalse);
    expect(
        validObservation(
            'progress', 'token', {'clip': 0, 'position': 500, 'rate': 1.25}),
        isTrue);
  });
  test('disabled instrumentation does not propagate a trace', () {
    final action = ReaderOperation('reader.start');
    expect(action.token, isEmpty);
    expect(action.header, isEmpty);
    action.end('success');
    action.end('failure');
  });
}
