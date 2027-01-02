import {dimensionInfo,dimensionRoot,dimensionTerrain,validateTerrain} from './native/dimension';
import {terrainKey} from '../../worldgen/terrain';
import {installTerrain,type TerrainSource} from './worldgen';
import {installStorage,projectStorage,type StoragePack} from './storage';
import { read as readValue } from '../../serialization/values';
import { isController, isMotion } from './compatibility/resources';
import { EditorError, failure, diagnostic, msg } from '../../i18n';
import { projectType } from './projectTypes';
import { createHash } from 'node:crypto';
import { zip } from 'fflate';
import type { ProjectInfo } from '../../api';
import { iconKey, object, patch, strictJson, documentJson, targetContext, versionNumber } from './bedrock';
import { graphFindings } from './native/graph';
import { validateScripts } from './compatibility/scripts';
import { validateDocument } from './compatibility/write';
import {checkWorld,makeTemplate,setRandomSeed} from './export/world';
import {embeddedGroups,type EmbeddedPack} from './export/embedded';
import {templateIdentity} from './project';
import { PackWarnings,outputKind,packageOutputs,type PackageRequest,type PackagePart } from './compatibility/report';
import { validateFunction } from './native/commands';
import { renderingFile,renderingHint,renderingInfo } from './native/renderManifest';
import { validateTextureLayers } from './native/textureLayers';
import { readStructure } from './native/structure';
import { packIdentity,packLinks,validUUID,type PackIdentity } from './native/manifest';
import {worldManifestPath,worldMember,worldPackIndex,type WorldPack} from './native/worldPacks';
import {subpackLocation,subpackInventory} from './native/subpacks';
import {validateSubpacks} from './native/subpackValidation';
import { nativeKind, inspectNative, assertCompatible } from './compatibility/inspect';
import { implicitServer } from './compatibility/modules';
import { capability } from './compatibility/bedrock';
import { requireAdapter } from './compatibility/target';
import { validateNative } from './loot/validate';
import { validateBlocks } from './blocks/package';
import { detectRoots,readNative } from './catalog';
import { PackReferences } from './references/export';
import { ReferenceGraph } from './references/graph';
import {validateLanguageFiles} from './native/languageFiles';
import { addonIcon } from './export/packIcon';
import {stockFormat,stockIcon,stockItem} from './items/overrides';
import { digest, projectFile, readBytes, resources, visibleName } from '../../files';
import { emitImports } from '../../vfs/scripts';

// A generated script module has no source UUID to reuse. Give each pack a
// stable, namespaced UUID without changing an existing manifest or module.
export const scriptUUID=(pack:string)=>generatedUUID('script',pack);
function generatedUUID(kind:string,pack:string) {
  const b = createHash('sha256').update('modlattice/'+kind+'/' + pack).digest();
  b[6] = (b[6] & 15) | 0x80;
  b[8] = (b[8] & 63) | 0x80;
  const hex = b.subarray(0,16).toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

async function compile(source: string, file: string) {
  const ts = await import('typescript');
  const result = ts.transpileModule(source, {
    fileName: file, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
  });
  const issue = result.diagnostics?.find(d => d.category === ts.DiagnosticCategory.Error);
  if (issue) throw new Error(file + ' · ' + ts.flattenDiagnosticMessageText(issue.messageText, '\n'));
  return Buffer.from(result.outputText);
}

type Files = Record<string, Uint8Array>;
// Bounds belong to the exported geometry. A model may be shared by several effects.
function widenEffects(bp:PackedFiles,rp:PackedFiles){
  if(!bp.effects.size)return;
  const radii=new Map<string,number>();
  for(const [id,geometry] of rp.bindings){
    const radius=bp.effects.get(id);
    if(radius)radii.set(geometry,Math.max(radius,radii.get(geometry)??0));
  }
  for(const [name,ids] of rp.models){
    if(!ids.some(id=>radii.has(id)))continue;
    const doc=documentJson(name,decode(rp.files[name]));
    for(const model of doc['minecraft:geometry']){
      const d=model.description,r=radii.get(d?.identifier);
      if(!r)continue;
      const [x,y,z]=Array.isArray(d.visible_bounds_offset)?d.visible_bounds_offset:[0,0,0];
      d.visible_bounds_width=Math.max(d.visible_bounds_width??0,2*(r+Math.max(Math.abs(x),Math.abs(z))));
      d.visible_bounds_height=Math.max(d.visible_bounds_height??0,2*(r+Math.abs(y)));
    }
    rp.files[name]=Buffer.from(JSON.stringify(doc));
  }
}

interface PackedFiles {
  effects:Map<string,number>;
  bindings:[string,string][];
  models:Map<string,string[]>;
  files:Files;
  icons:Set<string>;
  compiled:Map<string,string>;
  subpacks:ReturnType<typeof subpackInventory>;
  sets:Map<string,unknown>;
}
const zipFiles = (files: Files, reproducible:boolean) => new Promise<Uint8Array>((resolve, reject) => {
  const ordered=reproducible?Object.fromEntries(Object.keys(files).sort().map(name=>[name,files[name]])):files;
  zip(ordered, { level: 6, ...(reproducible ? {mtime:new Date(2000,0,1)} : {}) }, (error, data) => error ? reject(error) : resolve(data));
});
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

// Validate the exact native bytes going into the archive. Generated JS and
// script entry declarations exist only in the output, never in source files.
import {generatedBiomes} from './biomeAssets';
export async function preparePacks(project: ProjectInfo, version: string, runtime = false, sources?: Map<string, string>, review=false, request:PackageRequest='auto', signal?: AbortSignal) {
  requireAdapter(project);
  const target = targetContext({...project,version});
  if (!capability(target,'export').allowed) throw failure('errors.targetUnsupported');
  const entries = await resources(project.path, runtime, signal);
  const output=outputKind(request);
  let roots = await detectRoots(project, entries);
  const biomes=await generatedBiomes(project,roots);
  for(const path of biomes.keys())if(!entries.some(e=>e.path===path))entries.push({path,folder:false});
  const selected=new Map<string,WorldPack>();
  const memberHashes=new Map<string,string>();
  if (typeof request!=='string') {
    if (!roots.world || !request || runtime || !validUUID(request.packId) ||
        !['behavior','resource','addon'].includes(output)) throw failure('native.outputUnavailable');
    // Resolve the UUID against the saved world, never a directory supplied by a caller.
    const candidates:ReturnType<typeof worldMember>[]=[];
    for (const {path,folder} of entries) if (!folder && worldManifestPath.test(path)) {
      const doc=await readNative(project.path,path).catch(()=>undefined);
      if (!doc) continue;
      candidates.push(worldMember(path,doc.value));
      memberHashes.set(path,doc.hash);
    }
    const all=worldPackIndex(candidates),member=all.find(p=>p.id===request.packId.toLowerCase());
    if (!member || output!=='addon' && member.role!==output) throw failure('native.worldSelectMissing');
    selected.set(member.prefix,member);
    if (output==='addon') {
      const partner=all.find(p=>p.id===member.partner && p.partner===member.id);
      if (!partner) throw failure('native.worldSelectPair');
      selected.set(partner.prefix,partner);
    }
    roots={};
    for (const row of selected.values()) roots[row.role==='behavior'?'bp':'rp']=row.prefix;
  }
  const {world}=roots;
  const paired=roots.bp!==undefined && roots.rp!==undefined && roots.bp!==roots.rp;
  const randomSeed=output==='randomTemplate';
  if (!packageOutputs.includes(output) || runtime && output!=='auto' || (output==='template'||randomSeed) && !world ||
      output==='resource' && roots.rp===undefined || output==='behavior' && roots.bp===undefined)
    throw failure('native.outputUnavailable');
  const bp=output==='resource'?undefined:roots.bp;
  const rp=output==='behavior'?undefined:roots.rp;
  const contents:PackagePart[]=[];
  if (review) sources??=new Map<string,string>();
  // A version matrix must compare the same inputs, even for a target blocked
  // before zipping. Compare source digests, not version-dependent generated JS.
  function report() {
    const basis=review && sources ? digest(Buffer.from(JSON.stringify([project.metadataHash,request,
      packIcon?digest(Buffer.from(packIcon)):null,[...sources].sort(([a],[b])=>a<b?-1:a>b?1:0)]))) : undefined;
    return {...warnings.report(basis),contents};
  }
  const references = new PackReferences({bp,rp,world},new ReferenceGraph(target),selected.size?new Map():undefined);
  const warnings=new PackWarnings(review);
  const manifests:PackIdentity[]=[];
  if (runtime && world) throw failure('runtime.unsupported');
  if (projectType(project.type) === 'addon' && !paired) throw failure('errors.roots');
  // Bedrock reads pack_icon.png beside each manifest, not in the outer ZIP.
  const packIcon = !runtime && !world && !selected.size && paired
    ? await addonIcon(project).catch(error => warnings.capture('lattice/project.json', error, 'packIcon'))
    : undefined;
  let total = 0;
  if (paired && (output==='behavior'||output==='resource')) warnings.add({
    path:(bp??rp)+'manifest.json',field:[],code:'output',message:msg('native.singleSide',{role:bp?'BP':'RP'}),
  });
  async function pack(prefix: string, type: 'data' | 'resources' | 'world',
    embedded?:{member:EmbeddedPack;refs:PackReferences;rp?:string;parts:PackagePart[]}):Promise<PackedFiles> {
    const refs=embedded?.refs??references;
    const pairedRp=embedded?embedded.rp:rp;
    const input=embedded?.member.entries??entries;
    const terrains:TerrainSource[]=[];
    const storage:StoragePack=new Map();
    const files: Files = Object.create(null);
    const effects=new Map<string,number>(),bindings:[string,string][]=[],models=new Map<string,string[]>();
    // A default project swatch is not an instruction to replace native icons.
    // An explicitly selected project image still overrides both output icons.
    const generateIcon=packIcon && (project.image || !entries.some(e=>!e.folder && e.path.startsWith(prefix)
      && e.path.slice(prefix.length).toLowerCase()==='pack_icon.png'));
    if (packIcon && generateIcon) { files['pack_icon.png'] = packIcon; total+=packIcon.byteLength; }
    const loot = new Map<string, string[]>();
    const behaviors = new Map<string, { kind:string; doc:unknown }>();
    const recipes = new Set<string>();
    const entityIds = new Set<string>();
    const scriptSources = new Map<string,string>();
    const functions = new Map<string,string>();
    const sets=new Map<string,unknown>();
    const compiled = new Map<string,string>();
    const ids = new Set<string>();
    const icons = new Set<string>();
    const manifestPath=prefix+'manifest.json';
    let omittedWorldFiles=0;
    let manifestRead=false;
    const included: {entry: {path:string}; relative: string}[]=[];
    for (const entry of input) {
      signal?.throwIfAborted();
      if (entry.folder || !entry.path.startsWith(prefix)) continue;
      const relative = entry.path.slice(prefix.length);
      if (world && randomSeed && /^db\//i.test(relative)) {omittedWorldFiles++;continue;}
      if (generateIcon && relative.toLowerCase() === 'pack_icon.png') continue;
      if (!relative.split('/').every(visibleName) || /\.(mcaddon|mcpack|mctemplate|mcworld|zip|d\.ts)$/i.test(relative)) continue;
      if (!(world && relative.startsWith('db/')) && (relative.split('/').some(part => part.startsWith('.')) ||
        /^(?:sources|lattice|node_modules|__MACOSX)\//i.test(relative) ||
        /(?:^|\/)(?:package(?:-lock)?\.json|tsconfig[^/]*\.json|thumbs\.db|desktop\.ini)$|\.(?:map|psd|psb|kra|xcf|aseprite|ase|blend|bbmodel|tsbuildinfo|pem|pfx|key|7z|rar|bak|tmp|log)$/i.test(relative))) continue;
      included.push({entry,relative});
    }
    // Preload at most eight small members. Keep diagnostics, capacity checks,
    // hashing and output insertion in source order. A larger member still takes
    // the single-file path with its original limit and fresh ancestor checks.
    const batchSize=8;
    const load=async (name:string,limit:number)=>
      biomes.get(name)??await readBytes(await projectFile(project.path,name),limit);
    let batch:PromiseSettledResult<Buffer>[]=[];
    for(const [index,{entry,relative}] of included.entries()){
      signal?.throwIfAborted();
      let data:Buffer;
      if (embedded) {
        // Already read, bounded and hashed as part of the world snapshot.
        data=Buffer.from(embedded.member.bytes[entry.path]);
      } else {
        if(index%batchSize===0) {
          batch=await Promise.allSettled(included.slice(index,index+batchSize).map(row=>load(row.entry.path,1024*1024)));
          signal?.throwIfAborted();
        }
        const pending=batch[index%batchSize];
        try {
          if(pending.status==='fulfilled') data=pending.value;
          else if(pending.reason instanceof EditorError && pending.reason.detail.key==='errors.fileLimit')
            data=await load(entry.path,64*1024*1024);
          else throw pending.reason;
        }
        catch (error) { throw failure('errors.file', { path: entry.path, reason: diagnostic(error) }); }
        if (selected.size && relative==='manifest.json' && memberHashes.get(entry.path)!==digest(data)) throw failure('native.outputChanged');
        sources?.set(entry.path, digest(data));
        total += data.byteLength;
        if (total > 128 * 1024 * 1024) throw failure('errors.exportLimit');
      }
      if (type==='world') {files[relative]=data; continue;}
      const variant=type==='resources'?subpackLocation(entry.path,{rp:prefix}):undefined;
      const effective=variant?.relative??relative;
      const name = variant?relative:relative.replace(/\.ts$/i, '.js');
      try {
        if (variant?.unsafe) throw failure('native.subpackUnsafe',{file:relative});
        if (type==='resources' && relative.startsWith('subpacks/') && !variant) throw failure('native.subpackShape');
        if (Object.hasOwn(files, name)) throw failure('errors.sameOutput', { name });
        if (name==='manifest.json') manifestRead=true;
        if (type==='resources' && /^(?:textures\/.+\.(png|tga)|sounds\/.+\.(ogg|wav))$/i.test(effective))
          refs.add(entry.path,'',undefined);
        if (/^texts\/[a-z]{2,3}_[A-Z]{2}\.lang$/.test(effective)) refs.add(entry.path,'',undefined);
        if (type === 'data' && /^scripts\/.*\.[jt]s$/i.test(relative)) scriptSources.set(relative,decode(data));
        if (!variant && /\.ts$/i.test(relative)) {
          data = await compile(decode(data), relative);
          compiled.set(name, entry.path);
        }
        if (type==='data' && /^functions\/.*\.mcfunction$/i.test(relative)) {
          const text=decode(data);
          functions.set(entry.path,text);
          refs.add(entry.path,text,undefined);
        }
        if (type==='data' && /^structures\/.+\.mcstructure$/i.test(relative)) {
          const {view,text}=readStructure(data);
          warnings.collect(entry.path,validateDocument('structure',view,target,undefined,undefined,relative));
          refs.add(entry.path,text,view);
        }
        if (/\.json$/i.test(relative)) {
          const text = decode(data);
          const doc = documentJson(relative,text);
          refs.add(entry.path,text,doc);
          const entity=doc?.['minecraft:entity']?.description,client=doc?.['minecraft:client_entity']?.description;
          const radius=entity?.properties?.['modlattice:radius']?.default;
          if(Number.isInteger(radius)&&radius>0&&radius<=64)effects.set(entity.identifier,radius);
          if(client?.geometry?.default)bindings.push([client.identifier,client.geometry.default]);
          if(Array.isArray(doc?.['minecraft:geometry']))models.set(name,doc['minecraft:geometry'].map((m:unknown)=>
            object(m)&&object(m.description)?String(m.description.identifier):''));
          const kind = nativeKind(effective, type === 'data');
          if (kind==='textureSet' && !variant) sets.set(relative,doc?.['minecraft:texture_set']);
          if (kind === 'behaviorController' || kind === 'behaviorAnimation') behaviors.set(relative,{kind,doc});
          else if (kind && kind !== 'manifest') warnings.collect(entry.path,validateDocument(kind,doc,target,recipes,undefined,effective));
          if(type==='data'&&effective.startsWith('blocks/')&&doc?.['minecraft:block']){
            data=projectStorage(storage,doc,text,entry.path)??data;
          }
          if(kind==='dimension'){
            const config=dimensionTerrain(doc);
            if(config){
              validateTerrain(doc,'bedrock');
              const info=dimensionInfo(doc);
              terrains.push({id:String(info.id),min:info.bounds![0],config});
              data=Buffer.from(patch(text,[dimensionRoot,terrainKey],undefined));
            }
          }
          const registry=kind==='entity'?'minecraft:entity':kind==='appearance'&&/^spawn_rules\//i.test(relative)?'minecraft:spawn_rules':
            kind==='appearance'&&/^entity\//i.test(relative)?'minecraft:client_entity':undefined;
          // RP may include alternative descriptions with the same identifier and different min_engine_version.
          if(registry && registry!=='minecraft:client_entity' && doc?.[registry]){
            const id=doc[registry].description?.identifier;
            if(entityIds.has(registry+'/'+id))throw failure('errors.duplicateId',{id});
            entityIds.add(registry+'/'+id);
          }
          if (type === 'data' && /^(loot_tables|entities|blocks)\//.test(relative)) validateNative(relative, doc, version, loot);
          if (isMotion(kind)) {
            const table = isController(kind) ? doc?.animation_controllers : doc?.animations;
            if (!object(table)) throw failure('errors.animations');
            for (const [id, clip] of Object.entries(table)) {
              if (!object(clip)) throw failure('errors.animations');
              if (!variant && ids.has(id)) throw failure('errors.duplicateId', { id });
              if (!variant) ids.add(id);
            }
          }
          if (type === 'resources' && /^particles\//i.test(effective)) {
            const id = doc.particle_effect.description.identifier;
            if (!variant && ids.has(id)) throw failure('errors.duplicateId', { id });
            if (!variant) ids.add(id);
          }
          if (type === 'data' && relative.startsWith('items/')) {
            const item = doc['minecraft:item'];
            const id = item?.description?.identifier;
            if (!id || ids.has(id)) throw failure('errors.identifierMissing');
            ids.add(id);
            const icon = iconKey(item.components?.['minecraft:icon']);
            if (!stockIcon(stockFormat(stockItem(target,id),doc.format_version),icon)) {
              if (pairedRp !== undefined && !icon) throw failure('errors.bindIcon');
              if (icon) icons.add(icon);
            }
          }
        }
        files[name] = data;
      } catch (error) {
        if (review) warnings.capture(entry.path,error,effective==='texts/languages.json'?'LANGFILES103':'file');
        else if (/\.(?:json|mcstructure)$/i.test(relative)) throw failure('errors.file',{path:embedded?entry.path:relative,reason:diagnostic(error)});
        else throw error;
      }
    }
    if (type==='world') {
      const parts:PackagePart[]=[];
      for (const group of embeddedGroups(files)) {
        const bp=group.behavior?.prefix,rp=group.resource?.prefix;
        // These packs are not associated with the outer editor's ownership or import metadata.
        const refs=new PackReferences({bp,rp},new ReferenceGraph(target),new Map());
        const behavior=group.behavior && await pack(group.behavior.prefix,'data',{member:group.behavior,refs,rp,parts});
        const resource=group.resource && await pack(group.resource.prefix,'resources',{member:group.resource,refs,rp,parts});
        await validatePair(bp,rp,behavior,resource,refs);
        if (behavior && bp) for (const [path,data] of Object.entries(behavior.files)) files[bp+path]=data;
        if (resource && rp) for (const [path,data] of Object.entries(resource.files)) files[rp+path]=data;
      }
      const generated=(output==='template'||randomSeed) && !Object.hasOwn(files,'manifest.json');
      if (generated) {
        const identity=await templateIdentity(project.path) ?? digest(Buffer.from(files['level.dat']??[]));
        const seed=randomSeed?'random-world':'world';
        makeTemplate(files,target,project.name,generatedUUID(seed,identity),generatedUUID(seed+'-module',identity),warnings,randomSeed);
      } else if (randomSeed) setRandomSeed(files,warnings);
      const summary=checkWorld(files,target,warnings);
      if (parts.length) {
        summary.scripts=parts.reduce((n,p)=>n+(p.scripts??0),0);
        summary.compiled=parts.reduce((n,p)=>n+(p.compiled??0),0);
      }
      if (randomSeed && omittedWorldFiles) summary.omittedWorldFiles=omittedWorldFiles;
      if (generated) summary.generated=true;
      if (summary.role==='template' && output==='addon') throw failure('native.outputUnavailable');
      contents.push(summary);
      return {files,icons,compiled,subpacks:[],sets,effects,bindings,models};
    }
    if ((!review || files['texts/languages.json'] || !input.some(e=>e.path===prefix+'texts/languages.json')))
      validateLanguageFiles(files,prefix,target,warnings);
    let text=files['manifest.json'] && decode(files['manifest.json']);
    const source=text ? strictJson(text) : undefined;
    const {header,modules,dependencies=[]}=source??{};
    const required=header?.min_engine_version;
    const engine = Array.isArray(required) ? required.join('.') : required;
    const valid=!!header?.uuid && Array.isArray(modules) && modules.some(m => m?.type === type || type==='data' && m?.type==='script') &&
      Array.isArray(dependencies) && !!versionNumber(engine);
    if (!manifestRead) warnings.capture(manifestPath,failure('errors.noManifest',{prefix}),'manifest');
    else if (text && !valid) warnings.capture(manifestPath,failure('errors.manifest',{prefix}),'manifest');
    for (const [path,source] of functions) {
      try {
        for (const d of validateFunction(source,target,valid?engine:undefined)) warnings.add({path,code:d.code??'command',
          line:d.startLine,field:[],message:d.reason??d.message});
      } catch (error) {
        if (!review) throw failure('errors.file',{path,reason:diagnostic(error)});
        warnings.capture(path,error,'command');
      }
    }
    for (const [path,{kind,doc}] of behaviors) {
      try { warnings.collect(prefix+path,validateDocument(kind,doc,target,undefined,valid?engine:undefined)); }
      catch (error) {
        if (!review) throw failure('errors.file', { path, reason:diagnostic(error) });
        warnings.capture(prefix+path,error,kind);
      }
    }
    if (type==='data' && valid) {
      for(const path of Object.keys(files))if(/^scripts\/.*\.js$/i.test(path)){
        const source=decode(files[path]);
        const output=emitImports(source,path,name=>Object.hasOwn(files,name));
        if(output!==source)files[path]=Buffer.from(output);
      }
      const script = modules.find((m:unknown) => readValue(m,'type') === 'script');
      if(terrains.length)installTerrain(files,script?.entry??'scripts/main.js',terrains);
      const projected=await installStorage(storage,files,script?.entry??'scripts/main.js',version,text);
      if(projected!==undefined)files['manifest.json']=Buffer.from(text=projected);
      const scripts = Object.keys(files).filter(p => /^scripts\/.*\.js$/.test(p));
      for (const [index,m] of modules.entries()) if (m?.type==='script' && typeof m.entry==='string' && !Object.hasOwn(files,m.entry)) {
        if (!review) throw failure('errors.entry',{path:m.entry});
        warnings.block({path:manifestPath,field:['modules',index,'entry'],message:msg('errors.entry',{path:m.entry}),code:'script'});
      }
      if (scripts.length && !script && projected===undefined && (embedded || selected.size)) {
        warnings.add({path:manifestPath,field:['modules'],code:'script',message:msg('native.worldScriptDormant')});
      } else if (scripts.length && !script) {
        if (!files['scripts/main.js']) warnings.capture(manifestPath,failure('errors.scriptEntry'),'script');
        else {
          text = patch(text, ['modules', modules.length], { uuid: scriptUUID(header.uuid), type: 'script', version: [1, 0, 0],
            language: 'javascript', entry: 'scripts/main.js' });
          const dependency = projected===undefined&&implicitServer(target,{modules,dependencies},true);
          if (dependency) text = patch(text, ['dependencies', dependencies.length], dependency);
          files['manifest.json'] = Buffer.from(text);
        }
      }
    }
    const manifest=text ? strictJson(text) : undefined;
    if (manifest) {
      const identity=packIdentity(manifestPath,manifest);
      if (selected.size && selected.get(prefix)?.id!==identity.id) throw failure('native.outputChanged');
      if (!embedded) manifests.push(identity);
      const api=Array.isArray(manifest.dependencies) && manifest.dependencies.find((d:unknown)=>readValue(d,'module_name')==='@minecraft/server');
      (embedded?.parts??contents).push({role:type==='resources'?'resource':'behavior',files:Object.keys(files).length,
        ...(selected.size?{packId:identity.id}:{}),
        bytes:Object.values(files).reduce((n,b)=>n+b.byteLength,0),version:identity.version,
        ...(versionNumber(engine)?{engine}:{}),dependencies:identity.dependencies.length,
        ...(type==='data'?{scripts:scriptSources.size,compiled:compiled.size}:{}),
        ...(api && typeof api.version==='string' && /^\d+\.\d+\.\d+(?:-beta)?$/.test(api.version)?{scriptApi:api.version}:{})});
    }
    // World validation checks the final inner manifests and their activation lists together.
    const checks = manifest&&!embedded?inspectNative('manifest',manifest,target):[];
    if (type==='resources' && Object.keys(files).some(renderingFile)) {
      validateTextureLayers(prefix,sets,files,warnings);
      if (manifest) {
        const info=renderingInfo(manifest,target,manifestPath,'');
        const hint=renderingHint(info);
        if (hint && !info.pbr) warnings.add({path:info.path,field:['capabilities'],code:'native',message:hint});
      }
    }
    const blocked = checks.find(i=>i.level==='error' || runtime && i.code==='experiment');
    if (runtime && blocked) throw failure('runtime.api',{reason:blocked.message});
    if (!review) assertCompatible(checks);
    warnings.collect(manifestPath,checks);
    if (scriptSources.size && valid && (!embedded&&!selected.size || modules.some((m:unknown)=>readValue(m,'type')==='script'))) {
      try {
        await validateScripts(target,text,scriptSources,false,review?(file,issue)=>
          warnings.block({path:prefix+file,field:[],code:'script',line:issue.line,message:issue.message}):undefined);
      }
      catch (error) {warnings.capture(manifestPath,error,'script');}
    }
    const subpacks=type==='resources'?subpackInventory(manifest,'',Object.keys(files)):[];
    for (const row of subpacks) if (!row.declared && row.sample)
      warnings.add({path:prefix+row.sample,code:'subpack',field:[],message:msg('native.subpackUnknown',{folder:row.folder})});
    return {files,icons,compiled,subpacks,sets,effects,bindings,models};
  }

  async function validatePair(bp:string|undefined,rp:string|undefined,behavior:PackedFiles|undefined,
    resource:PackedFiles|undefined,references:PackReferences) {
    const findings=graphFindings(references.graph,({path,field,message})=>warnings.add({path,field,message,code:'reference'}));
    for (const finding of findings) if (finding.level==='error') warnings.block({...finding,code:'reference'});
    if (behavior) {
      try {validateBlocks(behavior.files,resource?.files,target,{warnings,bp:bp!,rp});}
      catch (error) {warnings.capture(bp!+'manifest.json',error,'block');}
    }
    if (behavior && resource) {
      widenEffects(behavior,resource);
      try {await references.validate(project.path,resource.files,behavior.icons,review?warnings:undefined);}
      catch (error) {warnings.capture(rp!+'manifest.json',error,'reference');}
    }
    if (resource?.subpacks.length) await validateSubpacks(project.path,rp!,resource,references.graph,behavior,target,warnings);
    return findings;
  }
  if (world) {
    const {files}=await pack('','world');
    return {template:files,report:report()};
  }
  const behavior = bp === undefined ? undefined : await pack(bp, 'data');
  const resource = rp === undefined ? undefined : await pack(rp, 'resources');
  for (const issue of packLinks(manifests)) {
    if (issue.level==='error') warnings.block(issue);
    else warnings.add(issue);
  }
  const findings=await validatePair(bp,rp,behavior,resource,references);
  if (!behavior && !resource) throw failure('errors.noPack');
  return { bp, rp, behavior, resource, entries, findings, report:report() };
}

export async function buildPackage(project: ProjectInfo, version: string, reproducible=false, review=false, request:PackageRequest='auto') {
  // Approval and commit must agree across ZIP timestamp boundaries, including inner packs.
  const archive=(files:Files)=>zipFiles(files,reproducible);
  const output=outputKind(request);
  const { template, behavior, resource, report } = await preparePacks(project,version,false,undefined,review,request);
  if (template) {
    const extension=report.contents[0].role==='template'?'mctemplate':'mcworld';
    const bytes=await archive(template);
    if (output==='addon') return {extension:'mcaddon',bytes:await archive({'World.mcworld':bytes}),report};
    return {extension,bytes,report};
  }
  if (behavior && resource) {
    return { extension: 'mcaddon', report, bytes: await archive({
      'BP.mcpack': await archive(behavior.files), 'RP.mcpack': await archive(resource.files),
    }) };
  }
  const single = behavior ?? resource;
  if (!single) throw failure('errors.noPack');
  const bytes=await archive(single.files);
  if (output==='addon') return {extension:'mcaddon',bytes:await archive({[behavior?'BP.mcpack':'RP.mcpack']:bytes}),report};
  return {extension:'mcpack',bytes,report};
}
