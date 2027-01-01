import { join, resolve } from 'node:path';
import { closeSync, fstatSync, lstatSync, openSync, writeFileSync } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { authorizeCache, confirmEmpty, confirmHit, discardOwned, type CacheScope } from './cacheDiscard';
import { digestPattern, limits, outputPath, uuidPattern, validatePaths } from '../../kernel/paths';
import { object, parseRecord } from '../../kernel/json';
import { ProjectError, type BuildCache, type BuildFile } from '../../kernel/types';
import { entry, exclusive, exists, fileHash, identity, makeFolder, readIdentified } from './files';
import { digest, nodeHost, uuid } from './host';

const payloadLimit = 144 * 1024 * 1024;
const headerLimit = 16 * 1024 * 1024;
const marker = '.owner';
const generations = new Map<string, number>();
const writing = new Map<string,Set<Promise<void>>>();
const clearing = new Map<string,number>();
const directoryKey = (base:string) => process.platform === 'win32' ? resolve(base).toLowerCase() : resolve(base);
export function cacheGeneration(base:string) { return generations.get(directoryKey(base)) ?? 0; }
function invalidate(base:string) { generations.set(directoryKey(base),cacheGeneration(base)+1); }
interface Receipt { key:string; fingerprint:string; digest:string; owner:string; fileId:string; receiptId:string }
interface Scope extends CacheScope { empty:boolean; generation:number }
const proof = (receipt:Receipt) => digest(nodeHost.encode(JSON.stringify([
  receipt.owner,receipt.key,receipt.fingerprint,receipt.digest,receipt.fileId,receipt.receiptId,
])));

function receiptBytes(info:Receipt) {
  const {key,fingerprint,owner,digest,fileId,receiptId}=info;
  return nodeHost.encode(JSON.stringify({key,fingerprint,owner,digest,fileId,receiptId,proof:proof(info)}));
}

function pack(files: readonly BuildFile[]): Buffer | undefined {
  const bytes = files.reduce((n, file) => n + file.bytes.length, 0);
  if (bytes > payloadLimit - 4) return;
  const header = Buffer.from(JSON.stringify({ entries: files.map(f => [f.path, f.bytes.length]) }));
  if (header.length > headerLimit || bytes + header.length + 4 > payloadLimit) return;
  const length = Buffer.alloc(4);
  length.writeUInt32BE(header.length);
  return Buffer.concat([length, header, ...files.map(f => f.bytes)]);
}

function unpack(data: Buffer): BuildFile[] {
  const size = data.readUInt32BE();
  if (size > headerLimit || size + 4 > data.length) throw new ProjectError('invalid-cache');
  const header = parseRecord(nodeHost.decode(data.subarray(4, 4 + size)));
  if (!Array.isArray(header.entries) || header.entries.length > limits.files) throw new ProjectError('invalid-cache');
  const files: BuildFile[] = [];
  let offset = size + 4;
  for (const row of header.entries) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string'
      || typeof row[1] !== 'number' || !Number.isSafeInteger(row[1])
      || row[1] < 0 || row[1] > data.length - offset) throw new ProjectError('invalid-cache');
    files.push({ path: outputPath(row[0]), bytes: data.subarray(offset, offset + row[1]) });
    offset += row[1];
  }
  if (offset !== data.length) throw new ProjectError('invalid-cache');
  validatePaths(files.map(f => f.path));
  return files;
}

// The caller supplies an authorized application data directory, never the
// project root. Output names in a cache record are not filesystem locations.
// The only disk names below derive from a validated, host-computed digest.
class NodeBuildCache implements BuildCache {
  readonly #base: string;
  readonly #data: string;
  readonly #trust: string;
  #baseId?: string;
  #owner?: string;
  readonly #folders=new Map<string,CacheScope['data']>();
  readonly #evidence = new Map<string,Receipt>();

  constructor(base: string) {
    this.#base = resolve(base);
    this.#data = join(this.#base, 'modlattice-build-v1');
    this.#trust = join(this.#base, 'modlattice-build-trust-v1');
  }

  async #directories(create:boolean):Promise<Scope|undefined> {
    const generation=cacheGeneration(this.#base);
    if(create)await makeFolder(this.#base);
    else if(!await exists(this.#base))return;
    const rootId=identity(await entry(this.#base,true));
    this.#baseId??=rootId;
    if(this.#baseId!==rootId || await exists(join(this.#base,'modlattice.json')))
      throw new ProjectError('unsafe-cache-root');

    // Validate every surviving owner before creating a missing sibling.
    const folders=[this.#trust,this.#data];
    const missing:string[]=[];
    for(const path of folders){
      if(!await exists(path)){
        if(!create)return;
        missing.push(path);
        continue;
      }
      const id=identity(await entry(path,true));
      const known=this.#folders.get(path);
      if(known&&known.id!==id || await exists(join(path,'modlattice.json')))
        throw new ProjectError('unsafe-cache-root');
      const markerFile=await readIdentified(join(path,marker),36);
      const value=nodeHost.decode(markerFile.data);
      if(!uuidPattern.test(value)||this.#owner&&this.#owner!==value ||
        known&&known.marker!==markerFile.id||identity(await entry(path,true))!==id)
        throw new ProjectError('cache-owner');
      this.#owner=value;
      this.#folders.set(path,{path,id,marker:markerFile.id});
    }
    this.#owner??=uuid();
    for(const path of missing){
      if(identity(await entry(this.#base,true))!==rootId||await exists(join(this.#base,'modlattice.json'))||
          !await makeFolder(path))throw new ProjectError('unsafe-cache-root');
      const id=identity(await entry(path,true));
      const file=join(path,marker);
      await exclusive(file,nodeHost.encode(this.#owner));
      this.#folders.set(path,{path,id,marker:identity(await entry(file,false))});
    }
    const scope={
      base:{path:this.#base,id:rootId},
      data:this.#folders.get(this.#data)!,
      trust:this.#folders.get(this.#trust)!,
      markerDigest:digest(nodeHost.encode(this.#owner)),
      empty:missing.length===folders.length,
      generation,
    };
    authorizeCache(scope);
    return scope;
  }

  async #receipt(key:string):Promise<Receipt|undefined> {
    const path=join(this.#trust,key+'.json');
    if(!await exists(path))return;
    const {data,id}=await readIdentified(path,1024);
    const value=parseRecord(nodeHost.decode(data));
    if(!object(value)||value.key!==key||typeof value.owner!=='string'||value.owner!==this.#owner||
      typeof value.fingerprint!=='string'||!digestPattern.test(value.fingerprint)||
      typeof value.digest!=='string'||!digestPattern.test(value.digest)||
      typeof value.fileId!=='string'||value.receiptId!==id)throw new ProjectError('cache-receipt');
    const info={key,owner:value.owner,fingerprint:value.fingerprint,digest:value.digest,fileId:value.fileId,receiptId:id};
    if(!data.equals(receiptBytes(info)))throw new ProjectError('cache-receipt');
    return info;
  }

  #validate(key:string,fingerprint:string) {
    if(typeof key!=='string'||typeof fingerprint!=='string'||!digestPattern.test(key)||!digestPattern.test(fingerprint))
      throw new ProjectError('cache-key');
  }

  #record(info:Receipt) {
    return {path:join(this.#trust,info.key+'.json'),id:info.receiptId,digest:digest(receiptBytes(info)),limit:1024};
  }

  // A valid rebuild may coexist with a damaged or unrelated pair. The
  // reserved secondary name comes only from the logical digest. Bind a hit
  // there to both original objects, so new interference forces a new build.
  async #recovery(scope:Scope,key:string,fingerprint:string) {
    authorizeCache(scope);
    async function observe(file:string,limit:number) {
      let id:string|undefined;
      const hash=await fileHash(file,limit,value=>{id=value;});
      return [id,hash];
    }
    const payload=await observe(join(this.#data,key+'.bin'),payloadLimit);
    const receipt=await observe(join(this.#trust,key+'.json'),1024);
    if(!payload[1]&&!receipt[1])throw new ProjectError('cache-conflict');
    return digest(nodeHost.encode(JSON.stringify(['rebuilt-v1',fingerprint,payload,receipt])));
  }

  async #lookup(key:string) {
    const info=await this.#receipt(key);
    if(!info){
      if(await exists(join(this.#data,key+'.bin')))throw new ProjectError('cache-receipt');
      return;
    }
    const evidence=this.#evidence.get(key);
    if(evidence&&proof(evidence)!==proof(info))throw new ProjectError('cache-receipt');
    return info;
  }

  async #hit(scope:Scope,key:string,fingerprint:string) {
    const info=await this.#lookup(key);
    if(!info)return;
    if(info.fingerprint!==fingerprint)throw new ProjectError('cache-stale');
    const file=join(this.#data,key+'.bin');
    const {data,id,state}=await readIdentified(file,payloadLimit);
    if(id!==info.fileId||digest(data)!==info.digest)throw new ProjectError('cache-content');
    const files=unpack(data);
    confirmHit(scope,this.#record(info),file,state);
    if(scope.generation!==cacheGeneration(this.#base))return;
    this.#evidence.set(key,info);
    return files;
  }

  async #read(scope:Scope,key:string,fingerprint:string) {
    if(scope.generation!==cacheGeneration(this.#base)||scope.empty)return;
    try {
      authorizeCache(scope);
      try {return await this.#hit(scope,key,fingerprint);}
      catch (error) {
        if(error instanceof ProjectError&&error.code==='unsafe-cache-entry')return 'discarded' as const;
        const slot=key+'.rebuilt';
        if(await exists(join(this.#trust,slot+'.json'))){
          const bound=await this.#recovery(scope,key,fingerprint);
          const files=await this.#hit(scope,slot,bound);
          if(files)return files;
        }
      }
    } catch { /* Revoked scopes and malformed pairs are always misses. */ }
    return 'discarded' as const;
  }

  async read(key:string,fingerprint:string) {
    this.#validate(key,fingerprint);
    try {
      const scope=await this.#directories(false);
      if(scope)return await this.#read(scope,key,fingerprint);
    }catch{return 'discarded' as const;}
  }

  async #save(scope:Scope,key:string,fingerprint:string,payload:Buffer,recover=false) {
    const root=directoryKey(this.#base);
    if(clearing.has(root)||scope.generation!==cacheGeneration(this.#base))return;
    const pending=writing.get(root)??new Set<Promise<void>>();
    writing.set(root,pending);
    const operation=this.#persist(scope,key,fingerprint,payload,recover);
    pending.add(operation);
    try {await operation;}
    finally {
      pending.delete(operation);
      if(!pending.size)writing.delete(root);
    }
  }

  // Both replacement and explicit clearing must pass the same destructive
  // boundary. An identity or a previously observed receipt alone is not a
  // lease on the current contents.
  async #retire(scope:Scope,info:Receipt,next?:{fingerprint:string;digest:string}) {
    const file=join(this.#data,info.key+'.bin');
    const before=await entry(file,false);
    let observed:string|undefined;
    if(await fileHash(file,payloadLimit,id=>{observed=id;})!==info.digest||observed!==info.fileId)
      throw new ProjectError('cache-content');
    const latest=await this.#receipt(info.key);
    if(!latest||proof(latest)!==proof(info))throw new ProjectError('cache-receipt');
    const after=await entry(file,false);
    if(identity(before)!==observed||identity(after)!==observed||before.size!==after.size||
      before.ctimeNs!==after.ctimeNs||before.mtimeNs!==after.mtimeNs)throw new ProjectError('cache-conflict');
    authorizeCache(scope);
    if(next&&info.fingerprint===next.fingerprint&&info.digest===next.digest)return false;
    if(!await discardOwned({
      ...scope,
      payload:{path:file,id:info.fileId,digest:info.digest,limit:Number(after.size)},
      receipt:this.#record(info),
    }))throw new ProjectError('cache-conflict');
    this.#evidence.delete(info.key);
    return true;
  }

  // Public names are always created exclusively. Incomplete entries are
  // harmless misses. Never attempt to clean one up on identity alone.
  async #install(scope:Scope,key:string,fingerprint:string,payload:Buffer) {
    const file=join(this.#data,key+'.bin');
    const ticket=join(this.#trust,key+'.json');
    const next={fingerprint,digest:digest(payload)};
    authorizeCache(scope);
    if(lstatSync(file,{throwIfNoEntry:false})||lstatSync(ticket,{throwIfNoEntry:false})){
      const previous=await this.#lookup(key);
      if(!previous||!await this.#retire(scope,previous,next))return;
      authorizeCache(scope);
    }
    const handle=await open(file,'wx',0o600);
    let fileId:string;
    try {
      const state=await handle.stat({bigint:true});
      authorizeCache(scope);
      confirmEmpty(file,state);
      fileId=identity(state);
      await handle.writeFile(payload);
    } finally {await handle.close();}

    // Receipt creation is a bounded (<1 KiB) synchronous section. The
    // potentially large payload stays on the asynchronous path above.
    authorizeCache(scope);
    const fd=openSync(ticket,'wx',0o600);
    try {
      const state=fstatSync(fd,{bigint:true});
      confirmEmpty(ticket,state);
      const info={key,...next,owner:this.#owner!,fileId,receiptId:identity(state)};
      writeFileSync(fd,receiptBytes(info));
      this.#evidence.set(key,info);
    } finally {closeSync(fd);}
  }

  async #persist(scope:Scope,key:string,fingerprint:string,payload:Buffer,recover:boolean) {
    try {
      try {await this.#install(scope,key,fingerprint,payload);}
      catch (error) {
        if(error instanceof ProjectError&&error.code==='unsafe-cache-entry')return;
        // A failed handoff can leave an intact receipt without its payload.
        // Direct writes may recover this case in the separate slot only.
        // Replaced entries require an explicit build, never a simple write.
        if(!recover && (await exists(join(this.#data,key+'.bin')) || !await this.#lookup(key)))return;
        const bound=await this.#recovery(scope,key,fingerprint);
        await this.#install(scope,key+'.rebuilt',bound,payload);
      }
    } catch { /* Cache writes never decide the contents of an already verified build. */ }
  }

  async write(key:string,fingerprint:string,files:readonly BuildFile[]) {
    this.#validate(key,fingerprint);
    const payload=pack(files);
    if(!payload)return;
    const scope=await this.#directories(true).catch(()=>undefined);
    if(scope)await this.#save(scope,key,fingerprint,payload);
  }

  async beginBuild() {
    const scope=await this.#directories(true).catch(()=>undefined);
    const pending=new Set<Promise<void>>();
    let bytes=0;
    let active=true;
    return {
      read:async(key:string,fingerprint:string)=>{
        this.#validate(key,fingerprint);
        if(scope&&active)return this.#read(scope,key,fingerprint);
      },
      write:async(key:string,fingerprint:string,files:readonly BuildFile[])=>{
        this.#validate(key,fingerprint);
        if(!scope||!active)return;
        const data=pack(files);
        if(!data)return;
        while(pending.size&&(pending.size>=16||bytes+data.length>16*1024*1024))
          await Promise.race(pending);
        if(!active)return;
        bytes+=data.length;
        const operation=this.#save(scope,key,fingerprint,data,true).finally(()=>{
          bytes-=data.length;
          pending.delete(operation);
        });
        pending.add(operation);
      },
      async finish() {
        active=false;
        await Promise.allSettled(pending);
      },
    };
  }

  async clear() {
    const root=directoryKey(this.#base);
    clearing.set(root,(clearing.get(root)??0)+1);
    invalidate(this.#base);
    try {
      await Promise.allSettled(writing.get(root)??[]);
      return await this.#clearOwned();
    } finally {
      invalidate(this.#base);
      const left=(clearing.get(root)??1)-1;
      if(left)clearing.set(root,left);
      else clearing.delete(root);
    }
  }

  async #clearOwned() {
    const scope=await this.#directories(false);
    if(!scope)return 0;
    const cleared=new Set<string>();
    for(const name of await readdir(this.#trust)) {
      if(!/^[0-9a-f]{64}(?:\.rebuilt)?\.json$/.test(name))continue;
      try {
        const info=await this.#lookup(name.slice(0,-5));
        if(info&&await this.#retire(scope,info))cleared.add(name.slice(0,64));
      } catch {
        // Missing, locked, tampered and unowned pairs are independent.
        // Never turn a bad receipt into authority over another entry.
      }
    }
    return cleared.size;
  }
}

export function createBuildCache(base: string): BuildCache { return new NodeBuildCache(base); }
