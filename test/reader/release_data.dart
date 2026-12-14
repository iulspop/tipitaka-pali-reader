import 'dart:io';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

/// An isolated copy of the release, never the reader's personal database.
class ReleaseData {
  late Directory directory;
  late Database db;
  Future<File> join(String name) async {
    final out = File('${directory.path}/$name.db');
    final parts = Directory('assets/database')
        .listSync()
        .whereType<File>()
        .where((f) => f.path.contains('${name}_part.'))
        .toList()
      ..sort((a, b) => a.path.compareTo(b.path));
    if (parts.isEmpty) {
      throw StateError(
          'Missing $name. Follow README.md to install the database parts.');
    }
    final sink = out.openWrite();
    for (final part in parts) {
      await sink.addStream(part.openRead());
    }
    await sink.close();
    return out;
  }

  Future<Database> open() async {
    sqfliteFfiInit();
    directory = await Directory.systemTemp.createTemp('tpr-test');
    db = await databaseFactoryFfi
        .openDatabase((await join('tipitaka_pali')).path);
    for (final pair in {'epitaka': 'epi', 'tpr_extension': 'ext'}.entries) {
      await db.execute(
          'ATTACH DATABASE ? AS ${pair.value}', [(await join(pair.key)).path]);
    }
    await db.execute(
        'CREATE INDEX IF NOT EXISTS epi.idx_sentence ON sentences(book_id,para_id,line_id)');
    await db.execute(
        'CREATE INDEX IF NOT EXISTS epi.idx_heading ON headings(book_id,para_id)');
    await db.execute(
        'CREATE INDEX IF NOT EXISTS epi.idx_link_src ON book_links(src_book,src_para,src_line)');
    return db;
  }

  Future<void> close() async {
    await db.close();
    await directory.delete(recursive: true);
  }
}
