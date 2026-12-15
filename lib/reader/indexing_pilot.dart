import 'cloud_corpus.dart';
import 'corpus.dart';

// The publishing tool and the web entry point resolve the same small pilot set.
const pilotPaths = [
  '/read/sn1.1',
  '/read/sn56.11',
  '/read/mn10',
  '/read/annya_chant_daily~1'
];

Future<Branch?> pilotDocument(CloudCorpus corpus, String path) async {
  if (!pilotPaths.contains(path)) return null;
  final id = path.split('/').last;
  if (id == 'annya_chant_daily~1') {
    return (await corpus.tree('annya_chant_daily'))
        .firstWhere((b) => b.isDocument);
  }
  final row = corpus.headings.firstWhere((r) => r['sc_id'] == id);
  return corpus.at(Place(row['book_id'] as String, row['para_id'] as int));
}
