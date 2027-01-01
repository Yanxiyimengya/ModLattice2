import worklet from './agent-mic.js?url&no-inline';
// Renderer-only code. No Node imports. The host supplies a session-bound IPC adapter.
// Local previews are inert text and never enter a prompt without a separate user action.
export interface DictationSink {
  begin(signal: AbortSignal): Promise<void>;
  feed(pcm: Float32Array): void;
  finish(): Promise<string>;
  cancel(): void;
}
export interface CaptureSource {
  stop(): Promise<void>;
}
export type SourceFactory = (
  input: (x: Float32Array) => void,
  revoked: () => void,
  signal: AbortSignal
) => Promise<CaptureSource>;
export type CaptureState = 'idle' | 'requesting' | 'recording' | 'decoding';

export class Dictation {
  #state: CaptureState = 'idle';
  #generation = 0;
  #source?: CaptureSource;
  #timeout?: ReturnType<typeof setTimeout>;
  #samples = 0;
  // 40 ms per UI meter update and IPC packet. Flush the short tail on stop.
  #packet = new Float32Array(640);
  #fill = 0;
  #request?: AbortController;
  constructor(
    private readonly sink: DictationSink,
    private readonly open: SourceFactory,
    private readonly show: (s: CaptureState) => void,
    private readonly limit: () => void
  ) {}
  get state(): CaptureState {
    return this.#state;
  }
  #set(s: CaptureState) {
    this.#state = s;
    try {
      this.show(s);
    } catch {
      /* UI observers cannot prevent capture cleanup. */
    }
  }
  #flush() {
    if (!this.#fill) return;
    const samples = this.#packet.slice(0, this.#fill);
    this.#fill = 0;
    this.#packet.fill(0);
    this.sink.feed(samples);
  }
  async begin() {
    if (this.#state !== 'idle') throw new Error('already_recording');
    this.#set('requesting');
    this.#samples = 0;
    const ticket = ++this.#generation;
    this.#request = new AbortController();
    this.#timeout = setTimeout(() => this.cancel(), 30_000);
    try {
      const source = await this.open(
        (samples) => {
          if (ticket !== this.#generation || this.#state !== 'recording') return;
          const count = Math.min(samples.length, 480_000 - this.#samples);
          this.#samples += count;
          try {
            for (let offset = 0; offset < count; ) {
              const n = Math.min(count - offset, this.#packet.length - this.#fill);
              this.#packet.set(samples.subarray(offset, offset + n), this.#fill);
              this.#fill += n;
              offset += n;
              if (this.#fill === this.#packet.length) this.#flush();
            }
            if (this.#samples >= 480_000) this.limit();
          } catch {
            this.cancel();
          }
        },
        () => {
          if (ticket === this.#generation) this.cancel();
        },
        this.#request.signal
      );
      if (ticket !== this.#generation) {
        await source.stop();
        return;
      }
      this.#source = source;
      // begin is sent on the same ordered IPC channel as the audio packets.
      const started = this.sink.begin(this.#request.signal);
      this.#set('recording');
      clearTimeout(this.#timeout);
      this.#timeout = setTimeout(this.limit, 30_000);
      await started;
    } catch (e) {
      if (ticket !== this.#generation) return;
      this.cancel();
      throw e;
    }
  }
  async finish() {
    if (this.#state !== 'recording') throw new Error('not_recording');
    const ticket = this.#generation;
    clearTimeout(this.#timeout);
    this.#set('decoding');
    try {
      await this.#source?.stop();
      if (ticket !== this.#generation) return;
      this.#source = undefined;
      this.#flush();
      const text = await this.sink.finish();
      if (ticket !== this.#generation) return;
      this.#request = undefined;
      this.#set('idle');
      return text;
    } catch (e) {
      if (ticket !== this.#generation) return;
      this.cancel();
      throw e;
    }
  }
  cancel() {
    if (this.#state === 'idle') return;
    this.#generation++;
    this.#packet.fill(0);
    this.#fill = 0;
    this.#request?.abort();
    this.#request = undefined;
    clearTimeout(this.#timeout);
    const source = this.#source;
    this.#source = undefined;
    void source?.stop().catch(() => {});
    try {
      this.sink.cancel();
    } finally {
      this.#set('idle');
    }
  }
}

// Use only from a trusted click. Worklet URL must be a local, packaged asset.
// A permission prompt that resolves after cancellation releases its tracks.
export const microphone: SourceFactory = async (input, revoked, signal) => {
  if (
    !window.isSecureContext ||
    window.top !== window ||
    !document.hasFocus() ||
    !navigator.userActivation?.isActive ||
    location.protocol !== 'modlattice:' ||
    location.host !== 'app'
  )
    throw new Error('explicit_local_gesture_required');
  let stream: MediaStream | undefined;
  let ctx: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    signal.removeEventListener('abort', abort);
    for (const track of stream?.getTracks() ?? []) {
      track.removeEventListener('ended', revoked);
      track.stop();
    }
    if (node) {
      node.port.onmessage = null;
      node.disconnect();
      node.port.close();
    }
    await ctx?.close();
  };
  const abort = () => {
    void stop().catch(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    // Load the packaged worklet before opening the device so its first words
    // are not lost while Chromium initializes the audio graph.
    ctx = new AudioContext({ sampleRate: 16_000 });
    if (ctx.sampleRate !== 16_000) throw new Error('sample_rate_unavailable');
    await ctx.audioWorklet.addModule(worklet);
    signal.throwIfAborted();
    node = new AudioWorkletNode(ctx, 'ml-agent-mono', { channelCountMode: 'explicit', channelCount: 1 });
    node.port.onmessage = ({ data }) => {
      if (data instanceof Float32Array && data.length <= 2048) input(data);
      else revoked();
    };
    node.onprocessorerror = revoked;
    const silent = ctx.createGain();
    silent.gain.value = 0;
    await ctx.resume();
    signal.throwIfAborted();
    const acquired = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
    if (stopped || signal.aborted) {
      for (const track of acquired.getTracks()) track.stop();
      throw Error('cancelled');
    }
    stream = acquired;
    for (const track of stream.getTracks()) track.addEventListener('ended', revoked, { once: true });
    ctx.createMediaStreamSource(stream).connect(node).connect(silent).connect(ctx.destination);
    return { stop };
  } catch (e) {
    await stop();
    throw e;
  }
};
