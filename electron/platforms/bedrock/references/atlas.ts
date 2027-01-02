import { read as readField } from '../../../serialization/values';
import path from 'node:path';
import type { ProjectInfo } from '../../../api';
import { documentJson, object, patch, pretty, strictJson, type Catalog, type Roots } from '../bedrock';
import { terrainFile, terrainPath } from '../blocks/materials';
import { atlasPath, texturePath } from '../catalog';
import { checkTexture } from '../attachments';
import { commit, conflict, optional, type Change } from '../../../changes';
import { digest, encodeText, metadataDirectory, metadataFolder, missing, projectFile } from '../../../files';
import { failure } from '../../../i18n';
import { empty } from './scan';
import type { ReferenceIndex } from './index';
import type { Facts, ReferenceReport } from './graph';

import { texturePrefix, type Atlas, type TextureBinding } from './textures';
import { patchRows } from '../sidecars';
import type { ProjectVfs } from '../../../vfs/filesystem';
interface RecordKey { atlas: string; key: string; texture: string; format?:unknown }
const bindingRecord=(v:unknown):v is RecordKey=>object(v)&&[v.atlas,v.key,v.texture].every(s=>typeof s==='string'&&s.length>0);
const storedFile=(rp:string,row:RecordKey)=>rp+row.texture+(row.format==='tga'?'.tga':'.png');
const bindingRow=(atlas:string,key:string,path:string,rp:string):RecordKey=>({
  atlas,key,texture:path.slice(rp.length,-4),...(/\.tga$/i.test(path)?{format:'tga'}:{})
});
const metadata = 'texture-bindings.json';
const identity = (row:RecordKey) => row.atlas + '\0' + row.key;
const customized = (row:RecordKey) => Object.keys(row).some(key => !['key','texture','atlas','format'].includes(key));
const atlasName = (rp:string,type:Atlas) => type === 'icon' ? atlasPath(rp) : terrainPath(rp);
const isAtlas = (type:string):type is Atlas => type==='icon' || type==='terrain';
export function matches(row:RecordKey, record:unknown) {
  return !customized(row) && object(record) && Object.keys(record).length===1 && record.textures===row.texture;
}
// Explicit consent can cover a single-path definition, never variants, a
// customized record, another pack's path or an alias that still has a user.
function simpleTarget(rp:string,entry:unknown,index:ReferenceIndex) {
  if (object(entry) && Object.keys(entry).length===1 && typeof entry.textures==='string') {
    const files=index.graph.files,base=rp+entry.textures;
    if (files.has(base+'.png') && files.has(base+'.tga')) return;
    return texturePath(rp,entry.textures,files);
  }
}

// Only an exact record created by this editor can be reclaimed. A familiar
// prefix or an equivalent hand-authored atlas entry confers no ownership.
export async function readOwnership(root:string) {
  const records = new Map<string,RecordKey>();
  const folder = await metadataFolder(root).catch(error=>{ if (!missing(error)) throw error; });
  const before = folder && await optional(path.join(folder,metadata));
  if (before) {
    const doc = strictJson(before.toString('utf8'));
    if (doc?.version!==1 || !Array.isArray(doc.bindings)) throw failure('errors.metadata');
    for (const row of doc.bindings) {
      if (!bindingRecord(row) ||
          records.has(identity(row))) throw failure('errors.metadata');
      records.set(identity(row),row);
    }
  }
  const initial = JSON.stringify([...records.values()]);
  const original = new Map(records);
  async function changes(preview = false):Promise<Change[]> {
    // Custom rows never authorize automatic cleanup or release. Even when
    // their alias no longer resolves, preserve their opaque fields in place.
    const bindings: RecordKey[] = [];
    for (const [id,row] of original) {
      const replacement = records.get(id);
      if (customized(row) && replacement && replacement !== row) throw conflict();
      if (replacement || customized(row)) bindings.push(replacement ?? row);
    }
    for (const [id,row] of records) if (!original.has(id)) bindings.push(row);
    if (initial===JSON.stringify(bindings)) return [];
    const file = path.join(preview ? path.join(root,metadataDirectory) : await metadataFolder(root,true),metadata);
    const source = before?.toString('utf8');
    const extended = source && Object.keys(strictJson(source)).some(key => key!=='version' && key!=='bindings');
    const next = source ? patchRows(source,{},'bindings',bindings) : pretty({version:1,bindings});
    return [{ file, hash:before ? digest(before) : null,
      data: bindings.length || extended ? encodeText(file,next) : null }];
  }
  return {records,changes};
}
function template(name:string, type:Atlas) {
  return pretty({ resource_pack_name:name, texture_name:type==='terrain' ? 'atlas.terrain' : 'atlas.items',
    ...(type==='terrain' ? {padding:8,num_mip_levels:4} : {}),texture_data:{} });
}
function entries(text:string,type:Atlas) {
  const value = documentJson(atlasName('',type),text);
  if (!object(value?.texture_data) || type==='terrain' && value.texture_name && value.texture_name!=='atlas.terrain')
    throw failure('errors.noAtlasData');
  return value.texture_data;
}
// Creation owns both the new PNG and its native entry. Stage the atlas and
// the same ownership ledger as ordinary bindings in the creation transaction.
export async function newItemIcon(root:string,catalog:Catalog,texture:string,pixels:Buffer,preview:boolean) {
  const rp=catalog.roots.rp!;
  const atlas=atlasPath(rp),path=rp+texture+'.png';
  const file=await projectFile(root,atlas,preview?'plan':true);
  const old=await optional(file);
  if((old?digest(old):null)!==catalog.atlasHash)throw conflict();
  const text=old?new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(old):template('ModLattice','icon');
  const owner=await readOwnership(root);
  const key=texturePrefix('icon',texture),row=bindingRow(atlas,key,path,rp);
  if(Object.hasOwn(entries(text,'icon'),key)||owner.records.has(identity(row))||
      catalog.objects.some(o=>o.path===rp+texture+'.tga'))throw failure('errors.nameTaken');
  owner.records.set(identity(row),row);
  const updated=patch(text,['texture_data',key],{textures:texture},atlas);
  return {key,changes:[
    {file:await projectFile(root,path,preview?'plan':true),hash:null,data:pixels},
    {file,hash:catalog.atlasHash,data:encodeText(file,updated)},...await owner.changes(preview)
  ]};
}
export class TextureBindings {
  // Work on a private set of reservations. A failed save must not register
  // a texture or affect the next inspector's key allocation.
  async resolvePaths(fs:ProjectVfs,project:ProjectInfo,index:ReferenceIndex,path:string,source:string){
    const facts=index.parse(path,source);
    const rp=index.roots.rp;
    let text=source;
    const local=new TextureBindings();
    local.reserved=new Map(this.reserved);
    const pending=new Map<string,RecordKey>();
    for(const use of facts.uses){
      if(!isAtlas(use.type)||!use.value.startsWith('/textures/'))continue;
      const relative=fs.resolve(use.value);
      if(rp===undefined||index.graph.files.get(relative)?.kind!=='texture')throw failure('errors.locateTexture');
      const atlas=atlasName(rp,use.type);
      const {binding}=await local.inspect(project,index.roots,relative,index.hash(atlas)??null,use.type);
      if(binding.pending){
        const row=bindingRow(atlas,binding.key,relative,rp);
        local.reserved.set(identity(row),row);
        pending.set(identity(row),row);
      }
      text=patch(text,use.field,binding.key,path);
    }
    return {text,pending};
  }
  // Also retain retired definitions in this session so Undo after Save can
  // restore the exact same key, without leaving a dangling mapping on disk.
  private reserved = new Map<string,RecordKey>();
  private deletedKeys = new Set<string>();
  // The inspector, previews and reviewed saves all use the same key allocator.
  // Looking up a binding never reserves a name or writes an atlas.
  async inspect(project:ProjectInfo, roots:Roots, relative:string, expected:string|null, type:Atlas, preferred?:string) {
    const rp = roots.rp;
    if (rp===undefined || !relative.startsWith(rp) || !/^textures\/.*\.(png|tga)$/i.test(relative.slice(rp.length))) throw failure('errors.locateTexture');
    const textureHash = await checkTexture(project.path,relative);
    const selected=(p:string)=>rp+p===relative;
    const atlas = atlasName(rp,type);
    const file = await projectFile(project.path,atlas);
    const before = await optional(file);
    if ((before ? digest(before) : null)!==expected) throw conflict();
    const text = before ? new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(before) : template(project.name,type);
    const data = entries(text,type);
    const result = (key:string,pending:boolean) => ({
      binding:{key,path:relative,textureHash,atlas,atlasHash:expected,pending},file,text
    });
    if (preferred && Object.hasOwn(data,preferred)) {
      if (terrainFile(data[preferred],selected) !== relative.slice(rp.length)) throw conflict();
      return result(preferred,false);
    }
    const texture = relative.slice(rp.length,-4);
    if (!preferred) for (const [key,v] of Object.entries(data))
      if (object(v) && !Array.isArray(v.textures) && terrainFile(v,selected)===relative.slice(rp.length)) return result(key,false);
    for (const row of this.reserved.values())
      if (row.atlas===atlas && storedFile(rp,row)===relative && !Object.hasOwn(data,row.key) &&
          (!preferred || preferred===row.key)) return result(row.key,true);
    const prefix = texturePrefix(type,texture);
    let key = prefix;
    for (let i=2; Object.hasOwn(data,key) || (this.reserved.has(atlas+'\0'+key) &&
        this.reserved.get(atlas+'\0'+key)?.texture!==texture); i++) key=prefix+'_'+i;
    if (preferred && preferred!==key) throw conflict();
    return result(key,true);
  }
  async register(project:ProjectInfo, roots:Roots, relative:string, expected:string|null, type:Atlas, stage:boolean,
      reviewed?:TextureBinding, review?:{preview:boolean; inspect:(changes:Change[])=>void; guard:()=>Promise<void>}) {
    const {binding,file,text}=await this.inspect(project,roots,relative,expected,type,reviewed?.key);
    const {key,atlas} = binding;
    if (reviewed && (reviewed.textureHash!==binding.textureHash || reviewed.pending!==binding.pending)) throw conflict();
    if (!binding.pending) return key;
    const row=bindingRow(atlas,key,relative,roots.rp!);
    const {texture}=row;
    if (stage) {
      this.reserved.set(identity(row),row);
      this.deletedKeys.delete(identity(row));
    }
    else {
      const owner = await readOwnership(project.path);
      owner.records.set(identity(row),row);
      const next = patch(text,['texture_data',key],{textures:texture},atlas);
      const changes=[{file,hash:expected,data:encodeText(file,next)},...await owner.changes(review?.preview)];
      review?.inspect(changes);
      if (review?.preview) return key;
      await commit(changes,review?.guard);
      this.deletedKeys.delete(identity(row));
    }
    return key;
  }
  pending(catalog: Catalog) {
    const rp = catalog.roots.rp;
    if (rp===undefined || !this.reserved.size) return;
    const out: NonNullable<Catalog['pendingTextures']> = [];
    for (const row of this.reserved.values()) {
      const type = row.atlas === atlasPath(rp) ? 'icon' : 'terrain';
      const file = storedFile(rp,row);
      if (row.atlas===atlasName(rp,type) && !Object.hasOwn(type==='icon'?catalog.icons:catalog.terrain ?? {},row.key)
          && catalog.objects.some(o=>o.path===file)) out.push({type,key:row.key,path:file});
    }
    if (out.length) catalog.pendingTextures = out;
  }
  overlay(index:ReferenceIndex, drafts:Facts[]) {
    const rp = index.roots.rp;
    const result = new Map<string,Facts>();
    if (rp===undefined) return [];
    const keys = new Set(drafts.flatMap(d=>d.uses.filter(u=>isAtlas(u.type) && !u.inactive).map(u=>u.type+'\0'+u.id)));
    for (const row of this.reserved.values()) {
      const {atlas,key,texture} = row;
      const type = atlas === atlasPath(rp) ? 'icon' : 'terrain';
      if (!keys.has(type+'\0'+key) || atlas!==atlasName(rp,type) ||
          index.graph.resolve(type,key).length || !index.graph.files.has(storedFile(rp,row))) continue;
      let file = result.get(atlas);
      if (!file) {
        const base = index.graph.files.get(atlas) ?? empty(atlas,'appearance');
        file = {...base,definitions:[...base.definitions],uses:[...base.uses]};
        result.set(atlas,file);
      }
      const from = {path:atlas,type:type as Atlas,id:key,field:['texture_data',key],key:true};
      file.definitions.push(from);
      file.uses.push({from,path:atlas,field:[...from.field,'textures'],type:'texture',id:texture+'.png',value:texture});
    }
    return [...result.values()];
  }
  async classify(root:string, index:ReferenceIndex, report:ReferenceReport) {
    if (!report.mappings.length) return;
    const {records} = await readOwnership(root);
    for (const row of report.mappings) {
      if (!isAtlas(row.type)) continue;
      const id = row.path+'\0'+row.id;
      const record = records.get(id);
      const entry = index.graph.files.get(row.path)?.issue ? undefined : readField(index.native(row.path)?.value,'texture_data',row.id);
      row.managed = !entry ? this.reserved.has(id) : !!record && matches(record,entry);
      const rp = index.roots.rp;
      row.releasable = !row.managed && !row.used && rp!==undefined && row.path===atlasName(rp,row.type)
        && simpleTarget(rp,entry,index)===row.target.path;
    }
  }
  // Plan native and metadata changes together. No write occurs while inspecting
  // a draft or an external edit. Other dirty documents never replace disk edges.
  async plan(project:ProjectInfo,index:ReferenceIndex,removed:Set<string>,next?:Facts,release=false,
      options:{preview?:boolean; icon?:TextureBinding|null;retire?:ReadonlySet<string>;pending?:ReadonlyMap<string,RecordKey>}={}) {
    const rp = index.roots.rp;
    const retired: RecordKey[] = [];
    const applied = new Set<string>();
    const changes: Change[] = [];
    const done = () => {
      for (const id of applied) this.reserved.delete(id);
      for (const row of retired) this.reserved.set(identity(row),row);
    };
    const icon=options.icon;
    if (icon) {
      if (next?.kind!=='item' || !next.uses.some(u=>u.type==='icon' && u.id===icon.key) ||
          !index.graph.files.has(icon.path)) throw conflict();
      const {binding}=await this.inspect(project,index.roots,icon.path,icon.atlasHash,'icon',icon.key);
      if (binding.atlas!==icon.atlas || binding.textureHash!==icon.textureHash || binding.pending!==icon.pending)
        throw conflict();
    }
    if (rp===undefined) return {changes,done};
    if (next && (next.path===atlasPath(rp) || next.path===terrainPath(rp))) {
      // A direct source edit is authoritative. Do not inherit ownership
      // across deletion and later recreation of a formerly managed key.
      const owner = await readOwnership(project.path);
      for (const [id,row] of owner.records) if (row.atlas===next.path &&
          !matches(row,next.atlasEntries?.[row.key])) owner.records.delete(id);
      changes.push(...await owner.changes(options.preview));
      return {changes,done};
    }
    const keys = new Map<Atlas,Set<string>>();
    const include = (type:Atlas,id:string) => {
      let set = keys.get(type);
      if (!set) keys.set(type,set=new Set());
      set.add(id);
    };
    for (const p of removed) {
      const old = index.graph.files.get(p);
      for (const u of old?.uses ?? []) if (isAtlas(u.type)) include(u.type,u.id);
      if (old?.kind==='texture') for (const d of old.definitions) for (const u of index.graph.uses('texture',d.id))
        if (u.from && isAtlas(u.from.type)) include(u.from.type,u.from.id);
    }
    for (const u of next?.uses ?? []) if (isAtlas(u.type)) include(u.type,u.id);
    for(const id of options.retire??[]){
      const [path,key]=id.split('\0');
      if(path===atlasName(rp,'icon'))include('icon',key);
      else if(path===atlasName(rp,'terrain'))include('terrain',key);
    }
    if (!keys.size) return {changes,done};
    const owner = await readOwnership(project.path);
    for (const [type,ids] of keys) {
      const atlas = atlasName(rp,type);
      const disk = index.native(atlas);
      const original = disk?.text ?? template(project.name,type);
      let text = original;
      const data = entries(text,type);
      for (const key of ids) {
        const id = atlas+'\0'+key;
        const registered = owner.records.get(id);
        const record = data[key];
        if (registered && !matches(registered,record)) owner.records.delete(id);
        const incoming = next?.uses.some(u=>u.type===type && u.id===key && !u.inactive);
        // A newly created document can consume its reviewed binding directly.
        // A failed creation must not leave a phantom reservation in the workspace.
        const pending = icon?.pending && icon.key===key && icon.atlas===atlas
          ? bindingRow(atlas,key,icon.path,rp) : options.pending?.get(id)??this.reserved.get(id);
        if (incoming && !record && !pending && (registered || this.deletedKeys.has(id))) throw failure('errors.noPng',{key});
        if (incoming && pending) {
          if (record && !matches(pending,record)) throw conflict();
          applied.add(id);
          if (!record) {
            await checkTexture(project.path,storedFile(rp,pending));
            text = patch(text,['texture_data',key],{textures:pending.texture},atlas);
            owner.records.set(id,pending);
          }
        }
        const retiring=options.retire?.has(id);
        if (incoming || !retiring && index.graph.used(type,key,removed)) continue;
        const managed = registered && matches(registered,record);
        const target = release && simpleTarget(rp,record,index);
        if (!managed && !retiring && !(target && removed.has(target))) continue;
        // A malformed native document may still contain a user of this key.
        if (index.graph.issues(removed).length) continue;
        text = patch(text,['texture_data',key],undefined,atlas);
        owner.records.delete(id);
        if (managed) retired.push(registered);
      }
      if (text!==original) changes.push({file:await projectFile(project.path,atlas,!options.preview),hash:disk?.hash ?? null,data:encodeText(atlas,text)});
    }
    changes.push(...await owner.changes(options.preview));
    return {changes,done};
  }
  moved(roots:Roots,renames:Map<string,string>) {
    if (roots.rp===undefined) return;
    for (const row of this.reserved.values()) {
      const to = renames.get(storedFile(roots.rp,row));
      if (to) row.texture = to.slice(roots.rp.length,-4);
    }
  }
  deleted(roots:Roots,removed:Set<string>) {
    if (roots.rp===undefined) return;
    for (const [id,row] of this.reserved) if (removed.has(storedFile(roots.rp,row))) {
      this.deletedKeys.add(id);
      this.reserved.delete(id);
    }
  }
}
