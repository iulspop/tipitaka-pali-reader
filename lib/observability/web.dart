import 'dart:convert';
import 'dart:js_interop';
import 'fields.g.dart';

@JS('tprObserve')
external JSString _observe(JSString command, JSString name, JSString data);
String observe(String command, String name,
    [Map<String, Object> fields = const {}]) {
  if (!const bool.fromEnvironment('TPR_OBSERVE')) return '';
  try {
    if (!validObservation(command, name, fields)) return '';
    return _observe(command.toJS, name.toJS, jsonEncode(fields).toJS).toDart;
  } catch (_) {
    return '';
  }
}
