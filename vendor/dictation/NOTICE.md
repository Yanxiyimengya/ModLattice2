# Optional local dictation · Windows x64

SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group. [Original model](https://huggingface.co/FunAudioLLM/SenseVoiceSmall) · [FunASR Model License v1.1 and SenseVoiceSmall clarification](https://github.com/QwenAudio/SenseVoice/blob/main/MODEL_LICENSE.md) · [Included terms](notices/SenseVoiceSmall.md).

The INT8 ONNX model and tokens come from the [sherpa-onnx conversion](https://k2-fsa.github.io/sherpa/onnx/sense-voice/pretrained.html), downloaded from [the pinned Hugging Face revision](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/tree/2365baeacb507f821a0c8120fcee3d484dba7a07).

The alternative model is [k2fsa-zipformer-bilingual-zh-en-t](https://huggingface.co/csukuangfj/k2fsa-zipformer-bilingual-zh-en-t/tree/e2382758de9a0219b4efe682b95af30b399db3b8) by the k2 community, published under [Apache-2.0](notices/sherpa-onnx.txt). We use the [small bilingual streaming configuration](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-transducer/zipformer-transducer-models.html) with the exp/32 INT8 encoder and joiner, full-precision decoder and data/lang_char_bpe tokens.

The Node-API binding and three DLLs are from [sherpa-onnx-win-x64 2.0.4](https://www.npmjs.com/package/sherpa-onnx-win-x64/v/2.0.4). See [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), [Apache License](notices/sherpa-onnx.txt), [ONNX Runtime license](notices/ONNX-Runtime.txt), [third-party notices](notices/ONNX-ThirdPartyNotices.txt) and the accompanying Kaldi and KISS FFT notices in this directory.

All downloads are opt-in. The installer and the inference worker check the original bytes against the sizes and SHA-256 digests in `electron/agent/speech/runtime-pins.ts`. Redistribute this notice and the notices folder with the editor. The editor itself ships no model, speech DLL or native addon.
