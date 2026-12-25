/// The printed Pāḷi uses spaced quotation marks. Keep the same substitutions
/// for display, copied text and the source offsets used by passage links.
const _forms = {
  '‘‘ ': '“',
  ' ’’': '”',
  '‘ ': '‘',
  ' ’': '’',
  '’ ': '’',
};

String tightenPaliQuotes(String source) {
  for (final form in _forms.entries) {
    source = source.replaceAll(form.key, form.value);
  }
  return source;
}

/// Map displayed UTF-16 boundaries back to the original string. One visible
/// quote selects its complete source spelling, including removed spacing.
/// Build the map only for selected or highlighted lines with substitutions.
List<int>? paliQuoteBoundaries(String source, String displayed) {
  final offsets = List.generate(source.length + 1, (i) => i);
  for (final form in _forms.entries) {
    for (final match in form.key.allMatches(source).toList().reversed) {
      offsets.removeRange(match.start + 1, match.end);
    }
    source = source.replaceAll(form.key, form.value);
  }
  return source == displayed ? offsets : null;
}
