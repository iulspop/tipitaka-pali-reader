import 'package:flutter/material.dart';

import 'appearance.dart';
import 'session.dart';

enum _Format { linked, quote, link }

class PassageActions extends StatefulWidget {
  const PassageActions({
    super.key,
    required this.mark,
    required this.link,
    required this.onCopy,
    required this.onShare,
    this.languages = const {},
  });

  final Mark mark;
  final Uri? link;
  final ValueChanged<String> onCopy, onShare;
  final Map<String, (Mark, Uri?)> languages;

  @override
  State<PassageActions> createState() => _PassageActionsState();
}

class _PassageActionsState extends State<PassageActions> {
  late _Format format = widget.link == null ? _Format.quote : _Format.linked;
  String? language;
  (Mark, Uri?) get selected =>
      widget.languages[language] ?? (widget.mark, widget.link);

  String get payload {
    final (mark, link) = selected;
    final citation = mark.citation();
    return switch (format) {
      _Format.quote => citation,
      _Format.link => link.toString(),
      _Format.linked => mark.linkedQuote(link),
    };
  }

  @override
  Widget build(BuildContext context) {
    final p = context.paper;
    final (mark, link) = selected;
    final label = p.style('ui/body').copyWith(fontSize: 14);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (mark.excerpt.isNotEmpty)
        Container(
          decoration: BoxDecoration(
              border: Border(left: BorderSide(color: p.action, width: 2))),
          padding: const EdgeInsets.only(left: 14),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 96),
            child: SingleChildScrollView(
              primary: false,
              child: Text(mark.quoteText,
                  style: p
                      .style('pair/pali')
                      .copyWith(fontSize: 18, height: 1.35)),
            ),
          ),
        ),
      if (widget.languages.isNotEmpty)
        DropdownButton<String>(
          isExpanded: true,
          value: language ?? '',
          dropdownColor: p.note,
          style: label.copyWith(color: p.ink),
          items: [
            const DropdownMenuItem(
                value: '', child: Text('All selected languages')),
            for (final code in widget.languages.keys)
              DropdownMenuItem(value: code, child: Text(code)),
          ],
          onChanged: (code) => setState(() {
            language = code;
            if (selected.$2 == null) format = _Format.quote;
          }),
        ),
      const SizedBox(height: 16),
      if (link != null)
        DecoratedBox(
          decoration: BoxDecoration(
              color: p.note, borderRadius: BorderRadius.circular(14)),
          child: Padding(
              padding: const EdgeInsets.all(4),
              child: Row(children: [
                for (final entry in const {
                  _Format.linked: 'Quote + link',
                  _Format.quote: 'Quote',
                  _Format.link: 'Link',
                }.entries)
                  Expanded(
                      flex: entry.key == _Format.linked ? 3 : 2,
                      child: Semantics(
                          selected: format == entry.key,
                          inMutuallyExclusiveGroup: true,
                          child: TextButton(
                            onPressed: () => setState(() => format = entry.key),
                            style: TextButton.styleFrom(
                              minimumSize: const Size(0, 40),
                              padding:
                                  const EdgeInsets.symmetric(horizontal: 4),
                              backgroundColor:
                                  format == entry.key ? p.selected : null,
                              shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(10)),
                            ),
                            child: Text(entry.value,
                                textAlign: TextAlign.center,
                                style: label.copyWith(
                                    color: format == entry.key
                                        ? p.action
                                        : p.muted)),
                          ))),
              ])),
        ),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(
            child: OutlinedButton.icon(
          onPressed: () => widget.onCopy(payload),
          style: OutlinedButton.styleFrom(
              foregroundColor: p.action,
              side: BorderSide(color: p.rule),
              minimumSize: const Size(0, 46),
              padding: const EdgeInsets.symmetric(horizontal: 6)),
          icon: const Glyph('Copy', size: 18),
          label: const Text('Copy'),
        )),
        const SizedBox(width: 10),
        Expanded(
            child: FilledButton.icon(
          onPressed: () => widget.onShare(payload),
          style: FilledButton.styleFrom(
              backgroundColor: p.action,
              foregroundColor: p.page,
              minimumSize: const Size(0, 46),
              padding: const EdgeInsets.symmetric(horizontal: 6)),
          icon: Glyph('Share', size: 18, color: p.page),
          label: const Text('Share'),
        )),
      ]),
    ]);
  }
}
