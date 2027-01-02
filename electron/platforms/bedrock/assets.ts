import { eggName, vanillaIdentifier } from './entities/schema';
import { scopedTemplates,templateScope } from '../../application/itemTargets';
import { addEntityPart } from './entities/files';
import { scriptImports,validateScriptEdit,validateScripts } from './compatibility/scripts';
import { release } from './compatibility/target';
import { scriptMarker } from '../../application/scriptApi';
import { validateDocument } from './compatibility/write';
import { isNative } from './native/registry';
import { canonicalNative } from './native/links';
import { nativePath } from './native/presets';
import { newStructure, importStructure, readStructure, updateStructure } from './native/structure';
import { structureBytes } from './native/structureView';
import { readTga } from './native/tga';
import { validateFunction } from './native/commands';
import { upgradePointLights } from './native/renderManifest';
import {detachedCreation,documentJson,resourceJson} from './bedrock';
import {describeOriginal,type OriginalInput} from './native/original';
import {validateSave as validateLootSave} from './loot/validate';
import {geometryIds} from './native/geometry';
import {armorKit} from './items/armorKit';
import {loadOverride} from './items/overrideSource';
import { hasGameName, resourceDecision } from './compatibility/resources';
import { requireAdapter, requireAllowed } from './compatibility/target';
import type {NativeProject} from '../../application/nativeProject';
import { ReferenceIndex } from './references';
import { TextureBindings } from './references/atlas';
import { moveAssets } from './references/move';
import { particleSprite } from './particles/sprite';
import { failure } from '../../i18n';
import { primaryLocale } from './languages';
import { languageChanges, nameKey } from './localization';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { clearFileSettings, deletionBaseline, editorName, ensureFolder, folderPath, organize, resourceId, setDisplayName, type Organize, type Tree } from './folders';
import { deletionChanges } from './deletion';
import path from 'node:path';
import { commit, conflict, optional, type Change } from '../../changes';
import type { ProjectInfo } from '../../api';
import { isController, isMotion, assetPath, plugin, createContent, object, patch, pretty, strictJson, validId, maxImportEncoded, maxImportGroup, type AssetOffer, type Entry, type Catalog, type AssetInput, type CreateInput, type ImportRule } from './bedrock';
import { buildCatalog, detectRoots, readCatalogTree, indexJson, readImports, texturePath } from './catalog';
import { digest, readDisk, encodeText, metadataDirectory, metadataFolder, missing, projectFile, readBytes, resources, safeName, sourceFolder } from '../../files';
import { maxAssetBytes as limit, pngSize, textureDefaults, textureOutput, type Dimensions } from '../../texture';

import {createBiomeSource,pairedBiome} from './biomeAssets';
import { folderBytes, patchRows } from './sidecars';
export async function newContent(project: ProjectInfo, input: CreateInput, index?:ReferenceIndex,owner?:NativeProject) {
  const catalog = await (index?.catalog(project) ?? buildCatalog(project));
  const dual=owner&&!catalog.roots.world&&catalog.roots.bp!==undefined&&catalog.roots.rp!==undefined;
  const inherited=dual&&input.source===undefined&&input.kind!=='item'&&!input.id.startsWith('minecraft:')
    ?templateScope(project.defaultScope,input.kind):undefined;
  const scope=input.creationScope??inherited;
  const portable=scope==='bedrock'?undefined:scope;
  if(portable&&(!dual||
    !scopedTemplates.some(kind=>kind===input.kind)))
    throw failure('errors.contentType');
  const {relative,changes}=await contentChanges(project,input,catalog,!!portable);
  await createBiomeSource(project,catalog,input,relative,changes,index);
  if (index && (isNative(input.kind) || detachedCreation(input))) {
    const data=changes.find(c=>c.file===path.join(project.path,relative))?.data;
    if (!data) throw conflict();
    index.guard(index.parse(relative,input.kind==='structure'?readStructure(data).text:data.toString('utf8')));
  }
  if(portable&&owner){
    if(index&&detachedCreation(input))await index.verify(project);
    await owner.submit(changes,undefined,[relative],portable);
    return relative;
  }
  await commit(changes,(input.structureFrom || input.migratePointLights || detachedCreation(input)) && index ? ()=>index.verify(project) : undefined);
  return relative;
}

// Detached native documents retain their own names, translations, texture
// references, BOM and newlines. No preset or generated companion is involved.
export async function originalChanges(project:ProjectInfo,input:OriginalInput,catalog:Catalog,preview=true) {
  requireAdapter(project);
  const {info,local,relative,value}=describeOriginal(input,project,catalog);
  const data=encodeText(relative,input.source);
  const row:import('./bedrock').Entry={kind:info.resource,path:relative,label:relative};
  indexJson(row,value,local);
  validateDocument(info.resource,value,project,undefined,catalog.behaviorEngine,local);
  if (info.resource==='loot') await validateLootSave(project,relative,input.source);
  const changes:Change[]=[{file:await projectFile(project.path,relative,preview?'plan':true),hash:null,data}];
  if (info.resource!=='appearance')
    await placeNew(changes,project,catalog,row,input.virtualParent,input.displayName,preview);
  return {relative,changes,info};
}
export async function importOriginal(project:ProjectInfo,input:OriginalInput,index:ReferenceIndex) {
  const catalog=await index.catalog(project);
  const {relative,changes}=await originalChanges(project,input,catalog,false);
  index.guard(index.parse(relative,input.source));
  await commit(changes,()=>index.verify(project));
  return relative;
}

// The Agent shares templates, sprites, paired entities and language keys with
// the editor. A preview never creates directories or mutates virtual folders.
export async function contentChanges(project:ProjectInfo,input:CreateInput,catalog:Catalog,preview=false) {
  const particle = input.kind === 'particle';
  const resource = plugin(input.kind)?.pack === 'rp';
  const root = resource ? catalog.roots.rp : catalog.roots.bp;
  if (root === undefined) throw failure(resource ? 'errors.noResources' : 'errors.noBehavior');
  if (input.migratePointLights!==undefined) {
    if (input.kind!=='localLights' || input.binding!==undefined || input.source!==undefined) throw failure('errors.contentType');
    const entry=catalog.objects.find(e=>e.kind==='pointLights');
    if (!entry?.hash || entry.hash!==input.migratePointLights) throw conflict();
    const data=await readBytes(await projectFile(project.path,entry.path),4*1024*1024);
    if (digest(data)!==entry.hash) throw conflict();
    input={...input,source:upgradePointLights(data.toString('utf8'))};
  }
  if (input.kind==='structure') {
    requireAllowed(resourceDecision(project,input.kind));
    const copy=input.structureFrom;
    if (input.source!==undefined || input.feature!==undefined || copy!==undefined &&
      (!copy || typeof copy.path!=='string' || !/^[a-f0-9]{64}$/.test(copy.hash) || input.structureData!==undefined) ||
      (input.structureData!==undefined || copy!==undefined) &&
      (input.structureSize!==undefined || input.binding!==undefined)) throw failure('errors.contentType');
    let path=nativePath(input.kind,input.id,project.version);
    if (copy?.destination!==undefined && copy.destination!==root+path) {
      const local=path.replace(/^structures\/mystructure\/([^/]+\.mcstructure)$/,'structures/$1');
      if (copy.destination!==root+local) throw failure('native.path');
      path=local;
    }
    const relative=root+path;
    if (catalog.objects.some(e=>e.kind==='structure' && e.id===input.id)) throw failure('errors.idTaken');
    if (Object.hasOwn(catalog.imports,relative)) throw failure('errors.importExists');
    let data:Buffer;
    if (copy) {
      const entry=catalog.objects.find(e=>e.kind==='structure' && e.path===copy.path);
      if (!entry || entry.hash!==copy.hash) throw conflict();
      data=await readBytes(await projectFile(project.path,copy.path),structureBytes);
      if (digest(data)!==copy.hash) throw conflict();
      if (copy.projection!==undefined) {
        if (typeof copy.projection!=='string' || Buffer.byteLength(copy.projection)>4*1024*1024) throw failure('native.lockedNBT');
        data=updateStructure(data,documentJson(copy.path,copy.projection),{target:project,source:catalog.objects});
      }
    } else data=input.structureData===undefined?newStructure(input.structureSize,input.binding):importStructure(input.structureData);
    const {view}=readStructure(data);
    validateDocument(input.kind,view,project,undefined,catalog.behaviorEngine,path);
    const changes:Change[]=[{file:await projectFile(project.path,relative,preview?'plan':true),data,hash:null}];
    await placeNew(changes,project,catalog,{path:relative,kind:input.kind},input.virtualParent,input.displayName ?? input.name,preview);
    return {relative,changes};
  }
  if (input.structureData!==undefined || input.structureSize!==undefined || input.structureFrom!==undefined) throw failure('errors.contentType');
  if (input.kind==='entity' && input.entityPart) {
    requireAllowed(resourceDecision(project,'entity'));
    const changes:Change[]=[];
    const relative=await addEntityPart(project,catalog,input,input.entityPart,changes,preview);
    return {relative,changes};
  }
  const content = input.overrideItem ? await loadOverride(input,project) : createContent(input, project, catalog.objects);
  if (detachedCreation(input)) {
    const stem=content.path.slice(content.path.indexOf('/')+1,-5);
    return originalChanges(project,{kind:input.kind,stem,source:input.source,virtualParent:input.virtualParent,displayName:input.displayName},catalog,preview);
  }
  let scriptDependencies:Change|undefined;
  if (input.kind === 'script') {
    const sdk=release(project.version);
    const scope=input.creationScope??scriptMarker(content.text);
    const imports=await scriptImports(content.text);
    if(!project.generatedPacks&&sdk?.ui&&sdk.server&&(imports.includes('@minecraft/server-ui')||imports.includes('@modlattice/core'))){
      // Create the script and required SDK pins atomically. Java-only files
      // check against a virtual manifest and cannot change native dependencies.
      const name=root+'manifest.json',file=await projectFile(project.path,name);
      const original=await readDisk(file);
      let manifest=original.content;
      for(const [module_name,version] of [['@minecraft/server',sdk.server],['@minecraft/server-ui',sdk.ui]]){
        if(module_name==='@minecraft/server-ui'&&!imports.includes(module_name))continue;
        const deps=strictJson(manifest).dependencies;
        if(deps===undefined)manifest=patch(manifest,['dependencies'],[{module_name,version}]);
        else if(Array.isArray(deps)&&!deps.some(d=>d?.module_name===module_name))
          manifest=patch(manifest,['dependencies',deps.length],{module_name,version});
      }
      await validateScripts(project,manifest,new Map([[content.path,content.text]]),/^scripts\/main\.[jt]s$/.test(content.path));
      if((!scope||scope==='bedrock'||scope==='common')&&manifest!==original.content)
        scriptDependencies={file,data:encodeText(name,manifest),hash:original.hash};
    }else await validateScriptEdit(project,root,content.path,content.text);
  }
  else if (input.kind==='function') validateFunction(content.text,project,catalog.behaviorEngine);
  else if (input.kind !== 'recipe' || input.recipeExample === true || input.source !== undefined)
    validateDocument(input.kind,documentJson(content.path,content.text),project,undefined,catalog.behaviorEngine,content.path,catalog.objects);
  if (catalog.objects.some(row => row.kind === input.kind && ((row.animations ?? row.controllers)?.includes(input.id) || row.id === input.id))) {
    throw failure('errors.idTaken');
  }
  const relative = root + content.path;
  if (isNative(input.kind)) {
    const next={path:relative,kind:input.kind,label:relative} as import('./bedrock').Entry;
    indexJson(next,input.kind==='function'?undefined:documentJson(relative,content.text),content.path);
    const keys=new Set(next.nativeIds?.map(id=>canonicalNative(next.kind,id)));
    if (catalog.objects.some(row=>row.kind===input.kind && row.nativeIds?.some(id=>keys.has(canonicalNative(row.kind,id)))))
      throw failure('errors.idTaken');
  }
  if (Object.hasOwn(catalog.imports, relative)) throw failure('errors.importExists');
  const changes: Change[] = scriptDependencies?[scriptDependencies]:[];
  if (input.kind==='entity') {
    if(input.withClient||input.entityFiles?.client!==undefined)await addEntityPart(project,catalog,input,'client',changes,preview);
    if(input.entityFiles?.spawn!==undefined)await addEntityPart(project,catalog,input,'spawn',changes,preview);
  }
  if(input.armorKit){
    if(input.kind!=='item'||input.itemPreset!=='armor'||input.overrideItem)throw failure('errors.contentType');
    requireAllowed(resourceDecision(project,'appearance'));
    const kit=await armorKit(project.path,catalog,input.id,input.armorPiece??'helmet',preview);
    content.text=patch(content.text,['minecraft:item','components','minecraft:icon'],kit.key);
    validateDocument('item',documentJson(relative,content.text),project);
    changes.push(...kit.changes);
  }
  if (particle&&!input.particle?.texture) {
    const png = particleSprite();
    const base = documentJson(content.path,content.text).particle_effect.description.basic_render_parameters.texture;
    // Share the neutral sprite only when its native bytes are identical. A local
    // customisation or a missing import output must not be overwritten.
    for (let n = 1; ; n++) {
      if (n > 256) throw failure('errors.nameTaken');
      const texture = n === 1 ? base : base + '_' + n;
      const path = texturePath(root, texture);
      const file = await projectFile(project.path, path, preview ? 'plan' : true);
      const existing = await optional(file);
      if (existing ? !existing.equals(png) : Object.hasOwn(catalog.imports, path)) continue;
      if (!existing) changes.push({ file, hash: null, data: png });
      if (texture !== base) content.text = patch(content.text,
        ['particle_effect', 'description', 'basic_render_parameters', 'texture'], texture);
      break;
    }
  }
  const localized = !input.overrideItem && hasGameName(input.kind);
  const key = nameKey(input);
  if (localized && input.kind === 'item') {
    content.text = patch(content.text, ['minecraft:item','components','minecraft:display_name','value'], key);
  }
  const data = encodeText(relative, content.text);
  changes.push({ file: await projectFile(project.path, relative, preview ? 'plan' : true), data, hash: null });
  if (localized) {
    const locale = primaryLocale(catalog.languages.locales);
    const current = catalog.languages.strings[key]?.[locale];
    if (current && input.name.trim() && current !== input.name.trim()) {
      throw failure('errors.translationExists');
    }
    const value=input.name.trim() || current || input.id.split(':')[1];
    const cells=[{locale,key,value}];
    if(input.kind==='entity' && catalog.roots.rp!==undefined && documentJson(content.path,content.text)['minecraft:entity'].description.is_spawnable
      && !catalog.languages.strings[eggName(key)]?.[locale])cells.push({locale,key:eggName(key),value});
    changes.push(...await languageChanges(project.path, catalog, { hashes: catalog.languages.hashes, locales: [], cells },preview));
  }
  const name=input.displayName ?? (localized ? undefined : input.name);
  const biomeAsset=name?.trim() ? pairedBiome(catalog,input,relative) : undefined;
  await placeNew(changes, project, catalog, {path:relative,kind:input.kind,biomeAsset},input.virtualParent,name,preview);
  return {relative,changes};
}

async function readOriginal(root: string, rule: ImportRule) {
  try {
    const data = await readBytes(path.join(await sourceFolder(root), rule.source), limit);
    if (digest(data) !== rule.sourceHash) throw failure('errors.sourceChanged', { path: rule.source });
    return data;
  } catch (error) {
    if (missing(error)) throw failure('errors.sourceMissing', { path: rule.source });
    throw error;
  }
}

export async function originalAsset(root: string, relative: string, expected: string) {
  const rules = await readImports(root);
  if (expected !== rules.hash) throw conflict();
  if (!Object.hasOwn(rules.files, relative)) throw failure('errors.noImport');
  return (await readOriginal(root, rules.files[relative])).toString('base64');
}

// Use readable filenames, sharing identical bytes and never replacing a name collision.
async function retainSource(root:string,files:Catalog['imports'],name:string,data:Buffer,changes:Change[],planned?:Map<string,Buffer>) {
  const sourceHash = digest(data);
  const shared = Object.values(files).find(rule => rule.sourceHash === sourceHash);
  if (shared) {
    const bytes=planned?.get(shared.source);
    if(bytes){if(!data.equals(bytes))throw conflict();}
    else await readOriginal(root,shared);
    return { source: shared.source, sourceHash };
  }
  const folder = await sourceFolder(root, true);
  const { name: stem, ext } = path.parse(name);
  const used = new Set(Object.values(files).map(rule => rule.source.toLowerCase()));
  for (const entry of await readdir(folder)) used.add(entry.toLowerCase());
  let source = name;
  for (let i = 2; used.has(source.toLowerCase()); i++) {
    source = stem.slice(0, 230) + '_' + i + ext;
    if (!safeName(source)) throw failure('errors.longSource');
  }
  changes.push({ file: path.join(folder, source), hash: null, data });
  return { source, sourceHash };
}

function decode(encoded: string) {
  if (typeof encoded !== 'string' || encoded.length > 24 * 1024 * 1024) throw failure('errors.largeFile');
  const data = Buffer.from(encoded, 'base64');
  if (!data.length || data.length > limit) throw failure('assets.fileLimit');
  return data;
}
const importChange = (folder: string, hash: string | null, text: string): Change =>
  ({ file: path.join(folder, 'imports.json'), hash, data: encodeText('imports.json', text) });

// Sidecar documents are indexed by native ID, like the entity editor's RP
// files. They have no standalone virtual tree row or image conversion rule.
async function importAppearance(project:ProjectInfo, input:{name:string; appearance:string}, index:ReferenceIndex) {
  requireAdapter(project);
  requireAllowed(resourceDecision(project,'appearance'));
  if (project.metadataError || !safeName(input.name) || !/\.json$/i.test(input.name)) throw failure('errors.sourceName');
  const bytes = encodeText(input.name,input.appearance);
  const value = resourceJson(input.appearance);
  const client = value?.['minecraft:client_entity']?.description;
  const render = value?.render_controllers;
  if (!!client === !!render || !object(value) || ['minecraft:entity','minecraft:geometry','minecraft:spawn_rules','animations','animation_controllers'].some(key=>Object.hasOwn(value,key)))
    throw failure('mob.pair');
  const catalog = await index.catalog(project);
  if (catalog.roots.rp===undefined) throw failure('errors.noResources');
  if (client) {
    if (typeof client.identifier!=='string' || !(validId(client.identifier)||vanillaIdentifier(client.identifier))) throw failure('errors.identifier');
    if (catalog.objects.some(o=>o.entityPart?.kind==='client' && o.entityPart.id===client.identifier))
      throw failure('errors.idTaken');
  } else {
    if (!object(render) || !Object.keys(render).length || !Object.values(render).every(object)) throw failure('assets.geometry');
    if (catalog.objects.some(o=>o.renderIds?.some(id=>Object.hasOwn(render,id)))) throw failure('errors.idTaken');
  }
  validateDocument('appearance',value,project);
  const relative = catalog.roots.rp + (client ? 'entity/' : 'render_controllers/') + input.name;
  await commit([{file:await projectFile(project.path,relative,true),hash:null,data:bytes}]);
  return relative;
}

export async function importAsset(project: ProjectInfo, input: AssetInput | {name:string; appearance:string}, index = new ReferenceIndex(), owner?:NativeProject) {
  if ('appearance' in input) return importAppearance(project,input,index);
  const prepared=await prepareAsset(project,input,index);
  const scope=input.creationScope;
  if(scope==='common'||scope==='java'){
    if(!owner||input.replace||input.options.kind!=='texture')throw failure('errors.assetType');
    await owner.submit(prepared.changes,undefined,[prepared.relative],scope);
  }else await commit(prepared.changes);
  return prepared.relative;
}

type ImportState={
  rules:Awaited<ReturnType<typeof readImports>>;
  catalog:Catalog;
  occupied:Set<string>;
  models:Set<string>;
  sources:Map<string,Buffer>;
  folder?:Change;
};

async function prepareAsset(project:ProjectInfo,input:AssetInput,index:ReferenceIndex,state?:ImportState) {
  const root = project.path;
  const { options, name, stem, replace: existing } = input;
  if (!isMotion(options.kind) && !['texture', 'model', 'audio'].includes(options.kind)) throw failure('errors.assetType');
  requireAllowed(resourceDecision(project,options.kind));
  if (!safeName(name) || project.metadataError) throw failure('errors.sourceName');
  // Motion IDs, model replacements and explicit placements depend on other
  // objects. A new root asset only needs the live pack roots and folders.
  requireAdapter(project);
  const catalog = state?.catalog ?? (isMotion(options.kind) || (options.kind === 'model' && existing) || input.virtualParent !== undefined || input.virtualFolder!==undefined
    ? await index.catalog(project) : undefined);
  if (existing && input.virtualFolder!==undefined || input.treeHash!==undefined && catalog?.treeHash!==input.treeHash) throw conflict();
  const destination=input.virtualFolder===undefined ? undefined :
    virtualDestination(catalog!,input.virtualFolder,input.virtualParent);
  const roots = catalog?.roots ?? await detectRoots(project, await resources(root));
  const pack = plugin(options.kind).pack!;
  const prefix = roots[pack];
  if (prefix === undefined) throw failure(pack === 'bp' ? 'errors.noBehavior' : 'errors.noResources');
  const relative = prefix + assetPath(options, stem, name);
  if (existing && existing.path !== relative) throw failure('errors.moveFirst');
  const data = decode(input.data);
  const kind = options.kind;
  const entry:Entry={path:relative,kind,label:name};
  const rules = state?.rules ?? await readImports(root);
  if (rules.hash !== input.importsHash) throw conflict();
  const old = rules.files[relative];
  if (old && !existing) throw failure('errors.importExists');
  if (existing && (!old || old.kind !== kind || old.name !== name || input.original !== undefined)) throw conflict();
  const output = digest(data);
  if (existing?.hash === null) {
    // Restore is still an exclusive create. Reappearing files win the race.
    if (old.output !== output) throw failure('errors.restoreMismatch');
  } else if (old && old.output !== existing?.hash) throw failure('errors.externalAsset');
  const original = old ? await readOriginal(root, old) : input.original === undefined ? data : decode(input.original);
  if (kind !== 'texture' && !original.equals(data)) throw failure('errors.mismatch');
  const { scale = textureDefaults.scale, algorithm = textureDefaults.algorithm } = options;
  let originalSize: Dimensions | undefined;
  if (kind === 'texture' && /\.tga$/i.test(name)) {
    if (scale !== 1 || !original.equals(data)) throw failure('errors.mismatch');
    const {width,height}=readTga(data);
    originalSize={width,height};
    textureOutput(originalSize, scale, algorithm);
  } else if (kind === 'texture') {
    const actual = pngSize(data);
    const png = /\.png$/i.test(name);
    originalSize = png ? pngSize(original) : old?.originalSize ?? input.originalSize;
    if (!originalSize) throw failure('errors.missingSize');
    const restoring = existing?.hash === null && old.scale === scale && old.algorithm === algorithm;
    const expected = textureOutput(originalSize, scale, algorithm, restoring ? 'stored' : 'import');
    if (expected.width !== actual.width || expected.height !== actual.height) throw failure('errors.dimensions');
    if (png && scale === 1 && !original.equals(data)) throw failure('errors.pngBytes');
  } else if (kind === 'audio') {
    if (data.toString('ascii', 0, 4) !== (relative.endsWith('.ogg') ? 'OggS' : 'RIFF')) throw failure('errors.badAudio');
  } else {
    const json = documentJson(relative,new TextDecoder('utf8', { fatal: true }).decode(data));
    indexJson(entry,json);
    validateDocument(kind,json,project);
    if (isMotion(kind)) {
      const ids = Object.keys(isController(kind) ? json.animation_controllers : json.animations);
      const taken = new Set(catalog!.objects.flatMap(e => e.kind === kind && e.path !== relative ? e.controllers ?? e.animations ?? [] : []));
      for (const id of ids) if (taken.has(id)) throw failure('errors.duplicateId', { id });
    }
    if (existing) index.guard(index.parse(relative,data.toString('utf8'),json));
    if (kind === 'model') {
      const ids = geometryIds(json);
      if (new Set(ids).size!==ids.length) throw failure('errors.duplicateId',{id:ids.find((id:string,i:number)=>ids.indexOf(id)!==i)!});
      if (!catalog) await index.sync(project);
      for (const id of ids) if (state?.models.has(id)||index.graph.resolve('model',id).some(d=>d.path!==relative))
        throw failure('errors.duplicateId',{id});
    }
    if (options.preview && !(kind === 'model'
      ? geometryIds(json).includes(options.preview)
      : Object.hasOwn(isController(kind) ? json.animation_controllers : json.animations, options.preview))) throw failure('errors.previewMissing');
    encodeText(relative, data.toString('utf8'));
  }
  const folder = await metadataFolder(root, true);
  const changes: Change[] = [];
  const { source, sourceHash } = old ?? await retainSource(root, rules.files, name, original, changes,state?.sources);
  let text = rules.text;
  const batch=old?.batch??(typeof input.batch==='string'&&/^[0-9a-f-]{36}$/.test(input.batch)?input.batch:undefined);
  const rule: ImportRule = { kind, folder: options.folder, name, source, sourceHash, output,
    ...(batch?{batch}:{}),
    ...(kind === 'texture' ? { originalSize, scale, algorithm } : {}),
    preview: (kind === 'model' || isMotion(kind)) ? options.preview : undefined,
    loop: kind === 'audio' ? !!options.loop : undefined };
  if (old) {
    for (const [key, value] of Object.entries(rule)) text = patch(text, ['files', relative, key], value);
  } else text = patch(text, ['files', relative], rule);
  const file=await projectFile(root,relative,true);
  if(state&&await optional(file))throw failure('errors.importExists');
  changes.push({file,hash:existing?.hash??null,data},importChange(folder,rules.hash,text));
  let tree:Tree|undefined;
  if (!existing) {
    const layout = catalog ?? await readCatalogTree(root);
    if (catalog || layout.treeError || input.displayName || hasFileSettings(layout.tree,relative)) {
      const full = catalog ?? await buildCatalog(project);
      if (full.roots[pack] !== prefix) throw conflict();
      tree=await placeNew(changes,project,destination?.catalog??full,{path:relative,kind},destination?.parent??input.virtualParent,input.displayName,false,state?.folder?.data);
    }
  }
  return {changes,entry,relative,text,rule,tree,original};
}

// Each offer uses the single-import validators. Only a fully planned offer
// advances the provisional catalog and import rules. The final changes are
// relative to the original on-disk hashes and enter one project transaction.
export async function importAssets(project:ProjectInfo,offers:readonly AssetOffer[],index=new ReferenceIndex()) {
  if(!offers.length||offers.length>maxImportGroup)throw failure('errors.largeFile');
  const first=offers[0].input;
  let bytes=0;
  for(const {input,autoName} of offers){
    if(!first.batch||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(first.batch)||
       typeof autoName!=='boolean'||input.batch!==first.batch||input.replace!==undefined||
       input.importsHash!==first.importsHash||input.virtualParent!==first.virtualParent)throw conflict();
    bytes+=input.data.length+(input.original?.length??0);
    if(bytes>maxImportEncoded)throw failure('errors.largeFile');
  }
  const pending=structuredClone(offers);
  const rules=await readImports(project.path);
  if(pending[0].input.importsHash!==rules.hash)throw conflict();
  const catalog=await index.catalog(project);
  if(catalog.importsHash!==rules.hash)throw conflict();
  const state:ImportState={
    rules,catalog:{...catalog,objects:[...catalog.objects],imports:rules.files},
    occupied:new Set([...catalog.objects.map(row=>row.path),...Object.keys(rules.files)].map(key=>key.toLowerCase())),
    models:new Set(),sources:new Map(),
  };
  const results:({path:string}|{error:unknown})[]=[];
  const changes=new Map<string,Change>();
  const shared=new Set(['imports.json','folders.json'].map(name=>path.join(project.path,metadataDirectory,name)));
  for(const {input,autoName} of pending){
    try{
      const prefix=catalog.roots[plugin(input.options.kind).pack!];
      if(prefix!==undefined){
        const base=input.stem;
        let suffix=1;
        while(state.occupied.has((prefix+assetPath(input.options,input.stem,input.name)).toLowerCase())){
          if(!autoName)throw failure('assets.pathConflict',{path:prefix+assetPath(input.options,input.stem,input.name)});
          input.stem=base+'_'+ ++suffix;
        }
      }
      const prepared=await prepareAsset(project,input,index,state);
      const {relative,changes:next,entry,rule,text,tree,original}=prepared;
      const current=new Set<string>();
      for(const change of next){
        if(current.has(change.file)||changes.has(change.file)&&!shared.has(change.file))throw conflict();
        current.add(change.file);
      }
      for(const change of next)changes.set(change.file,change);
      if(tree){
        state.catalog.tree=tree;
        state.folder=next.at(-1);
      }
      rules.files[relative]=rule;
      rules.text=text;
      state.sources.set(rule.source,original);
      state.catalog.objects.push(entry);
      state.occupied.add(relative.toLowerCase());
      for(const id of entry.geometry??[])state.models.add(id);
      results.push({path:relative});
    }catch(error){results.push({error});}
  }
  if(changes.size)await commit([...changes.values()]);
  return results;
}
// Keep the immediate registration API for native workflows. The inspector
// reserves keys in the workspace until the owning document actually saves.
export async function registerIcon(project: ProjectInfo, relative: string, expected: string | null, terrain = false,
    bindings = new TextureBindings(), stage = false) {
  const roots = await detectRoots(project,await resources(project.path));
  return bindings.register(project,roots,relative,expected,terrain?'terrain':'icon',stage);
}

export async function changeAsset(project: ProjectInfo, relative: string, hash: string, destination: string | null,
    importsHash: string | null, atlasHash: string | null, terrainHash: string | null = null,
    index = new ReferenceIndex(), bindings = new TextureBindings(),owner?:NativeProject) {
  const catalog = await index.catalog(project);
  if (destination!==null) return moveAssets(project,[{path:relative,hash,destination}],
    {tree:catalog.treeHash,imports:importsHash,atlas:atlasHash,terrain:terrainHash},index,bindings,catalog);
  const entry = catalog.objects.find(o=>o.path===relative);
  if (!entry || catalog.importsHash!==importsHash || catalog.atlasHash!==atlasHash ||
      (entry.kind==='texture' && catalog.terrainHash!==terrainHash)) throw conflict();
  return applyOrganization(project,catalog,{op:'delete',deleteFiles:[{path:relative,hash}],
    expected:deletionBaseline(catalog,[entry])},index,bindings,owner);
}

function hasFileSettings(tree: Tree, relative: string) {
  return Object.hasOwn(tree.displayNames ?? {},relative) || Object.hasOwn(tree.motionNames ?? {},relative) || Object.hasOwn(tree.placement, relative) || Object.hasOwn(tree.order, resourceId(relative)) ||
    Object.hasOwn(tree.componentOrder, relative);
}

// Repeated previews and the serialized write must agree on the exact bytes.
// Existing folder IDs always win, including after a rename or move.
export function virtualDestination(catalog:Catalog,destination:string,parent='') {
  if (catalog.treeError) throw failure('errors.metadata');
  const resolved=ensureFolder(catalog.tree,destination,(id,name)=>
    digest(Buffer.from(JSON.stringify([catalog.treeHash,id,name]))),parent);
  return {catalog:{...catalog,tree:resolved.tree},parent:resolved.parent,
    virtualFolder:folderPath(resolved.tree,resolved.parent)};
}

// A newly created resource can be placed in the same transaction as its
// content. The path and kind must come from the editor's creation planner.
export async function creationFolder(project:ProjectInfo,catalog:Catalog,relative:string,kind:Entry['kind'],destination:string) {
  const resolved=virtualDestination(catalog,destination);
  const changes:Change[]=[];
  await placeNew(changes,project,resolved.catalog,{path:relative,kind},resolved.parent,'',true);
  return {virtualFolder:resolved.virtualFolder,change:changes[0]};
}

async function placeNew(changes: Change[], project: ProjectInfo, catalog: Catalog,
  resource: Pick<import('./bedrock').Entry,'path'|'kind'|'biomeAsset'>, parent?: string, name='', preview=false,previous?:Buffer|null) {
  const {path}=resource;
  const place = !!parent || Object.hasOwn(catalog.tree.placement, path);
  const entry = { ...resource, label: path };
  if (!place && name === '' && !editorName(catalog.tree,entry)) return;
  const tree = place ? organize({ ...catalog, objects:[...catalog.objects,entry] },
    { op: 'place', path, parent: parent ?? '' }, '') : structuredClone(catalog.tree);
  setDisplayName(tree,entry,name);
  changes.push(await folderChange(project,catalog,tree,preview,previous));
  return tree;
}

export async function folderChange(project: ProjectInfo, catalog: Catalog, tree: Tree, preview=false,previous?:Buffer|null): Promise<Change> {
  if (project.metadataError || catalog.treeError) throw failure('errors.metadata');
  const file = path.join(await metadataFolder(project.path, !preview), 'folders.json');
  const data=previous?encodeText(file,patchRows(previous.toString('utf8'),tree,'folders',tree.folders))
    :await folderBytes(file,catalog.treeHash,tree);
  return {file,hash:catalog.treeHash,data};
}

export async function organizeLibrary(project: ProjectInfo, change: Organize, baseline: string | null,
    index = new ReferenceIndex(), bindings = new TextureBindings(),owner?:NativeProject) {
  const catalog = await index.catalog(project);
  if (catalog.treeHash !== baseline) throw conflict();
  await applyOrganization(project, catalog, change, index, bindings,owner);
}

async function applyOrganization(project: ProjectInfo, catalog: Catalog, change: Organize, index:ReferenceIndex, bindings:TextureBindings,owner?:NativeProject) {
  const {changes,finish}=await planOrganization(project,catalog,change,index,bindings,false,owner);
  await commit(changes, finish ? ()=>index.verify(project) : undefined);
  finish?.();
}

// Both the library and Harness derive the complete write set here. A dry run
// must not create directories, reserve atlas keys or retire any bindings.
export async function planOrganization(project: ProjectInfo, catalog: Catalog, change: Organize,
    index:ReferenceIndex, bindings:TextureBindings, preview=false,owner?:NativeProject) {
  if (project.metadataError || catalog.treeError) throw failure('errors.metadata');
  const tree = organize(catalog, change, randomUUID());
  const changes: Change[] = [];
  let dynamicCount = 0;
  let removal:import('./references/graph').RemovalReview|undefined;
  let report:import('./references/graph').ReferenceReport|undefined;
  let clearSettings=false;
  let manualMappings: {path:string;key:string}[] = [];
  let finish: (()=>void) | undefined;
  if (change.op === 'delete' || (change.op === 'remove' && change.deleteFiles)) {
    const deletion = await deletionChanges(project.path, catalog, change,index,bindings,owner);
    changes.push(...deletion.changes);
    report=deletion.report;
    dynamicCount = deletion.dynamicCount;
    manualMappings = deletion.manualMappings;
    const {removed,retained,atlasKeys}=deletion;
    for(const path of removed){
      if(hasFileSettings(catalog.tree,path))clearSettings=true;
      clearFileSettings(tree,path);
    }
    const plan=await bindings.plan(project,index,removed,undefined,true,{preview,retire:atlasKeys});
    changes.unshift(...plan.changes);
    const impact=changes.map(c=>({path:path.relative(project.path,c.file).split(path.sep).join('/'),
      hash:c.hash,next:c.data?digest(c.data):null})).sort((a,b)=>a.path.localeCompare(b.path));
    const stamp=digest(Buffer.from(JSON.stringify([catalog.treeHash,owner?.revision,impact])));
    if(change.review!==undefined&&change.review!==stamp)throw conflict();
    removal={stamp,retained,deleted:impact.filter(c=>!c.next&&removed.has(c.path)).map(c=>({path:c.path,hash:c.hash!})),
      updated:impact.filter(c=>c.next&&!c.path.startsWith('lattice/')).map(c=>c.path)};
    finish = () => {
      plan.done();
      bindings.deleted(index.roots,removed);
    };
  }
  if (change.op !== 'delete' || clearSettings || change.folders?.length ||
      [...change.deleteFiles,...change.expected.attachments].some(row => hasFileSettings(catalog.tree, row.path))) {
    changes.push(await folderChange(project, catalog, tree, preview));
  }
  return {changes,finish,dynamicCount,manualMappings,removal,report};
}
