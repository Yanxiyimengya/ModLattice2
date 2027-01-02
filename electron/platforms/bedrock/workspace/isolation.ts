import {needsResources} from '../../../application/scriptResources';
import {moduleAddress} from '../../../vfs/scripts';
import ts from 'typescript';
import {applies,isPortable} from '../../../application/itemTargets';
import {documentJson} from '../bedrock';
import {ensure,isObject,textOf} from '../schema';
import type {Index} from './codec';

export function exclusions(index:Index) {
  const excluded=new Set<string>();
  for(const row of index.files.values()){
    if(isPortable(row.record.kind)&&!applies(row.record,'bedrock'))excluded.add(row.path);
  }
  for(const row of index.files.values()){
    if(row.record.kind==='appearance'&&row.record.references.some(ref=>ref.role.startsWith('entity/')&&
      excluded.has(index.owners.get(ref.target)?.path??'')))excluded.add(row.path);
  }
  if(excluded.size)for(const row of index.files.values()){
    if(excluded.has(row.path)||atlas(row.file.path)||row.record.kind==='script')continue;
    for(const ref of row.record.references){
      if(ref.role.startsWith('java/'))continue;
      // Import provenance is editor metadata. Its variant edge is retained even
      // when the generated texture is excluded from this particular pack.
      if(row.record.kind==='importRules'&&ref.role.startsWith('variant/'))continue;
      const target=index.owners.get(ref.target);
      ensure(!target||!excluded.has(target.path),'reference',row.path);
    }
  }
  return excluded;
}

const atlas=(path:string)=>/^textures\/(?:item|terrain)_texture\.json$/i.test(path);

// Remove only generated side-effect imports. A named import would leave an
// unresolved symbol and must be reported, even when the module is Java-only.
export function projectScripts(source:string,path:string,absent:Set<string>){
  if(!absent.size)return source;
  const file=ts.createSourceFile(path,source,ts.ScriptTarget.ESNext,true);
  let output=source;
  for(const stmt of [...file.statements].reverse()){
    if(!ts.isImportDeclaration(stmt)&&!ts.isExportDeclaration(stmt))continue;
    const ref=stmt.moduleSpecifier;
    if(!ref||!ts.isStringLiteral(ref)||!ref.text.startsWith('.')&&!ref.text.startsWith('/'))continue;
    const target=moduleAddress(path,ref.text).replace(/\.ts$/,'.js');
    if(!absent.has(target))continue;
    ensure(ts.isImportDeclaration(stmt)&&!stmt.importClause,'reference',path);
    output=output.slice(0,stmt.getStart(file))+output.slice(stmt.end);
  }
  return output;
}

// Compute once per plan. The transformed bytes are shared by the cache plan
// and the independent staging check. No bytes are written to the edit mount.
export function projection(index:Index,excluded:Set<string>,read:(path:string)=>Uint8Array) {
  const patches=new Map<string,Uint8Array>();
  const scripts=new Set<string>();
  for(const path of excluded)if(index.files.get(path)?.record.kind==='script')
    scripts.add(path.replace(/\.ts$/,'.js'));
  for(const {path,record,file} of index.files.values()){
    if(excluded.has(path))continue;
    if(record.kind==='script'&&(scripts.size||record.properties.scope==='common')){
      const source=textOf(read(path));
      let next=projectScripts(source,path,scripts);
      // Imported helpers may carry their scope only in the VFS, with no runtime imports.
      if(record.properties.scope==='common'&&!next.includes('@modlattice/core')&&!next.startsWith('// @modlattice ')&&needsResources(next))next='// @modlattice common\n'+next;
      if(source!==next)patches.set(path,Buffer.from(next));
    }else if(file.path==='manifest.json'&&scripts.size){
      const m=documentJson(path,textOf(read(path)));
      if(!Array.isArray(m.modules))continue;
      const root=path.slice(0,-file.path.length);
      const keep=m.modules.filter((v:unknown)=>!isObject(v)||v.type!=='script'||!scripts.has(root+v.entry));
      if(keep.length===m.modules.length)continue;
      m.modules=keep;
      if(!keep.some((v:unknown)=>isObject(v)&&v.type==='script')&&Array.isArray(m.dependencies))
        m.dependencies=m.dependencies.filter((d:unknown)=>!isObject(d)||!String(d.module_name).startsWith('@minecraft/'));
      patches.set(path,Buffer.from(JSON.stringify(m)));
    }else if(atlas(file.path)){
      const keys=record.references.flatMap(edge=>{
        if(!excluded.has(index.owners.get(edge.target)?.path??''))return [];
        const key=/^texture\/texture_data\/([^/]+)\//.exec(edge.role)?.[1];
        return key?[key]:[];
      });
      if(!keys.length)continue;
      const m=documentJson(path,textOf(read(path)));
      if(isObject(m.texture_data))for(const key of keys)delete m.texture_data[key];
      patches.set(path,Buffer.from(JSON.stringify(m)));
    }
  }
  return patches;
}
