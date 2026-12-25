import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'appearance.dart';

class ReaderInfo extends StatelessWidget {
  final Paper paper;
  final Widget divider;
  final VoidCallback feedback;
  const ReaderInfo(
      {super.key,
      required this.paper,
      required this.divider,
      required this.feedback});
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
      key: const PageStorageKey('about'),
      padding: const EdgeInsets.fromLTRB(22, 32, 22, 96),
      child: Center(
          child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 660),
              child: _About(paper, divider, feedback))));
}

class _About extends StatelessWidget {
  const _About(this.p, this.divider, this.feedback);
  final Paper p;
  final Widget divider;
  final VoidCallback feedback;

  @override
  Widget build(BuildContext context) {
    final compact = MediaQuery.sizeOf(context).width < 600;
    final prose = p.style('ui/address').copyWith(fontSize: 18, height: 1.45);
    final heading =
        p.style('ui/tab', p.action).copyWith(fontSize: 25, height: 1.3);
    Widget link(String label, String url) => TextButton(
        style: TextButton.styleFrom(
            padding: EdgeInsets.zero, alignment: Alignment.centerLeft),
        onPressed: () => launchUrl(Uri.parse(url)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Text(label, style: p.style('ui/body', p.action)),
          const SizedBox(width: 5),
          Icon(Icons.north_east, color: p.action, size: 15)
        ]));
    Widget edition(IconData icon, String title, String description,
            [List<Widget> links = const []]) =>
        Padding(
            padding: const EdgeInsets.only(top: 16, bottom: 12),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Padding(
                  padding: EdgeInsets.only(top: 5, right: compact ? 12 : 22),
                  child: Icon(icon, size: 23, color: p.action)),
              Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                    Text(title, style: heading),
                    const SizedBox(height: 4),
                    Text(description, style: prose),
                    if (links.isNotEmpty) Wrap(spacing: 24, children: links)
                  ]))
            ]));
    final rule = Divider(height: 1, color: p.rule);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('Tipiṭaka Pāḷi Reader',
          textAlign: TextAlign.center,
          style: heading.copyWith(fontSize: compact ? 33 : 46)),
      const SizedBox(height: 10),
      Text(
          'Explore the Pāḷi Canon in the original language and in translation.',
          textAlign: TextAlign.center,
          style: prose.copyWith(color: p.muted)),
      Padding(
          padding: const EdgeInsets.only(top: 23, bottom: 6), child: divider),
      edition(Icons.menu_book_outlined, 'Web reader',
          'Read Pāḷi and English side by side, select a word to look it up, or listen as the narration alternates between languages.'),
      rule,
      edition(Icons.phone_iphone_outlined, 'Phone and tablet',
          'Take the library with you on iPhone, iPad or Android.', [
        link('App Store', 'https://apps.apple.com/app/id1541426949'),
        link('Google Play',
            'https://play.google.com/store/apps/details?id=com.paauk.tipitakapalireader')
      ]),
      rule,
      edition(Icons.computer_outlined, 'Desktop',
          'Install the library on macOS, Windows or Linux for offline study.', [
        link('Desktop releases',
            'https://github.com/bksubhuti/tipitaka-pali-reader/releases')
      ]),
      rule,
      const SizedBox(height: 24),
      Text('Behind the reader', style: heading),
      const SizedBox(height: 8),
      Text(
          'Bhante Subhuti and Iuliu Pop are developing the web reader together. Their work builds on contributions from Venerable Pandazza and the TPR community. The dictionary comes from Venerable Bodhirasa’s Digital Pāḷi Dictionary.',
          style: prose),
      Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 16,
          children: [
            link('Digital Pāḷi Dictionary',
                'https://digitalpalidictionary.github.io/'),
            OutlinedButton(
                onPressed: feedback, child: const Text('Share feedback'))
          ])
    ]);
  }
}
