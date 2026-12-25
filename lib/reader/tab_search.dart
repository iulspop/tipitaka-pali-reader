part of 'workspace.dart';

String _tabElapsed(BuildContext context, DateTime time) {
  final now = DateTime.now();
  final age = now.difference(time);
  if (age.inMinutes < 1) return 'Just now';
  if (age.inHours < 1) return '${age.inMinutes} min ago';
  if (DateUtils.isSameDay(now, time)) return '${age.inHours} hr ago';
  if (DateUtils.isSameDay(DateTime(now.year, now.month, now.day - 1), time)) {
    return 'Yesterday';
  }
  return MaterialLocalizations.of(context).formatShortDate(time);
}


class _TabSearch extends StatefulWidget {
  final Session session;
  final ValueChanged<Document> options;
  const _TabSearch(this.session, this.options);
  @override
  State<_TabSearch> createState() => _TabSearchState();
}

class _TabSearchState extends State<_TabSearch> {
  String query = '';
  final selectedKey = GlobalKey();
  Document? highlighted;

  @override
  Widget build(BuildContext context) {
    final s = widget.session, p = context.paper;
    bool match(Document d) => fold('${d.current.title} ${d.group}')
        .replaceAll(' ', '')
        .contains(query);
    final open = s.tabs.where(match).toList();
    final closed = s.closed.where(match).toList();
    final all = [...open, ...closed];
    final selected = all.contains(highlighted)
        ? highlighted
        : open.contains(s.tab)
            ? s.tab
            : all.firstOrNull;
    void choose(Document d) {
      Navigator.pop(context);
      if (s.closed.contains(d)) {
        s.restore(d);
      } else {
        s.select(d);
      }
    }

    void step(int by) {
      if (selected == null) return;
      setState(
          () => highlighted = all[(all.indexOf(selected) + by) % all.length]);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final c = selectedKey.currentContext;
        if (c != null) Scrollable.ensureVisible(c, alignment: .5);
      });
    }

    Widget heading(String text) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 18, 20, 12),
        child: Text(text,
            style: p.style('ui/label', p.action).copyWith(
                fontSize: 12,
                height: 1.5,
                letterSpacing: 1.1,
                fontWeight: FontWeight.w500)));
    Widget row(Document d) {
      final title = d.current.title;
      final parts = _documentTitle.firstMatch(title);
      final recent = closed.contains(d);
      final detail = [
        if (parts != null) parts[1]!,
        if (recent && d.closedAt != null)
          _tabElapsed(context, d.closedAt!)
        else if (d.pinned)
          'Pinned'
        else if (d.group.isNotEmpty)
          d.group
      ].join('   ·   ');
      final active = selected == d;
      void options() {
        Navigator.pop(context);
        widget.options(d);
      }

      return Padding(
          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
          child: Material(
              key: active ? selectedKey : null,
              color: active ? p.note : Colors.transparent,
              borderRadius: BorderRadius.circular(7),
              child: InkWell(
                  onTap: () => choose(d),
                  onSecondaryTap: recent ? null : options,
                  onLongPress: recent ? null : options,
                  borderRadius: BorderRadius.circular(7),
                  hoverColor: p.selected.withValues(alpha: .55),
                  child: Padding(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 11, vertical: 10),
                      child: Row(children: [
                        Container(
                            width: 42,
                            height: 42,
                            decoration: BoxDecoration(
                                color: active ? p.selected : p.note,
                                borderRadius: BorderRadius.circular(8)),
                            child: Center(
                                child: SvgPicture.string(
                                    '<svg viewBox="0 0 22 20" xmlns="http://www.w3.org/2000/svg"><path d="M11 5L7 3H1v14h6l4 2 4-2h6V3h-6l-4 2v14" fill="none" stroke="black" stroke-width="1.6" stroke-linejoin="round"/></svg>',
                                    width: 22,
                                    height: 20,
                                    colorFilter: ColorFilter.mode(
                                        p.action, BlendMode.srcIn)))),
                        const SizedBox(width: 15),
                        Expanded(
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                              Text(parts?[2] ?? title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: p.style('ui/body').copyWith(
                                      fontSize: 15,
                                      height: 1.3,
                                      fontWeight: FontWeight.w500)),
                              if (detail.isNotEmpty) ...[
                                const SizedBox(height: 5),
                                Text(detail,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: p
                                        .style('ui/body', p.muted)
                                        .copyWith(fontSize: 13, height: 1.3))
                              ]
                            ])),
                        if (active) Glyph('Forward', size: 14, color: p.action)
                      ])))));
    }

    return SizedBox(
        width: 380,
        child: DecoratedBox(
            decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(14),
                boxShadow: const [
                  BoxShadow(
                      color: Color(0x24291A08),
                      offset: Offset(0, 10),
                      blurRadius: 32,
                      spreadRadius: 1)
                ]),
            child: Material(
                color: p.page,
                clipBehavior: Clip.antiAlias,
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                    side: BorderSide(color: p.rule)),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 20),
                      child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: 57),
                          child: Row(children: [
                            Glyph('Search', color: p.muted),
                            const SizedBox(width: 12),
                            Expanded(
                                child: CallbackShortcuts(
                                    bindings: {
                                  if (selected != null)
                                    const SingleActivator(
                                            LogicalKeyboardKey.enter):
                                        () => choose(selected),
                                  if (selected != null)
                                    const SingleActivator(
                                            LogicalKeyboardKey.numpadEnter):
                                        () => choose(selected),
                                  const SingleActivator(
                                          LogicalKeyboardKey.arrowDown):
                                      () => step(1),
                                  const SingleActivator(
                                          LogicalKeyboardKey.arrowUp):
                                      () => step(-1)
                                },
                                    child: TextField(
                                        autofocus: true,
                                        cursorColor: p.action,
                                        style: p
                                            .style('ui/body')
                                            .copyWith(fontSize: 16),
                                        decoration: InputDecoration.collapsed(
                                            hintText: 'Search tabs',
                                            hintStyle: p
                                                .style('ui/body', p.muted)
                                                .copyWith(fontSize: 16)),
                                        onChanged: (v) => setState(() {
                                              query =
                                                  fold(v).replaceAll(' ', '');
                                              highlighted = null;
                                            }),
                                        onSubmitted: (_) {
                                          if (selected != null) {
                                            choose(selected);
                                          }
                                        }))),
                            InkWell(
                                onTap: () => Navigator.pop(context),
                                child: Padding(
                                    padding: const EdgeInsets.all(8),
                                    child: Text('Esc',
                                        style: p
                                            .style('ui/body', p.muted)
                                            .copyWith(fontSize: 13))))
                          ]))),
                  Divider(color: p.rule, height: 1),
                  Flexible(
                      child: SingleChildScrollView(
                          padding: const EdgeInsets.only(bottom: 15),
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                if (open.isNotEmpty) ...[
                                  heading('OPEN TABS'),
                                  ...open.map(row)
                                ],
                                if (open.isNotEmpty && closed.isNotEmpty)
                                  Padding(
                                      padding: const EdgeInsets.fromLTRB(
                                          20, 6, 20, 0),
                                      child: Divider(color: p.rule, height: 1)),
                                if (closed.isNotEmpty) ...[
                                  heading('RECENTLY CLOSED'),
                                  ...closed.map(row)
                                ],
                                if (all.isEmpty)
                                  Padding(
                                      padding: const EdgeInsets.all(20),
                                      child: Text('No matching tabs',
                                          style: p.style('ui/body', p.muted)))
                              ])))
                ]))));
  }
}
