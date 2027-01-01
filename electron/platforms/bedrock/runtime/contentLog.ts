import { open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { checkEntry, missing, readBytes } from '../../../files';
import { diagnostic, failure, type Text } from '../../../i18n';
import type { LogProbe } from '../../../runtime/protocol';
import type { LogSink } from '../../../runtime/adapter';
import type { GameLine } from './types';

const isLog = (name: string) => /^contentlog[^\\/]*\.(?:txt|log)$/i.test(name);
const header = /^\s*\[?(\d{1,2}:\d\d:\d\d(?:\.\d+)?)\]?\s*\[([^\]]*)\]\[([^\]]+)\][ \t]*-?/;
export function parseRecord(raw: string, file: string): GameLine {
  const match = header.exec(raw);
  const level = match?.[3].trim().toLowerCase();
  return { raw, file, time: match?.[1], source: match?.[2], severity: level,
    message: match ? raw.slice(match[0].length) : raw,
    level: level === 'error' || level === 'fatal' ? 'error'
    : level === 'warn' || level === 'warning' ? 'warning'
    : level === 'verbose' || level === 'debug' ? 'verbose' : 'info' };
}

// A game may flush several minutes of buffered messages after redeployment.
// Compare the local clock on each entry as well as the byte checkpoint.
export function inSession(line: GameLine, start: number, now = new Date()) {
  const stamp = line.time;
  if (!stamp) return false;
  const [h, m, s] = stamp.split(':').map(Number);
  if (h > 23 || m > 59 || s >= 60) return false;
  const at = new Date(now);
  at.setHours(h, m, Math.floor(s), 0);
  if (at.getTime() > now.getTime() + 1000) at.setDate(at.getDate() - 1);
  return at.getTime() >= Math.floor(start / 1000) * 1000;
}

// Read the selected account only. A missing/older options file proves nothing.
export async function fileLogging(worlds: string) {
  const file = path.join(path.dirname(worlds), 'minecraftpe', 'options.txt');
  const bytes = await readBytes(file, 1024 * 1024).catch(() => undefined);
  const value = /^content_log_file:([01])\s*$/m.exec(bytes?.toString() ?? '')?.[1];
  return value === undefined ? undefined : value === '1';
}
async function list(folder: string) {
  if (!await checkEntry(folder, true).catch(e => { if (!missing(e)) throw e; })) return;
  const files = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !isLog(entry.name)) continue;
    const file = path.join(folder, entry.name);
    const stat = await checkEntry(file, false).catch(e => { if (!missing(e)) throw e; });
    if (!stat || stat.nlink !== 1) continue;
    files.push({ file, stat, key: [stat.dev, stat.ino, stat.birthtimeMs].join('/') });
  }
  return files.sort((a,b) => a.stat.mtimeMs - b.stat.mtimeMs || a.file.localeCompare(b.file));
}
export async function latest(folder: string) { return (await list(folder))?.at(-1)?.file; }

interface Cursor {
  file: string;
  offset: number;
  tail: Buffer;
  decoder?: TextDecoder;
  partial: string;
  record: string[];
  modified?: number;
  skip: boolean;
}
function cursor(file: string, offset = 0): Cursor {
  return { file, offset, tail: Buffer.alloc(0), partial: '', record: [], skip: offset > 0 };
}
type Batch = (file: string, rows: GameLine[]) => void;
const limit = 256 * 1024;

// Polling also works if logging is enabled after launch. Use file identity,
// not "newest file", so a late write cannot hide a rotation. No open handles
// survive a poll. A short byte checkpoint detects truncate-and-rewrite.
export class ContentLog {
  private cursors = new Map<string, Cursor>();
  private timer?: NodeJS.Timeout;
  private closed = false;
  private failed = false;
  private finishing = false;
  private pending?: Promise<void>;
  private backlog = false;
  private activeFile?: string;
  private activity?: LogProbe['activity'];
  private lastProbe?: LogProbe;
  private observe(files:Awaited<ReturnType<typeof list>>,enabled?:boolean) {
    if (!this.report) return;
    const last = files?.at(-1);
    const probe: LogProbe = { folder:this.folder, enabled, directory:!!files, latest:last?.file,
      modified:last?.stat.mtimeMs, activity:this.activity };
    if (JSON.stringify(probe)!==JSON.stringify(this.lastProbe)) this.report(this.lastProbe=probe);
  }
  constructor(private folder: string, private send: Batch, private warn: (reason: Text) => void,
    private status?: LogSink['status'], private worlds?: string, private onFinish?: () => void,
    private report?: LogSink['observe']) {}

  async start() {
    await this.poll(true);
    if (!this.closed) this.schedule();
  }
  private schedule() {
    this.timer = setTimeout(async () => {
      try { await (this.pending = this.poll()); this.failed = false; }
      catch (error) {
        if (!this.closed && !this.failed) this.warn(diagnostic(error));
        this.failed = true;
      }
      if (!this.closed && !this.finishing) this.schedule();
    }, 450);
    this.timer.unref();
  }
  async finish(exited=false) {
    this.finishing = true;
    clearTimeout(this.timer);
    await this.pending?.catch(() => {});
    // Retail may flush on process exit, after the close notification. Only
    // wait for an actual exit. A detached game may keep writing indefinitely.
    if (exited) {
      for (let attempt=0;attempt<6 && !this.closed;attempt++) {
        await new Promise(resolve=>setTimeout(resolve,150));
        await this.poll();
      }
    }
    if(this.closed)return;
    // Freeze the drain boundary, including across a rotation.
    const end = new Map((await list(this.folder))?.map(f=>[f.key,f.stat.size]));
    do { await this.poll(false,end); } while (!this.closed && this.backlog);
    for (const c of this.cursors.values()) this.flushTail(c);
    if (!this.closed) this.onFinish?.();
  }
  private flushTail(c: Cursor) {
    const lines: GameLine[] = [];
    const tail = c.skip ? '' : c.partial.trimEnd();
    const record = c.record.join('\n').trimEnd();
    if (record) lines.push(parseRecord(tail && !header.test(tail) ? record + '\n' + tail : record, c.file));
    if (header.test(tail)) lines.push(parseRecord(tail, c.file));
    if (!this.closed && lines.length) this.send(c.file, lines);
    c.record = [];
    c.partial = '';
  }
  stop() {
    this.closed = true;
    clearTimeout(this.timer);
    this.cursors.clear();
  }
  async poll(baseline = false, end?: ReadonlyMap<string,number>) {
    if (this.closed) return;
    this.backlog = false;
    const enabled = this.worlds ? await fileLogging(this.worlds) : undefined;
    const files = await list(this.folder).catch(error=>{
      this.report?.({folder:this.folder,enabled,error:diagnostic(error)});
      throw error;
    });
    this.observe(files,enabled);
    if (enabled === false) this.status?.('disabled', this.folder);
    if (!files) {
      if (enabled !== false) this.status?.('missing', this.folder);
      return;
    }
    if (this.activeFile && !files.some(f=>f.file===this.activeFile)) this.activeFile=undefined;
    if (!baseline && enabled !== false && !this.activeFile) this.status?.('waiting', this.folder);
    const seen = new Set<string>();
    for (const { file, stat, key } of files) {
      if (this.closed) return;
      if (end && !end.has(key)) continue;
      seen.add(key);
      if (!baseline && (!this.cursors.has(key) || stat.size !== this.cursors.get(key)?.offset)) this.activeFile = file;
      if (this.activeFile === file && !stat.size) {
        this.activity ??= 'empty';
        if (enabled !== false) this.status?.('empty', file);
      }
      let c = this.cursors.get(key) ?? cursor(file, baseline ? stat.size : 0);
      if (stat.size === c.offset && stat.mtimeMs === c.modified && !c.record.length) continue;
      const rows: GameLine[] = [];
      const flush = () => {
        while (c.record.length && !c.record.at(-1)!.trim()) c.record.pop();
        if (c.record.length) rows.push(parseRecord(c.record.join('\n'), file));
        c.record = [];
      };
      const handle = await open(file, 'r').catch(e => { if (!missing(e)) throw e; });
      if (!handle) continue;
      const read = async (at: number, len: number) => {
        const b = Buffer.alloc(len);
        const { bytesRead } = await handle.read(b, 0, len, at);
        return b.subarray(0, bytesRead);
      };
      let appended = false;
      try {
        const current = await handle.stat();
        if (current.ino !== stat.ino || current.dev !== stat.dev) continue;
        const size = Math.min(current.size,end?.get(key) ?? current.size);
        if (size < c.offset || (c.tail.length && !c.tail.equals(await read(c.offset - c.tail.length, c.tail.length)))) {
          this.flushTail(c);
          c = cursor(file);
        }
        if (!c.decoder && current.size >= 2) {
          const bom = (await read(0, 2)).readUInt16LE(0);
          c.decoder = new TextDecoder(bom === 0xfeff ? 'utf-16le' : bom === 0xfffe ? 'utf-16be' : 'utf-8');
        }
        if (baseline && c.offset) {
          c.tail = await read(Math.max(0, c.offset - 48), Math.min(48, c.offset));
          c.skip = !new TextDecoder(c.decoder?.encoding).decode(c.tail).endsWith('\n');
        } else if (c.decoder && c.offset < size) {
          const data = await read(c.offset, Math.min(limit, size - c.offset));
          appended = !!data.length;
          c.offset += data.length;
          if (appended && c.offset < size) this.backlog = true;
          c.tail = Buffer.from(Buffer.concat([c.tail, data]).subarray(-48));
          const lines = (c.partial + c.decoder.decode(data, { stream: true })).split('\n');
          c.partial = lines.pop()!;
          for (const line of lines) {
            if (c.skip) { c.skip = false; continue; }
            const text = line.replace(/\r+$/, '');
            if (header.test(text)) flush();
            if (c.record.length || header.test(text)) c.record.push(text);
          }
          if (c.partial.length > 4 * limit || c.record.length > 8192 || c.record.join('\n').length > 4 * limit) {
            if (c.partial) c.record.push(c.partial);
            c.partial = '';
            flush();
            if (!this.closed) this.warn(failure('runtime.largeLog').detail);
          }
        } else if (!c.partial) flush();
      } finally { await handle.close(); }
      if (this.closed) return;
      c.file = file;
      c.modified = stat.mtimeMs;
      this.cursors.set(key, c);
      if (appended) this.activity = 'bytes';
      if (appended && enabled !== false) this.status?.('pending', file);
      if (rows.length) this.send(file, rows);
    }
    this.observe(files,enabled);
    for (const [key, c] of this.cursors) {
      if (seen.has(key)) continue;
      this.flushTail(c);
      this.cursors.delete(key);
    }
  }
}
