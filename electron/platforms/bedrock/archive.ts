import { read } from '../../serialization/values';
import { failure } from '../../i18n';
import { readFile, stat } from 'node:fs/promises';
import { unzip, type Unzipped } from 'fflate';
import { digest, maxProjectEntries, nativePart } from '../../files';
import { strictJson } from './bedrock';

import { packIdentity, packVersion, type PackIdentity } from './native/manifest';
import { groupMembers } from './native/worldPacks';
import { contentVersion, versionNumber, versions } from './compatibility/target';
import type { ProjectType } from './projectTypes';

import type { ArchiveSelection, PackageSource } from '../../application/artifacts';
export type { ArchiveSelection, PackageSource, PackageData } from '../../application/artifacts';
export interface ArchiveMember {
  name:string;
  id?:string;
  version?:string;
  engine?:string;
  role:Exclude<ProjectType,'addon'>;
}
export interface ArchiveChoice {
  choice:number;
  role:ProjectType;
  members:ArchiveMember[];
  files:number;
  bytes:number;
  matchedVersion?:string;
}
export interface ArchiveListing {
  hash:string;
  choices:ArchiveChoice[];
  defaultChoice?:number;
}
type Entries=[string,Uint8Array][];
interface Portion {
  info:ArchiveMember;
  identity?:PackIdentity;
  entries:Entries;
}
function member(name:string,entries:Entries,role:ArchiveMember['role'],doc?:Record<string,unknown>):Portion {
  const identity=doc?packIdentity(name,doc):undefined;
  const engine=packVersion(read(doc,'header',role==='world'?'base_game_version':'min_engine_version'));
  const {id,version}=identity??{};
  return {entries,identity,info:{name,role,...id?{id}:{},...version?{version:version.slice(0,72)}:{},
    ...engine&&/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(engine)?{engine}:{}}};
}

// Choice numbers only mean something inside the selected archive digest. A
// caller never supplies inner paths, target prefixes, or a list of ZIP entries.
function index(hash:string,groups:Portion[][],preferred?:Portion[],mixedWorld=false) {
  const listing:ArchiveListing={hash,choices:[]};
  for (const group of groups) {
    const members=group.map(m=>m.info);
    const role=members.length===2?'addon':members[0].role;
    const engine=members.every(m=>m.engine)?
      members.reduce((a,m)=>versionNumber(m.engine)>versionNumber(a)?m.engine:a,undefined as string|undefined):undefined;
    const matchedVersion=engine?versions.find(v=>engine===contentVersion(v)||engine===v):undefined;
    const files=group.reduce((n,g)=>n+g.entries.length,0);
    const bytes=group.reduce((n,g)=>n+g.entries.reduce((s,[,b])=>s+b.byteLength,0),0);
    const choice=listing.choices.length+1;
    listing.choices.push({choice,role,members,files,bytes,...matchedVersion?{matchedVersion}:{}});
    if (group===preferred || groups.length===1) listing.defaultChoice=choice;
  }
  function choose(pick?:ArchiveSelection) {
    if (pick!==undefined && (!pick || pick.hash!==hash || !Number.isSafeInteger(pick.choice)))
      throw failure('native.archiveChanged');
    const id=pick===undefined?listing.defaultChoice:pick.choice;
    if (!id || id<1 || id>groups.length) throw failure(mixedWorld?'native.worldMix':'errors.pack');
    return {choice:listing.choices[id-1],entries:groups[id-1].flatMap(g=>g.entries)};
  }
  return {listing,choose};
}
function bundles(hash:string,parts:Portion[]) {
  const packs=parts.flatMap(p=>p.info.role==='behavior'||p.info.role==='resource'?[{...p,role:p.info.role}]:[]);
  const pairs:Portion[][]=[];
  const unique=packs.length===2 && packs[0].role!==packs[1].role;
  if (unique) pairs.push(packs[0].role==='behavior'?packs:[packs[1],packs[0]]);
  else {
    const count=new Map<string,number>();
    for (const {identity} of packs) if (identity?.id) count.set(identity.id,1+(count.get(identity.id)??0));
    for (const {behavior,resource} of groupMembers(packs))
      if (behavior?.identity?.id && resource?.identity?.id &&
          count.get(behavior.identity.id)===1 && count.get(resource.identity.id)===1) pairs.push([behavior,resource]);
  }
  const preferred=unique && packs.length===parts.length?pairs[0]:undefined;
  return index(hash,[...pairs,...parts.map(m=>[m])],preferred,parts.length!==packs.length);
}

// A .mcpack can represent either side. Use the same rule at the root of
// a standalone pack and inside an add-on, irrespective of its filename.
export function manifestRole(entries: [string, Uint8Array][], prefix='') {
  // The project catalog also accepts a single enclosing directory. Keep its
  // prefix on disk. Nested packs are mounted directly under BP/ or RP/.
  const manifests = entries.filter(([path]) => /^manifest\.json$/i.test(path)
    || (!prefix && /^[^/]+\/manifest\.json$/i.test(path)));
  if (manifests.length > 1) throw failure('errors.pack');
  const [manifest] = manifests;
  if (!manifest) throw failure('errors.noManifest', { prefix });
  const modules = strictJson(new TextDecoder().decode(manifest[1]))?.modules;
  if (!Array.isArray(modules)) throw failure('errors.manifest', { prefix });
  const bp = modules.some(m => m?.type === 'data' || m?.type === 'script');
  const rp = modules.some(m => m?.type === 'resources');
  if (bp === rp) throw failure('errors.pack');
  return bp ? 'behavior' : 'resource';
}

// A picker grants access to one archive. Extract only ordinary project entries,
// never links or editor metadata, into a newly created directory.
export async function openPackage(source:PackageSource,allowChoice=true) {
  const file=typeof source==='string'?source:source.name;
  const label=file.split(/[\\/]/).pop()!;
  const limit = 64 * 1024 * 1024;
  if (typeof source==='string' && (await stat(file)).size > limit) throw failure('errors.archiveSize');
  const bytes = typeof source==='string' ? await readFile(file) : source.bytes;
  if (bytes.byteLength > limit) throw failure('errors.archiveSize');
  let total = 0, count = 0;
  // Stock RP texture sets and layers alone can push a paired import past
  // 10,000 files. Charge implied folders to the same budget as resources().
  // Worlds retain their original separate ceiling, even through an add-on.
  const folders = new Set<string>();
  let world = /\.(?:mcworld|mctemplate)$/i.test(file);
  // Charge both layers to the same budget. Only a top-level add-on may
  // contain packs. Never recursively open arbitrary archives in assets.
  async function unpack(bytes: Uint8Array, depth: number, container='') {
    let problem: Error | undefined;
    const seen = new Set<string>();
    const files = await new Promise<Unzipped>((resolve, reject) => {
      unzip(bytes, {
        filter(entry) {
          if (problem || entry.name.endsWith('/')) return false;
          const parts = entry.name.split('/');
          const key = entry.name.toLowerCase();
          total += entry.originalSize;
          if (parts.length + depth > 64 || !parts.every(nativePart) || seen.has(key)) {
            problem = failure('errors.archivePath');
          } else {
            ++count;
            world ||= key === 'level.dat' || (!depth && /^[^/]+\.mcworld$/.test(key));
            for (let parent=key.lastIndexOf('/'); parent>0; parent=key.lastIndexOf('/',parent-1)) {
              const dir=container+key.slice(0,parent);
              if (folders.has(dir)) break;
              folders.add(dir);
            }
            if (count + folders.size > maxProjectEntries || total > limit * 2 || entry.originalSize > limit)
              problem = failure('errors.archiveLimit');
            else if (world && count > 10_000) problem = failure('errors.worldArchiveLimit');
          }
          seen.add(key);
          return !problem;
        },
      }, (error, items) => error ? reject(error) : resolve(items));
    }).catch(() => { throw failure('errors.archiveRead'); });
    if (problem) throw problem;
    return Object.entries(files);
  }
  const entries = await unpack(bytes, 0);
  // Large entries can finish inflating on different workers.
  entries.sort(([a],[b])=>a<b?-1:a>b?1:0);
  if (!entries.length) throw failure('errors.archiveEmpty');
  const hash=digest(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength));
  const sole=(items:Entries)=>{
    const manifest=items.find(([p])=>/^manifest\.json$/i.test(p))??
      items.find(([p])=>/^[^/]+\/manifest\.json$/i.test(p));
    const isWorld=/\.(mcworld|mctemplate)$/i.test(file)||items.some(([p])=>p==='level.dat');
    let doc;
    try { if (manifest) doc=strictJson(new TextDecoder().decode(manifest[1])); } catch { /* recover editable originals */ }
    let role:ArchiveMember['role']=isWorld?'world':'native';
    if (!isWorld && doc) try { role=manifestRole(items); } catch { /* loose files or multiple roots */ }
    return index(hash,[[member(label,items,role,doc)]]);
  };
  if (!/\.(?:mcaddon|zip)$/i.test(file)) return sole(entries);
  const nested=entries.filter(([name])=>/^[^/]+\.(?:mcworld|mcpack)$/i.test(name));
  const hasWorld=nested.some(([name])=>/\.mcworld$/i.test(name));
  if (hasWorld && (nested.length!==entries.length||!allowChoice && entries.length!==1)) throw failure('native.worldMix');
  const portions:Portion[]=[];
  function addPack(name:string,pack:Entries,folder?:string) {
    const role=manifestRole(pack,name+'/');
    const root=folder??(role==='behavior'?'BP/':'RP/');
    const raw=pack.find(([p])=>/^manifest\.json$/i.test(p))![1];
    const doc=strictJson(new TextDecoder().decode(raw));
    portions.push(member(name,pack.map(([p,b])=>[root+p,b]),role,doc));
  }
  if (!nested.length) {
    // Some ZIPs contain pack folders instead of nested archives. Keep all
    // unrelated files intact. Only split a self-contained set of pack roots.
    const roots=entries.filter(([p])=>/^[^/]+\/manifest\.json$/i.test(p)).map(([p])=>p.slice(0,p.indexOf('/')+1));
    if (roots.length<2) return sole(entries);
    const chunks=new Map<string,Entries>(roots.map(r=>[r,[]]));
    for (const [name,data] of entries) {
      const root=name.slice(0,name.indexOf('/')+1),chunk=chunks.get(root);
      if (!chunk) return sole(entries);
      chunk.push([name.slice(root.length),data]);
    }
    for (const [root,items] of chunks) addPack(root.slice(0,-1),items,root);
    return bundles(hash,portions);
  }
  const unbundled:Entries=entries.filter(([p])=>!/^[^/]+\.(?:mcworld|mcpack)$/i.test(p));
  for (const [name,data] of nested) {
    const items=await unpack(data,1,name.toLowerCase()+'\0');
    if (/\.mcworld$/i.test(name)) {
      if (!items.some(([p])=>p==='level.dat')) throw failure('errors.worldData');
      portions.push(member(name,items,'world'));
    } else addPack(name,items);
  }
  if (!unbundled.length) return bundles(hash,portions);
  const used=new Set<string>();
  for (const part of portions) {
    const root=part.info.role==='behavior'?'BP/':'RP/';
    if (used.has(root) || unbundled.some(([p])=>p.toUpperCase().startsWith(root))) throw failure('errors.pack');
    used.add(root);
    for (const item of part.entries) unbundled.push(item);
  }
  return sole(unbundled);
}

export async function readPackage(source:PackageSource,pick?:ArchiveSelection) {
  return (await openPackage(source,pick!==undefined)).choose(pick).entries;
}
