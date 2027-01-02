import { isObject, read as readField } from '../../../serialization/values';
import path from 'node:path';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { patch, plugin, strictJson, validStem, type Catalog } from '../bedrock';
import { folderBytes, moveImport } from '../sidecars';
import type { ProjectInfo } from '../../../api';
import { classify, readImports, texturePath } from '../catalog';
import { libraryEntry, resourceId } from '../folders';
import { commit, conflict, type Change } from '../../../changes';
import { digest, encodeText, metadataFolder, projectFile, readBytes } from '../../../files';
import { structureChange } from '../editor/disk';
import { maxAssetBytes } from '../../../texture';
import { failure } from '../../../i18n';
import { readOwnership, type TextureBindings } from './atlas';
import { describe, type ReferenceIndex } from './index';
import { identity, type Use } from './graph';
import { canonical } from './scan';
import { documentJson } from '../bedrock';
import { fileIdentity, isNative, profile } from '../native/registry';
import { validateDocument } from '../compatibility/write';
import { targetContext } from '../compatibility/target';
import { structureBlock } from '../native/structureView';
import { validateFunction } from '../native/commands';
import { stringSpan } from '../native/dialogue';

export interface Move { path:string; hash:string; destination:string }
export interface MoveBaseline { imports:string|null; atlas:string|null; terrain:string|null; tree:string|null; review?:string }
export interface IdentifierChange { path:string; from:string; to:string; kind:'feature'|'featureRule'; references:number }
export interface MoveReview {
  identifiers:IdentifierChange[]; dynamicCount:number;
  files:{path:string;hash:string|null;nextHash:string|null}[];
  stamp:string;
}
function replacement(use:Use,destination:string) {
  const name = use.value;
  switch (use.type) {
    case 'texture': return /\.(?:png|tga)$/i.test(name) ? destination : destination.slice(0,-4);
    case 'audio': return /\.(ogg|wav)$/i.test(name) ? destination : destination.slice(0,-4);
    case 'function': return fileIdentity('function',destination)!;
    case 'structure': {
      const id=fileIdentity('structure',destination)!;
      if (!name.includes(':') && id.startsWith('mystructure:') && !name.includes('/')) return id.slice(12);
      return use.field.at(-1)==='location' && !name.includes(':') ? id.replace(':','/') : id;
    }
    case 'trade': case 'loot': {
      const relative = use.type==='loot' && !/^loot_tables\//i.test(name) ? destination.slice('loot_tables/'.length) : destination;
      return /\.json$/i.test(name) ? relative : relative.slice(0,-5);
    }
    default: return destination;
  }
}

import {syncBiomeChanges} from '../biomeAssets';
export function rewrite(text:string, edits:Map<string,{use:Use;value:string}>) {
  const tree = parseTree(text.replace(/^\uFEFF/,''));
  const bom = Number(text.startsWith('\uFEFF'));

  const tokens: {start:number;end:number;value:string}[] = [];
  // Project argument boundaries back onto the original JSON to preserve escape spelling.
  const sorted = [...edits.values()].sort((a,b)=>(b.use.span?.[0] ?? 0)-(a.use.span?.[0] ?? 0));
  for (const {use,value} of sorted) {
    if (use.span && !use.field.length) {
      const [start,end] = use.span;
      if (text.slice(start+bom,end+bom)===use.value && /^[\w.:/-]+$/.test(value)) {
        tokens.push({start:start+bom,end:end+bom,value});
        continue;
      }
    } else {
      const node = tree && findNodeAtLocation(tree,use.field);
      if (node?.type==='string' && !use.key) {
        const range = {start:node.offset+bom,end:node.offset+node.length+bom};
        if (use.span) {
          const [start,end] = use.span;
          tokens.push({...stringSpan(text,range.start,node.value,start,end,use.value),value:JSON.stringify(value).slice(1,-1)});
          continue;
        }
        if (node.value===use.value) {
          tokens.push({...range,value:JSON.stringify(value)});
          continue;
        }
      }
    }
    throw failure('errors.reference',{path:describe(use.path,use.field,use.id)});
  }

  tokens.sort((a,b)=>b.start-a.start);
  let last = text.length;
  for (const {start,end,value} of tokens) {
    if (end>last) throw conflict();
    text = text.slice(0,start)+value+text.slice(end);
    last = start;
  }
  return text;
}

// One plan for every selected resource, including cross-references between
// moved files. Never patch an arbitrary token or serialize an entire native file.
export async function planMove(project:ProjectInfo,moves:Move[],baseline:MoveBaseline,
    index:ReferenceIndex,bindings:TextureBindings,loaded?:Catalog,preview=false) {
  const root = project.path;
  const catalog = loaded ?? await index.catalog(project);
  const {rp} = catalog.roots;
  if (!Array.isArray(moves) || !moves.length || project.metadataError || catalog.treeError ||
    catalog.treeHash!==baseline.tree || catalog.importsHash!==baseline.imports || catalog.atlasHash!==baseline.atlas) throw conflict();
  index.assertComplete();
  const byPath = new Map(catalog.objects.map(e=>[e.path,e]));
  const destinations = new Set(index.entries.map(e=>e.path.toLowerCase()));
  const renames = new Map<string,string>();
  const final=new Map(moves.map(m=>[m.path,m.destination]));
  if (index.graph.variants.size) for (const move of moves) {
    const file=index.graph.affectedOverride(move.path);
    if (file) throw failure('native.subpackClash',{file});
    for (const rows of index.graph.variants.values()) {
      const variant=rows.get(move.destination);
      if (variant) throw failure('native.subpackClash',{file:variant.path});
    }
  }
  const dest=(p:string)=>final.get(p)??p;
  const paired=(source:string,destination:string)=>{
    if (byPath.has(source) && dest(source)!==destination) throw failure('native.movePair',{path:source});
  };
  const edits = new Map<string,Map<string,{use:Use;value:string}>>();
  const changes: Change[] = [], unlinks: Change[] = [];
  const identifiers:IdentifierChange[]=[];
  const planned=new Set<string>();
  const rules = await readImports(root);
  if (rules.hash!==baseline.imports) throw conflict();
  const owner = await readOwnership(root);
  let imports = rules.text;
  const tree = structuredClone(catalog.tree);
  let layout = false;
  function edit(u:Use, value:string) {
    if (u.value===value) return;
    let group = edits.get(u.path);
    if (!group) edits.set(u.path,group=new Map());
    const key = JSON.stringify([u.field,u.span]);
    if (group.has(key) && group.get(key)?.value!==value) throw conflict();
    group.set(key,{use:u,value});
  }
  for (const {path:source,destination} of moves) {
    const entry = byPath.get(source);
    if (!entry || !libraryEntry(entry) || typeof destination!=='string')
      throw failure('errors.selectAsset');
    const kind = entry.kind;
    const prefix = catalog.roots[plugin(kind).pack!];
    if (prefix===undefined || !destination.startsWith(prefix) || classify(destination,catalog.roots)!==kind ||
        path.extname(destination)!==path.extname(source) || renames.has(source) ||
        !destination.slice(prefix.length).split('/').every(part=>/^[a-z0-9_][a-z0-9_.-]*$/i.test(part))) throw failure('errors.assetType');
    if (kind==='script' && (![source,destination].every(p=>/^scripts\//.test(p.slice(prefix.length))) ||
        /\.d\.ts$/i.test(destination))) throw failure('errors.assetType');
    if (isNative(kind) && profile(kind).file) throw failure('errors.assetType');
    if ((kind==='feature'||kind==='featureRule') && path.basename(source)!==path.basename(destination)) {
      const defs=index.graph.files.get(source)?.definitions.filter(d=>d.type===kind);
      const def=defs?.[0];
      const stem=path.posix.basename(destination,'.json');
      if (!def || defs?.length!==1 || !validStem(stem) || !targetContext(project).known ||
          index.graph.resolve(kind,def.id).length!==1) throw failure('errors.identifier');
      const next=def.id.slice(0,def.id.lastIndexOf(':')+1)+stem;
      if (next!==def.id) {
        if (index.graph.resolve(kind,next).length || planned.has(identity(kind,next)))
          throw failure('errors.duplicateId',{id:next});
        if (index.graph.used(kind,next)) throw failure('native.occupiedReference',{id:next});
        planned.add(identity(kind,next));
        // Only typed references participate. The same spelling in a display
        // string, a comment or a different registry is intentionally left alone.
        const uses=[...index.graph.uses(kind,def.id)];
        edit({...def,value:def.id},next);
        for (const use of uses) edit(use,next);
        identifiers.push({path:source,kind,from:def.id,to:next,references:uses.length});
      }
    }
    if (kind==='structure' && !structureBlock(fileIdentity(kind,destination.slice(prefix.length))))
      throw failure('errors.identifier');
    if (kind==='texture') {
      const before=source.slice(0,-4),after=destination.slice(0,-4);
      paired(before+'.texture_set.json',after+'.texture_set.json');
      if (source.startsWith(prefix+'textures/ui/')) paired(before+'.json',after+'.json');
    }
    if (kind==='textureSet' || kind==='uiTexture') {
      const suffix=kind==='textureSet'?'.texture_set.json':'.json';
      const before=source.slice(0,-suffix.length),after=destination.slice(0,-suffix.length);
      for (const ext of ['.png','.tga']) paired(before+ext,after+ext);
      if (kind==='textureSet') for (const use of index.graph.files.get(source)?.uses??[]) {
        if (use.type!=='texture') continue;
        const actual=index.graph.resolveUse(use).find(v=>path.posix.dirname(dest(v.path))!==path.posix.dirname(destination));
        if (actual)
          throw failure('native.sameDirectory',{path:actual.path});
      }
    }
    if (destinations.has(destination.toLowerCase()) || Object.hasOwn(rules.files,destination)) throw failure('errors.targetExists');
    destinations.add(destination.toLowerCase());
    renames.set(source,destination);
    if (kind==='texture' && catalog.terrainHash!==baseline.terrain) throw conflict();
    if (['texture','audio','loot','trade','function','structure','uiScreen'].includes(kind)) {
      const def = index.graph.files.get(source)?.definitions[0];
      if (!def || index.graph.resolve(def.type,def.id).length!==1) throw conflict();
      if (kind==='structure' || kind==='function' || kind==='uiScreen') {
        const next=fileIdentity(kind,destination.slice(prefix.length))!;
        if (index.graph.resolve(kind,next).some(d=>!final.has(d.path))) throw failure('errors.duplicateId',{id:next});
      }
      for (const use of index.graph.uses(def.type,def.id)) {
        const other=byPath.get(use.path)?.kind;
        if (kind==='texture' && index.graph.resolveUse(use).some(d=>dest(d.path).slice(0,-4)!==destination.slice(0,-4)))
          throw failure('native.textureChoices');
        if (kind==='texture' && other==='uiTexture' && use.companion) continue;
        if (kind==='texture' && other==='textureSet') {
          if (path.posix.dirname(dest(use.path))!==path.posix.dirname(destination))
            throw failure('native.sameDirectory',{path:use.path});
          // Texture Set fields store a neighbouring filename, not the resolved pack path.
          const literal={...use,value:path.posix.basename(use.value)};
          edit(literal,replacement(literal,path.posix.basename(destination)));
        } else edit(use,replacement(use,destination.slice(prefix.length)));
      }
    }
    if (rules.files[source]) imports = moveImport(imports, source, destination, prefix);
    for (const map of [tree.placement,tree.componentOrder,tree.motionNames,tree.displayNames,tree.order]) {
      if (!map) continue;
      const from = map===tree.order ? resourceId(source) : source;
      const to = map===tree.order ? resourceId(destination) : destination;
      if (!Object.hasOwn(map,from)) continue;
      if (Object.hasOwn(map,to)) throw conflict();
      map[to] = map[from];
      delete map[from];
      layout = true;
    }
  }
  // Script import specifiers are relative to their importer. Either endpoint
  // may move in the batch. Resolve against the old graph and write the final
  // compiled (.js) path, preserving explicitly authored .ts specifiers.
  const bp = catalog.roots.bp;
  if (bp!==undefined && moves.some(m=>byPath.get(m.path)?.kind==='script')) {
    const final = (p:string) => (renames.get(p) ?? p).slice(bp.length);
    const output = (p:string) => canonical('script',final(p));
    const manifest = bp+'manifest.json';
    const explicit = index.graph.files.get(manifest)?.uses.some(u=>u.type==='script');
    const seen = new Set<string>();
    for (const f of index.graph.files.values()) if (f.kind==='script') {
      const id = identity('script',output(f.path));
      if (seen.has(id)) throw failure('errors.sameOutput',{name:output(f.path)});
      seen.add(id);
      if (!explicit && f.definitions[0]?.id==='scripts/main.js' && renames.has(f.path))
        throw failure('errors.scriptEntry');
    }
    for (const f of index.graph.files.values()) if (f.kind==='script' || f.path===manifest) {
      for (const use of f.uses) if (use.type==='script' && index.graph.active(use)) {
        const defs = index.graph.resolve('script',use.id);
        if (!defs.length) continue;
        if (defs.length!==1) throw conflict();
        const target = defs[0].path;
        const shadowed = use.fallbackFor && seen.has(identity('script',use.fallbackFor));
        if (!renames.has(f.path) && !renames.has(target) && !shadowed) continue;
        if (f.path===manifest) edit(use,output(target));
        else {
          const to = /\.ts$/i.test(use.value) ? final(target) : output(target);
          if(use.value.startsWith('/')){edit(use,'/'+to);continue;}
          const relative = path.posix.relative(path.posix.dirname(final(f.path)),to);
          edit(use,relative.startsWith('.') ? relative : './'+relative);
        }
      }
    }
  }
  if (rp!==undefined) for (const [key,row] of owner.records) {
    const dest = renames.get(texturePath(rp,row.texture,renames));
    if (!dest) continue;
    const record = readField(index.native(row.atlas)?.value,'texture_data',row.key);
    if (isObject(record) && record.textures===row.texture && Object.keys(record).length===1)
      row.texture = dest.slice(rp.length,-4);
    else owner.records.delete(key);
  }
  const rewritten = new Map<string,Buffer>();
  for (const [p,group] of edits) {
    const disk = index.native(p);
    if (!disk) throw conflict();
    const text = rewrite(disk.text,group);
    const kind=byPath.get(p)?.kind;
    const doc=/\.(json|mcstructure)$/i.test(p)?documentJson(p,text):undefined;
    if (kind==='function' && targetContext(project).known) validateFunction(text,project,catalog.behaviorEngine);
    else if (isNative(kind) && targetContext(project).known)
      validateDocument(kind,doc,project,undefined,catalog.behaviorEngine,dest(p));
    const data=kind==='structure'?await structureChange(await projectFile(root,p),disk.hash,doc):encodeText(p,text);
    if (!data) throw conflict();
    if (renames.has(p)) rewritten.set(p,data);
    else changes.push({file:await projectFile(root,p),hash:disk.hash,data});
  }
  let total = 0;
  const ids=new Set<string>();
  for (const {path:source,hash,destination} of moves) {
    const file = await projectFile(root,source);
    const data = await readBytes(file,maxAssetBytes);
    total += data.length;
    if (total>128*1024*1024) throw failure('errors.deleteSize');
    if (digest(data)!==hash || index.native(source) && index.native(source)!.hash!==hash) throw conflict();
    const kind=byPath.get(source)!.kind;
    if (isNative(kind)) {
      const relative=destination.slice(catalog.roots[profile(kind).pack]!.length);
      const id=fileIdentity(kind,relative);
      if (id && ids.has(kind+':'+id)) throw failure('errors.duplicateId',{id});
      if (id) ids.add(kind+':'+id);
      if (!rewritten.has(source) && targetContext(project).known) {
        if (kind==='function') validateFunction(data.toString('utf8'),project,catalog.behaviorEngine);
        else validateDocument(kind,index.native(source)?.value,project,undefined,catalog.behaviorEngine,relative);
      }
    }
    changes.unshift({file:await projectFile(root,destination,preview?'plan':true),hash:null,data:rewritten.get(source) ?? data});
    unlinks.push({file,hash,data:null});
  }
  if (imports!==rules.text || layout) {
    const folder = await metadataFolder(root);
    if (imports!==rules.text) changes.push({file:path.join(folder,'imports.json'),hash:rules.hash,data:encodeText('imports.json',imports)});
    if (layout) {
      const file = path.join(folder,'folders.json');
      changes.push({file,hash:catalog.treeHash,data:await folderBytes(file,catalog.treeHash,tree)});
    }
  }
  changes.push(...await owner.changes(preview),...unlinks);
  await syncBiomeChanges(root,catalog,changes,renames);
  const files=changes.map(({file,hash,data})=>({path:path.relative(root,file).split(path.sep).join('/'),hash,nextHash:data?digest(data):null}));
  const dynamicCount=identifiers.length?index.query({paths:moves.map(m=>m.path)},new Set()).dynamic.length:0;
  const stamp=digest(Buffer.from(JSON.stringify([project.metadataHash,project.version,identifiers,files,dynamicCount])));
  if (baseline.review!==undefined && baseline.review!==stamp) throw conflict();
  const review:MoveReview={identifiers,files,dynamicCount,stamp};
  return {changes,review,finish:()=>bindings.moved(catalog.roots,renames)};
}

export async function moveAssets(project:ProjectInfo,moves:Move[],baseline:MoveBaseline,
    index:ReferenceIndex,bindings:TextureBindings,loaded?:Catalog) {
  const {changes,finish}=await planMove(project,moves,baseline,index,bindings,loaded,true);
  for (const move of moves) await projectFile(project.path,move.destination,true);
  await commit(changes,()=>index.verify(project));
  finish();
}
