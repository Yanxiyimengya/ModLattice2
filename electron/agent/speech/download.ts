import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { libraries, models, runtime, type Engine, type Pin } from './runtime-pins';
import { verifyFolder } from './assets';

export class IntegrityError extends Error {}
export class DownloadError extends Error {}

// Follow only the pinned repositories' HTTPS delivery redirects. No credentials,
// referrer, browser session, proxy script, or renderer-provided URL.
async function source(url: URL, signal: AbortSignal) {
  for (let n = 0; n < 5; n++) {
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !(['registry.npmjs.org', 'huggingface.co', 'cdn-lfs.hf.co', 'cas-bridge.xethub.hf.co'].includes(url.hostname)
          || url.hostname.endsWith('.cdn.hf.co'))) break;
    const res = await fetch(url, {
      signal, redirect: 'manual', credentials: 'omit', headers: { 'accept-encoding': 'identity' },
    });
    if (res.status === 200 && res.body) return res;
    await res.body?.cancel();
    const target = res.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(res.status) || !target) break;
    url = new URL(target, url);
  }
  throw new DownloadError();
}

async function download(url: string, pin: Pin, target: string, signal: AbortSignal, progress: (n: number) => void) {
  const timeout = new AbortController();
  const deadline = setTimeout(() => timeout.abort(), 45_000);
  const stop = AbortSignal.any([signal, timeout.signal]);
  try {
    const res = await source(new URL(url), stop);
    const length = res.headers.get('content-length');
    if (length !== null && Number(length) !== pin.bytes) {
      await res.body?.cancel();
      throw new IntegrityError();
    }
    const hash = createHash('sha256');
    let size = 0;
    async function* chunks() {
      for await (const block of res.body!) {
        deadline.refresh();
        size += block.length;
        if (size > pin.bytes) throw new IntegrityError();
        hash.update(block);
        progress(block.length);
        yield block;
      }
    }
    // Leave enough headroom for a burst of network packets while Windows
    // completes a disk write. Backpressure still bounds memory per download.
    await pipeline(chunks(), createWriteStream(target, {
      flags: 'wx', mode: 0o600, highWaterMark: 2 << 20,
    }), { signal: stop });
    if (size !== pin.bytes || hash.digest('hex') !== pin.sha256) throw new IntegrityError();
  } catch (e) {
    if (e instanceof IntegrityError || ['ENOSPC', 'EPERM', 'EACCES', 'EIO'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
    throw new DownloadError();
  } finally {
    clearTimeout(deadline);
  }
}

// Only parse the exact, already authenticated npm tarball. Never run npm or
// construct output paths from archive names. Keep the expansion bounded.
async function unpack(archive: string, dir: string, signal: AbortSignal) {
  const tar = await promisify(gunzip)(await readFile(archive, { signal }), { maxOutputLength: 32 << 20 });
  const wanted = new Map(Object.keys(libraries).map(name => ['package/' + name, name]));
  for (let i = 0; i + 512 <= tar.length && tar[i];) {
    const name = tar.toString('utf8', i, i + 100).split('\0')[0];
    const size = parseInt(tar.toString('ascii', i + 124, i + 136), 8);
    if (!Number.isSafeInteger(size) || size < 0 || i + 512 + size > tar.length) throw new IntegrityError();
    const file = wanted.get(name);
    if (file) {
      if (tar[i + 156] !== 48 || size !== libraries[file as keyof typeof libraries].bytes)
        throw new IntegrityError();
      await writeFile(join(dir, file), tar.subarray(i + 512, i + 512 + size), { flag: 'wx', signal });
      wanted.delete(name);
    }
    i += 512 + Math.ceil(size / 512) * 512;
  }
  if (wanted.size) throw new IntegrityError();
  await unlink(archive);
}

export async function stage(
  dir: string, engine: Engine, needRuntime: boolean, signal: AbortSignal,
  progress: (bytes: number) => void, verifying: () => void
) {
  const model = models[engine];
  const folder = join(dir, engine);
  await mkdir(folder);
  for (const [name, pin] of Object.entries(model.files))
    await download(model.base + pin.path, pin, join(folder, name), signal, progress);
  const archive = join(dir, 'runtime.tgz');
  if (needRuntime) await download(runtime.url, runtime, archive, signal, progress);
  verifying();
  if (needRuntime) {
    const out = join(dir, 'runtime');
    await mkdir(out);
    await unpack(archive, out, signal);
    await verifyFolder(out, libraries, signal);
  }
  await verifyFolder(folder, model.files, signal);
}
