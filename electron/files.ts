import { diagnostic, failure } from './i18n';
import { checkApprovedBytes, checkApprovedChildren, checkApprovedIdentity, checkApprovedList } from './hosts/node/guard';
import { projectionWrite } from './hosts/application/writes';
import { createHash, randomUUID } from 'node:crypto';
import { constants, copyFile, link, lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { safeName } from './serialization/names';
import type { DiskFile, Resource, SaveResult } from './application/contracts';
import { headerChannels, maxAssetBytes, pngSize } from './texture';

export { safeName };
export const metadataDirectory = 'lattice';
export const maxProjectEntries = 30_000;
export const sourceDirectory = 'Sources';
export const cacheDirectory = '.lattice';
const ignored = new Set([cacheDirectory, '.agent', '.git', '.svn', 'node_modules']);
const textExtensions = new Set(['.json', '.jsonc', '.js', '.ts', '.mjs', '.cjs', '.mcfunction', '.molang',
  '.txt', '.md', '.lang', '.xml', '.yaml', '.yml', '.toml', '.properties', '.glsl', '.hlsl', '.material']);
const textLimit = 4 * 1024 * 1024;
export const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
export const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

export function visibleName(name: string) {
  return safeName(name) && !ignored.has(name.toLowerCase()) && !name.startsWith('.lattice-tmp-');
}

// The editor owns these names only at project level. RP/textures/sources is a valid native path.
export function nativePart(name: string, depth: number) {
  return visibleName(name) && (depth !== 0 || ![metadataDirectory, sourceDirectory.toLowerCase()].includes(name.toLowerCase()));
}

export async function checkEntry(file: string, directory: boolean) {
  const info = await lstat(file).catch(error=>{checkApprovedIdentity(file);throw error;});
  if (info.isSymbolicLink() || !(directory ? info.isDirectory() : info.isFile())
    || path.relative(file, await realpath(file)) !== '') {
    checkApprovedIdentity(file);
    throw failure('errors.links');
  }
  return info;
}

async function editorFolder(root: string, name: string, create: boolean) {
  await checkEntry(root, true);
  const folder = path.join(root, name);
  if (create) await mkdir(folder).catch(error => { if (error.code !== 'EEXIST') throw error; });
  await checkEntry(folder, true);
  return folder;
}
export const metadataFolder = (root: string, create = false) => editorFolder(root, metadataDirectory, create);
export const sourceFolder = (root: string, create = false) => editorFolder(root, sourceDirectory, create);
export const cacheFolder = (root: string, create = false) => editorFolder(root, cacheDirectory, create);

// Verify every existing ancestor before creating or reading children.
export async function projectFile(root: string, relative: string, create: boolean | 'plan' = false) {
  const parts = typeof relative === 'string' ? relative.split('/') : [];
  if (!parts.length || parts.length > 64 || !parts.every(nativePart)) {
    throw failure('errors.relative');
  }
  let folder = root;
  await checkEntry(folder, true);
  for (const part of parts.slice(0, -1)) {
    folder = path.join(folder, part);
    if (create === true) await mkdir(folder).catch(error => { if (error.code !== 'EEXIST') throw error; });
    // A read-only preview must check existing ancestors without creating missing folders.
    try { await checkEntry(folder, true); }
    catch (error) {
      if (create === 'plan' && missing(error)) return path.join(root, ...parts);
      throw error;
    }
  }
  return path.join(folder, parts.at(-1)!);
}

export async function resources(root: string, strict = false, signal?: AbortSignal): Promise<Resource[]> {
  const results: Resource[] = [];
  const order = new Intl.Collator('zh-CN', { numeric: true });
  async function walk(folder: string, prefix: string) {
    signal?.throwIfAborted();
    await checkEntry(folder, true);
    const entries = await readdir(folder, { withFileTypes: true });
    checkApprovedChildren(folder,entries.map(item=>item.name));
    signal?.throwIfAborted();
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || order.compare(a.name, b.name));
    for (const entry of entries) {
      if (!nativePart(entry.name, prefix ? 1 : 0) || entry.isSymbolicLink() || !(entry.isFile() || entry.isDirectory())) continue;
      const relative = prefix + entry.name;
      results.push({ path: relative, folder: entry.isDirectory() });
      if (results.length > maxProjectEntries) throw failure('errors.countLimit');
      if (entry.isDirectory() && relative.split('/').length < 64) {
        await walk(path.join(folder, entry.name), relative + '/').catch(error => {
          if (strict && (missing(error) || error.code === 'EACCES' || error.code === 'EPERM'))
            throw failure('errors.file', { path: relative, reason: diagnostic(error) });
          if (!missing(error) && error.code !== 'EACCES' && error.code !== 'EPERM') throw error;
        });
      }
    }
  }
  await walk(root, '');
  return checkApprovedList(root, results, nativePart);
}

export async function readBytes(file: string, limit: number) {
  const info = await checkEntry(file, false);
  if (info.size > limit) throw failure('errors.fileLimit', { limit: limit / 1024 / 1024 });
  const handle = await open(file, 'r').catch(error=>{checkApprovedIdentity(file);throw error;});
  try {
    const current = await handle.stat({bigint:true});
    checkApprovedIdentity(file,current);
    if (Number(current.ino) !== info.ino || Number(current.dev) !== info.dev || current.size > limit) throw failure('errors.changed');
    return checkApprovedBytes(file, await handle.readFile());
  } finally {
    await handle.close();
  }
}

export async function readDisk(file: string): Promise<DiskFile> {
  const png = path.extname(file).toLowerCase() === '.png';
  const audio = /\.(ogg|wav)$/i.test(file);
  const data = await readBytes(file, png || audio ? maxAssetBytes : textLimit);
  const base = { bytes: data.length, hash: digest(data) };
  if (audio) return { ...base, kind: 'audio', content: 'data:audio/' + path.extname(file).slice(1).toLowerCase() + ';base64,' + data.toString('base64') };
  if (png) return { ...base, kind: 'png', dimensions: pngSize(data), sourceChannels: headerChannels(data), content: 'data:image/png;base64,' + data.toString('base64') };
  if (!textExtensions.has(path.extname(file).toLowerCase()) || data.includes(0)) {
    throw failure('errors.previewType');
  }
  try {
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
    return { ...base, kind: 'text', content };
  } catch {
    throw failure('errors.utf8');
  }
}

export function encodeText(relative: string, text: string) {
  if (typeof relative !== 'string' || !textExtensions.has(path.extname(relative).toLowerCase())) {
    throw failure('errors.extension');
  }
  if (typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > textLimit) {
    throw failure('errors.textLimit');
  }
  return Buffer.from(text);
}

// A null baseline is an exclusive create. An existing file is replaced only
// after the staged bytes are flushed and its content still matches the baseline.
export async function writeDisk(file: string, data: Buffer, expected: string | null): Promise<SaveResult> {
  const projected = projectionWrite(file);
  if (projected) data = Buffer.from(data);
  const temp = path.join(path.dirname(file), '.lattice-tmp-' + randomUUID());
  const hash = digest(data);
  const saved = { status: 'saved', hash, bytes: data.length } as const;
  if (projected) {
    const current = await readBytes(file, maxAssetBytes).catch(error => {
      if (!missing(error)) throw error;
    });
    if ((current ? digest(current) : null) !== expected) return { status: 'changed' };
    await projected([{ file, hash: expected, data }]);
    return saved;
  }
  const mode = expected === null ? undefined : (await checkEntry(file, false).catch(error => {
    if (!missing(error)) throw error;
  }))?.mode;
  if (expected !== null && mode === undefined) return { status: 'changed' };
  const handle = await open(temp, 'wx', mode);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (expected === null) {
      try {
        await link(temp, file).catch(error => {
          // Volumes such as exFAT do not support hard links. Keep exclusive creation.
          if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
          return copyFile(temp, file, constants.COPYFILE_EXCL);
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { status: 'changed' };
        throw error;
      }
    } else {
      const latest = await readBytes(file, maxAssetBytes).catch(error => {
        if (!missing(error)) throw error;
      });
      if (!latest || digest(latest) !== expected) return { status: 'changed' };
      if (hash !== expected) await rename(temp, file);
    }
    return saved;
  } finally {
    await unlink(temp).catch(() => {});
  }
}
