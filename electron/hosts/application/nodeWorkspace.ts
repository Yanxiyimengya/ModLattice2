import { mkdir, mkdtemp, readdir, realpath, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { visibleName } from '../../files';
import { openProject } from '../node';
import { code, entry, exists, fileHash, identity, parallel } from '../node/files';
import { failure } from '../../i18n';
import { limits, outputPath } from '../../kernel';
import { checkPermit, inside, register, requireOutsideProjects, updateProjection } from './writes';
import type { Lease, PlatformRegistry, WorkspaceHost } from '../../application/platform';

async function scratch(userData: string): Promise<Lease> {
  await entry(userData, true);
  const root = await mkdtemp(join(userData, 'work-'));
  return { root, identity: identity(await entry(root, true)) };
}

// Never recurse over a path supplied by a caller. Unrecognized, replaced and
// externally edited files are deliberately left behind for inspection.
async function release(lease: Lease, hashes: ReadonlyMap<string, string>,directories:readonly string[]=[],ownership?:ReadonlyMap<string,string>) {
  const { root } = lease;
  if (identity(await entry(root, true)) !== lease.identity || ownership && ownership.get(root)!==lease.identity) return;
  const trusted=async (parent:string)=>{
    for(let folder=parent;;folder=dirname(folder)){
      const current=identity(await entry(folder,true));
      if(ownership&&ownership.get(folder)!==current)return false;
      if(folder===root)return current===lease.identity;
    }
  };
  const folders = new Set(directories.map(name=>join(root,outputPath(name))));
  await parallel(hashes,async ([logical,expected])=>{
    const file = join(root, ...outputPath(logical).split('/'));
    if (!inside(root, file)) throw failure('errors.relative');
    for (let parent = dirname(file); parent !== root; parent = dirname(parent)) folders.add(parent);
    let observed:string|undefined;
    if(await fileHash(file,limits.source,id=>{observed=id;})!==expected)return;
    if(ownership&&ownership.get(file)!==observed)return;
    if(await trusted(dirname(file))&&identity(await entry(file,false))===observed)await unlink(file);
  });
  for (const folder of [...folders].sort((a,b) => b.length-a.length)) {
    if (await exists(folder)) {
      if(await trusted(folder))await rmdir(folder).catch(() => {});
    }
  }
  if(!await trusted(root))return;
  await rmdir(root).catch(() => {});
  if (lease.parent) await rmdir(lease.parent).catch(() => {});
}

async function reserveCopy(root: string, fallback: string) {
  for (const parent of new Set([dirname(root), fallback])) {
    if (inside(root, parent)) continue;
    try {
      await entry(parent, true);
      const names = new Set((await readdir(parent)).map(name => name.toLowerCase()));
      for (let i = 1; i <= 10000; ++i) {
        const suffix = ' (ModLattice' + (i === 1 ? '' : ' ' + i) + ')';
        const name = basename(root).slice(0, 255 - suffix.length) + suffix;
        if (names.has(name.toLowerCase()) || !visibleName(name)) continue;
        const path = join(parent, name);
        requireOutsideProjects(path);
        await mkdir(path);
        return path;
      }
    } catch (error) {
      if (!['EPERM','EACCES','EROFS'].includes(String(code(error)))) throw error;
    }
  }
  throw failure('errors.targetFolder');
}


export function nodeWorkspaceHost(cache:string,platforms:PlatformRegistry):WorkspaceHost {
  return {
    platforms,cache,inside,register,updateProjection,checkPermit,open:openProject,label:basename,release,
    scratch:()=>scratch(cache),
    async child(root,parent){
      if(dirname(root)!==parent)throw failure('errors.outside');
      return {root,parent,identity:identity(await entry(root,true))};
    },
    async verify(lease) {
      if(identity(await entry(lease.root,true))!==lease.identity)throw failure('errors.conflict');
    },
    logical(root,file) {
      const path=outputPath(relative(root,file).split(sep).join('/'));
      if(!inside(root,file)||file!==join(root,path))throw failure('errors.conflict');
      return path;
    },
    async native(root) {
      await entry(root,true);
      return exists(join(root,'modlattice.json'));
    },
    async destination(folder,name) {
      await entry(folder,true);
      if(!visibleName(name))throw failure('errors.projectName');
      const source=join(await realpath(folder),name);
      requireOutsideProjects(source);
      if((await readdir(folder)).some(f=>f.toLowerCase()===name.toLowerCase()))throw failure('errors.projectName');
      return source;
    },
    async reserve(destination){ requireOutsideProjects(destination);await mkdir(destination); },
    reserveCopy,
    async discardEmpty(root){await rmdir(root).catch(()=>{});},
  };
}
