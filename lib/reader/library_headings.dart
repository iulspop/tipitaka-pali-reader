part of 'corpus.dart';

// Navigation metadata only. Paragraphs are ePitaka addresses, not VRI numbers.
// Sources: the VRI edition in ePitaka and suttacentral/bilara-data (7ec592be),
// root/pli/ms/sutta. An abbreviation with only one target stays one row.
// Each supplement requires both surrounding headings to still be adjacent.
typedef _ExtraHeading = (int, int, String, String);
const _gaps = <(String, String, int), List<_ExtraHeading>>{
  ('A-iii', 'an3.61', 562): [(552, 4, 'an3.62', 'Bhayasuttaṃ')],
  ('A-vii', 'an7.95', 783): [(761, 2, 'an7.96-614', 'Āhuneyyavaggo')],
  ('A-ix', 'an9.73', 481): [(480, 4, 'an9.74-81', 'Nīvaraṇasuttādi')],
  ('A-ix', 'an9.83', 490): [(489, 4, 'an9.84-91', 'Nīvaraṇasuttādi')],
  ('S-iii', 'sn24.19', 1073): [(1072, 4, 'sn24.20-35', 'Etaṃmamādisuttaṃ')],
  ('S-iii', 'sn24.45', 1112): [(1111, 4, 'sn24.46-69', 'Etaṃmamādisuttaṃ')],
  ('S-iii', 'sn24.71', 1124): [(1123, 4, 'sn24.72-95', 'Etaṃmamādisuttaṃ')],
  ('S-v', 'sn46.37', 586): [(583, 4, 'sn46.38', 'Anīvaraṇasuttaṃ')],
  ('S-v', 'sn48.71-82', 1436): [
    (1424, 3, 'sn48.83-92', 'Appamādavaggo'),
    (1428, 3, 'sn48.93-104', 'Balakaraṇīyavaggo'),
    (1432, 3, 'sn48.105-114', 'Esanāvaggo')
  ],
  ('S-v', 'sn48.125-136', 1451): [
    (1450, 3, 'sn48.137-168', 'Appamādavagga-balakaraṇīyavagga-esanāvaggā')
  ],
  ('S-v', 'sn50.13-22', 1516): [
    (1508, 3, 'sn50.23-34', 'Balakaraṇīyavaggo'),
    (1512, 3, 'sn50.35-44', 'Esanāvaggo')
  ],
  ('S-v', 'sn50.55-66', 1531): [
    (1530, 3, 'sn50.67-88', 'Appamāda-balakaraṇīyavaggā')
  ],
  ('S-v', 'sn51.33-44', 1753): [
    (1741, 3, 'sn51.45-54', 'Appamādavaggo'),
    (1745, 3, 'sn51.55-66', 'Balakaraṇīyavaggo'),
    (1749, 3, 'sn51.67-76', 'Esanāvaggo')
  ],
  ('S-v', 'sn53.1-12', 1867): [
    (1855, 3, 'sn53.13-22', 'Appamādavaggo'),
    (1859, 3, 'sn53.23-34', 'Balakaraṇīyavaggo'),
    (1863, 3, 'sn53.35-44', 'Esanāvaggo')
  ],
};

// Chapter-level SuttaCentral references. The VRI paragraph numbering can
// differ, especially AN 7 and 11. These jump to the whole chapter only.
// Match the original title and ID as well as the release address.
const _references = <(String, int, String, String), String>{
  ('Dhs', 2183, 'Tikaatthuddhāro', ''): 'ds2.4.1',
  ('Dhs', 2242, 'Dukaatthuddhāro', ''): 'ds2.4.2',
  ('Paṭṭh-i', 3, 'Paṭṭhānapāḷi(Paṭhamo bhāgo)', 'patthana1.1'): '',
  ('Vin-i', 4, 'Verañjakaṇḍaṃ', 'pli-tv-bu-vb-pj1'): '',
  ('Vin-ii', 1724, '1. Parimaṇḍalavaggo', 'pli-tv-bu-vb-sk1'):
      'pli-tv-bu-vb-sk1-10',
  ('Vin-ii', 1784, '2. Ujjagghikavaggo', 'pli-tv-bu-vb-sk11'):
      'pli-tv-bu-vb-sk11-20',
  ('Vin-ii', 1836, '3. Khambhakatavaggo', 'pli-tv-bu-vb-sk21'):
      'pli-tv-bu-vb-sk21-30',
  ('Vin-ii', 1889, '4. Sakkaccavaggo', 'pli-tv-bu-vb-sk31'):
      'pli-tv-bu-vb-sk31-40',
  ('Vin-ii', 1945, '5. Kabaḷavaggo', 'pli-tv-bu-vb-sk41'):
      'pli-tv-bu-vb-sk41-50',
  ('Vin-ii', 1997, '6. Surusuruvaggo', 'pli-tv-bu-vb-sk51'):
      'pli-tv-bu-vb-sk51-60',
  ('Vin-ii', 2057, '7. Pādukavaggo', 'pli-tv-bu-vb-sk61'):
      'pli-tv-bu-vb-sk61-75',
  ('Vin-ii-b', 2389, '7. Sattamasaṅghādisesasikkhāpadaṃ', ''):
      'pli-tv-bi-vb-ss10',
  ('Vin-ii-b', 2410, '8. Aṭṭhamasaṅghādisesasikkhāpadaṃ', ''):
      'pli-tv-bi-vb-ss11',
  ('Vin-ii-b', 2434, '9. Navamasaṅghādisesasikkhāpadaṃ', 'pli-tv-bi-vb-ss10'):
      'pli-tv-bi-vb-ss12',
  ('Vin-ii-b', 2460, '10. Dasamasaṅghādisesasikkhāpadaṃ', 'pli-tv-bi-vb-ss10'):
      'pli-tv-bi-vb-ss13',
  ('Ap-ii', 6300, '10. Upavānattheraapadānaṃ', ''): 'tha-ap562',
  ('Ap-ii', 6472, '11. Raṭṭhapālattheraapadānaṃ', ''): 'tha-ap563',
  ('It', 387, '6. Ajātasuttaṃ', 'iti44'): 'iti43',
  ('A-v', 1610, '3. Rāgapeyyālaṃ', ''): 'an5.303-1152',
  ('A-vi', 850, '13. Rāgapeyyālaṃ', ''): 'an6.140-649',
  ('A-vii', 783, '11. Rāgapeyyālaṃ', 'an7.615'): 'an7.615-1124',
  ('A-viii', 1034, '(11). Rāgapeyyālaṃ', 'an8.118'): 'an8.118-627',
  ('A-ix', 496, '(10) 5. Rāgapeyyālaṃ', 'an9.93'): 'an9.93-432',
  ('A-x', 1584, '(22) 2. Sāmaññavaggo', ''): 'an10.221-236',
  ('A-x', 1597, '23. Rāgapeyyālaṃ', ''): 'an10.237-746',
  ('A-xi', 223, '3. Sāmaññavaggo', ''): 'an11.22-981',
  ('A-xi', 236, '4. Rāgapeyyālaṃ', ''): 'an11.982-1151',
};

const _pairedSections = {
  ('S-v', 374, '11. Tasināsuttaṃ'): 'sn45.170',
  ('S-v', 576, '6. Yonisomanasikārasuttaṃ'): 'sn46.35',
  ('A-iii', 370, '8. Asaṅkhatalakkhaṇasuttaṃ'): 'an3.47'
};

// The imported citation sequence breaks after Tha-ap 323 and resumes at
// 423 in Ap-ii. Matched by title and sequence against SuttaCentral's
// Therāpadāna chapters 33–42. Bind to these exact paragraphs so a new or
// deleted row cannot shift all following identifiers.
const _apParagraphs = [
  9448,
  9468,
  9482,
  9517,
  9537,
  9554,
  9632,
  9661,
  9690,
  9770,
  9791,
  9814,
  9831,
  9892,
  9940,
  10005,
  10055,
  10120,
  10176,
  10227,
  10260,
  10289,
  10312,
  10326,
  10352,
  10369,
  10384,
  10419,
  10433,
  10453,
  10471,
  10488,
  10499,
  10513,
  10527,
  10541,
  10555,
  10569,
  10580,
  10600,
  10615,
  10626,
  10640,
  10654,
  10668,
  10682,
  10693,
  10707,
  10721,
  10747,
  10765,
  10788,
  10817,
  10837,
  10852,
  10867,
  10882,
  10897,
  10912,
  10936,
  10957,
  10981,
  10999,
  11014,
  11029,
  11047,
  11065,
  11083,
  11128,
  11250,
  11938,
  12227,
  12315,
  12376,
  12476,
  12576,
  12667,
  12688,
  12772,
  12895,
  12982,
  13030,
  13112,
  13197,
  13382,
  13448,
  13572,
  13730,
  13892,
  14046,
  14144,
  14285,
  14367,
  14403,
  14421,
  14475,
  14496,
  14559,
  14601
];
final _apReferences = {
  for (final (index, para) in _apParagraphs.indexed) para: 324 + index,
};

String? _apReference(int para, String title, String ref) {
  final number = _apReferences[para];
  if (number == null || !title.startsWith('${(number - 323) % 10 + 1}.')) {
    return null;
  }
  if (ref.isNotEmpty &&
      !const {'tha-ap29', 'tha-ap17', 'tha-ap159', 'tha-ap179'}.contains(ref)) {
    return null;
  }
  return 'tha-ap$number';
}

// Bilara root/pli/ms/abhidhamma/patthana (7ec592be). The VRI number
// pairs identify matrix terms, not consecutive chapter numbers.
const _matrixChapters = {
  (6, '12. Kilesagocchakaṃ'): 'patthana2.12',
  (409, '13. Piṭṭhidukaṃ'): 'patthana2.13',
  (1719, '1-1 Hetuduka-kusalattikaṃ'): 'patthana3.1',
  (3526, '2-1. Sahetukaduka-kusalattikaṃ'): 'patthana3.2',
  (3884, '7-1. Sappaccayaduka-kusalattikaṃ'): 'patthana3.3',
  (4082, '14-1. Āsavaduka-kusalattikaṃ'): 'patthana3.4',
  (4252, '20-1. Saññojanaduka-kusalattikaṃ'): 'patthana3.5',
  (4391, '26-1. Ganthaduka-kusalattikaṃ'): 'patthana3.6',
  (4507, '44-1. Nīvaraṇaduka-kusalattikaṃ'): 'patthana3.8',
  (4596, '50-1. Parāmāsaduka-kusalattikaṃ'): 'patthana3.9',
  (4675, '55-1. Sārammaṇaduka-kusalattikaṃ'): 'patthana3.10',
  (4954, '69-1. Upādānaduka-kusalattikaṃ'): 'patthana3.11',
  (5039, '75-1. Kilesaduka-kusalattikaṃ'): 'patthana3.12',
  (5135, '83-1. Dassanenapahātabbaduka-kusalattikaṃ'): 'patthana3.13',
  (5427, '100-2. Saraṇaduka-vedanāttikaṃ'): 'patthana3.14',
  (5649, '1-1. Kusalattika-hetudukaṃ'): 'patthana4.1',
  (6779, '1-2. Kusalattika-sahetukadukaṃ'): 'patthana4.2',
  (6998, '1-7. Kusalattika-sappaccayadukaṃ'): 'patthana4.3',
  (7173, '1-14. Kusalattika-āsavadukaṃ'): 'patthana4.4',
  (7310, '1-55. Kusalattika-sārammaṇadukaṃ'): 'patthana4.5',
  (7433, '1-75. Kusalattika-kilesadukaṃ'): 'patthana4.6',
  (7538, '1-83. Kusalattika-dassanenapahātabbadukaṃ'): 'patthana4.7',
  (7765, '2-100. Vedanāttika-saraṇadukaṃ'): 'patthana4.8',
};

// The last volume groups the remaining twenty divisions by their two axes.
const _directions = [
  'Dhammānulome',
  'Dhammapaccanīye',
  'Dhammānulomapaccanīye',
  'Dhammapaccanīyānulome'
];
const _matrices = [
  'tika',
  'duka',
  'dukatika',
  'tikaduka',
  'tikatika',
  'dukaduka'
];

// Repair only the affected release headings. A chapter nested beneath a
// different cited chapter would otherwise disappear into its Contents.
DbRow _chapterRow(DbRow row) {
  final book = row['book_id'], para = row['para_id'];
  final ref = row['sc_id'] ?? '';
  final title = row['title'] as String? ?? '';
  if (book == 'Paṭṭh-iv' && ref == '') {
    final id = _matrixChapters[(para, title)];
    if (id != null) {
      return {
        ...row,
        'sc_id': id,
        'level': 2,
        'title': title.replaceFirst('1-1 Hetuduka', '1-1. Hetuduka')
      };
    }
    if (para == 7724 && title == '1-99. Kusalattika-sauttaradukaṃ') {
      return {...row, 'level': 3};
    }
  }
  if (row['level'] == 2) {
    if (book is String &&
        const {'Yam-i', 'Yam-ii', 'Yam-iii'}.contains(book) &&
        title.endsWith('yamakaṃ')) {
      final n = int.tryParse(title.split('.').first);
      if (n != null && n >= 1 && n <= 10 && (ref == '' || ref == 'ya$n.1.1')) {
        return {...row, 'sc_id': 'ya$n'};
      }
    }
    if (book == 'Paṭṭh-iii' && ref == '') {
      final number = title.split('.').first;
      if (RegExp(r'^(?:[1-5]|6-7|8|9|10|11)$').hasMatch(number)) {
        return {...row, 'sc_id': 'patthana2.$number'};
      }
    }
    if (book == 'Paṭṭh-v' && ref == '' && title.endsWith('paṭṭhānaṃ')) {
      final parts = title.replaceFirst('paṭṭhānaṃ', '').split(' ');
      final d = _directions.indexOf(parts.first),
          m = _matrices.indexOf(parts.last);
      if (d >= 0 && m >= 0 && parts.length == 2) {
        return {...row, 'sc_id': 'patthana${6 * d + m + 1}'};
      }
    }
  }
  if (row['level'] == 2 &&
      ref == '' &&
      (book == 'Vin-iv' || book == 'Paṭṭh-ii')) {
    final n = int.tryParse(title.split('.').first);
    if (n != null &&
        book == 'Vin-iv' &&
        n >= 1 &&
        n <= 12 &&
        title.endsWith('kkhandhakaṃ')) {
      return {...row, 'sc_id': 'pli-tv-kd${n + 10}'};
    }
    if (n != null &&
        book == 'Paṭṭh-ii' &&
        n >= 6 &&
        n <= 22 &&
        title.endsWith('ttikaṃ')) {
      return {...row, 'sc_id': 'patthana1.${n + 1}'};
    }
  }
  final level = switch ((book, para, ref)) {
    ('Vin-ii-b', 2163, 'pli-tv-bi-vb-pj1-4') ||
    ('Vin-ii-b', 2492, '') ||
    ('Dhs', 301, 'ds1.3') =>
      3,
    ('Vin-v', 1641, 'pli-tv-pvr5') ||
    ('Vin-v', 2185, 'pli-tv-pvr9') ||
    ('Kv', 630, 'kv1.4') =>
      2,
    ('Paṭṭh-i', 6 || 7 || 9 || 66, 'patthana1.1') => 3,
    ('Paṭṭh-i', 153 || 2704 || 3089 || 3633 || 4118, _)
        when row['level'] == 3 =>
      2,
    _ => null,
  };
  return level == null ? row : {...row, 'level': level};
}

Iterable<DbRow> _navigationRows(Iterable<DbRow> rows) sync* {
  String? previousBook, previousRef;
  int? previousPara;
  for (final raw in rows) {
    final row = _chapterRow(raw);
    final book = row['book_id'] as String;
    final para = row['para_id'] as int;
    final title = row['title'] as String? ?? '';
    final ref = row['sc_id'] as String? ?? '';
    // The Ogha/Yoga group is abbreviated to one sentence between these headings.
    if (book == 'Paṭṭh-iv' &&
        previousBook == book &&
        previousPara == 4485 &&
        para == 4507 &&
        ref == 'patthana3.8') {
      yield {
        'book_id': book,
        'para_id': 4506,
        'line_id': 1,
        'level': 2,
        'sc_id': 'patthana3.7',
        'title': 'Oghayogagocchakakusalattikaṃ'
      };
    }
    if (book == previousBook && previousRef != null && previousRef.isNotEmpty) {
      final extra = _gaps[(book, previousRef, para)];
      if (extra != null) {
        for (final (at, level, id, name) in extra) {
          yield {
            'book_id': book,
            'para_id': at,
            'line_id': 1,
            'level': level,
            'sc_id': id,
            'title': name
          };
        }
      }
    }

    final replacement = book == 'Ap-i'
        ? _apReference(para, title, ref)
        : _references[(book, para, title, ref)];
    final subsection = book == previousBook &&
        row['level'] == 4 &&
        ((ref.isEmpty &&
                previousRef != null &&
                previousRef == _pairedSections[(book, para, title)]) ||
            (ref == previousRef &&
                const {'sn46.57', 'ja546', 'ja547'}.contains(ref)));
    if (book == 'Mil' && para == 5 && title == '1.' && ref == 'mil1') {
      yield {...row, 'title': 'Ārambhakathā'};
    } else if (subsection) {
      yield {...row, 'level': 5};
    } else if (replacement != null) {
      yield {...row, 'sc_id': replacement};
    } else {
      yield row;
    }
    previousPara = para;
    previousBook = book;
    previousRef = ref;
  }
}

bool _isDivider(Branch node) {
  if (node.ref.isNotEmpty || node.children.isNotEmpty) return false;
  final book = node.place?.book;
  if (book?.startsWith('Paṭṭh-') == true &&
      node.level > 2 &&
      node.place!.para < 7) {
    return true;
  }
  return (book != null &&
          book.startsWith('A-') &&
          node.level == 2 &&
          node.label.endsWith('paṇṇāsakaṃ')) ||
      (book == 'S-i' && node.label == 'Sagāthāvaggo paṭhamo.') ||
      (book == 'Paṭis' && node.label == 'Tassuddānaṃ –');
}
