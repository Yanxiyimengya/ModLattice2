import type { WebContents } from 'electron';
import { check } from './core/data';
import { SpeechSession } from './speech/session';
import type { SpeechStore } from './speech/store';
import type { Engine } from './speech/runtime-pins';
import type { Request } from './protocol';

// Keep one recognizer for back-to-back takes, then release its native memory.
const warmMs = 20_000;
const grants = new WeakMap<WebContents, () => boolean>();

export class Voice {
  private until = 0;
  private take = '';
  private speech?: SpeechSession;
  private idle?: NodeJS.Timeout;
  private closing = Promise.resolve();
  private engine?: Engine;
  constructor(
    page: WebContents,
    url: string,
    private store: SpeechStore,
    private partial: (take: string, text: string) => void
  ) {
    grants.set(page, () => this.until > Date.now() && page.getURL() === url);
    page.session.setPermissionCheckHandler((wc, permission, _origin, details) => {
      if (permission === 'media') return !!wc && !!grants.get(wc)?.() && details.mediaType === 'audio';
      return permission === 'clipboard-sanitized-write' && !!wc && wc.getURL() === url;
    });
    page.session.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (permission === 'media') {
        const types = (details as Electron.MediaAccessPermissionRequest).mediaTypes;
        return callback(
          !!grants.get(wc)?.() && details.isMainFrame && types?.length === 1 && types[0] === 'audio'
        );
      }
      callback(permission === 'clipboard-sanitized-write' && wc.getURL() === url);
    });
  }
  sync() {
    if (!this.store.active || this.store.active.engine !== this.engine) return this.close();
    return this.closing;
  }
  close() {
    this.until = 0;
    this.take = '';
    clearTimeout(this.idle);
    if (this.speech) this.closing = Promise.all([this.closing, this.speech.close()]).then(() => {});
    this.speech = undefined;
    this.engine = undefined;
    return this.closing;
  }
  private timeout(ms: number) {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), ms);
  }
  async handle(r: Extract<Request, { type: 'mic' | 'pcm' }>) {
    check(typeof r.take === 'string' && /^[\da-f-]{36}$/.test(r.take), 'bad_args');
    if (r.type === 'mic' && r.action === 'arm') {
      const location = this.store.active;
      check(location, 'not_ready');
      if (this.speech?.state === 'closed') this.close();
      check(!this.take, 'concurrent');
      if (!this.speech) {
        try {
          const worker = new SpeechSession(location, () => {
            if (worker === this.speech) this.store.failed(location.engine);
          });
          this.speech = worker;
          this.engine = location.engine;
        } catch (err) {
          this.store.failed(location.engine);
          throw err;
        }
      }
      this.take = r.take;
      this.until = Date.now() + 8000;
      this.timeout(31000);
      return {};
    }
    const speech = this.speech;
    check(speech && this.take === r.take, 'denied');
    if (r.type === 'pcm') {
      check(
        r.samples instanceof Float32Array && r.samples.length <= 2048 && speech.state === 'recording',
        'denied'
      );
      try {
        speech.feed(r.samples);
      } finally {
        r.samples.fill(0);
      }
      return {};
    }
    if (r.action === 'cancel') {
      this.until = 0;
      this.take = '';
      if (speech.state === 'idle') this.close(); // permission denied or cancelled before capture
      else {
        speech.cancel();
        this.timeout(warmMs);
      }
      return {};
    }
    if (r.action === 'begin' && this.until > Date.now()) {
      this.until = 0;
      speech.begin((text) => {
        if (r.take === this.take) this.partial(r.take, text);
      });
      this.timeout(33000);
      return {};
    }
    check(r.action === 'finish' && speech.state === 'recording', 'denied');
    this.timeout(33_000);
    try {
      return { text: await speech.finish() };
    } finally {
      if (this.take === r.take) {
        this.take = '';
        this.timeout(warmMs);
      }
    }
  }
}
