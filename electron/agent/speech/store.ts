import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { SpeechRequest, SpeechStatus } from '../protocol';
import { check } from '../core/data';
import { localFolder, supported, verifyFolder, type Location } from './assets';
import { DownloadError, IntegrityError, stage } from './download';
import { engines, isEngine, libraries, models, runtime, type Engine, type Pin } from './runtime-pins';

const bytes = (files: Record<string, Pin>) => Object.values(files).reduce((n, file) => n + file.bytes, 0);
const runtimeBytes = bytes(libraries);
const remove = (path: string) => rm(path, { recursive: true, force: true, maxRetries: 3 });
type Listener = (status: SpeechStatus) => Promise<void>;

// One owner per Electron profile. Project changes and closing the settings
// dialog never change the selected model or interrupt an explicit download.
export class SpeechStore {
  private enabled = false;
  private engine: Engine = 'sense';
  private phase: SpeechStatus['phase'] = 'checking';
  private present = new Set<Engine>();
  private valid = new Set<Engine>();
  private hasRuntime = false;
  private issues = new Map<Engine, SpeechStatus['issue']>();
  private received = 0;
  private transfer?: AbortController;
  private listeners = new Set<Listener>();
  private readonly settings: string;
  readonly restored: Promise<void>;

  constructor(private readonly root: string) {
    this.settings = join(root, 'settings.json');
    this.restored = this.restore().catch(() => {
      this.enabled = false;
      this.issues.set(this.engine, 'storage');
    }).finally(() => {
      this.phase = 'idle';
      void this.notify();
    });
  }

  get status(): SpeechStatus {
    const { engine, enabled, phase, received } = this;
    const modelBytes = bytes(models[engine].files);
    const present = this.present.has(engine);
    const installed = this.valid.has(engine) && this.hasRuntime && this.issues.get(engine) !== 'load';
    return {
      supported, engine, enabled, phase, received, present, installed, runtimeBytes, modelBytes,
      ready: supported && enabled && installed && phase === 'idle',
      shared: this.hasRuntime && engines.some(id => id !== engine && this.present.has(id)),
      downloadBytes: modelBytes + (this.hasRuntime ? 0 : runtime.bytes),
      issue: this.issues.get(engine) ?? (present && !installed && phase === 'idle' ? 'integrity' : undefined),
    };
  }
  get active(): Location | undefined {
    if (this.status.ready) return { root: this.root, engine: this.engine };
  }
  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.transfer?.abort();
    };
  }
  private async notify() {
    const status = this.status;
    await Promise.allSettled([...this.listeners].map(listener => listener(status)));
  }

  private async restore() {
    if (!supported || !existsSync(this.root)) return;
    localFolder(this.root);
    if (existsSync(this.settings)) {
      try {
        const stat = lstatSync(this.settings);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024) throw Error();
        const cfg = JSON.parse(readFileSync(this.settings, 'utf8'));
        if (cfg.version === 1 && isEngine(cfg.engine)) {
          this.engine = cfg.engine;
          this.enabled = cfg.enabled === true;
        }
      } catch { /* Invalid preferences never opt a user in. */ }
    }
    // A crash may leave a staging directory. It is never a valid model.
    for (const name of await readdir(this.root)) {
      if (/^pending-[\da-f-]{36}$/.test(name)) await remove(join(this.root, name));
    }
    await this.inspect();
  }

  // The exact set of files, sizes and SHA-256s is the compatibility contract.
  // An old version is repairable, but never loaded by a different set of pins.
  private async inspect() {
    this.valid.clear();
    this.present.clear();
    this.hasRuntime = false;
    for (const id of engines) {
      const dir = join(this.root, id);
      if (!existsSync(dir)) continue;
      this.present.add(id);
      try {
        await verifyFolder(dir, models[id].files);
        this.valid.add(id);
      } catch { /* Show the affected model as incomplete. */ }
    }
    const dir = join(this.root, 'runtime');
    if (!this.present.size) await remove(dir);
    else {
      try {
        await verifyFolder(dir, libraries);
        this.hasRuntime = true;
      } catch { /* Both models require this exact runtime. */ }
    }
  }

  private ensureRoot() {
    if (!existsSync(this.root)) mkdirSync(this.root, { mode: 0o700 });
    localFolder(this.root);
  }
  private save(enabled: boolean, engine: Engine) {
    this.ensureRoot();
    const tmp = join(this.root, 'pending-' + randomUUID());
    writeFileSync(tmp, JSON.stringify({ version: 1, enabled, engine }), { flag: 'wx', mode: 0o600 });
    renameSync(tmp, this.settings);
    this.enabled = enabled;
    this.engine = engine;
  }

  async handle(req: SpeechRequest) {
    check(supported, 'unsupported');
    await this.restored;
    if (req.action === 'enable') {
      check(typeof req.enabled === 'boolean', 'bad_args');
      try {
        this.save(req.enabled, this.engine);
      } catch (error) {
        // Revocation must still take effect if the disk is full/read-only.
        if (!req.enabled) {
          this.enabled = false;
          await this.notify();
        }
        throw error;
      }
      await this.notify();
      return;
    }
    check(isEngine(req.engine), 'bad_args');
    if (req.action === 'cancel') {
      check(req.engine === this.engine && this.transfer, 'not_ready');
      this.transfer.abort();
      return;
    }
    check(this.phase === 'idle', 'concurrent');
    if (req.action === 'select') {
      this.save(this.enabled, req.engine);
      await this.notify();
      return;
    }
    check(req.engine === this.engine, 'scope_changed');
    check(req.action === 'install' || req.action === 'uninstall', 'bad_args');
    const install = req.action === 'install';
    check(install ? !this.status.installed : this.status.present, 'not_ready');
    this.ensureRoot();
    this.issues.delete(this.engine);
    this.phase = install ? 'downloading' : 'removing';
    this.received = 0;
    if (install) this.transfer = new AbortController();
    void this.change(this.engine, this.transfer);
  }

  private async change(engine: Engine, transfer?: AbortController) {
    const temp = join(this.root, 'pending-' + randomUUID());
    const target = join(this.root, engine);
    const lib = join(this.root, 'runtime');
    const signal = transfer?.signal;
    try {
      await this.notify(); // revoke the grant and wait for any native file handles
      if (!signal) {
        await remove(target);
        this.valid.delete(engine);
        this.present.delete(engine);
        if (!this.present.size) {
          await remove(lib);
          this.hasRuntime = false;
        }
        return;
      }
      signal.throwIfAborted();
      const { bavail, bsize } = await statfs(this.root);
      if (bavail * bsize < this.status.downloadBytes + (this.hasRuntime ? 0 : runtimeBytes))
        throw Object.assign(Error(), { code: 'ENOSPC' });
      await mkdir(temp, { mode: 0o700 });
      let last = 0;
      await stage(temp, engine, !this.hasRuntime, signal, n => {
        this.received += n;
        if (Date.now() - last >= 100) {
          last = Date.now();
          void this.notify();
        }
      }, () => {
        this.phase = 'verifying';
        void this.notify();
      });
      if (this.hasRuntime) await verifyFolder(lib, libraries, signal).catch(() => {
        throw new IntegrityError();
      });
      signal.throwIfAborted();
      // Publish only complete directories on the same volume. No cancellation
      // point between committing shared libraries and the model.
      this.transfer = undefined;
      if (!this.hasRuntime) {
        await remove(lib);
        await rename(join(temp, 'runtime'), lib);
        this.hasRuntime = true;
      }
      await remove(target);
      await rename(join(temp, engine), target);
      this.valid.add(engine);
      this.present.add(engine);
    } catch (error) {
      if (!signal?.aborted) this.issues.set(engine,
        error instanceof DownloadError ? 'network' :
        error instanceof IntegrityError ? 'integrity' :
        (error as NodeJS.ErrnoException).code === 'ENOSPC' ? 'space' : 'storage');
      await this.inspect().catch(() => this.issues.set(engine, 'storage'));
    } finally {
      await remove(temp).catch(() => this.issues.set(engine, 'storage'));
      this.transfer = undefined;
      this.received = 0;
      this.phase = 'idle';
      await this.notify();
    }
  }

  failed(engine: Engine) {
    this.valid.delete(engine);
    this.issues.set(engine, 'load');
    void this.notify();
  }
}
