import 'dart:js_interop';
import 'package:tipitaka_pali/reader/route_scripts.dart';
import 'package:tipitaka_pali/utils/pali_script.dart';

@JS('tprConvert')
external set convert(JSFunction fn);
void main() {
  convert = ((String script, String text) => PaliScript.getScriptOf(
      script: routeScripts[script]!, romanText: text)).toJS;
}
