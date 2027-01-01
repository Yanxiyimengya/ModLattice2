import { msg, failure } from './i18n';
import { lstat, mkdir, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cacheFolder, checkEntry, digest, missing, readBytes, writeDisk } from './files';

// Cache creation is lazy. A missing or read-only cache never blocks project writes.
export async function hideCache(root: string) {
  if (process.platform !== 'win32') return;
  try {
    const folder = await cacheFolder(root);
    const attrib = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'attrib.exe');
    await promisify(execFile)(attrib, ['+H', folder], { windowsHide: true, timeout: 5000 });
  } catch (error) {
    if (!missing(error)) return msg('errors.hideCache');
  }
}

const max = 48 * 1024 * 1024;
const isKey = /^[a-f0-9]{64}\.(thumb|preview|mesh)$/;

// One index per bucket and open workspace. Scan once on the first write, never
// on a hot read. Only remove regular, editor-named files from verified folders.
function budget(folder: string, thumbs: boolean) {
  const entries = new Map<string, number>();
  const maxBytes = (thumbs ? 16 : 192) * 1024 * 1024;
  const maxEntries = thumbs ? 4096 : 512;
  let bytes = 0;
  function touch(key: string, size: number) {
    bytes += size - (entries.get(key) ?? 0);
    entries.delete(key);
    entries.set(key, size);
  }
  async function scan() {
    const names = (await readdir(folder)).filter(key => isKey.test(key) && key.endsWith('.thumb') === thumbs);
    const files: { key: string; size: number; age: number }[] = [];
    for (let i = 0; i < names.length; i += 16) {
      await Promise.all(names.slice(i, i + 16).map(async key => {
        const info = await lstat(path.join(folder, key)).catch(() => undefined);
        if (info?.isFile()) files.push({ key, size: info.size, age: info.mtimeMs });
      }));
    }
    for (const { key, size } of files.sort((a, b) => a.age - b.age)) touch(key, size);
  }
  let pending = scan();
  function record(key: string, size: number) {
    pending = pending.then(async () => {
      touch(key, size);
      while (entries.size > maxEntries || bytes > maxBytes) {
        const oldest = entries.keys().next().value!;
        const file = path.join(folder, oldest);
        await checkEntry(folder, true);
        try {
          await checkEntry(file, false);
          await unlink(file);
        } catch (error) { if (!missing(error)) throw error; }
        bytes -= entries.get(oldest)!;
        entries.delete(oldest);
      }
    });
    return pending;
  }
  function forget(key:string){
    bytes-=entries.get(key)??0;
    entries.delete(key);
  }
  return { touch, record, forget };
}

// Independent editor windows can share the same on-disk preview bucket.
// Release only keys observed by this session. Closing a project keeps the
// unclaimed disk cache warm for next launch, subject to the normal budget.
const leases=new Map<string,number>();
export function previewStore() {
  const budgets = new Map<string, ReturnType<typeof budget>>();
  const active=new Set<string>();
  function release(id:string){
    if(!active.delete(id))return false;
    const count=(leases.get(id)??1)-1;
    if(count){leases.set(id,count);return false;}
    leases.delete(id);
    return true;
  }
  async function access(root:string,key:string,payload?:Uint8Array|null){
    if(typeof key!=='string'||!isKey.test(key))throw failure('errors.previewKey');
    const id=path.join(root,key);
    if(payload===null){
      if(!release(id))return null;
      try{
        let folder=path.join(await cacheFolder(root),'cache');
        await checkEntry(folder,true);
        if(key.endsWith('.thumb')){
          folder=path.join(folder,'thumbnails');
          await checkEntry(folder,true);
        }
        const file=path.join(folder,key);
        await checkEntry(file,false);
        if(!leases.has(id)){
          await unlink(file);
          budgets.get(folder)?.forget(key);
        }
      }catch(e){if(!missing(e))throw e;}
      return null;
    }
    if(!active.has(id)){
      active.add(id);
      leases.set(id,(leases.get(id)??0)+1);
    }
    return cache(budgets,root,key,payload);
  }
  return Object.assign(access,{dispose(){for(const id of active)release(id);}});
}

// Cache keys and suffixes are deliberately independent of native relative paths.
// The checksum covers the payload so a truncated or corrupt file is just a miss.
async function cache(budgets: Map<string, ReturnType<typeof budget>>, root: string, key: string, payload?: Uint8Array) {
  if (typeof key !== 'string' || !isKey.test(key)) throw failure('errors.previewKey');
  const thumbs = key.endsWith('.thumb');
  const limit = thumbs ? 16 * 1024 : key.endsWith('.preview') ? 20 * 1024 * 1024 : max;
  if (payload && (!(payload instanceof Uint8Array) || !payload.length || payload.byteLength > limit)) throw failure('errors.cacheLimit');
  let folder: string;
  try {
    const base = await cacheFolder(root, !!payload);
    folder = path.join(base, 'cache');
    if (payload) {
      try { await mkdir(folder); await hideCache(root); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
    await checkEntry(folder, true);
    if (thumbs) {
      folder = path.join(folder, 'thumbnails');
      if (payload) await mkdir(folder).catch(error => { if (error.code !== 'EEXIST') throw error; });
      await checkEntry(folder, true);
    }
  } catch (error) {
    if (!payload && missing(error)) return null;
    throw error;
  }
  const file = path.join(folder, key);
  const old = await readBytes(file, limit + 64).catch(error => { if (!missing(error)) throw error; });
  if (old && old.length > 64 && old.toString('ascii',0,64) === digest(old.subarray(64))) {
    budgets.get(folder)?.touch(key, old.length);
    return payload ? null : new Uint8Array(old.subarray(64));
  }
  if (payload) {
    const data = Buffer.from(payload);
    const saved = await writeDisk(file, Buffer.concat([Buffer.from(digest(data)), data]), old ? digest(old) : null);
    if (saved.status === 'saved') {
      if (!budgets.has(folder)) budgets.set(folder, budget(folder, thumbs));
      await budgets.get(folder)!.record(key, data.length + 64).catch(() => budgets.delete(folder));
    }
  }
  return null;
}
