const englishSample =
    "Thus have I heard. On one occasion the Blessed One was dwelling at Sāvatthī in Jeta’s Grove, in Anāthapiṇḍika’s Park.";
const _sherpa =
    'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models';

enum VoicePack {
  pali(
      'pali',
      'Pāḷi',
      'Pratham',
      'pratham-v2',
      'Namo tassa bhagavato arahato sammāsambuddhassa.',
      'https://github.com/dhammagift/pali-tts/releases/download/sherpa-pi-pratham-v2',
      'vits-piper-pi-pratham-medium',
      61376607,
      '07d95b879a31817c90b8fabffb3284c76d8f50e13a5f22f5c4f03db55c70daa4', {
    'pi-pratham-medium.onnx': 63516204,
    'tokens.txt': 940,
    'lexicon.txt': 11400139
  }),
  ashoka(
      'pali',
      'Pāḷi',
      'Ashoka',
      'ashoka-si-v1',
      'Namo tassa bhagavato arahato sammāsambuddhassa. Kathañca pana bhikkhave, bhikkhu vedanāsu vedanānupassī viharati?',
      'https://huggingface.co/unicef/piper-si_LK-ashoka-medium/resolve/53a757787e4b1f01d19119061a244bf576a3b557',
      '',
      63523135,
      '', {
    'si_LK-ashoka-medium.onnx': 63516050,
    'si_LK-ashoka-medium.onnx.json': 7085,
  }),
  supertonic(
      'en',
      'English',
      'Supertonic 3',
      'supertonic-3',
      englishSample,
      _sherpa,
      'sherpa-onnx-supertonic-3-tts-int8-2026-05-11',
      128774318,
      '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427', {
    'duration_predictor.int8.onnx': 3700147,
    'text_encoder.int8.onnx': 36416150,
    'tts.json': 8253,
    'unicode_indexer.bin': 262144,
    'vector_estimator.int8.onnx': 78400833,
    'vocoder.int8.onnx': 25991073,
    'voice.bin': 517168
  }),
  pocket(
      'en',
      'English',
      'Pocket TTS',
      'pocket-tts',
      englishSample,
      _sherpa,
      'sherpa-onnx-pocket-tts-int8-2026-01-26',
      98337865,
      'f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293', {
    'decoder.int8.onnx': 22693618,
    'encoder.onnx': 72713165,
    'lm_flow.int8.onnx': 9962530,
    'lm_main.int8.onnx': 76341079,
    'text_conditioner.onnx': 16388343,
    'token_scores.json': 123616,
    'vocab.json': 69478,
    'test_wavs/bria.wav': 2152986
  }),
  qwen(
      'en',
      'English',
      'Qwen3-TTS 1.7B',
      'qwen3-custom-8bit',
      englishSample,
      'https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit/resolve/41d3337e8b7f2843a75841595fc14e4b9a7a4b96',
      '',
      3080138901,
      '', {
    'generation_config.json': 245,
    'config.json': 6058,
    'merges.txt': 1671839,
    'model.safetensors.index.json': 71786,
    'preprocessor_config.json': 127,
    'speech_tokenizer/config.json': 2336,
    'speech_tokenizer/configuration.json': 76,
    'speech_tokenizer/preprocessor_config.json': 234,
    'tokenizer_config.json': 7344,
    'vocab.json': 2776833,
    'speech_tokenizer/model.safetensors': 682293092,
    'model.safetensors': 2393308931,
  }),
  english(
      'en',
      'English',
      'Kokoro',
      'kokoro-en-v1-int8',
      'Thus have I heard. The mind is quiet and at peace.',
      _sherpa,
      'kokoro-int8-multi-lang-v1_0',
      132353410,
      '72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653', {
    'model.int8.onnx': 114202993,
    'tokens.txt': 687,
    'lexicon-us-en.txt': 5956885,
    'voices.bin': 28200960
  });

  const VoicePack(this.language, this.label, this.model, this.directory,
      this.sample, this.base, this.folder, this.bytes, this.digest, this.files);
  final String language, label, model, directory, sample, base, folder, digest;
  final int bytes;
  final Map<String, int> files;
  bool get usesPython => this == qwen || this == ashoka;
  Uri get url => Uri.parse('$base/$folder.tar.bz2');
}
