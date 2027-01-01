import type { BigIntStats } from 'node:fs';
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { ProjectError } from '../../kernel/types';
import { uuid } from './host';

export function code(error: unknown) {
  return typeof error === 'object' && error && 'code' in error ? error.code : undefined;
}

export async function exists(file: string) {
  try { await lstat(file); return true; }
  catch (err) { if (code(err) === 'ENOENT') return false; throw err; }
}

export function identity(info: BigIntStats) {
  return [info.dev, info.ino, info.birthtimeNs].join('/');
}

export async function entry(file: string, directory: boolean) {
  const info = await lstat(file, { bigint: true });
  if (info.isSymbolicLink() || !(directory ? info.isDirectory() : info.isFile() && info.nlink === 1n)
    || relative(file, await realpath(file)) !== '') throw new ProjectError('unsafe-entry', file);
  return info;
}

export async function makeFolder(folder: string): Promise<boolean> {
  await entry(dirname(folder), true);
  try { await mkdir(folder, { mode: 0o700 }); }
  catch (err) {
    if (code(err) !== 'EEXIST') throw err;
    await entry(folder, true);
    return false;
  }
  await entry(folder, true);
  return true;
}

async function read(file: string, max: number, full: boolean, budget?: (size: number) => void) {
  const before = await entry(file, false);
  const size = Number(before.size);
  if (size > max) throw new ProjectError('file-limit', file);
  budget?.(size);
  const handle = await open(file, 'r');
  try {
    const stable = async () => {
      const info = await handle.stat({ bigint: true });
      if (identity(before) !== identity(info) || info.nlink !== 1n || info.size !== before.size ||
          info.mtimeNs !== before.mtimeNs || info.ctimeNs !== before.ctimeNs) throw new ProjectError('conflict', file);
    };
    await stable();
    const data = Buffer.alloc(full ? size : Math.min(size, 128 * 1024));
    const hash = createHash('sha256');
    for (let at = 0; at < size;) {
      const offset = full ? at : 0;
      const { bytesRead } = await handle.read(data, offset, Math.min(size - at, data.length), at);
      if (!bytesRead) throw new ProjectError('conflict', file);
      if (!full) hash.update(data.subarray(0, bytesRead));
      at += bytesRead;
    }
    await stable();
    return { id:identity(before), state:before, data, hash: full ? '' : hash.digest('hex') };
  } finally { await handle.close(); }
}

export async function readBytes(file: string, max: number, budget?: (size: number) => void) {
  return (await read(file, max, true, budget)).data;
}

export function readIdentified(file:string,max:number) { return read(file,max,true); }

export async function fileHash(file: string, max: number, observe?:(id:string)=>void): Promise<string | null> {
  try {
    const {hash,id}=await read(file,max,false);
    observe?.(id);
    return hash;
  }
  catch (err) { if (code(err) === 'ENOENT') return null; throw err; }
}

export async function exclusive(file: string, data: Uint8Array) {
  await entry(dirname(file), true);
  const handle = await open(file, 'wx', 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally { await handle.close(); }
}

// Only for reconstructible cache entries and temporary projections. Their
// source of truth has its own durable commit. A crash may leave a partial
// entry, so readers always verify identity and contents before trusting it.
export async function writeDerived(file:string, data:Uint8Array|((id:string)=>Uint8Array),
  parentId:string, replaceId?:string):Promise<string> {
  const folder=dirname(file);
  const target=replaceId ? join(folder,'.'+uuid()+'.tmp') : file;
  const checkParent=async()=>{
    if(identity(await entry(folder,true))!==parentId)throw new ProjectError('root-replaced',folder);
  };
  await checkParent();
  const handle=await open(target,'wx',0o600);
  let id:string|undefined;
  try {
    try {
      const state=await handle.stat({bigint:true});
      id=identity(state);
      if(!state.isFile()||state.nlink!==1n||identity(await entry(target,false))!==id)
        throw new ProjectError('unsafe-entry',target);
      await checkParent();
      await handle.writeFile(typeof data==='function'?data(id):data);
    } finally {await handle.close();}
    if(replaceId){
      await checkParent();
      if(identity(await entry(file,false))!==replaceId||identity(await entry(target,false))!==id)
        throw new ProjectError('conflict',file);
      await rename(target,file);
    }
    return id;
  } catch(error) {
    // A replacement is never evidence of ownership. Clean up only the exact
    // file created by the failed operation.
    if (id) {
      try {
        await checkParent();
        if(identity(await entry(target,false))===id)await unlink(target);
      } catch { /* Leave unverified paths alone. */ }
    }
    throw error;
  }
}

// Stop issuing tasks after failure and drain all previously issued I/O.
export async function parallel<T>(values:Iterable<T>,run:(value:T)=>Promise<void>) {
  const iterator=values[Symbol.iterator]();
  let failed=false;
  let failure:unknown;
  async function worker(){
    while(!failed){
      try {
        const next=iterator.next();
        if(next.done)return;
        await run(next.value);
      } catch(error){ if(!failed)failure=error;failed=true; }
    }
  }
  await Promise.all(Array.from({length:8},worker));
  if(failed)throw failure;
}
