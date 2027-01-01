import { mkdir, readdir, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { maxProjectEntries, visibleName } from '../../../files';
import { digest } from '../../../hosts/node';
import { entry, exists, fileHash, identity, makeFolder, parallel, readBytes, writeDerived } from '../../../hosts/node/files';
import { outputPath } from '../../../kernel';
import { ensure } from '../schema';
import type { Files } from '../projection';

interface Witness {folders:Map<string,string>; files:Map<string,string>}
export interface Tree { files: Files; directories: readonly string[] }
export interface BedrockChange { path: string; hash: string | null; data: Uint8Array | null }
export interface CommitOptions {
  profileId?: string;
  common?: readonly string[];
  creationScope?:'common'|'java';
  artwork?:import('../../../artwork/workspace').ArtworkUpdate;
  moves?: readonly { from: string; to: string }[];
  directories?: readonly string[];
}

const MiB = 1024 * 1024;
const ignored = new Set(['.git', '.svn', '.lattice', 'node_modules']);
const limit = (name: string) => /(?:^|\/)db\//.test(name) ? 256 * MiB :
  /^lattice\/scene/i.test(name) ? 16 * MiB : 64 * MiB;

function valid(path: string) {
  outputPath(path);
  ensure(path.split('/').every(visibleName) && !/^modlattice\.json(?:$|\/)/i.test(path), 'viewPath', path);
}

export function directoryList(files: Iterable<string>, retained: readonly string[] = []) {
  const folders = new Set<string>();
  const paths = new Set<string>();
  const reserve = (key: string, folder: boolean) => {
    valid(key);
    const parts = key.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join('/');
      const dir = folder || i < parts.length;
      if (dir && folders.has(path)) continue;
      const key = path.normalize('NFC').toLowerCase();
      ensure(!paths.has(key), 'collision', path);
      paths.add(key);
      if (dir) folders.add(path);
      ensure(paths.size <= maxProjectEntries, 'count');
    }
  };
  for (const dir of retained) reserve(dir, true);
  for (const file of files) reserve(file, false);
  return [...folders].sort();
}

export function checkTree(files: Files, retained: readonly string[] = []): Tree {
  let total = 0;
  const directories = directoryList(files.keys(), retained);
  for (const [path, data] of files) {
    total += data.byteLength;
    ensure(data.byteLength <= limit(path) && total <= 256 * MiB, 'size', path);
  }
  return { files, directories };
}

// Dirent is only a traversal hint. Each actual file goes through the host's
// link, realpath, handle identity and size checks. Wait for every outstanding
// read before leaving its directory, including on failed verification.
async function collectTree(root: string, imported:boolean, approved?:Files, witness?:Witness): Promise<Tree> {
  const directories: string[] = [];
  const files = new Map<string, Uint8Array>();
  let total = 0;
  function reserve(size: number) {
    total += size;
    ensure(total <= 256 * MiB, 'size');
  }
  async function read(path: string) {
    const full = join(root, path);
    if (!approved) return readBytes(full, limit(path), reserve);
    const expected = approved.get(path);
    ensure(expected, 'inventory', path);
    reserve(expected.byteLength);
    const hash = await fileHash(full, Math.min(limit(path), expected.byteLength), id=>witness?.files.set(path,id));
    ensure(hash === digest(expected), 'bytes', path);
    return expected;
  }
  async function visit(relative: string) {
    const dir = join(root, relative);
    const before = identity(await entry(dir, true));
    witness?.folders.set(dir,before);
    const items = await readdir(dir, { withFileTypes: true });
    items.sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1);
    const batch: string[] = [];
    async function flush() {
      if (!batch.length) return;
      const results = await Promise.allSettled(batch.map(read));
      for (const [i, result] of results.entries()) {
        if (result.status === 'rejected') throw result.reason;
        files.set(batch[i], result.value);
      }
      batch.length = 0;
    }
    for (const item of items) {
      const name = item.name;
      if (imported && ignored.has(name.toLowerCase())) continue;
      const path = relative ? relative + '/' + name : name;
      valid(path);
      ensure(files.size + directories.length + batch.length < maxProjectEntries, 'count');
      if (item.isDirectory() && !item.isSymbolicLink()) {
        await flush();
        directories.push(path);
        await visit(path);
      } else {
        batch.push(path);
        if (batch.length === (approved?24:8)) await flush();
      }
    }
    await flush();
    ensure(before === identity(await entry(dir, true)), 'root', relative);
  }
  await visit('');
  return checkTree(files, directories);
}

export function readTree(root: string, imported = false) {
  return collectTree(root, imported);
}

function ownership(root:string,observed:Witness) {
  const paths=new Map(observed.folders);
  for(const [key,id]of observed.files)paths.set(join(root,key),id);
  return paths;
}

export async function verifyTree(root:string,expected:Tree,allowEmpty=true,
  witness:Witness={folders:new Map(),files:new Map()},prior?:ReadonlyMap<string,string>) {
  const disk = await collectTree(root,false,expected.files,witness);
  if(prior){
    const actual=ownership(root,witness);
    for(const [file,id]of prior)ensure(actual.get(file)===id,'changedView');
  }
  ensure(expected.files.size === disk.files.size, 'inventory');
  const folders = new Set(disk.directories);
  ensure(expected.directories.every(dir => folders.has(dir)) &&
    (allowEmpty || folders.size === expected.directories.length), 'directories');
  return folders.size===expected.directories.length;
}

// Every ancestor must still be the directory observed in the verified tree.
// A same-name replacement is neither a new destination nor cleanup authority.
async function target(root:string,path:string,witness:Witness) {
  valid(path);
  let folder=root;
  for(const component of ['',...path.split('/').slice(0,-1)]){
    if(component)folder=join(folder,component);
    ensure(identity(await entry(folder,true))===witness.folders.get(folder),'mountIdentity',path);
  }
  return join(root,path);
}

export async function updateTree(root:string,before:Tree,after:Tree,prior?:ReadonlyMap<string,string>) {
  const witness:Witness={folders:new Map(),files:new Map()};
  await verifyTree(root,before,true,witness,prior);
  const desired=new Set(after.directories);
  const unchanged=new Set<string>();
  await parallel(before.files,async ([name,bytes])=>{
    const next=after.files.get(name);
    if(next&&!Buffer.compare(bytes,next)){unchanged.add(name);return;}
    const file=await target(root,name,witness);
    const original=witness.files.get(name);
    const hash=await fileHash(file,bytes.length,id=>ensure(id===original,'changedView',name));
    ensure(hash===digest(bytes)&&identity(await entry(file,false))===original,'changedView',name);
    await unlink(file);
  });
  for(const dir of [...before.directories].reverse())if(!desired.has(dir)){
    const folder=await target(root,dir,witness);
    ensure(identity(await entry(folder,true))===witness.folders.get(folder),'mountIdentity',dir);
    await rmdir(folder);
    witness.folders.delete(folder);
  }
  for(const dir of after.directories){
    const folder=await target(root,dir,witness);
    const previous=witness.folders.get(folder);
    if(!previous)await mkdir(folder,{mode:0o700});
    const current=identity(await entry(folder,true));
    ensure(previous===undefined||current===previous,'mountIdentity',dir);
    witness.folders.set(folder,current);
  }
  await parallel(after.files,async ([name,bytes])=>{
    if(unchanged.has(name))return;
    const file=await target(root,name,witness);
    const parent=witness.folders.get(dirname(file));
    ensure(parent,'mountIdentity',name);
    witness.files.set(name,await writeDerived(file,bytes,parent));
  });
  const actual:Witness={folders:new Map(),files:new Map()};
  await verifyTree(root,after,true,actual);
  for(const [folder,id]of witness.folders)ensure(actual.folders.get(folder)===id,'mountIdentity');
  for(const name of after.files.keys())ensure(actual.files.get(name)===witness.files.get(name),'changedView',name);
  // Empty directories created by other editors are allowed but not adopted
  // as cleanup authority unless they belong to this projection.
  const owned=ownership(root,actual);
  for(const dir of actual.folders.keys())if(dir!==root&&!desired.has(relative(root,dir).split(sep).join('/')))owned.delete(dir);
  return owned;
}

export const emptyTree: Tree = { files: new Map(), directories: [] };
export async function mountTree(root: string, view: Tree) {
  await makeFolder(root);
  ensure(!(await readdir(root)).length, 'occupied');
  return updateTree(root, emptyTree, view);
}
