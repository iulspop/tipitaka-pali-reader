/// A translation that can be installed.
class LanguageOption {
  /// The ePitaka code, e.g. 'en'.
  final String code;

  /// What to call it in the interface.
  final String name;

  const LanguageOption(this.code, this.name);

  String get fileName => 'lang_$code.db';
  String get archiveName => 'epitaka_$code.zip';
}

/// The translations ePitaka publishes.
const readerLanguagesAvailable = <LanguageOption>[
  LanguageOption('en', 'English'),
  LanguageOption('my', 'Myanmar'),
  LanguageOption('si', 'Sinhala'),
  LanguageOption('th', 'Thai'),
  LanguageOption('vi', 'Vietnamese'),
  LanguageOption('zh', 'Chinese'),
  LanguageOption('km', 'Khmer'),
  LanguageOption('lo', 'Lao'),
  LanguageOption('hi', 'Hindi'),
  LanguageOption('ru', 'Russian'),
  LanguageOption('pt', 'Portuguese'),
  LanguageOption('de', 'German'),
  LanguageOption('ja', 'Japanese'),
  LanguageOption('ta', 'Tamil'),
  LanguageOption('es', 'Spanish'),
  LanguageOption('fr', 'French'),
  LanguageOption('cs', 'Czech'),
  LanguageOption('id', 'Indonesian'),
  LanguageOption('ko', 'Korean'),
  LanguageOption('bn', 'Bengali'),
  LanguageOption('mr', 'Marathi'),
  LanguageOption('ne', 'Nepali'),
];

String languageName(String code) => readerLanguagesAvailable
    .firstWhere((o) => o.code == code,
        orElse: () => LanguageOption(code, code.toUpperCase()))
    .name;
