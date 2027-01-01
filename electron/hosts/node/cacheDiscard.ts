import { createHash } from 'node:crypto';
import {
  closeSync, fstatSync, linkSync, lstatSync, mkdtempSync, openSync, readSync, realpathSync, renameSync, rmdirSync,
  unlinkSync, type BigIntStats,
} from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { ProjectError } from '../../kernel/types';
import { identity } from './files';

interface Folder { path:string; id:string }
interface Owner extends Folder { marker:string }
interface Member { path:string; id:string; digest:string; limit:number }

export interface CacheScope {
  base:Folder;
  data:Owner;
  trust:Owner;
  markerDigest:string;
}

interface CacheRemoval extends CacheScope {
  payload:Member;
  receipt:Member;
}

function requireMatch(ok:boolean) {
  if(!ok)throw new ProjectError('unsafe-cache-entry');
}

function entry(path:string,folder:boolean) {
  const info=lstatSync(path,{bigint:true});
  requireMatch(!info.isSymbolicLink() && (folder ? info.isDirectory() : info.isFile() && info.nlink===1n) &&
    relative(path,realpathSync.native(path))==='');
  return info;
}

function directory(folder:Folder) {
  requireMatch(identity(entry(folder.path,true))===folder.id);
}

function stable(path:string,expected:BigIntStats) {
  const info=entry(path,false);
  requireMatch(identity(info)===identity(expected) && info.size===expected.size &&
    info.ctimeNs===expected.ctimeNs && info.mtimeNs===expected.mtimeNs);
}

function verify(file:Member) {
  const before=entry(file.path,false);
  requireMatch(identity(before)===file.id && before.size<=BigInt(file.limit));
  const fd=openSync(file.path,'r');
  try {
    const check=()=>{
      const info=fstatSync(fd,{bigint:true});
      requireMatch(identity(info)===file.id && info.nlink===1n && info.size===before.size &&
        info.ctimeNs===before.ctimeNs && info.mtimeNs===before.mtimeNs);
    };
    check();
    const size=Number(before.size);
    const block=Buffer.allocUnsafe(Math.min(size,128*1024));
    const hash=createHash('sha256');
    for(let offset=0;offset<size;){
      const length=readSync(fd,block,0,Math.min(block.length,size-offset),offset);
      requireMatch(length>0);
      hash.update(block.subarray(0,length));
      offset+=length;
    }
    requireMatch(hash.digest('hex')===file.digest);
    check();
  } finally {
    closeSync(fd);
  }
  stable(file.path,before);
  return before;
}

export function authorizeCache(plan:CacheScope) {
  directory(plan.base);
  requireMatch(!lstatSync(join(plan.base.path,'modlattice.json'),{throwIfNoEntry:false}));
  for(const folder of [plan.data,plan.trust]){
    directory(folder);
    requireMatch(!lstatSync(join(folder.path,'modlattice.json'),{throwIfNoEntry:false}));
    verify({path:join(folder.path,'.owner'),id:folder.marker,digest:plan.markerDigest,limit:36});
  }
}

// The receipt is small. Check it again after the asynchronous payload read,
// together with the object observed by the open file descriptor.
export function confirmHit(scope:CacheScope,receipt:Member,payload:string,state:BigIntStats) {
  const ticket=verify(receipt);
  authorizeCache(scope);
  stable(receipt.path,ticket);
  stable(payload,state);
}

export function confirmEmpty(path:string,state:BigIntStats) {
  requireMatch(state.isFile()&&state.nlink===1n&&state.size===0n);
  stable(path,state);
}

interface Moved { original:string; file:Member; captured:string; parent:Owner }

function restore(plan:CacheRemoval,stage:Folder,part:Moved) {
  // A hard link is an exclusive, same-volume restore. A new public object
  // wins. Unsupported filesystems keep the recoverable staged file intact.
  try {
    directory(plan.base);
    directory(stage);
    directory(part.parent);
    if(identity(entry(part.file.path,false))!==part.captured)return;
    linkSync(part.file.path,part.original);
    directory(stage);
    directory(part.parent);
    const old=lstatSync(part.file.path,{bigint:true}),current=lstatSync(part.original,{bigint:true});
    if(identity(old)===part.captured && identity(current)===part.captured && old.nlink===2n && current.nlink===2n)
      unlinkSync(part.file.path);
  } catch { /* Keep both surviving names when exclusive restoration fails. */ }
}

// Neither public cache name is ever unlinked. A successful hash before an
// await cannot authorize deletion. Capture both entries in a fresh private
// directory and verify the actual moved bytes before the final syscalls.
function discard(plan:CacheRemoval):boolean {
  authorizeCache(plan);
  const stagePath=mkdtempSync(join(plan.base.path,'.modlattice-clear-'));
  const stage={path:stagePath,id:identity(entry(stagePath,true))};
  const pending=new Set<Moved>();
  function move(item:Member,parent:Owner,name:string) {
    directory(plan.base);
    directory(parent);
    directory(stage);
    const path=join(stage.path,name);
    requireMatch(!lstatSync(path,{throwIfNoEntry:false})&&identity(entry(item.path,false))===item.id);
    renameSync(item.path,path);
    directory(stage);
    const captured=identity(entry(path,false));
    const part={original:item.path,file:{...item,path},captured,parent};
    pending.add(part);
    requireMatch(captured===item.id);
    return part;
  }
  let removed=false;
  try {
    const payload=move(plan.payload,plan.data,'payload');
    const receipt=move(plan.receipt,plan.trust,'receipt');
    const observed=verify(payload.file);
    const proof=verify(receipt.file);
    authorizeCache(plan);
    directory(stage);
    for(const part of pending)requireMatch(!lstatSync(part.original,{throwIfNoEntry:false}));
    stable(receipt.file.path,proof);
    stable(payload.file.path,observed);
    unlinkSync(payload.file.path);
    removed=true;
    pending.delete(payload);
    directory(stage);
    stable(receipt.file.path,proof);
    verify(receipt.file);
    unlinkSync(receipt.file.path);
    pending.delete(receipt);
  } catch { /* Another cache key can still be reclaimed independently. */ }
  finally {
    for(const part of pending)restore(plan,stage,part);
    try {
      directory(plan.base);
      directory(stage);
      rmdirSync(stage.path);
    } catch { /* Never recurse into an occupied or replaced staging area. */ }
  }
  return removed;
}

const isObject=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^\d+\/\d+\/-?\d+$/.test(v);
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);

function permitted(plan:unknown):plan is CacheRemoval {
  if(!isObject(plan)||!isObject(plan.base)||!digest(plan.markerDigest))return false;
  const root=plan.base.path;
  if(typeof root!=='string'||resolve(root)!==root||!id(plan.base.id))return false;
  function owner(folder:unknown,path:string):folder is Owner {
    return isObject(folder)&&folder.path===path&&id(folder.id)&&id(folder.marker);
  }
  function member(file:unknown):file is Member {
    return isObject(file)&&typeof file.path==='string'&&id(file.id)&&digest(file.digest)&&
      typeof file.limit==='number'&&Number.isSafeInteger(file.limit)&&file.limit>=0;
  }
  const {data,trust,payload,receipt}=plan;
  if(!owner(data,join(root,'modlattice-build-v1'))||!owner(trust,join(root,'modlattice-build-trust-v1'))||
     !member(payload)||!member(receipt)||payload.limit>144*1024*1024||receipt.limit!==1024)return false;
  const key=basename(payload.path,'.bin');
  return /^[0-9a-f]{64}(?:\.rebuilt)?$/.test(key)&&payload.path===join(data.path,key+'.bin')&&receipt.path===join(trust.path,key+'.json');
}

// Run the last synchronous checks and the private moves on one thread.
// Resolve on exit so no in-flight worker can outlive the cache clear.
export function discardOwned(plan:CacheRemoval):boolean|Promise<boolean> {
  if(!permitted(plan))return false;
  if(plan.payload.limit<=4*1024*1024)return discard(plan);
  return new Promise<boolean>(resolve=>{
    try {
      const worker=new Worker(__filename,{workerData:plan,execArgv:[]});
      let result=false;
      worker.once('message',(value:unknown)=>{result=value===true;});
      worker.once('error',()=>{result=false;});
      worker.once('exit',code=>resolve(code===0&&result));
    } catch { resolve(false); }
  });
}

if(!isMainThread&&require.main===module&&parentPort){
  const plan:unknown=workerData;
  parentPort.postMessage(permitted(plan)&&discard(plan));
}
