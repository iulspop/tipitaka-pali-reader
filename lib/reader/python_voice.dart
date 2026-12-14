import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;
import 'voice_pack.dart';
import '../utils/pali_script_converter.dart';

const _checksums = {
  'si_LK-ashoka-medium.onnx':
      '7ad3e2fae1c8abbb389abb2cc7b17624b620082193e88407791ae68b9011a166',
  'si_LK-ashoka-medium.onnx.json':
      'ff7910b0816934384fe5d7342b64a84596837fba513547062dada08844b2c184',
  'generation_config.json':
      'f1b90b4513f3b34c62851049e2492d7b4c5940daf1276f89c82b8ef04127f3aa',
  'config.json':
      '43f29f9ab55cf387bd2ce1d07e9d95a5ca8974fa2fda4e2b45c13ae64aad3bfa',
  'merges.txt':
      '599bab54075088774b1733fde865d5bd747cbcc7a547c5bc12610e874e26f5e3',
  'model.safetensors.index.json':
      '2551ed02dc288b90cd6b7ec98652433f08ef2ae98fb3eda5248a4b9e5b47d08b',
  'preprocessor_config.json':
      'efdde1022ea9d76928bf7a9cd53139138f5ba2e466e837f08f6105ab1af1c119',
  'speech_tokenizer/config.json':
      'ee65bb901c876664ab8707c487157aa1a6ee57c65969b28fb5ec9dc211e68167',
  'speech_tokenizer/configuration.json':
      '6bc26d64eb5024b4d1dab5a52371958b429256d6c9d59787f1f5294a54e0cebd',
  'speech_tokenizer/preprocessor_config.json':
      'fcb3805e597e786d4067706e602f6688524640f8d3396790e2e09b5942fcbdfb',
  'tokenizer_config.json':
      'dc3c31c3bdaedd5016382bb3cbe07323026775ad51f5a4fb564505992ae4a670',
  'vocab.json':
      'ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910',
  'speech_tokenizer/model.safetensors':
      '836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258',
  'model.safetensors':
      'b696f4bf45f54497b6de758981e76f1410bd68af05a657477dee466b0202df1a',
};

// Pinned binary wheels in a private venv. No packages are installed globally.
const _wheels = [
  'annotated-doc==0.0.7',
  'annotated-types==0.8.0',
  'anyio==4.16.0',
  'certifi==2026.11.20',
  'cffi==2.1.1',
  'charset-normalizer==3.5.3',
  'click==8.5.1',
  'filelock==4.3.3',
  'fsspec==2026.9.0',
  'h11==0.16.0',
  'hf-xet==1.8.0',
  'httpcore2==2.18.1',
  'httpx2==2.18.1',
  'huggingface-hub==2.6.0',
  'idna==3.21',
  'jinja2==3.1.6',
  'kernels==0.19.1',
  'markdown-it-py==4.3.0',
  'markupsafe==3.0.4',
  'mdurl==0.1.2',
  'miniaudio==1.73',
  'mlx==0.32.5',
  'mlx-audio==0.6.10',
  'mlx-metal==0.32.5',
  'numpy==2.5.5',
  'packaging==26.4',
  'pycparser==3.12',
  'pydantic==2.14.4',
  'pydantic-core==2.50.5',
  'pygments==2.21.0',
  'pyyaml==6.0.4',
  'regex==2026.12.6',
  'requests==2.34.2',
  'rich==15.0.0',
  'safetensors==0.8.0',
  'scipy==1.18.1',
  'sentencepiece==0.2.3',
  'shellingham==1.5.4',
  'sounddevice==0.5.6',
  'tokenizers==0.23.3',
  'tomlkit==0.15.3',
  'tqdm==4.70.1',
  'transformers==5.27.0',
  'truststore==0.10.5',
  'typer==0.29.3',
  'typing-extensions==4.16.0',
  'typing-inspection==0.4.5',
  'urllib3==2.8.0',
];

const _piperWheels = [
  'flatbuffers==25.12.19',
  'numpy==2.5.5',
  'onnxruntime==1.32.0',
  'packaging==26.4',
  'pathvalidate==3.3.1',
  'piper-tts==1.9.0',
  'protobuf==7.36.2'
];

Future<void> _setup(Directory dir, VoicePack spec) async {
  final ashoka = spec == VoicePack.ashoka;
  final uv = [
    '/opt/homebrew/bin/uv',
    '/usr/local/bin/uv',
    '${Platform.environment['HOME']}/.local/bin/uv'
  ].where((p) => File(p).existsSync()).firstOrNull;
  if (uv == null) {
    throw FormatException('Install uv to enable ${spec.model} on this Mac');
  }
  for (final args in [
    ['venv', '--python', ashoka ? '3.12' : '3.13', 'env'],
    [
      'pip',
      'install',
      '--python',
      'env/bin/python',
      '--no-deps',
      '--only-binary',
      ':all:',
      ...(ashoka ? _piperWheels : _wheels)
    ],
  ]) {
    final result = await Process.run(uv, ['--no-config', ...args],
        workingDirectory: dir.path);
    if (result.exitCode != 0) {
      throw const FormatException(
          'Could not install the voice runtime with uv');
    }
  }
}

Future<bool> _verified(String file, String digest) => Isolate.run(() async =>
    (await sha256.bind(File(file).openRead()).first).toString() == digest);

Future<void> installPythonVoice(VoicePack spec, Directory dir,
    http.Client client, void Function(double) progress) async {
  await dir.create(recursive: true);
  await _setup(dir, spec);
  var done = 0;
  for (final entry in spec.files.entries) {
    final target = File('${dir.path}/${entry.key}');
    await target.parent.create(recursive: true);
    final uri = Uri.parse('${spec.base}/${entry.key}');
    final sink = target.openWrite();
    try {
      // Retry a dropped range without restarting a multi-gigabyte file.
      final block = (spec == VoicePack.ashoka ? 64 : 32) * 1024 * 1024;
      for (var start = 0; start < entry.value; start += block) {
        final end = (start + block).clamp(0, entry.value);
        for (var attempt = 0;; attempt++) {
          try {
            final r = await client
                .get(uri,
                    headers: _rangeHeaders(entry.value, block, start, end))
                .timeout(const Duration(minutes: 3));
            if (r.statusCode != (entry.value > block ? 206 : 200) ||
                r.bodyBytes.length != end - start) {
              throw HttpException('Model download failed (${r.statusCode})');
            }
            sink.add(r.bodyBytes);
            await sink.flush();
            done += r.bodyBytes.length;
            progress(done / spec.bytes);
            break;
          } catch (_) {
            if (attempt >= 2) rethrow;
          }
        }
      }
    } finally {
      await sink.close();
    }
    if (!await _verified(target.path, _checksums[entry.key]!)) {
      throw const FormatException('Voice checksum mismatch');
    }
  }
}

Map<String, String> _rangeHeaders(int size, int block, int start, int end) =>
    size > block ? {'Range': 'bytes=$start-${end - 1}'} : {};

/// One offline Python process per active narrator. Text is sent over stdin.
class PythonVoice {
  PythonVoice(this.dir, this.pack);
  final VoicePack pack;
  final String dir;
  Process? _process;
  StreamIterator<String>? _lines;
  bool _closed = false;
  Future<int> render(String text, String file, double speed) async {
    if (_closed) throw StateError('Closed');
    if (_process == null) {
      final proc = await Process.start('$dir/env/bin/python',
          ['-I', '-u', '-c', pack == VoicePack.ashoka ? _ashoka : _script],
          workingDirectory: dir,
          environment: {'HF_HUB_OFFLINE': '1', 'TRANSFORMERS_OFFLINE': '1'});
      if (_closed) {
        proc.kill();
        throw StateError('Closed');
      }
      _process = proc;
      unawaited(proc.stderr.drain<void>());
      _lines = StreamIterator(
          proc.stdout.transform(utf8.decoder).transform(const LineSplitter()));
    }
    if (pack == VoicePack.ashoka) text = ashokaText(text);
    _process!.stdin.writeln(jsonEncode([text, file, speed]));
    while (await _lines!.moveNext().timeout(const Duration(seconds: 90))) {
      final line = _lines!.current;
      if (line.startsWith('duration=')) return int.parse(line.substring(9));
    }
    throw StateError('Voice process stopped');
  }

  void close() {
    _closed = true;
    _process?.kill();
    _lines?.cancel();
  }
}

const _script = r'''
import json, sys, wave
from mlx_audio.tts.utils import load_model
import numpy as np
model=load_model('.')
for line in sys.stdin:
    text,path,_=json.loads(line)
    with wave.open(path,'wb') as out:
        out.setparams((1,2,24000,0,'NONE',''))
        for chunk in model.generate(text, voice='ryan', lang_code='english',
            instruct='Read calmly and clearly, like an audiobook narrator.',
            temperature=0.55, max_tokens=max(120,len(text)*3)):
            assert chunk.sample_rate==24000
            out.writeframes((np.clip(np.asarray(chunk.audio),-1,1)*32767).astype('<i2').tobytes())
        frames=out.getnframes()
        assert frames>0
    print('duration='+str(round(frames/24)))
''';

String ashokaText(String source) {
  final roman = source
      .toLowerCase()
      .replaceAll('ṁ', 'ṃ')
      .replaceAll(RegExp(r'[^a-zāīūṭḍṅñṇḷṃ,;:.!?]+'), ' ')
      .replaceFirst(RegExp(r'^[\s,;:.!?]+'), '')
      .trim();
  // Match the audition's long e/o except before a consonant cluster.
  final sinhala =
      TextProcessor.convertFrom(roman, Script.roman).replaceAll('\u200d', '');
  const longVowels = {'ෙ': 'ේ', 'ො': 'ෝ', 'එ': 'ඒ', 'ඔ': 'ඕ'};
  return sinhala.replaceAllMapped(
      RegExp(r'[ෙොඑඔ](?![ක-ෆ]්)'), (m) => longVowels[m[0]]!);
}

const _ashoka = r'''
import json, sys, wave
from piper_tts import PiperVoice, SynthesisConfig
import numpy as np
voice=PiperVoice.load('si_LK-ashoka-medium.onnx')
phonemize=voice.phonemize
# Keep the short a audible in unstressed syllables of the Sinhala reading.
def full_a(text):
    return [['ɐ' if p=='ə' else p for p in line] for line in phonemize(text)]
voice.phonemize=full_a
for line in sys.stdin:
    text,path,speed=json.loads(line)
    cfg=SynthesisConfig(length_scale=1.16/speed)
    data=np.concatenate([c.audio_float_array for c in voice.synthesize(text,syn_config=cfg)])
    assert np.std(data)>0
    data*=min(.95/np.max(np.abs(data)),.14/np.std(data))
    with wave.open(path,'wb') as out:
        out.setparams((1,2,22050,0,'NONE','NONE'))
        out.writeframes((data*32767).astype('<i2').tobytes())
    print('duration='+str(round(len(data)*1000/22050)))
''';
