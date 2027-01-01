import path from 'node:path';
import {readdir} from 'node:fs/promises';
import type {ProjectInfo,DiskFile} from '../../api';
import {documentJson,strictJson,createContent,validId,type Catalog,type Entry,type CreateInput} from './bedrock';
import {patchRecord} from '../../kernel/json';
import {findNodeAtLocation,parseTree} from 'jsonc-parser';
import {failure,msg} from '../../i18n';
import {commit,conflict,optional,type Change} from '../../changes';
import {digest,encodeText,missing,projectFile,readDisk,sourceDirectory,sourceFolder} from '../../files';
import {checkApprovedChildren} from '../../hosts/node/guard';
import {validateDocument} from './compatibility/write';
import {biomeSource,mergeBiome,splitBiome,sides,type BiomeAsset,type BiomeFiles,type Side} from './native/biomeDocument';
import {resourceDecision,type Roots} from './compatibility/resources';
import {sourceKind} from './references/scan';
import type {ReferenceIndex} from './references';
import type {Use} from './references/graph';
import {rewrite} from './references/move';

const filename=(primary:string)=>'Sources/'+path.posix.basename(primary,'.json').replace(/[^a-z0-9_.-]/gi,'_').slice(0,60)+'-'+digest(Buffer.from(primary)).slice(0,16)+'.mlbiome.json';
const asset=(outputs:BiomeFiles)=>{
  const primary=(outputs.biome??outputs.clientBiome)!;
  return {...outputs,primary,source:filename(primary)};
};
const sourceFile=async(root:string,file:string,create=false)=>{
  if(!biomeSource(file))throw conflict();
  return path.join(await sourceFolder(root,create),path.posix.basename(file));
};
function match(a:BiomeAsset,b:BiomeFiles){
  return sides.every(side=>a[side]===b[side]);
}
async function loadSource(root:string,source:string){
  try{return await readDisk(await sourceFile(root,source));}
  catch(err){if(!missing(err))throw err;}
}

async function biomeSources(root:string){
  const names=await sourceFolder(root).then(p=>readdir(p)).catch(err=>{if(!missing(err))throw err;return [];});
  return checkApprovedChildren(path.join(root,sourceDirectory),names)
    .map(name=>'Sources/'+name).filter(biomeSource);
}

// Bind generated files by ownership before looking at IDs. An external edit
// to one identifier must not turn that output into a new editable document.
export async function linkBiomes(project:ProjectInfo,catalog:Catalog){
  if(!project.metadataHash||catalog.roots.world)return;
  const entries=new Map(catalog.objects.map(e=>[e.path,e]));
  const warn=(file:string)=>catalog.warnings.push(msg('errors.file',{path:file,reason:msg('errors.conflict')}));
  const reserved=new Map<string,string>();
  for(const source of await biomeSources(project.path)){
    const disk=await loadSource(project.path,source);
    if(!disk)continue;
    let data:ReturnType<typeof splitBiome>;
    try{
      data=splitBiome(disk.content);
      if(filename(data.outputs.biome??data.outputs.clientBiome!)!==source||
        sides.some(s=>data.outputs[s]&&sourceKind(data.outputs[s]!,catalog.roots)!==s))throw conflict();
    }catch{
      reserved.set(source,disk.hash);
      warn(source);
      continue;
    }
    const link:BiomeAsset={...asset(data.outputs),hash:disk.hash};
    for(const side of sides){
      const output=link[side];
      if(!output)continue;
      const row=entries.get(output);
      if(!row||row.kind!==side||row.hash!==digest(Buffer.from(data.texts[side]!)))link.conflicting=true;
      if(!row)continue;
      if(row.biomeAsset){
        row.biomeAsset.conflicting=link.conflicting=true;
        continue;
      }
      row.biomeAsset=link;
    }
    if(link.conflicting){
      if(!entries.has(link.primary)&&link.clientBiome)link.primary=link.clientBiome;
      warn(source);
    }
  }
  const groups=new Map<string,Entry[]>();
  for(const e of catalog.objects){
    if(!e.id||e.subpack||e.kind!=='biome'&&e.kind!=='clientBiome')continue;
    if(!groups.has(e.id))groups.set(e.id,[]);
    groups.get(e.id)!.push(e);
  }
  for(const rows of groups.values()){
    if(rows.some(e=>e.biomeAsset||e.issue||!e.hash)||new Set(rows.map(e=>e.kind)).size!==rows.length)continue;
    const link:BiomeAsset=asset(Object.fromEntries(rows.map(e=>[e.kind,e.path])));
    // A malformed source still reserves its primary output.
    if(reserved.has(link.source)){
      link.hash=reserved.get(link.source);
      link.conflicting=true;
    }
    for(const row of rows)row.biomeAsset=link;
  }
}
function biomePeers(cat:Catalog,kind:Side,id:string){
  const other:Side=kind==='biome'?'clientBiome':'biome';
  const matching=cat.objects.filter(o=>o.kind===other&&o.id===id&&!o.subpack);
  return {other,matching,previous:matching[0]?.biomeAsset};
}
// Use the same owner as linkBiomes when a newly named side completes a pair.
export function pairedBiome(cat:Catalog,{kind,id}:CreateInput,relative:string){
  if(kind!=='biome'&&kind!=='clientBiome')return;
  const {other,matching,previous}=biomePeers(cat,kind,id);
  if(matching.length===1&&previous&&!previous.conflicting&&!previous[kind])
    return asset({[kind]:relative,[other]:matching[0].path});
}

// Only the generated sides and output paths belong to the compositor. Preserve
// the surrounding author document and splice newly imported halves verbatim.
function updateBiomeSource(before:string|undefined,outputs:BiomeFiles,texts:BiomeFiles) {
  const generated=mergeBiome(outputs,texts);
  if(!before)return generated;
  const previous=strictJson(before),next=strictJson(generated);
  const added=sides.filter(side=>!previous[side]&&next[side]);
  const values={...previous,...next};
  for(const side of added)values[side]={};
  let content=patchRecord(before,values);
  for(const side of added){
    const bom=content.startsWith('\uFEFF')?1:0;
    const tree=parseTree(content.slice(bom)),source=parseTree(generated);
    const target=tree&&findNodeAtLocation(tree,[side]),raw=source&&findNodeAtLocation(source,[side]);
    if(!target||!raw)throw conflict();
    const start=target.offset+bom;
    content=content.slice(0,start)+generated.slice(raw.offset,raw.offset+raw.length)+content.slice(start+target.length);
  }
  return content;
}
export async function createBiomeSource(project:ProjectInfo,cat:Catalog,input:CreateInput,relative:string,changes:Change[],index?:ReferenceIndex){
  const {kind,id}=input,root=project.path;
  if(!project.metadataHash||cat.roots.world||kind!=='biome'&&kind!=='clientBiome')return;
  const {other,matching,previous}=biomePeers(cat,kind,id);
  if(!input.biomeProject&&!previous?.hash)return;
  if(matching.length&&(!previous||matching.length!==1))throw conflict();
  const current=changes.find(c=>c.file===path.join(root,relative))?.data;
  if(!current)throw conflict();
  const outputs:BiomeFiles={[kind]:relative},texts:BiomeFiles={[kind]:current.toString('utf8')};
  let original:string|undefined;
  if(previous){
    // An explicitly imported missing half upgrades an existing single-side
    // source. Do not leave the old client-only source in the build.
    const before=await readBiomeAsset(project,cat,previous.source);
    original=before.file.content;
    const file=previous[other]!;
    outputs[other]=file;
    texts[other]=splitBiome(before.file.content).texts[other];
    changes.push({file:await projectFile(root,file),hash:before.hashes[other]!,data:Buffer.from(texts[other]!)});
  }else if(kind==='biome'&&cat.roots.rp!==undefined&&!input.source&&!id.startsWith('minecraft:')&&resourceDecision(project,'clientBiome').allowed){
    const client=createContent({kind:'clientBiome',id,name:'',language:'js'},project);
    const dest=cat.roots.rp+client.path;
    validateDocument('clientBiome',documentJson(dest,client.text),project,undefined,cat.behaviorEngine,client.path);
    if(index)index.guard(index.parse(dest,client.text));
    outputs.clientBiome=dest;texts.clientBiome=client.text;
    changes.push({file:await projectFile(root,dest,true),hash:null,data:encodeText(dest,client.text)});
  }
  const link=asset(outputs),content=updateBiomeSource(original,outputs,texts),result=splitBiome(content);
  for(const side of sides)if(outputs[side]){
    const file=path.join(root,outputs[side]!);
    const change=changes.find(c=>c.file===file);
    if(!change?.data)throw conflict();
    change.data=encodeText(outputs[side]!,result.texts[side]!);
  }
  const same=previous?.source===link.source;
  changes.push({file:await sourceFile(root,link.source,true),hash:same?previous?.hash??null:null,data:encodeText(link.source,content)});
  if(previous?.hash&&!same)changes.push({file:await sourceFile(root,previous.source),hash:previous.hash,data:null});
}
function find(cat:Catalog,source:string){
  const link=cat.objects.find(r=>r.biomeAsset?.source===source)?.biomeAsset;
  if(!link||link.conflicting)throw conflict();
  return link;
}
function hashOf(text:string,hashes:(string|undefined)[]){
  return digest(Buffer.from(JSON.stringify([text,...hashes])));
}
export async function readBiomeAsset(project:ProjectInfo,cat:Catalog,source:string){
  const link=find(cat,source),disk=await loadSource(project.path,source);
  const outputs:BiomeFiles={},texts:BiomeFiles={},hashes:BiomeFiles={};
  for(const side of sides){
    const file=link[side];if(!file)continue;
    const row=await readDisk(await projectFile(project.path,file));
    outputs[side]=file;texts[side]=row.content;hashes[side]=row.hash;
  }
  const content=disk?.content??mergeBiome(outputs,texts);
  if(disk){
    const generated=splitBiome(content);
    if(!match(link,generated.outputs)||sides.some(s=>generated.texts[s]!==texts[s]))throw conflict();
  }
  const file:DiskFile={kind:'text',content,bytes:Buffer.byteLength(content),hash:hashOf(content,sides.map(s=>hashes[s]))};
  return {file,link,hashes,previous:disk?.hash??null};
}
export async function saveBiomeAsset(project:ProjectInfo,cat:Catalog,index:ReferenceIndex,source:string,text:string,hash:string|null){
  const {file,link,hashes,previous}=await readBiomeAsset(project,cat,source);
  if(file.hash!==hash)return {status:'changed' as const};
  const data=encodeText(source,text),next=splitBiome(text),before=splitBiome(file.content);
  if(!match(link,next.outputs))throw conflict();
  const changes:Change[]=[{file:await sourceFile(project.path,source,true),hash:previous,data}];
  const edits=new Map<string,Map<string,{use:Use;value:string}>>();
  if(before.id!==next.id){
    if(!validId(next.id)||before.id.startsWith('minecraft:')||next.id.startsWith('minecraft:')||!link.biome)throw failure('errors.identifier');
    index.assertComplete();
    for(const side of sides){
      if(index.graph.resolve(side,next.id).length||index.graph.used(side,next.id))throw failure('errors.idTaken');
      for(const use of index.graph.uses(side,before.id)){
        if(use.companion&&use.path===link.clientBiome)continue;
        if(use.key||use.implicit||sides.some(s=>link[s]===use.path))throw conflict();
        if(!edits.has(use.path))edits.set(use.path,new Map());
        edits.get(use.path)!.set(JSON.stringify([use.field,use.span]),{use,value:next.id});
      }
    }
  }
  for(const [p,group] of edits){
    const native=index.native(p);
    if(!native)throw conflict();
    const raw=rewrite(native.text,group);
    documentJson(p,raw);
    changes.push({file:await projectFile(project.path,p),hash:native.hash,data:encodeText(p,raw)});
  }
  await syncBiomeChanges(project.path,cat,changes,new Map());
  for(const side of sides){
    const p=link[side];if(!p)continue;
    const raw=next.texts[side]!,bytes=encodeText(p,raw);
    validateDocument(side,documentJson(p,raw),project,undefined,cat.behaviorEngine,p,index.graph);
    if(next.id===before.id)index.guard(index.parse(p,raw));
    if(index.hash(p)!==hashes[side])throw conflict();
    changes.push({file:await projectFile(project.path,p),data:bytes,hash:hashes[side]!});
    hashes[side]=digest(bytes);
  }
  await commit(changes,()=>index.verify(project));
  return {status:'saved' as const,bytes:data.length,hash:hashOf(text,sides.map(s=>hashes[s]))};
}

// Renames of typed dependencies (for example a fog) and physical file
// moves are part of the same rollback set as their generated biome outputs.
export async function syncBiomeChanges(root:string,cat:Catalog,changes:Change[],moves:Map<string,string>){
  for(const row of cat.objects){
    const link=row.biomeAsset;
    if(!link?.hash||row.path!==link.primary)continue;
    const outputs:BiomeFiles={},texts:BiomeFiles={};
    let changed=false;
    for(const side of sides){
      const p=link[side];if(!p)continue;
      const dest=moves.get(p)??p;
      outputs[side]=dest;
      const part=changes.find(c=>c.file===path.join(root,dest));
      if(part?.data){texts[side]=part.data.toString('utf8');changed=true;}
    }
    if(!changed)continue;
    if(link.conflicting)throw conflict();
    const file=await sourceFile(root,link.source),disk=await readDisk(file);
    if(disk.hash!==link.hash)throw conflict();
    const original=splitBiome(disk.content);
    if(!match(link,original.outputs))throw conflict();
    const dest=asset(outputs).source;
    const content=updateBiomeSource(disk.content,outputs,{...original.texts,...texts});
    const result=splitBiome(content);
    for(const side of sides){
      const p=outputs[side];if(!p)continue;
      const change=changes.find(c=>c.file===path.join(root,p));
      if(change?.data)change.data=encodeText(p,result.texts[side]!);
      else if(result.texts[side]!==original.texts[side])throw conflict();
    }
    if(dest!==link.source)changes.push({file,hash:link.hash,data:null});
    changes.push({file:await sourceFile(root,dest),hash:dest===link.source?link.hash:null,data:encodeText(dest,content)});
  }
}
export async function removeBiomeSource(root:string,entry:Entry,changes:Change[]){
  const link=entry.biomeAsset;
  if(link?.conflicting)throw conflict();
  if(link?.hash&&link.primary===entry.path)changes.push({file:await sourceFile(root,link.source),hash:link.hash,data:null});
}

// Build from the authoring document, including when an output was removed.
// Never trust caller-supplied output paths or silently consume diverged files.
export async function generatedBiomes(project:ProjectInfo,roots:Roots){
  const outputs=new Map<string,Buffer>();
  if(!project.metadataHash||roots.world)return outputs;
  for(const source of await biomeSources(project.path)){
    const {texts,outputs:files}=splitBiome((await readDisk(await sourceFile(project.path,source))).content);
    if(asset(files).source!==source)throw conflict();
    for(const side of sides){
      const p=files[side];if(!p)continue;
      if(sourceKind(p,roots)!==side||outputs.has(p))throw conflict();
      const bytes=encodeText(p,texts[side]!);
      const prev=await optional(await projectFile(project.path,p,'plan'));
      if(prev&&!prev.equals(bytes))throw failure('errors.file',{path:p,reason:msg('errors.conflict')});
      validateDocument(side,documentJson(p,texts[side]!),project,undefined,undefined,p);
      outputs.set(p,bytes);
    }
  }
  return outputs;
}
