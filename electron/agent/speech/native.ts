import { join } from 'node:path';
import { supported, verifyModel, type Location } from './assets';
import { maxSamples, pcm, rate } from './pcm';

export { verifyModel } from './assets';

// Narrow surface of the pinned sherpa-onnx 2.0.4 Node-API binding.
// No package discovery or user-supplied paths inside the worker.
interface Binding {
  version: string;
  createOfflineRecognizer(options: object): object;
  createOfflineStream(recognizer: object): object;
  acceptWaveformOffline(stream: object, input: { samples: Float32Array; sampleRate: number }): void;
  decodeOfflineStream(recognizer: object, stream: object): void;
  getOfflineStreamResultAsJson(stream: object): string;
  createOnlineRecognizer(options: object): object;
  createOnlineStream(recognizer: object): object;
  acceptWaveformOnline(stream: object, input: { samples: Float32Array; sampleRate: number }): void;
  isOnlineStreamReady(recognizer: object, stream: object): boolean;
  decodeOnlineStream(recognizer: object, stream: object): void;
  inputFinished(stream: object): void;
  getOnlineStreamResultAsJson(recognizer: object, stream: object): string;
}

export interface Recognizer {
  begin(): void;
  feed(samples: Float32Array): void;
  readonly pending: boolean;
  preview(): string | undefined;
  finish(): string;
  cancel(): void;
}

export async function openRecognizer(location: Location): Promise<Recognizer> {
  if (!supported) throw Error('windows_x64_runtime_required');
  await verifyModel(location);
  const resources = join(location.root, location.engine);
  const addon: Binding = require(join(location.root, 'runtime', 'sherpa-onnx.node'));
  if (addon.version !== '2.0.4') throw Error('unverified_runtime');
  const featConfig = { sampleRate: rate, featureDim: 80 };
  const config = { tokens: join(resources, 'tokens.txt'), provider: 'cpu', numThreads: 2, debug: 0 };
  if (location.engine === 'zip') {
    const model = addon.createOnlineRecognizer({
      featConfig,
      modelConfig: {
        ...config,
        // Zipformer's encoder, decoder and joiner each have an ORT session.
        // A single thread per session avoids spinning three extra pools.
        numThreads: 1,
        transducer: {
          encoder: join(resources, 'encoder-epoch-99-avg-1.int8.onnx'),
          decoder: join(resources, 'decoder-epoch-99-avg-1.onnx'),
          joiner: join(resources, 'joiner-epoch-99-avg-1.int8.onnx'),
        },
      },
      decodingMethod: 'greedy_search',
      enableEndpoint: 0,
    });
    return new StreamingRecognizer(addon, model);
  }
  const model = addon.createOfflineRecognizer({
    featConfig,
    modelConfig: {
      ...config,
      senseVoice: {
        model: join(resources, 'model.int8.onnx'),
        language: 'auto',
        useInverseTextNormalization: 1,
      },
    },
    decodingMethod: 'greedy_search',
  });
  return new LocalRecognizer((samples) => {
    const stream = addon.createOfflineStream(model);
    addon.acceptWaveformOffline(stream, { samples, sampleRate: rate });
    addon.decodeOfflineStream(model, stream);
    return JSON.parse(addon.getOfflineStreamResultAsJson(stream)).text;
  });
}

function transcript(text: unknown) {
  if (typeof text !== 'string' || text.length > 8192) throw Error('invalid_transcript');
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ').trim();
}

// Sherpa's "online" API means an incremental, entirely local decoder. Keep
// one stream per take and flush its right context as in the Zipformer prototype.
class StreamingRecognizer implements Recognizer {
  private stream?: object;
  private count = 0;
  private energy = 0;
  private shown = '';
  constructor(private addon: Binding, private model: object) {}
  begin() {
    if (this.stream) throw Error('already_recording');
    this.stream = this.addon.createOnlineStream(this.model);
  }
  feed(samples: Float32Array) {
    pcm(samples);
    if (!this.stream || this.count + samples.length > maxSamples) throw Error('recording_limit');
    this.count += samples.length;
    for (const n of samples) this.energy += n * n;
    this.addon.acceptWaveformOnline(this.stream, { samples, sampleRate: rate });
  }
  get pending() {
    return !!this.stream && this.energy > 0 && this.addon.isOnlineStreamReady(this.model, this.stream);
  }
  private drain(stream: object) {
    let steps = 0;
    while (this.addon.isOnlineStreamReady(this.model, stream)) {
      if (++steps > 1024) throw Error('decoder_limit');
      this.addon.decodeOnlineStream(this.model, stream);
    }
    return transcript(JSON.parse(this.addon.getOnlineStreamResultAsJson(this.model, stream)).text);
  }
  preview() {
    if (!this.stream) return;
    const text = this.drain(this.stream);
    if (text && text !== this.shown) return (this.shown = text);
  }
  finish() {
    if (!this.stream) throw Error('not_recording');
    try {
      if (this.count < 0.25 * rate || this.energy / this.count < 1e-7) return '';
      this.addon.acceptWaveformOnline(this.stream, { samples: new Float32Array(0.8 * rate), sampleRate: rate });
      this.addon.inputFinished(this.stream);
      return this.drain(this.stream);
    } finally {
      this.cancel();
    }
  }
  cancel() {
    this.stream = undefined;
    this.count = this.energy = 0;
    this.shown = '';
  }
}

// A muted device or browser can prepend/append several seconds of digital
// zeros. Leave head and tail context, never trim quiet speech or internal gaps.
export function speechWindow(samples: Float32Array) {
  let first = 0;
  let last = samples.length;
  while (first < last && samples[first] === 0) first++;
  while (last > first && samples[last - 1] === 0) last--;
  return samples.subarray(Math.max(0, first - 0.16 * rate), Math.min(samples.length, last + 0.32 * rate));
}

const quiet = rate * 0.32;
const firstPreview = rate * 0.64;

// SenseVoice is an utterance recognizer. Only the preview uses short windows,
// favouring pauses for boundaries. A final result may reuse a preview only if
// both cover the exact same normalized samples within this take.
export class LocalRecognizer implements Recognizer {
  #audio = new Float32Array(maxSamples);
  #active = false;
  #used = 0;
  #energy = 0;
  #lastVoice = 0;
  #onset = -1;
  #start = 0;
  #shown = 0;
  #prefix = '';
  #partial = '';
  #last?: { offset: number; length: number; text: string };
  constructor(private readonly decode: (audio: Float32Array) => string) {}

  begin() {
    if (this.#active) throw Error('already_recording');
    this.#active = true;
  }
  feed(samples: Float32Array) {
    pcm(samples);
    if (!this.#active || this.#used + samples.length > maxSamples) throw Error('recording_limit');
    this.#audio.set(samples, this.#used);
    this.#used += samples.length;
    let power = 0;
    for (const s of samples) power += s * s;
    this.#energy += power;
    if (power / samples.length > 0.000004) {
      if (this.#onset < 0) {
        this.#onset = this.#used - samples.length;
        // Long leading silences should not make the first preview expensive.
        this.#start = Math.max(this.#start, this.#onset - quiet);
      }
      this.#lastVoice = this.#used;
    } else if (this.#onset >= 0 && this.#lastVoice <= this.#shown && this.#used - this.#lastVoice >= quiet) {
      // A pause can start immediately after a preview. Seal that preview
      // without decoding the same words again or accumulating silence.
      this.#prefix = this.#partial;
      this.#start = this.#used;
      this.#onset = -1;
    }
  }
  get pending() {
    if (!this.#active || this.#onset < 0 || this.#lastVoice <= this.#shown) return false;
    // Each preview re-reads the growing phrase. Keep the first one prompt,
    // slow down on continuous speech, then catch up at the next pause.
    const span = this.#shown - this.#start;
    const interval =
      span <= 0 || this.#used - this.#lastVoice >= quiet
        ? firstPreview
        : span < 2 * rate ? 0.96 * rate : 1.2 * rate;
    return this.#used - this.#shown >= interval && this.#used - this.#onset >= firstPreview;
  }
  preview() {
    if (!this.pending) return;
    this.#shown = this.#used;
    const pause = this.#used - this.#lastVoice >= quiet;
    const length = this.#used - this.#start;
    const text = this.#recognize(this.#start, Math.min(this.#used, this.#lastVoice + quiet));
    const gap = /[A-Za-z0-9.!?]$/.test(this.#prefix) && /^[A-Za-z0-9]/.test(text) ? ' ' : '';
    const current = this.#prefix + gap + text;
    if (length >= 5 * rate || (pause && length >= rate * 1.6)) {
      this.#prefix = current;
      this.#start = this.#used;
      this.#onset = -1;
    }
    if (text && current !== this.#partial) {
      this.#partial = current;
      return current;
    }
  }
  finish() {
    if (!this.#active) throw Error('not_recording');
    try {
      if (this.#used < 0.25 * rate || this.#energy / this.#used < 1e-7) return '';
      return this.#recognize(0, this.#used);
    } finally {
      this.cancel();
    }
  }
  #recognize(from: number, to: number) {
    const window = speechWindow(this.#audio.subarray(from, to));
    const { byteOffset: offset, length } = window;
    // The buffer is append-only until cancel(). Never treat merely similar
    // audio, quiet speech, or a partial from another take as a cache hit.
    if (this.#last?.offset === offset && this.#last.length === length) return this.#last.text;
    const clean = transcript(this.decode(window));
    this.#last = { offset, length, text: clean };
    return clean;
  }
  cancel() {
    this.#audio.fill(0, 0, this.#used);
    this.#used = this.#energy = this.#lastVoice = this.#start = this.#shown = 0;
    this.#onset = -1;
    this.#prefix = this.#partial = '';
    this.#last = undefined;
    this.#active = false;
  }
}
