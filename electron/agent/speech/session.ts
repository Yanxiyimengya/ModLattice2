import { fork, type ChildProcess } from 'node:child_process';
import { join, resolve } from 'node:path';
import { maxSamples, pcm } from './pcm';
import { localFolder, supported, type Location } from './assets';
import { isEngine } from './runtime-pins';

// One dedicated process per warm session. A native teardown failure cannot
// take down the host. Node permissions constrain trusted JS, not native code.
type Reply = { ready?: boolean; failed?: boolean; id?: number; partial?: string; text?: string };
export class SpeechSession {
  readonly #worker: ChildProcess;
  readonly #closed: Promise<void>;
  #queued = 0;
  #state: 'idle' | 'recording' | 'finishing' | 'closed' = 'idle';
  #id = 0;
  #count = 0;
  // Aggregate renderer packets into 80 ms worker transfers. Even a
  // one-sample producer cannot build an unbounded native worker queue.
  readonly #packet = new Float32Array(1280);
  #fill = 0;
  #onPartial?: (text: string) => void;
  #resolve?: (text: string) => void;
  #reject?: (error: Error) => void;
  #timer?: NodeJS.Timeout;
  readonly #startup: NodeJS.Timeout;
  readonly ready: Promise<boolean>;
  constructor({ root, engine }: Location, onFailure?: () => void) {
    if (!supported) throw Error('windows_x64_runtime_required');
    if (!isEngine(engine)) throw Error('invalid_engine');
    localFolder(root);
    const paths = [__dirname, resolve(__dirname, '../../../package.json'), root];
    this.#worker = fork(join(__dirname, 'worker.js'), [root, engine], {
      cwd: __dirname,
      execPath: process.execPath,
      windowsHide: true,
      env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {},
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      execArgv: [
        '--permission',
        '--allow-addons',
        '--disallow-code-generation-from-strings',
        ...paths.map((p) => '--allow-fs-read=' + p),
      ],
    });
    let loaded!: (value: boolean) => void;
    this.ready = new Promise<boolean>(resolve => { loaded = resolve; });
    this.#startup = setTimeout(() => void this.close('worker_timeout'), 20_000);
    this.#closed = new Promise((resolveExit) =>
      this.#worker.once('close', () => {
        clearTimeout(this.#startup);
        loaded(false);
        if (this.#state !== 'closed') {
          this.#state = 'closed';
          this.#settle('', 'worker_exit');
          onFailure?.();
        }
        resolveExit();
      })
    );
    this.#worker.on('message', (msg: Reply) => {
      if (msg.ready) {
        clearTimeout(this.#startup);
        loaded(true);
      } else if (msg.failed && (msg.id === undefined || msg.id === this.#id)) {
        void this.close('recognition_failed');
      } else if (msg.id === this.#id) {
        if ((this.#state === 'recording' || this.#state === 'finishing') && typeof msg.partial === 'string') {
          try {
            this.#onPartial?.(msg.partial);
          } catch {
            this.cancel();
          }
        }
        if (this.#state === 'finishing' && typeof msg.text === 'string') this.#settle(msg.text);
      }
    });
    this.#worker.on('error', () => {
      void this.close('worker_error');
    });
    this.#onFailure = onFailure;
  }
  readonly #onFailure?: () => void;
  get pid() {
    return this.#worker.pid;
  }
  get exitCode() {
    return this.#worker.exitCode;
  }
  #send(message: object, clear?: Float32Array) {
    if (this.#state === 'closed' || !this.#worker.connected || this.#queued >= 800) {
      clear?.fill(0);
      void this.close('worker_queue_closed');
      return;
    }
    this.#queued++;
    try {
      this.#worker.send(message, (err) => {
        clear?.fill(0);
        this.#queued--;
        if (err) void this.close('worker_error');
      });
    } catch {
      clear?.fill(0);
      void this.close('worker_error');
    }
  }
  get state() {
    return this.#state;
  }
  #wait(ms: number) {
    return new Promise<string>((resolve, reject) => {
      this.#resolve = resolve;
      this.#reject = reject;
      this.#timer = setTimeout(() => {
        void this.close('worker_timeout');
      }, ms);
    });
  }
  #settle(text: string, error?: string) {
    clearTimeout(this.#timer);
    this.#packet.fill(0);
    this.#fill = 0;
    if (this.#state !== 'closed') this.#state = 'idle';
    this.#onPartial = undefined;
    if (error) this.#reject?.(new Error(error));
    else this.#resolve?.(text);
    this.#resolve = this.#reject = undefined;
  }
  begin(onPartial?: (text: string) => void) {
    if (this.#state !== 'idle') throw new Error('speech_not_idle');
    this.#state = 'recording';
    this.#count = 0;
    this.#onPartial = onPartial;
    this.#send({ id: ++this.#id, cmd: 'begin' });
  }
  feed(input: Float32Array) {
    if (this.#state !== 'recording') throw new Error('not_recording');
    pcm(input);
    if (this.#count + input.length > maxSamples) {
      this.cancel();
      throw new Error('recording_limit');
    }
    this.#count += input.length;
    for (let at = 0; at < input.length; ) {
      const n = Math.min(this.#packet.length - this.#fill, input.length - at);
      this.#packet.set(input.subarray(at, at + n), this.#fill);
      this.#fill += n;
      at += n;
      if (this.#fill === this.#packet.length) this.#flush();
    }
  }
  #flush() {
    if (!this.#fill) return;
    const copy = this.#packet.slice(0, this.#fill);
    this.#packet.fill(0);
    this.#fill = 0;
    this.#send({ id: this.#id, cmd: 'feed', pcm: copy }, copy);
  }
  finish() {
    if (this.#state !== 'recording') throw new Error('not_recording');
    this.#flush();
    if (!this.#worker.connected) throw Error('worker_exit');
    this.#state = 'finishing';
    const result = this.#wait(30_000);
    this.#send({ id: this.#id, cmd: 'end' });
    return result;
  }
  cancel() {
    if (!['recording', 'finishing'].includes(this.#state)) return;
    this.#send({ id: this.#id++, cmd: 'cancel' });
    this.#settle('', 'cancelled');
  }
  async close(reason = 'closed') {
    if (this.#state === 'closed') return this.#closed;
    clearTimeout(this.#startup);
    this.#state = 'closed';
    this.#settle('', reason);
    if (reason !== 'closed') this.#onFailure?.();
    const emergency = setTimeout(() => this.#worker.kill(), 3000);
    try {
      if (this.#worker.connected) this.#worker.send({ id: this.#id, cmd: 'shutdown' }, () => {});
    } catch {
      this.#worker.kill();
    }
    try {
      await this.#closed;
    } finally {
      clearTimeout(emergency);
    }
  }
}
