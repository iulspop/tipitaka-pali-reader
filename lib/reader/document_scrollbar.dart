part of 'workspace.dart';

// A lazy sliver estimates its pixel extent from the rows on screen. The
// passage index stays stable even when short headings give way to long prose.
class _DocumentScrollbar extends StatefulWidget {
  final ItemPositionsListener positions;
  final ItemScrollController controller;
  final Color color;
  final int count;
  final double bottomInset;
  final VoidCallback onSeek;

  const _DocumentScrollbar(
      {super.key,
      required this.positions,
      required this.controller,
      required this.color,
      required this.count,
      required this.bottomInset,
      required this.onSeek});

  @override
  State<_DocumentScrollbar> createState() => _DocumentScrollbarState();
}

class _DocumentScrollbarState extends State<_DocumentScrollbar> {
  Timer? hide;
  bool hovering = false, visible = false;
  double? dragging;
  double grab = 0;

  @override
  void initState() {
    super.initState();
    widget.positions.itemPositions.addListener(reveal);
  }

  @override
  void didUpdateWidget(_DocumentScrollbar old) {
    super.didUpdateWidget(old);
    if (old.positions != widget.positions) {
      old.positions.itemPositions.removeListener(reveal);
      widget.positions.itemPositions.addListener(reveal);
      dragging = null;
    }
  }

  @override
  void dispose() {
    hide?.cancel();
    widget.positions.itemPositions.removeListener(reveal);
    super.dispose();
  }

  void reveal() {
    hide?.cancel();
    if (!visible) setState(() => visible = true);
    if (!hovering && dragging == null) {
      hide = Timer(const Duration(milliseconds: 850),
          () => setState(() => visible = false));
    }
  }

  double progress() {
    var first = widget.count.toDouble(), end = 0.0;
    for (final row in widget.positions.itemPositions.value) {
      final height = row.itemTrailingEdge - row.itemLeadingEdge;
      if (height <= 0 ||
          row.itemTrailingEdge <= 0 ||
          row.itemLeadingEdge >= 1) {
        continue;
      }
      first = math.min(
          first, row.index + math.max(0.0, -row.itemLeadingEdge / height));
      end = math.max(
          end, row.index + math.min(1.0, (1 - row.itemLeadingEdge) / height));
    }
    final total = widget.count + (widget.bottomInset > 0 ? 1 : 0);
    final travel = first + total - end;
    return end == 0 || travel <= 0 ? 0 : first / travel;
  }

  void seek(double fraction, double height) {
    if (!widget.controller.isAttached) return;
    final value = fraction.clamp(0.0, 1.0);
    setState(() => dragging = value);
    widget.onSeek();
    // jumpTo aligns a row's leading edge. Pin the end spacer to the
    // bottom, keeping the final passage and any next-document link above it.
    final index = (value * widget.count).round();
    final limit = (1 - widget.bottomInset / height).clamp(0.0, 1.0);
    widget.controller.jumpTo(
        index: index, alignment: index == widget.count ? limit : value * limit);
  }

  void release() {
    setState(() => dragging = null);
    reveal();
  }

  @override
  Widget build(BuildContext context) => SizedBox(
      width: 16,
      child: LayoutBuilder(builder: (context, box) {
        final height = box.maxHeight;
        // Keep the grip stable as the mix of verse and prose changes.
        final thumb = (height * 10 / widget.count).clamp(32.0, 80.0);
        final travel = height - thumb;
        if (travel <= 0) return const SizedBox.shrink();
        return MouseRegion(
            onEnter: (_) {
              hovering = true;
              reveal();
            },
            onExit: (_) {
              hovering = false;
              reveal();
            },
            child: ListenableBuilder(
                listenable: widget.positions.itemPositions,
                builder: (context, _) {
                  final top = travel * (dragging ?? progress());
                  void start(double y) {
                    final onThumb = y >= top && y <= top + thumb;
                    grab = onThumb ? y - top : thumb / 2;
                    reveal();
                    if (!onThumb) seek((y - grab) / travel, height);
                  }

                  return GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTapUp: (e) {
                        start(e.localPosition.dy);
                        release();
                      },
                      dragStartBehavior: DragStartBehavior.down,
                      onVerticalDragStart: (e) => start(e.localPosition.dy),
                      onVerticalDragUpdate: (e) =>
                          seek((e.localPosition.dy - grab) / travel, height),
                      onVerticalDragEnd: (_) => release(),
                      onVerticalDragCancel: release,
                      child: Stack(children: [
                        Positioned(
                            top: top,
                            right: 2,
                            height: thumb,
                            width: hovering || dragging != null ? 9 : 7,
                            child: AnimatedOpacity(
                                opacity: visible ? 1 : 0,
                                duration: const Duration(milliseconds: 150),
                                child: DecoratedBox(
                                    decoration: BoxDecoration(
                                        color: widget.color.withValues(
                                            alpha: dragging != null ? .7 : .45),
                                        borderRadius:
                                            BorderRadius.circular(8)))))
                      ]));
                }));
      }));
}
