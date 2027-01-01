// The raw files match the two tested sherpa-onnx conversions byte for byte.
// Do not resolve a moving branch or execute JS from a downloaded package.
export interface Pin { bytes: number; sha256: string }
export const models = {
  sense: {
    base: 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/',
    files: {
      'model.int8.onnx': {
        bytes: 239233841,
        sha256: 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
        path: 'model.int8.onnx',
      },
      'tokens.txt': {
        bytes: 315894,
        sha256: 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
        path: 'tokens.txt',
      },
    },
  },
  zip: {
    base: 'https://huggingface.co/csukuangfj/k2fsa-zipformer-bilingual-zh-en-t/resolve/e2382758de9a0219b4efe682b95af30b399db3b8/',
    files: {
      'encoder-epoch-99-avg-1.int8.onnx': {
        bytes: 42980793,
        sha256: 'db6f51551762e40e549166fe041ea3e45464370b595e9ad23f06478ec3794fbb',
        path: 'exp/32/encoder-epoch-99-avg-1.int8.onnx',
      },
      'decoder-epoch-99-avg-1.onnx': {
        bytes: 13877276,
        sha256: '89be509a83175261695bdef5fd1c7b9ab1129a663d1284e7ba9f8507b21e0906',
        path: 'exp/32/decoder-epoch-99-avg-1.onnx',
      },
      'joiner-epoch-99-avg-1.int8.onnx': {
        bytes: 3228485,
        sha256: 'bdda356d6f9b8c2d7cee9ee0e26075fa537490f7fd06520be408d287073667b9',
        path: 'exp/32/joiner-epoch-99-avg-1.int8.onnx',
      },
      'tokens.txt': {
        bytes: 56317,
        sha256: 'a8e0e4ec53810e433789b54a5c0134a7eaa2ffca595a6334d54c00da858841d3',
        path: 'data/lang_char_bpe/tokens.txt',
      },
    },
  },
} as const;
export type Engine = keyof typeof models;
export const engines = Object.keys(models) as Engine[];
export const isEngine = (id: unknown): id is Engine =>
  typeof id === 'string' && Object.hasOwn(models, id);

export const runtime = {
  url: 'https://registry.npmjs.org/sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-2.0.4.tgz',
  bytes: 9321134,
  sha256: 'c06fd841b2b3c62b2c4f31b47a5262c4924d30872c2f4b6ba415f8cc40e44cee',
} as const;
export const libraries = {
  'onnxruntime.dll': {
    bytes: 17799168,
    sha256: '7f66f939a881baf4f46a2216496798edf4a1429878b646d12674aa62f27d8a25',
  },
  'onnxruntime_providers_shared.dll': {
    bytes: 104960,
    sha256: '551d0e1fe4c227d8542314ba718d52f4379e0c7bfe729a37c59833a884e27b4d',
  },
  'sherpa-onnx-c-api.dll': {
    bytes: 5864960,
    sha256: 'a04ecaa783110bb823e712e0b15f9c38382d793e40410ba9350929b6716c07ec',
  },
  'sherpa-onnx.node': {
    bytes: 760320,
    sha256: '8501a425761496a0938d9cb53ee4f012dc69b1dfc4ea26c8fabac1dbf5d785fd',
  },
} as const;
