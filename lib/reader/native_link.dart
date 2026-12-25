import 'dart:convert';
import 'reading_address.dart';

/// The custom scheme is for an explicit user action. It never captures /web.
Uri? readerLink(String raw) {
  if (raw.length > 4096) return null;
  var u = Uri.tryParse(raw);
  if (u == null || u.userInfo.isNotEmpty || u.hasPort) return null;
  final originalProtocol = u.scheme == 'tpr.pali.tools' && u.host == 'open';
  if (u.scheme == 'tpr.pali.tools' && {'open', 'read'}.contains(u.host)) {
    u = u.replace(
        scheme: 'https',
        host: 'tipitakapalireader.org',
        path: '/${u.host}${u.path}');
  }
  if (u.host == readerShareHost) {
    u = u.replace(host: 'tipitakapalireader.org');
  }
  if (u.scheme != 'https' ||
      !{'tipitakapalireader.org', 'tpr.pali.tools'}.contains(u.host)) {
    return null;
  }
  if (u.queryParametersAll.values.any((v) => v.length != 1)) return null;
  if (u.path.startsWith('/read/')) return u;
  final q = u.queryParameters;
  if (!{'/open', '/open/', '/'}.contains(u.path)) return null;
  if (['book_id', 'sutta', 'read'].where(q.containsKey).length != 1) {
    return null;
  }
  // Older installations ignore the extra route. Updated apps can recover
  // the exact source line and presentation without a page-level round trip.
  if (originalProtocol && q.containsKey('tpr_path')) {
    final path = q['tpr_path']!;
    final route = Uri.tryParse(path);
    if (route == null ||
        route.hasScheme ||
        route.hasAuthority ||
        !path.startsWith('/read/') ||
        ReadingAddress.parse(route) == null) {
      return null;
    }
    return Uri.parse('https://tipitakapalireader.org$path');
  }
  if (q.containsKey('book_id')) {
    if (!RegExp(r'^[1-9]\d{0,5}$').hasMatch(q['page_number'] ?? '1')) {
      return null;
    }
    return u;
  }
  final key = (q['sutta'] ?? q['read']!).replaceAll(RegExp(r'\s+'), '');
  final work = workRegistry.lookup(key);
  if (work == null || !work.published) return u;
  return Uri.https('tipitakapalireader.org', work.path, {
    for (final k in [
      'from',
      'to',
      'primary',
      'secondary',
      'script',
      'layout',
      'widths'
    ])
      if (q.containsKey(k)) k: q[k]!,
  }).replace(fragment: u.hasFragment ? u.fragment : null);
}

class LinkDeliveries {
  Uri? _last;
  final _clock = Stopwatch();
  Uri? take(Uri input) {
    final uri = readerLink(input.toString());
    if (uri == null || uri == _last && _clock.elapsedMilliseconds < 2000) {
      return null;
    }
    _last = uri;
    _clock
      ..reset()
      ..start();
    return uri;
  }
}

Uri originalAppLink(Uri route, String key, (String, int)? page, String pali,
    {String? name}) {
  final fields = <String, String>{
    if (page == null)
      'sutta': key
    else ...{'book_id': page.$1, 'page_number': page.$2.toString()},
    if (page != null && pali.trim().isNotEmpty)
      'selected_text': base64Encode(
          utf8.encode(String.fromCharCodes(pali.trim().runes.take(120)))),
    if (page != null)
      'name': String.fromCharCodes((name ?? key).runes.take(100)),
    'tpr_path': route.toString(),
  };
  final uri =
      Uri(scheme: 'tpr.pali.tools', host: 'open', queryParameters: fields);
  if (uri.toString().length <= 4096) return uri;
  fields.remove('tpr_path');
  return uri.replace(queryParameters: fields);
}
