import { array, read, record, text as textValue } from '../../serialization/values';
import { inspectNative } from './compatibility/inspect';
import {geometryRecords,geometryBody} from './native/geometry';
import { context, requireAdapter } from './compatibility/target';
import { checkTrade } from './trade/diagnostics';
import { tradeReferences } from './trade/references';
import { references } from './loot/references';
import { checkRecipe } from './recipes/diagnostics';
import { msg, failure, diagnostic } from '../../i18n';
import { projectType } from './projectTypes';
import { emptyTable, loadLanguages, resolveLabel } from './localization';
import { editorName, initialTree, validateTree } from './folders';
import { isGeneratedAttachment } from './attachmentTemplate';
import path from 'node:path';
import type { ProjectInfo, Resource } from '../../api';
import { iconKey, itemTags, object, strictJson, documentJson, type Catalog, type Entry, type Kind, type Roots } from './bedrock';
import { classifyNative, isNative, namedIds, profile, rootKey } from './native/registry';
import { commandMessage, functionIssues } from './native/commands';
import { stateSchema,waterRule } from './blocks/state';
import { canonicalNative, memberships, nativeLinks, spawnFilters } from './native/links';
import {uiDefinitions} from './native/interface';
import { graphFindings } from './native/graph';
import { packIdentity,packLinks,packVersion } from './native/manifest';
import {worldManifestPath,worldMember,worldPackIndex} from './native/worldPacks';
import {subpackLocation,subpackInventory} from './native/subpacks';
import { renderingInfo,renderingHint,renderingFile } from './native/renderManifest';
import { ReferenceGraph } from './references/graph';
import { scan } from './references/scan';
import { metadataFolder, missing, projectFile, resources, safeName } from '../../files';
import { readDisk } from './editor/disk';
import { textureFile, textureOutput, validDimensions } from '../../texture';
import {atlasImages} from './compatibility/catalogKeys';
import { hasGameName, isController, isMotion } from './compatibility/resources';
import { aliases as controllerAliases } from './controllers/model';
import { entityLinks } from './entities/diagnostics';
import { animationOwner, eventReferences, linkIssues } from './controllers/binding';
import { animationTrigger } from './animationLinks';
import { particleReferences } from './particles/diagnostics';

import {linkBiomes} from './biomeAssets';

export async function readNative(root: string, relative: string) {
  const disk = await readDisk(await projectFile(root, relative));
  return { hash: disk.hash, text: disk.content, value: relative.endsWith('.mcfunction') ? undefined : documentJson(relative,disk.content) };
}
export async function readImports(root: string) {
  try {
    const disk = await readDisk(path.join(await metadataFolder(root), 'imports.json'));
    const value = strictJson(disk.content);
    if (!object(value) || !object(value.files) || value.version !== 1) throw failure('errors.importFormat');
    for (const rule of Object.values(value.files)) {
      if (!object(rule) || typeof rule.name!=='string' || typeof rule.source!=='string' || !safeName(rule.name) || !safeName(rule.source)
        || typeof rule.output!=='string' || typeof rule.sourceHash!=='string'
        || !/^[a-f0-9]{64}$/.test(rule.output) || !/^[a-f0-9]{64}$/.test(rule.sourceHash)) throw failure('errors.importCorrupt');
      if (rule.kind === 'texture') {
        if (!validDimensions(rule.originalSize)) throw failure('errors.originalSize');
        if (typeof rule.scale!=='number' || rule.algorithm!=='nearest' && rule.algorithm!=='bilinear' && rule.algorithm!=='bicubic') throw failure('errors.sampling');
        textureOutput(rule.originalSize, rule.scale, rule.algorithm, 'stored');
      }
    }
    return { text: disk.content, hash: disk.hash, files: value.files as Catalog['imports'] };
  } catch (error) {
    if (!missing(error)) throw error;
    return { text: '{"version":1,"files":{}}\n', hash: null, files: {} as Catalog['imports'] };
  }
}

export async function detectRoots(project: ProjectInfo, files: Resource[], signal?: AbortSignal): Promise<Roots> {
  if (projectType(project.type) === 'world') return { world: true };
  if(project.generatedPacks)return {bp:projectType(project.type)==='resource'?undefined:'BP/',
    rp:projectType(project.type)==='behavior'?undefined:'RP/'};
  const dirs = new Set(files.filter(f => f.folder).map(f => f.path));
  const names = new Set(files.filter(f => !f.folder).map(f => f.path));
  if (projectType(project.type) === 'native' && (names.has('level.dat') || names.has('world_behavior_packs.json'))) return { world: true };
  const modules = new Map<string, string[]>();
  // Prefer explicit BP/RP, otherwise require a unique manifest for each role.
  for (const file of names) {
    signal?.throwIfAborted();
    if (!/^(?:[^/]+\/)?manifest\.json$/i.test(file)) continue;
    const prefix = file.slice(0, -'manifest.json'.length);
    const data = await readNative(project.path, file).catch(() => undefined);
    if (!Array.isArray(data?.value?.modules)) continue;
    for (const m of data.value.modules) {
      if (!m?.type) continue;
      const paths = modules.get(m.type) ?? [];
      if (!paths.includes(prefix)) paths.push(prefix);
      modules.set(m.type, paths);
    }
  }
  if (projectType(project.type) === 'native' && modules.get('world_template')?.includes('')) return { world: true };
  function pack(name: string, module: string, signals: string[]) {
    const existing = [...dirs].find(d => d.toUpperCase() === name);
    if (existing) return existing + '/';
    const candidates = module==='data' && modules.has('script')
      ? [...new Set([...(modules.get('data')??[]),...modules.get('script')!])] : modules.get(module);
    if (candidates) return candidates.length === 1 ? candidates[0] : undefined;
    if (signals.some(d => dirs.has(d)) && !modules.size) return '';
  }
  const roots: Roots = {};
  if (projectType(project.type) !== 'resource') roots.bp = pack('BP', 'data', ['items', 'blocks', 'entities', 'recipes', 'scripts', 'loot_tables', 'trading',
    'features','feature_rules','worldgen','shapes','structures','functions','dialogue','cameras','item_catalog','dimensions']);
  if (projectType(project.type) !== 'behavior') roots.rp = pack('RP', 'resources', ['textures', 'models', 'sounds', 'attachables', 'animations', 'particles',
    'fogs','atmospherics','water','color_grading','lighting','block_culling','pbr','point_lights','local_lighting','cubemaps','shadows','ui']);
  if (!modules.size && projectType(project.type)!=='behavior' &&
    ['blocks.json','biomes_client.json','sounds.json'].some(file=>names.has(file))) roots.rp??='';
  if (!modules.size && dirs.has('biomes')) {
    // A loose biomes/ folder can be on either side. Use the actual root keys.
    for (const file of names) if (/^biomes\/.*\.json$/.test(file)) {
      signal?.throwIfAborted();
      const doc=(await readNative(project.path,file).catch(()=>undefined))?.value;
      if (doc?.['minecraft:biome'] && projectType(project.type)!=='resource') roots.bp ??= '';
      if (doc?.['minecraft:client_biome'] && projectType(project.type)!=='behavior') roots.rp ??= '';
      if (roots.bp!==undefined || roots.rp!==undefined) break;
    }
  }
  return roots;
}

export function classify(file: string, roots: Roots): Kind | undefined {
  if (roots.world) {
    if (/^world_(behavior|resource)_packs\.json$|^(behavior|resource)_packs\/[^/]+\/manifest\.json$/.test(file)) return 'packs';
    if (/^(manifest\.json|levelname\.txt|level\.dat|world_icon\.jpeg|world_icon\.png)$/.test(file)) return 'config';
    if (/^(structures|maps|db)\//.test(file) || /\.(mcstructure|png)$/.test(file)) return 'map';
    return;
  }
  if (roots.bp !== undefined && file.startsWith(roots.bp)) {
    const name = file.slice(roots.bp.length);
    const native=classifyNative(name,'bp');
    if (native) return native;
    if (/\.(js|ts|mjs|cjs)$/i.test(name)) return 'script';
    if (/\.json$/i.test(name)) {
      if (name.startsWith('items/')) return 'item';
      if (name.startsWith('blocks/')) return 'block';
      if (/^animation_controllers\//i.test(name)) return 'behaviorController';
      if (/^animations\//i.test(name)) return 'behaviorAnimation';
      if (name.startsWith('entities/')) return 'entity';
      if (name.startsWith('spawn_rules/')) return 'appearance';
      if (name.startsWith('loot_tables/')) return 'loot';
      if (name.startsWith('trading/')) return 'trade';
      if (name.startsWith('recipes/')) return 'recipe';
    }
  }
  if (roots.rp !== undefined && file.startsWith(roots.rp)) {
    const name = file.slice(roots.rp.length);
    const native=classifyNative(name,'rp');
    if (native) return native;
    if (/^textures\/.*\.(?:png|tga)$/i.test(name)) return 'texture';
    if (/^sounds\/.*\.(ogg|wav)$/i.test(name)) return 'audio';
    if (/^models\/.*\.json$/i.test(name)) return 'model';
    if (/^animation_controllers\/.*\.json$/i.test(name)) return 'controller';
    if (/^animations\/.*\.json$/i.test(name)) return 'animation';
    if (/^particles\/.*\.json$/i.test(name)) return 'particle';
    if (/^(?:(?:textures|sounds|entity|attachables|render_controllers)\/.*|blocks|sounds|manifest)\.json$/i.test(name)) return 'appearance';
  }
}

import { geometry, geometryId, modelInfo, terrainFile, terrainFiles, terrainPath } from './blocks/materials';

export function indexJson(entry: Entry, value: unknown, relative?:string) {
  const kind = entry.kind;
  if (isNative(kind)) {
    const info=profile(kind);
    const name=relative ?? entry.path.slice(Math.max(0,entry.path.indexOf(info.directory+'/')));
    entry.nativeIds=namedIds(kind,value,name);
    entry.id=entry.nativeIds[0];
    entry.nativeRoot=rootKey(kind,value);
    const fields=record(value);
    if(kind==='uiScreen'&&typeof fields.namespace==='string'){
      entry.uiNamespace=fields.namespace;
      entry.uiControls=[...uiDefinitions(kind,value)].filter(([,key])=>!read(value,key,'anim_type')).map(([id])=>id);
    }
    if (entry.id && !info.file) entry.label=entry.id;
    if (typeof fields.format_version==='string') entry.format=fields.format_version;
    if (kind==='soundEvents' && object(fields.block_sounds)) entry.blockSoundIds=Object.keys(fields.block_sounds);
    const sounds=read(value,'individual_named_sounds','sounds');
    if (kind==='soundEvents' && object(sounds)) entry.namedSoundIds=Object.keys(sounds);
    if (kind==='soundDefinitions' && object(fields.sound_definitions)) entry.soundIds=Object.keys(fields.sound_definitions);
    if (kind==='structure' && Array.isArray(fields.size) && fields.size.every(n=>typeof n==='number') &&
        typeof fields.entities==='number') entry.structure={size:fields.size,palette:array(fields.palette).length,
      entities:fields.entities,connectors:array(fields.connectors).length};
    entry.nativeLinks=nativeLinks(kind,value,name);
    if (kind==='biome') entry.biomeTags=[...new Set(memberships(value).map(m=>m.id))];
    return;
  }
  if (!object(value)) throw failure('errors.jsonObject');
  if (kind === 'loot' || kind === 'block' || kind === 'entity') entry.lootRefs = references(value);
  if (kind === 'entity' || kind === 'appearance') {
    const owner = animationOwner(value, kind === 'entity' ? 'bp' : 'rp');
    if (owner) {
      entry.animationOwner = owner;
      entry.animationRefs = owner.animations;
    }
  }
  if (kind === 'entity') entry.tradeRefs = tradeReferences(value);
  if (kind === 'trade') {
    entry.id = entry.path.slice(entry.path.indexOf('trading/'));
    entry.label = entry.id.slice('trading/'.length,-5);
    if (typeof value.format_version === 'string') entry.format = value.format_version;
  } else if (kind === 'loot') {
    entry.id = entry.path.slice(entry.path.indexOf('loot_tables/'));
    entry.label = entry.id.slice('loot_tables/'.length, -5);
  } else if (kind === 'model') {
    const models=geometryRecords(value).filter(g=>typeof g.id==='string');
    entry.geometry = models.map(g=>g.id);
    entry.id = entry.geometry?.[0];
    entry.models = Object.fromEntries(models.map(g=>[g.id,modelInfo(geometryBody(g),textValue(value.format_version),g.key,g.base)]));
  } else if (isController(kind)) {
    if (!object(value.animation_controllers)) throw failure('ac.shape');
    const controllers=value.animation_controllers;
    const states=(id:string)=>Object.values(record(read(controllers,id,'states')));
    entry.controllers = Object.keys(controllers);
    entry.controllerAliases=Object.fromEntries(entry.controllers.map(id=>[id,controllerAliases(controllers[id])]));
    if(kind==='controller')entry.controllerEffects=Object.fromEntries(entry.controllers.map(id=>{
      return [id,Object.fromEntries(['particle_effects','sound_effects'].map(key=>[key,states(id).flatMap(s=>
        array(read(s,key)).map(r=>typeof r==='string'?r:read(r,'effect')).filter(v=>typeof v==='string'))]))];
    }));
    if(kind==='behaviorController')entry.animationEvents=Object.fromEntries(entry.controllers.map(id=>[id,eventReferences(
      states(id).flatMap(s=>[read(s,'on_entry'),read(s,'on_exit')]))]));
    entry.id = entry.controllers[0];
    if (typeof value.format_version === 'string') entry.format = value.format_version;
  } else if (kind === 'animation' || kind === 'behaviorAnimation') {
    if (!object(value.animations)) throw failure('errors.animations');
    entry.animations = Object.keys(value.animations);
    entry.id = entry.animations[0];
    if (kind === 'animation') entry.animationBones = Object.fromEntries(entry.animations.map(id =>
      [id, Object.keys(record(read(value.animations,id,'bones')))]));
    else entry.animationEvents = Object.fromEntries(entry.animations.map(id =>
      [id, eventReferences(Object.values(record(read(value.animations,id,'timeline'))))]));
    if (typeof value.format_version === 'string') entry.format = value.format_version;
  } else if (kind === 'particle') {
    const description = record(read(value,'particle_effect','description'));
    if (typeof description?.identifier !== 'string') throw failure('errors.noId', { kind: msg('kind.particle') });
    entry.id = entry.label = description.identifier;
    if (typeof value.format_version === 'string') entry.format = value.format_version;
    const texture = read(description,'basic_render_parameters','texture');
    if (typeof texture === 'string') entry.particleTexture = texture;
    entry.particleRefs = particleReferences(record(read(value,'particle_effect','events')));
  } else if (kind === 'appearance') {
    const description = (name:string)=>{
      const row=read(value,'minecraft:'+name,'description');
      return object(row)?row:undefined;
    };
    const client = description('client_entity');
    const spawn=description('spawn_rules');
    if (spawn) entry.nativeLinks=spawnFilters(value);
    if(!spawn && !value['minecraft:attachable'] && typeof client?.identifier==='string' && /(?:^|\/)entity\//i.test(entry.path))
      entry.entityPart={kind:'client',id:client.identifier};
    if(!client && typeof spawn?.identifier==='string' && /(?:^|\/)spawn_rules\//i.test(entry.path))
      entry.entityPart={kind:'spawn',id:spawn.identifier};
    if(object(value.render_controllers))entry.renderIds=Object.keys(value.render_controllers);
    if(object(value.sound_definitions))entry.soundIds=Object.keys(value.sound_definitions);
    const model=read(client,'geometry','default'), skin=read(client,'textures','default');
    if (typeof client?.identifier === 'string' && typeof model === 'string' && typeof skin === 'string') {
      entry.clientModel = { identifier: client.identifier, geometry:model, texture:skin };
    }
    const desc = description('attachable');
    if (typeof desc?.identifier==='string') entry.attachableId=desc.identifier;
    const look=desc??client;
    if (object(look?.geometry) && object(look?.textures)) entry.modelBindings={
      geometry:Object.values(look.geometry).filter((v):v is string=>typeof v==='string'),
      textures:Object.fromEntries(Object.entries(look.textures).filter((pair):pair is [string,string]=>typeof pair[1]==='string')),
    };
    const references = (desc ?? client)?.animations;
    if (object(references)) {
      if (desc) entry.animationTriggers = Object.fromEntries(Object.keys(references)
        .map(alias => [alias, animationTrigger(desc, alias).trigger]));
    }
    const refs = (desc ?? client)?.particle_effects;
    if (object(refs)) entry.particleRefs = Object.values(refs).filter((v): v is string => typeof v === 'string');
    const material = read(look,'materials','default');
    if (typeof material === 'string') entry.defaultMaterial = material;
    const mesh=read(desc,'geometry','default'), skinTexture=read(desc,'textures','default');
    if (desc && typeof mesh === 'string' && typeof skinTexture === 'string') {
      entry.attachment = {
        items: object(desc.item) ? Object.keys(desc.item) : typeof desc.identifier==='string'?[desc.identifier]:[],
        geometry:mesh, texture:skinTexture,
      };
    }
  } else {
    const key = kind === 'recipe' ? Object.keys(value).find(k => k.startsWith('minecraft:recipe_')) : 'minecraft:' + kind;
    const data = record(key && value[key]);
    const description = record(data.description), components = record(data.components);
    if (typeof description.identifier !== 'string') throw failure('errors.noId', { kind: key || msg('kind.recipe') });
    entry.id = description.identifier;
    if (kind === 'block') {
      entry.blockStates=stateSchema(description);
      const direction=record(read(description,'traits','minecraft:placement_direction'));
      const position=record(read(description,'traits','minecraft:placement_position'));
      const states=[...array(direction.enabled_states),...array(position.enabled_states)]
        .filter((k):k is string=>typeof k==='string'&&entry.blockStates!.some(d=>d.name===k));
      const offset=Number(direction.y_rotation_offset??0);
      if(states.length&&[0,90,180,270].includes(offset))entry.blockPlacement={states,offset};
      if(waterRule(data,textValue(value.format_version)))entry.blockWater=true;
      if (array(data.permutations).length || ['traits','states','properties'].some(k=>Object.keys(record(description[k])).length))
        entry.blockDynamic=true;
      const visual = ['minecraft:geometry', 'minecraft:material_instances', 'minecraft:item_visual',
        'minecraft:transformation', 'minecraft:light_emission'];
      entry.blockVisual = Object.fromEntries(visual.filter(k => components[k] !== undefined)
        .map(k => [k, components[k]]));
      const list = [data,...array(data.permutations)];
      entry.blockModels = list.flatMap(p => [read(p,'components',geometry),read(p,'components','minecraft:item_visual','geometry')])
        .filter(v => v !== undefined).map(geometryId);
    }
    const name = read(components,'minecraft:display_name','value');
    entry.label = typeof name === 'string' ? name : entry.id!;
    if (typeof value.format_version === 'string') entry.format = value.format_version;
    if (kind === 'item') {
      entry.icon = iconKey(components['minecraft:icon']);
      entry.itemTags = itemTags(data.components);
    }
  }
}

export const atlasPath = (rp: string) => rp + 'textures/item_texture.json';
export const texturePath = (rp: string, relative: string, available?:{has:(file:string)=>boolean}) =>
  textureFile(rp+relative,available && (p=>available.has(p)));

export async function readCatalogTree(root: string): Promise<Pick<Catalog, 'tree' | 'treeHash' | 'treeError'>> {
  try {
    const disk = await readDisk(path.join(await metadataFolder(root), 'folders.json'));
    return { tree: validateTree(strictJson(disk.content)), treeHash: disk.hash };
  } catch (error) {
    return { tree: initialTree(), treeHash: null, ...(!missing(error) && { treeError: msg('errors.tree') }) };
  }
}

export async function buildCatalog(project: ProjectInfo, entries?: Resource[], signal?: AbortSignal, index?: import('./references').ReferenceIndex): Promise<Catalog> {
  requireAdapter(project);
  const list = entries ?? await resources(project.path, false, signal);
  const roots = index?.roots ?? await detectRoots(project, list, signal);
  const native = (file:string) => index?.native(file) ?? readNative(project.path,file);
  signal?.throwIfAborted();
  const catalog: Catalog = { roots, target:context(project), languages: emptyTable(), ...await readCatalogTree(project.path), objects: [], warnings: [], imports: {}, icons: Object.create(null), terrain: Object.create(null), terrainHash: null, importsHash: null, atlasHash: null };
  if (catalog.treeError) catalog.warnings.push(catalog.treeError);
  if (!roots.world && roots.bp === undefined && roots.rp === undefined) {
    catalog.warnings.push(msg('errors.pack'));
  }
  if (roots.rp !== undefined || roots.bp !== undefined) {
    try {
      const rules = await readImports(project.path);
      catalog.imports = rules.files;
      catalog.importsHash = rules.hash;
    } catch { catalog.warnings.push(msg('errors.importFile')); }
  }
  try { catalog.languages = await loadLanguages(project.path, roots, list, signal); }
  catch (e) {
    signal?.throwIfAborted();
    catalog.languages.error = diagnostic(e);
    catalog.warnings.push(msg('errors.table', { reason: catalog.languages.error }));
  }
  if (!roots.world && roots.bp!==undefined && roots.rp!==undefined) {
    try {catalog.behaviorLanguages=await loadLanguages(project.path,{bp:roots.bp},list,signal);}
    catch(e) {
      signal?.throwIfAborted();
      const error=diagnostic(e);
      catalog.behaviorLanguages={...emptyTable(),error};
      catalog.warnings.push(msg('errors.file',{path:roots.bp+'texts/',reason:error}));
    }
  }
  const seen = new Map<string, Entry>();
  const products = new Map<Entry,string>();
  const graph=index?.graph ?? new ReferenceGraph(project);
  const controllers = new Map<Entry, Record<string, unknown>>();
  const attachmentSources=new Map<Entry,Record<string,unknown>>();
  // Command syntax follows the BP manifest even when its directory entry
  // comes after animations in the file listing.
  const paths = new Set(list.filter(r=>!r.folder).map(r => r.path));
  const worldMembers:ReturnType<typeof worldMember>[]=[];
  const {has:hasImage,stock}=atlasImages(project,(file:string)=>paths.has(roots.rp+file));
  for (const { path: file, folder } of list) {
    signal?.throwIfAborted();
    if (!folder && /(^|\/)manifest\.json$/i.test(file)) {
      try {
        const {value,hash} = await native(file);
        if (roots.world && worldManifestPath.test(file)) {
          const member=worldMember(file,value);
          if (member) {
            worldMembers.push(member);
            (catalog.packIdentities??=[]).push(member.identity);
          }
        }
        if (!roots.world && [roots.bp,roots.rp].some(p=>p!==undefined && file===p+'manifest.json'))
          (catalog.packIdentities??=[]).push(packIdentity(file,value));
        if (roots.bp!==undefined && file === roots.bp + 'manifest.json') {
          catalog.behaviorEngine=packVersion(value?.header?.min_engine_version);
          // Project summary is an index hint. Diagnostics always reread the actual manifest/draft.
          const scripts=Array.isArray(value?.modules)?value.modules.filter((m:unknown)=>object(m)&&m.type==='script'):[];
          const deps=Array.isArray(value?.dependencies)?value.dependencies:[];
          const indexed:NonNullable<Catalog['indexedScript']>={};
          const entry=scripts.length===1?scripts[0]?.entry:undefined;
          if (typeof entry==='string' && entry.length<=180 && /^scripts\/(?:[\w-]+\/)*[\w.-]+\.js$/.test(entry)) indexed.entry=entry;
          for (const [key,name] of [['server','@minecraft/server'],['ui','@minecraft/server-ui']] as const) {
            const pins=deps.filter((d:unknown)=>object(d)&&d.module_name===name);
            const version=pins.length===1?pins[0].version:undefined;
            if (typeof version==='string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}(?:-beta)?$/.test(version)) indexed[key]=version;
          }
          if (Object.keys(indexed).length) catalog.indexedScript=indexed;
        }
        if (roots.rp!==undefined && file === roots.rp + 'manifest.json') {
          catalog.subpacks=subpackInventory(value,roots.rp,paths);
          for (const row of catalog.subpacks) if (!row.declared)
            catalog.warnings.push(msg('native.subpackUnknown',{folder:row.folder}));
          catalog.resourceEngine=packVersion(value?.header?.min_engine_version);
          catalog.rendering=renderingInfo(value,project,file,hash);
          const hint=renderingHint(catalog.rendering);
          const prefix=roots.rp;
          if (hint && !catalog.rendering.pbr && list.some(e=>!e.folder && e.path.startsWith(prefix) && renderingFile(e.path.slice(prefix.length))))
            catalog.warnings.push(msg('errors.file',{path:file,reason:hint}));
        }
        for (const problem of inspectNative('manifest',value,project))
          catalog.warnings.push(msg('errors.file',{path:file,reason:problem.message}));
      } catch (error) { catalog.warnings.push(msg('errors.file',{path:file,reason:diagnostic(error)})); }
    }
  }
  if (roots.world) catalog.worldPacks=worldPackIndex(worldMembers);
  for (const problem of packLinks(catalog.packIdentities??[]))
    catalog.warnings.push(msg('errors.file',{path:problem.path,reason:problem.message}));
  for (const { path: file, folder } of list) {
    signal?.throwIfAborted();
    if (folder) continue;
    const variant=subpackLocation(file,roots);
    if (variant) {
      const {relative,base,folder:parent}=variant;
      const inner=variant.unsafe?undefined:classify(relative,{rp:''});
      const entry:Entry={path:file,label:parent+' · '+path.basename(relative),kind:'appearance',
        subpack:{relative,base,folder:parent,replaces:paths.has(base),kind:inner}};
      catalog.objects.push(entry);
      if (variant.unsafe) entry.issue=msg('native.subpackUnsafe',{file});
      else if (/\.json$/i.test(file)) {
        try {
          const row=await native(file);
          entry.hash=row.hash;
          const scoped=scan(file,roots,row.text,row.value);
          if (!index) graph.replace(file,scoped);
          entry.issue=scoped.issue;
          entry.subpack!.ids=scoped.variant?.facts.definitions.map(d=>d.id);
          if (inner) entry.issue??=inspectNative(inner,row.value,project,undefined,relative).find(i=>i.level==='error')?.message;
        } catch (e) {entry.issue=diagnostic(e);}
      }
      if (entry.issue) catalog.warnings.push(msg('errors.file',{path:file,reason:entry.issue}));
      continue;
    }
    const kind = classify(file, roots);
    if (!kind) continue;
    const entry: Entry = { path: file, label: path.basename(file), kind };
    catalog.objects.push(entry);
    if (['config', 'packs', 'map', 'script', 'texture', 'audio'].includes(kind)) continue;
    if (kind === 'appearance' && !file.startsWith(roots.bp + 'spawn_rules/') && file!==roots.rp+'sounds/sound_definitions.json' && !file.startsWith(roots.rp + 'entity/') && !file.includes('attachables/') && !file.includes('_controllers/') && !file.endsWith('textures/item_texture.json')
        && file !== terrainPath(roots.rp ?? '') && file !== roots.rp + 'blocks.json') continue;
    try {
      const row=await native(file);
      const { value,hash }=row;
      if (!index && (isNative(kind) || kind==='block' || kind==='item' || kind==='loot'))
        graph.replace(file,scan(file,roots,row.text,value));
      const relative=isNative(kind)?file.slice(roots[profile(kind).pack]!.length):undefined;
      indexJson(entry, value,relative);
      entry.hash = hash;
      if (kind==='function') {
        const issues=functionIssues(row.text,project,catalog.behaviorEngine);
        const error=issues.find(i=>i.severity===1),warning=issues.find(i=>i.severity===2);
        if (error) entry.issue=commandMessage(error);
        if (warning) catalog.warnings.push(msg('errors.file',{path:file,reason:commandMessage(warning)}));
      }
      if (isMotion(kind)) {
        const defs=entry.controllers ?? entry.animations ?? [];
        const stem=path.basename(catalog.imports[file]?.name || file).replace(/(?:\.(?:animation_controllers?|animation))?\.json$/i,'');
        const semantic=defs.length===1 ? defs[0].replace(/^(?:controller\.)?animation\.(?:[^.]+\.)?/,'') : '';
        entry.label=semantic || stem || entry.id || entry.label;
      }
      if (isController(kind)) controllers.set(entry, value.animation_controllers);
      if (entry.attachment && roots.rp!==undefined) attachmentSources.set(entry,value);
      const audit = kind==='appearance' && !/(?:^|\/)(?:entity|spawn_rules|attachables|animation_controllers|render_controllers)\//i.test(file)
        ? [] : inspectNative(kind,value,project,catalog.behaviorEngine,relative);
      entry.issue ??= audit.find(i=>i.level==='error')?.message;
      for (const warning of audit.filter(i=>i.level==='warning' && i.code!=='unverified').slice(0,kind==='particle'?64:1))
        catalog.warnings.push({
          ...msg('errors.file',{path:file,reason:warning.message}),
          location:{channel:'catalog',code:warning.code,path:file,field:warning.path},
        });
      if (kind === 'trade') entry.issue ??= checkTrade(value,project).find(i => !i.warning)?.message;
      if (kind === 'recipe') {
        entry.issue = checkRecipe(value,project).find(i => i.level === 'error')?.message;
        const key=Object.keys(value).find(k=>k.startsWith('minecraft:recipe_'));
        const result=key && value[key]?.result;
        const output=Array.isArray(result) && result.length===1 ? result[0] : result;
        const product=typeof output==='string' ? output : output?.item;
        if (typeof product==='string') products.set(entry,product);
      }
      if (entry.id && hasGameName(kind)) {
        const raw = value['minecraft:' + kind].components?.['minecraft:display_name'];
        const display = typeof raw === 'string' ? raw : raw?.value;
        entry.label = entry.gameName = resolveLabel(entry, catalog.languages, typeof display === 'string' ? display : undefined);
      }
      if (roots.rp !== undefined && file === terrainPath(roots.rp)) {
        if (!object(value.texture_data) || (value.texture_name && value.texture_name !== 'atlas.terrain')) throw failure('errors.noAtlasData');
        catalog.terrainHash = hash;
        for (const [key, record] of Object.entries(value.texture_data)) {
          const files = terrainFiles(record,hasImage);
          if (files[0]) catalog.terrain![key] = roots.rp + files[0];
          if (!files[0] || (object(record) && Array.isArray(record.textures))) {
            const variants = catalog.terrainVariants ??= Object.create(null);
            variants[key] = files.map(file => file ? roots.rp + file : '');
          }
        }
      }
      if (file === roots.rp + 'blocks.json') catalog.legacyBlocks = value;
      if (roots.rp !== undefined && file === atlasPath(roots.rp)) {
        if (!object(value.texture_data)) throw failure('errors.noAtlasData');
        catalog.atlasHash = hash;
        for (const [key, record] of Object.entries(value.texture_data)) {
          const texture = terrainFile(record,hasImage);
          if (texture) catalog.icons[key] = roots.rp + texture;
        }
      }
      for (const id of entry.nativeIds ?? entry.geometry ?? entry.animations ?? entry.controllers ?? (entry.id && kind !== 'appearance' ? [entry.id] : [])) {
        const key = kind + ':' + canonicalNative(kind,id);
        const other = seen.get(key);
        if (other) entry.issue = other.issue = msg('errors.duplicateId', { id });
        seen.set(key, entry);
      }
    } catch (e) { entry.issue = diagnostic(e); }
    if (entry.issue) catalog.warnings.push(msg('errors.file', { path: file, reason: entry.issue }));
  }
  // Resolve after indexing, including non-JSON files, failed parses and both biome outputs.
  await linkBiomes(project,catalog);
  for (const entry of catalog.objects) {
    const name = editorName(catalog.tree,entry);
    if (name) entry.label = entry.editorName = name;
    if (entry.translation) {
      const names = new Set(Object.values(catalog.languages.strings[entry.translation] ?? {}));
      if (entry.gameName) names.add(entry.gameName);
      names.delete(entry.label);
      names.delete('');
      if (names.size) entry.searchNames = [...names];
    }
  }
  // Related labels are derived only from unambiguous, named project resources.
  // Keep native IDs, paths and lookup keys unchanged.
  const owners = new Map<string,Entry|null>();
  for (const entry of catalog.objects) {
    if (entry.kind!=='block' && entry.kind!=='entity') continue;
    for (const ref of entry.lootRefs??[]) {
      const key=ref.replace(/\.json$/i,'');
      owners.set(key,owners.has(key) ? null : entry);
    }
  }
  for (const entry of catalog.objects) {
    const product=products.get(entry);
    const item=product && seen.get('item:'+product);
    const block=product && seen.get('block:'+product);
    const owner=entry.kind==='loot' ? owners.get(entry.id?.replace(/\.json$/i,'')??'') : item && block ? null : item || block;
    if (owner && !owner.issue && owner.label && owner.label!==owner.id) entry.relatedName=owner.label;
  }
  for (const [entry,source] of attachmentSources) {
    const id=entry.attachment!.geometry,owner=seen.get('model:'+id);
    const names=!owner?.issue?owner?.models?.[id]?.meshTextures:undefined;
    const alias=names?.length===1 && names[0]!=='enchanted'?names[0]:undefined;
    if (isGeneratedAttachment(roots.rp!,entry.path,source) || alias && isGeneratedAttachment(roots.rp!,entry.path,source,alias))
      entry.generatedFor=entry.attachment!.items[0];
  }
  for (const issue of [...graphFindings(graph),...linkIssues(catalog.objects, controllers),...entityLinks(catalog.objects)])
    catalog.warnings.push(msg('errors.file', { path: issue.path, reason: issue.message }));
  for (const row of catalog.objects) {
    if (row.particleTexture && row.particleTexture !== 'textures/particle/particles' &&
        !['.png', '.tga', '.jpg', '.jpeg'].some(ext => hasImage(row.particleTexture!.replace(/\.(png|tga|jpe?g)$/i, '') + ext)))
      catalog.warnings.push(msg('errors.file', { path: row.path, reason: msg('particleNative.texture', { path: row.particleTexture }) }));
    for (const id of row.particleRefs ?? []) if (!id.startsWith('minecraft:') && !seen.has('particle:' + id))
      catalog.warnings.push(msg('errors.file', { path: row.path, reason: msg('particleNative.reference', { id }) }));
  }
  for (const relative of Object.keys(catalog.imports)) {
    if (!paths.has(relative)) catalog.warnings.push(msg('errors.missingAsset', { path: relative }));
  }
  for (const [key, file] of [...Object.entries(catalog.icons), ...Object.entries(catalog.terrain ?? {})]) {
    if (!paths.has(file) && !stock.has(file.slice(roots.rp?.length??0))) catalog.warnings.push(msg('errors.missingTexture', { key, file }));
  }
  return catalog;
}
