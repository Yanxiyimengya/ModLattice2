import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { readdir } from 'node:fs/promises';
import { isEngine, libraries, models, type Engine, type Pin } from './runtime-pins';

export const supported = process.platform === 'win32' && process.arch === 'x64';
export interface Location { root: string; engine: Engine }

export async function matches(file: string, expected: Pin, signal?: AbortSignal) {
  const stat = lstatSync(file);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.size !== expected.bytes ||
    realpathSync.native(file) !== file
  )
    return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { highWaterMark: 512 * 1024, signal })) hash.update(chunk);
  return hash.digest('hex') === expected.sha256;
}

export function localFolder(root: string) {
  if (!isAbsolute(root) || /^[\\/]{2}/.test(root) || /[?*\0\r\n]/.test(root) || root !== resolve(root))
    throw Error('trusted_local_folder_required');
  if (realpathSync.native(root) !== root || !lstatSync(root).isDirectory())
    throw Error('resource_link_refused');
}

export async function verifyFolder(root: string, files: Record<string, Pin>, signal?: AbortSignal) {
  localFolder(root);
  if ((await readdir(root)).length !== Object.keys(files).length) throw Error('speech_resource_mismatch');
  for (const [name, pin] of Object.entries(files)) {
    if (!(await matches(join(root, name), pin, signal))) throw Error('speech_resource_mismatch');
  }
}

export async function verifyModel({ root, engine }: Location) {
  if (!isEngine(engine)) throw Error('invalid_engine');
  localFolder(root);
  await verifyFolder(join(root, 'runtime'), libraries);
  await verifyFolder(join(root, engine), models[engine].files);
}
