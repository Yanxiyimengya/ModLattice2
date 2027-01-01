import type {NativeProject} from '../../../application/nativeProject';
import type {Catalog,Entry} from '../bedrock';
import {patch,strictJson} from '../bedrock';
import ts from 'typescript';
import {deletionCompanions,libraryEntry} from '../folders';
import {encodeText,projectFile} from '../../../files';
import {conflict,type Change} from '../../../changes';
import {mapping,type Definition,type Field,type ReferenceGraph,type Use} from './graph';
import type {ReferenceIndex} from './index';
import {isOrigin} from '../../../artwork/workspace';
import {readOwnership,matches} from './atlas';

// Files and individual rows of shared documents are different graph nodes.
// An atlas is not an owner of the image: only reachable aliases keep it alive.
type Row={path:string;field:Field;kind:string;key:string};
const entryKey=(d:Definition)=>mapping(d.type)?d.path+'\0'+d.type+'\0'+d.id:d.path;
const byKey=(a:string,b:string)=>a<b?-1:a>b?1:0;

export async function removalGraph(root:string,catalog:Catalog,index:ReferenceIndex,initial:Entry[],owner?:NativeProject){
  const files=new Map(catalog.objects.map(e=>[e.path,e]));
  for(const [path,f] of index.graph.files)if(!files.has(path)&&f.kind==='appearance')
    files.set(path,{path,kind:'appearance',label:path,hash:index.hash(path)});
  const aliases=new Map<string,Row>();
  const managed=new Set<string>(),sources=new Map<string,Set<string>>(),users=new Map<string,Set<string>>();
  const {records}=await readOwnership(root);
  const {rp,bp}=catalog.roots;
  const manifest=bp!==undefined?bp+'manifest.json':undefined;
  const modulePaths=new Map<number,string>();
  // Side-effect imports have no local bindings. They can be detached without
  // deleting a script that also bootstraps unrelated features.
  const imports=new Map<string,Map<number,[number,number]>>();
  const detach=new Map<string,Map<number,{end:number;target:string}>>();
  function sideEffect(use:Use,target:string){
    if(use.type!=='script'||!use.span)return false;
    const path=use.path;
    let spans=imports.get(path);
    if(!spans){
      imports.set(path,spans=new Map());
      const source=ts.createSourceFile(path,index.native(path)?.text??'',ts.ScriptTarget.Latest);
      for(const node of source.statements)if(ts.isImportDeclaration(node)&&!node.importClause)
        spans.set(node.moduleSpecifier.getStart(source)+1,[node.getStart(source),node.end]);
    }
    const span=spans.get(use.span[0]);
    if(!span)return false;
    let ranges=detach.get(path);
    if(!ranges)detach.set(path,ranges=new Map());
    ranges.set(span[0],{end:span[1],target});
    return true;
  }
  const add=(map:Map<string,Set<string>>,a:string,b:string)=>{
    let set=map.get(a);
    if(!set)map.set(a,set=new Set());
    set.add(b);
  };
  function link(from:string,to:string){
    if(from===to)return;
    add(sources,from,to);
    add(users,to,from);
  }
  function row(use:Use){
    const {path,field,from}=use;
    if(from&&mapping(from.type)){
      const id=entryKey(from);
      aliases.set(id,{path,field:from.field,kind:from.type,key:from.id});
      const record=records.get(path+'\0'+from.id);
      const data=index.graph.files.get(path)?.atlasEntries?.[from.id];
      if(record&&matches(record,data))managed.add(id);
      return id;
    }
    // Preserve sibling rows in collection files, including vanilla overrides.
    let at:Field|undefined;
    if(path===rp+'blocks.json'||path===rp+'textures/flipbook_textures.json')at=field.slice(0,1);
    else if(path===rp+'sounds.json'||path===bp+'functions/tick.json'||path===rp+'ui/_ui_defs.json')
      at=from?.key?from.field:field;
    if(at?.length){
      const id=path+'\0'+JSON.stringify(at);
      aliases.set(id,{path,field:at,kind:'row',key:String(at.at(-1))});
      return id;
    }
    return path;
  }
  function collect(graph:ReferenceGraph,variant=false){
    for(const file of graph.files.values()){
      if(file.issue)continue;
      for(const use of file.uses){
        if(!graph.active(use)||use.type==='biomeTag')continue;
        for(const def of graph.resolveUse(use)){
          if(variant&&!index.graph.files.get(use.path)?.variant&&!index.graph.files.get(def.path)?.variant)continue;
          // A subpack override falls back to its base on removal.
          const override=index.graph.files.get(def.path)?.variant;
          if(override&&index.graph.files.has(override.base))continue;
          if(use.path===manifest){
            if(use.type==='script'&&typeof use.field[1]==='number')modulePaths.set(use.field[1],def.path);
            continue;
          }
          if(sideEffect(use,def.path))continue;
          const source=row(use),target=entryKey(def);
          link(source,target);
          if(mapping(def.type))aliases.set(target,{path:def.path,field:def.field,kind:def.type,key:def.id});
        }
      }
    }
  }
  collect(index.graph);
  for(const folder of index.graph.variants.keys())collect(index.graph.forVariant(folder),true);
  // Neutral Java links (including loader-only assets) are not native JSON fields.
  const snapshot=owner?.store.snapshot,locations=owner?.locations();
  if(snapshot&&locations){
    const paths=new Map([...locations].map(([p,v])=>[v.owner,p]));
    for(const [id,path] of paths){
      const r=snapshot.assets.get(id)??snapshot.content.get(id);
      if(!r)continue;
      if(isOrigin(r.properties.artwork)||r.properties.followItemScope===true)managed.add(path);
      for(const ref of r.references)if(ref.role.startsWith('java/')){
        const target=paths.get(ref.target);
        if(target)link(path,target);
      }
    }
  }
  for(const [id,alias] of aliases){
    if(alias.key.startsWith('ml_art_')&&[...sources.get(id)??[]].some(p=>managed.has(p)))managed.add(id);
  }
  for(const [parent,sides] of deletionCompanions(catalog)){
    for(const side of sides)link(side.path,parent);
  }
  for(const e of files.values()){
    if(e.biomeAsset&&e.biomeAsset.primary!==e.path)link(e.biomeAsset.primary,e.path);
    if(e.generatedFor)managed.add(e.path);
  }

  const removed=new Set<string>(),pending:string[]=[];
  function drop(path:string){
    if(removed.has(path))return;
    if(!aliases.has(path)){
      const entry=files.get(path);
      if(!entry||!libraryEntry(entry)&&entry.kind!=='appearance'||/(^|\/)manifest\.json$/i.test(path))throw conflict();
    }
    removed.add(path);pending.push(path);
  }
  for(const e of initial)drop(e.path);
  // Process each edge once. Counts measure distinct consumers, not occurrences
  // of the same key in a document. Only the affected ownership graph is swept.
  const counts=new Map<string,number>();
  const remaining=(key:string)=>counts.get(key)??users.get(key)?.size??0;
  const shared=new Set<string>();
  const dynamic=[...index.graph.files.values()].filter(f=>f.dynamic.length);
  const uncertain=(p:string)=>dynamic.some(f=>!removed.has(f.path)&&f.dynamic.some(d=>
    !d.types.length||d.types.includes(files.get(p)!.kind)));
  for(let i=0;i<pending.length;i++){
    const path=pending[i];
    for(const dependent of users.get(path)??[])drop(dependent);
    for(const target of sources.get(path)??[]){
      const n=remaining(target)-1;
      counts.set(target,n);
      if(removed.has(target)||!managed.has(target))continue;
      if(n>0){shared.add(target);continue;}
      if(files.has(target)&&uncertain(target))continue;
      drop(target);
    }
  }
  const deleted=[...removed].filter(p=>!aliases.has(p)).sort(byKey);
  const rows=[...removed].flatMap(p=>aliases.has(p)?[aliases.get(p)!]:[]);
  const atlasKeys=new Set(rows.filter(r=>r.kind==='terrain'||r.kind==='icon').map(r=>r.path+'\0'+r.key));
  // Show surviving owners, collapsing aliases and duplicate Java/Bedrock
  // bindings to the same file. A shared alias can keep its image alive.
  for(const k of shared)if(aliases.has(k)&&!removed.has(k)){
    for(const target of sources.get(k)??[])if(managed.has(target))shared.add(target);
  }
  const retained=[...shared].filter(k=>files.has(k)&&!removed.has(k)&&remaining(k)>0).map(path=>{
    const live=new Set<string>();
    for(const source of users.get(path)??[]){
      if(removed.has(source))continue;
      if(aliases.has(source)&&managed.has(source)){
        for(const owner of users.get(source)??[])if(!removed.has(owner))live.add(owner);
      }else live.add(source);
    }
    return {path,count:live.size};
  }).filter(row=>row.count>0);
  const updates:Change[]=[];
  for(const [path,ranges] of detach){
    if(removed.has(path))continue;
    const cuts=[...ranges].filter(([,r])=>removed.has(r.target)).sort(([a],[b])=>b-a);
    if(!cuts.length)continue;
    const disk=index.native(path);
    if(!disk?.text||!disk.hash)throw conflict();
    let text=disk.text;
    for(const [start,{end}] of cuts)text=text.slice(0,start)+text.slice(end);
    updates.push({file:await projectFile(root,path),hash:disk.hash,data:encodeText(path,text)});
  }
  const edits=new Map<string,Field[]>();
  function unset(path:string,field:Field){
    const rows=edits.get(path)??[];
    rows.push(field);edits.set(path,rows);
  }
  for(const row of rows){
    if(removed.has(row.path)||row.kind==='terrain'||row.kind==='icon')continue;
    unset(row.path,row.field);
  }
  if(manifest&&[...modulePaths.values()].some(p=>removed.has(p))){
    const data=strictJson(index.native(manifest)?.text??'');
    const modules=data?.modules;
    if(!Array.isArray(modules))throw conflict();
    for(const [i,path] of modulePaths)if(removed.has(path))unset(manifest,['modules',i]);
    const remainingScript=modules.some((m:{type?:string},i:number)=>m?.type==='script'&&!removed.has(modulePaths.get(i)??''));
    if(!remainingScript&&Array.isArray(data?.dependencies)){
      for(const [i,d] of data.dependencies.entries())if(typeof d?.module_name==='string'&&
        /^@minecraft\//.test(d.module_name))unset(manifest,['dependencies',i]);
    }
  }
  for(const [path,fields] of edits){
    const disk=index.native(path);
    if(!disk?.text||!disk.hash)throw conflict();
    let text=disk.text;
    // Remove array elements in descending order so earlier indices stay valid.
    fields.sort((a,b)=>b.length-a.length||Number(b.at(-1))-Number(a.at(-1)));
    for(const field of fields)text=patch(text,field,undefined,path);
    updates.push({file:await projectFile(root,path),hash:disk.hash,data:encodeText(path,text)});
  }
  return {deleted,removed:new Set(deleted),retained,updates,atlasKeys,entries:deleted.map(p=>files.get(p)!)};
}
