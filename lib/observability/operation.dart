import 'bridge.dart';
export 'bridge.dart';

void workspaceAction(String action, {String outcome = 'success'}) {
  observe('point', 'workspace.action', {'action': action, 'outcome': outcome});
}

String resultBucket(int count) => switch (count) {
      0 => 'none',
      1 => 'one',
      < 10 => 'few',
      _ => 'many',
    };

class ReaderOperation {
  final String token;
  ReaderOperation(String name, [Map<String, Object> fields = const {}])
      : token = observe('begin', name, fields);
  bool _closed = false;
  void annotate(Map<String, Object> fields) {
    if (!_closed && token.isNotEmpty) observe('annotate', token, fields);
  }

  void end(String outcome, [Map<String, Object> fields = const {}]) {
    if (_closed || token.isEmpty) return;
    _closed = true;
    observe('end', token, {'outcome': outcome, ...fields});
  }

  String get header => _closed || token.isEmpty ? '' : observe('header', token);
}

// Local to a search surface. No query or document identity crosses the bridge.
class SearchObservation {
  String _previous = '';
  String _results = '';

  void clearResults() => _results = '';

  ReaderOperation submit({required bool advanced, required String scope}) {
    if (_previous.isNotEmpty) observe('resubmit', _previous);
    final operation = ReaderOperation('search.execute', {
      'search_mode': advanced ? 'advanced' : 'simple',
      'search_scope': scope,
    });
    _previous = _results = operation.token;
    return operation;
  }

  void open(int index) {
    observe('openResult', _results, {
      'rank_bucket': switch (index) {
        < 0 => 'unknown',
        0 => 'first',
        < 5 => 'top_five',
        _ => 'later',
      }
    });
    _previous = _results = '';
  }
}
