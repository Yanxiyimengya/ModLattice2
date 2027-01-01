import { AsyncLocalStorage } from 'node:async_hooks';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { BigIntStats } from 'node:fs';
import { identity } from './files';
import { ProjectionConflict } from '../../kernel/types';

interface Scope {
  root: string;
  files: ReadonlyMap<string, Uint8Array>;
  conflictCode:string;
  directories?:readonly string[];
  ownership?:ReadonlyMap<string,string>;
  children:Map<string,Set<string>>;
  error?: ProjectionConflict;
}
const approved = new AsyncLocalStorage<Scope>();

function reject(scope: Scope, key: string): never {
  scope.error ??= new ProjectionConflict(scope.conflictCode,key);
  throw scope.error;
}

// A package review may catch a read error to report further diagnostics. A
// mismatch still invalidates the entire result even if a consumer catches it.
export async function withApprovedFiles<T>(root: string, files: Scope['files'], operation: () => Promise<T>, conflictCode='conflict',
  directories?:readonly string[], ownership?:ReadonlyMap<string,string>) {
  const scope: Scope = { root: resolve(root), files, conflictCode,directories,ownership,children:new Map() };
  function include(key:string) {
    const full=join(scope.root,key);
    const parent=dirname(full);
    const names=scope.children.get(parent)??new Set<string>();
    names.add(basename(full));
    scope.children.set(parent,names);
  }
  for(const key of directories??[])include(key);
  for(const key of files.keys())include(key);
  const result = await approved.run(scope, operation).catch((error: unknown) => {
    // Preserve a precise read violation even when the exporter wraps a file error.
    throw scope.error ?? error;
  });
  if (scope.error) throw scope.error;
  return result;
}

// The normal resource enumeration hides editor data. Check actual directory
// reads as well, including the sidecars consulted by package generators.
export function checkApprovedChildren(folder:string,names:string[]):string[] {
  const scope=approved.getStore();
  if(!scope?.directories)return names;
  const full=resolve(folder);
  const rel=relative(scope.root,full);
  if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))return names;
  const expected=new Set(scope.children.get(full));
  for(const name of names)if(!expected.delete(name))reject(scope,join(rel,name).split(sep).join('/'));
  for(const name of expected)reject(scope,join(rel,name).split(sep).join('/'));
  return names;
}

export function checkApprovedIdentity(file:string,info?:BigIntStats) {
  const scope=approved.getStore();
  if(!scope)return;
  const full=resolve(file);
  const key=relative(scope.root,full).split(sep).join('/');
  const expected=scope.ownership?.get(full);
  if(expected?(!info||identity(info)!==expected):(!info&&scope.files.has(key)))reject(scope,key);
}

export function checkApprovedBytes(file: string, data: Buffer) {
  const scope = approved.getStore();
  if (!scope) return data;
  const rel = relative(scope.root, file);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return data;
  const key = rel.split(sep).join('/');
  const bytes = scope.files.get(key);
  if (!bytes || Buffer.compare(bytes, data)) reject(scope, key);
  return data;
}

export function checkApprovedList<T extends { path: string; folder: boolean }>(root: string, entries: T[],visible:(name:string,depth:number)=>boolean) {
  const scope = approved.getStore();
  if (!scope || resolve(root) !== scope.root) return entries;
  if(scope.directories){
    const folders=new Set(scope.directories.filter(key=>key.split('/').every(visible)));
    for(const item of entries)if(item.folder&&!folders.delete(item.path))reject(scope,item.path);
    for(const missing of folders)reject(scope,missing);
  }
  const expected = new Set([...scope.files.keys()].filter(key=>key.split('/').every(visible)));
  for (const item of entries) if (!item.folder && !expected.delete(item.path)) reject(scope, item.path);
  for (const missing of expected) reject(scope, missing);
  return entries;
}
