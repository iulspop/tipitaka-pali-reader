import '../utils/pali_script_converter.dart';

/// Public ISO 15924 keys are independent of the internal locale preference.
const routeScripts = {
  'latn': Script.roman,
  'sinh': Script.sinhala,
  'deva': Script.devanagari,
  'thai': Script.thai,
  'laoo': Script.laos,
  'mymr': Script.myanmar,
  'khmr': Script.khmer,
  'beng': Script.bengali,
  'guru': Script.gurmukhi,
  'lana': Script.taitham,
  'gujr': Script.gujarati,
  'telu': Script.telugu,
  'knda': Script.kannada,
  'mlym': Script.malayalam,
  'brah': Script.brahmi,
  'tibt': Script.tibetan,
  'cyrl': Script.cyrillic,
};
