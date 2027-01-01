import { array as list, entries as rows, isObject as object, read as readField } from '../../../serialization/values';
import { stateSchema,waterRule } from '../blocks/state';
import { walkItemReferences } from '../items/references';
import {geometryRecords,geometryBody} from '../native/geometry';
import { parse, type ParseError } from 'jsonc-parser';
import { documentJson, type Roots, type Kind } from '../bedrock';
import { diagnostic, failure } from '../../../i18n';
import {stackData} from '../compatibility/stackEvidence';
import { itemKey } from '../trade/references';
import { components as traders } from '../trade/references';
import { classify } from '../catalog';
import { isNative, fileIdentity, namedIds, rootKey, profile } from '../native/registry';
import { canonicalNative, memberships, nativeLinks, spawnFilters } from '../native/links';
import { uiDefinitions } from '../native/interface';
import {groundData} from '../native/groundLayer';
import {assemblyNode} from '../native/assembly';
import {voxelInfo} from '../native/voxel';
import {validUUID} from '../native/manifest';
import {subpackLocation} from '../native/subpacks';
import { binding, geometryId, materialSlots, modelInfo, builtinBlock, type ModelInfo } from '../blocks/materials';
import type { Definition, Facts, Field, Registry, Use } from './graph';

const pathTypes = ['texture', 'audio', 'loot', 'trade', 'script'];
export function canonical(type: Registry, value: string) {
  if (type==='packs') return value.toLowerCase();
  if (type === 'stack') return itemKey(value);
  if (type === 'entity') return value.replace(/<[^<>]*>$/, '');
  if (!pathTypes.includes(type)) return canonicalNative(type,value);
  const path = value.replaceAll('\\','/').replace(/^\.\//,'');
  if (type === 'texture') return /\.(png|tga|jpe?g)$/i.test(path) ? path : path + '.png';
  if (type === 'audio') return path.replace(/\.(ogg|wav)$/i, '');
  if (type === 'script') return path.replace(/\.ts$/i, '.js');
  return path.replace(/\.json$/i,'') + '.json';
}
export function sourceKind(path: string, roots: Roots) {
  const loc=subpackLocation(path,roots);
  if (loc) return loc.unsafe?undefined:classify(loc.relative,{rp:''})??(/\.json$/i.test(loc.relative)?'appearance':undefined);
  const kind = classify(path, roots);
  if (kind) return kind;
  if (!roots.world && [roots.rp,roots.bp].some(root=>root!==undefined && path.startsWith(root) &&
    /^texts\/(?:languages\.json|[a-z]{2,3}_[A-Z]{2}\.lang)$/.test(path.slice(root.length)))) return 'appearance';
  if (roots.bp !== undefined && path.startsWith(roots.bp) &&
    /^(manifest\.json|(?:functions|dialogue|features|feature_rules|animation_controllers|animations)\/.*\.(?:mcfunction|jsonc?))$/i.test(path.slice(roots.bp.length)))
    return 'appearance';
  if (roots.rp !== undefined && path.startsWith(roots.rp) &&
    /^(?:items|ui|textures|fogs)\/.*\.jsonc?$/i.test(path.slice(roots.rp.length))) return 'appearance';
}
export function decodeJSON(path: string, text: string) {
  if (!/\.jsonc$/i.test(path)) return documentJson(path,text);
  const errors: ParseError[] = [];
  const value = parse(text.replace(/^\uFEFF/, ''), errors, { allowTrailingComma: true });
  if (errors.length) throw failure('errors.invalidJson');
  return value;
}
export function empty(path: string, kind: Kind): Facts {
  return { path, kind, definitions: [], uses: [], aliases: [], dynamic: [] };
}
export function scan(path: string, roots: Roots, text = '', parsed?: unknown,
  model?: (id: string) => ModelInfo | undefined): Facts {
  const kind = sourceKind(path, roots) ?? 'appearance';
  const file = empty(path, kind);
  const loc=subpackLocation(path,roots);
  if (loc && !loc.unsafe) {
    const facts=scan(path,{rp:loc.prefix},text,parsed,model);
    file.variant={folder:loc.folder,base:loc.base,facts};
    file.issue=facts.issue;
    return file;
  }
  const bp = isNative(kind) ? profile(kind).pack==='bp' : roots.bp !== undefined && path.startsWith(roots.bp) &&
    (roots.rp === undefined || !path.startsWith(roots.rp) || roots.bp.length > roots.rp.length ||
    roots.bp === roots.rp && !['appearance','model','texture','audio','animation','controller','particle'].includes(kind));
  const native = path.slice((bp ? roots.bp : roots.rp)?.length ?? 0);
  function declare(type: Registry, name: unknown, field: Field = [], key = false) {
    if (typeof name !== 'string' || !name) return;
    const def: Definition = { path, type, id: canonical(type, name), field, key };
    file.definitions.push(def);
    return def;
  }
  function link(type: Registry, value: unknown, field: Field, from?: Definition, extra?: Partial<Use>) {
    if (typeof value !== 'string' || !value) return;
    const use: Use = { path, type, id: canonical(type, value), value, field, from, ...extra };
    file.uses.push(use);
    return use;
  }
  try {
    const locale=/^texts\/([a-z]{2,3}_[A-Z]{2})\.lang$/.exec(native);
    if (locale) {
      declare(bp?'bpLocale':'locale',locale[1]);
      return file;
    }
    if (pathTypes.includes(kind)) declare(kind, native);
    if (kind === 'texture' || kind === 'audio' || roots.world) return file;
    if (kind === 'script' || /\.mcfunction$/i.test(path)) {
      if (kind==='function') declare('function',fileIdentity(kind,native));
      const { scanCode } = require('./code') as typeof import('./code');
      scanCode(file, text, roots);
      return file;
    }
    const doc = parsed === undefined ? decodeJSON(path, text) : parsed;
    if (!doc || typeof doc!=='object') return file;
    if (native==='texts/languages.json') {
      list(doc).forEach((id,i)=>link(bp?'bpLocale':'locale',id,[i]));
      return file;
    }
    if (isNative(kind)) {
      if (kind==='voxelShape') file.clipsCollision=voxelInfo(doc).clips;
      const key=rootKey(kind,doc);
      const ids=namedIds(kind,doc,native);
      for (const [i,name] of ids.entries()) {
        const field:Field=kind==='dialogue'?[key!,'scenes',i,'scene_tag']:profile(kind).id==='preset'?[key!,'identifier']:
          kind==='aimCategories'?[key!,'categories',i,'name']:
          profile(kind).id==='description'?[key!,'description','identifier']:[];
        if (kind==='languageNames') declare(kind,name,[i,0]);
        else if (kind==='musicDefinitions') declare(kind,name,[name],true);
        else declare(kind,name,field);
      }
      for (const [name,field] of uiDefinitions(kind,doc)) declare(kind==='uiVariables'?'uiVariable':'uiControl',name,[field],true);
      if (kind==='biome') file.memberships=memberships(doc).map(m=>({...m,path}));
      file.assembly=assemblyNode(kind,key?doc[key]:doc);
      if (kind==='structure' && Number.isSafeInteger(doc.size?.[1])) {
        file.structureHeight=doc.size[1];
        file.ground=groundData(doc);
      }
      if (kind==='feature') file.featureRoot=key;
      if (kind==='featureRule' && key && typeof doc[key]?.conditions?.placement_pass==='string')
        file.placementPass=doc[key].conditions.placement_pass;
      if (kind==='feature' && key==='minecraft:structure_template_feature' && Number.isSafeInteger(doc[key]?.ground_level))
        file.featureGround=doc[key].ground_level;
      const namedSounds=new Map<string,Definition>();
      const blockSounds=new Map<string,Definition>();
      if (kind==='soundEvents') for (const [name] of rows(doc.block_sounds)) {
        const def=declare('blockSound',name,['block_sounds',name],true);
        if (def) blockSounds.set(name,def);
      }
      if (kind==='soundEvents') for (const [name] of rows(doc.individual_named_sounds?.sounds)) {
        const def=declare('namedSound',name,['individual_named_sounds','sounds',name],true);
        if (def) namedSounds.set(name,def);
      }
      for (const use of nativeLinks(kind,doc,native))
        link(use.type,use.id,use.field,kind==='musicDefinitions'?file.definitions.find(d=>d.id===use.field[0]):
          kind==='languageNames'?file.definitions[Number(use.field[0])]:
          kind==='soundEvents'?(use.field[0]==='block_sounds'?blockSounds.get(String(use.field[1])):
            namedSounds.get(String(use.field[2]))):file.definitions[0],{key:use.key,companion:use.companion,
            ...(use.states!==undefined?{states:use.states}:{}),...(use.multi?{multi:use.multi}:{})});
    }
    const atlas = /^textures\/(item|terrain)_texture\.json$/i.exec(native);
    if (atlas) {
      if (!object(doc.texture_data)) throw failure('errors.noAtlasData');
      file.atlasEntries = doc.texture_data;
      for (const [name, record] of rows(doc.texture_data)) {
        const field = ['texture_data', name];
        const def = declare(atlas[1] === 'item' ? 'icon' : 'terrain', name, field, true);
        const visit = (value: unknown, at: Field) => {
          if (typeof value === 'string') link('texture', value, at, def);
          else if (Array.isArray(value)) value.forEach((v,i) => visit(v, [...at,i]));
          else if (object(value)) {
            for (const key of ['path','variations','overlay_color_texture']) if (value[key]) visit(value[key], [...at,key]);
          }
        };
        visit(readField(record,'textures'), [...field, 'textures']);
      }
      return file;
    }
    if (native === 'manifest.json') {
      const owner=validUUID(doc.header?.uuid)?declare('packs',doc.header.uuid,['header','uuid']):undefined;
      list(doc.dependencies).forEach((d,i)=>{
        if (object(d) && validUUID(d.uuid)) link('packs',d.uuid,['dependencies',i,'uuid'],owner);
      });
      if (bp) list(doc.modules).forEach((m,i) => {
        if (object(m) && m.type === 'script') link('script', m.entry, ['modules',i,'entry'],undefined,{companion:true});
      });
    }
    if (kind === 'model') {
      for (const row of geometryRecords(doc)) {
        const owner=row.key ? declare('model',row.id,[row.key],true)
          : declare('model',row.id,['minecraft:geometry',row.index,'description','identifier']);
        if (owner) (file.models??=new Map()).set(owner.id,modelInfo(geometryBody(row),doc.format_version,row.key,row.base));
        if (row.base && row.key) link('model',row.base,[row.key],owner,{key:true});
        if (owner) list(row.body?.bones).forEach((bone,i)=>list(readField(bone,'texture_meshes')).forEach((mesh,j)=>{
          if (object(mesh) && typeof mesh.texture==='string') file.aliases.push({path,from:owner,slot:'textures/'+mesh.texture,
            field:[...row.key?[row.key]:['minecraft:geometry',row.index],'bones',i,'texture_meshes',j,'texture']});
        }));
      }
    }
    if (kind === 'animation' || kind === 'controller' || kind === 'behaviorAnimation' || kind === 'behaviorController') {
      const table = kind.endsWith('ontroller') ? 'animation_controllers' : 'animations';
      for (const [id, clip] of rows(doc[table])) {
        const def = declare(kind, id, [table,id], true);
        if (!def) continue;
        const alias = (slot: string, v: unknown, at: Field) => {
          if (Array.isArray(v)) v.forEach((x,i)=>alias(slot,x,[...at,i]));
          else if (typeof v === 'string') file.aliases.push({path, from:def, field:at, slot:slot+'/'+v});
          else if (slot === 'animations') for (const [key] of rows(v))
            file.aliases.push({path,from:def,field:[...at,key],key:true,slot:slot+'/'+key});
          else if (object(v) && typeof v.effect === 'string') alias(slot,v.effect,[...at,'effect']);
        };
        for (const [key,state] of rows(readField(clip,'states'))) for (const slot of ['animations','particle_effects','sound_effects'])
          alias(slot,readField(state,slot),[table,id,'states',key,slot]);
        for (const slot of ['particle_effects','sound_effects']) for (const [time, event] of rows(readField(clip,slot)))
          alias(slot,event,[table,id,slot,time]);
      }
    }
    if (kind === 'particle') {
      const d = doc.particle_effect?.description;
      const at = ['particle_effect','description'];
      const def = declare('particle',d?.identifier,[...at,'identifier']);
      link('texture',d?.basic_render_parameters?.texture,[...at,'basic_render_parameters','texture'],def);
      const event = (v: unknown, field: Field) => {
        for (const k of ['sequence','randomize']) list(readField(v,k)).forEach((child,i)=>event(child,[...field,k,i]));
        link('particle',readField(v,'particle_effect','effect'),[...field,'particle_effect','effect'],def);
        link('sound',readField(v,'sound_effect','event_name'),[...field,'sound_effect','event_name'],def);
      };
      for (const [name,value] of rows(doc.particle_effect?.events)) event(value,['particle_effect','events',name]);
    }
    const root = kind === 'recipe' ? Object.keys(doc).find(k=>k.startsWith('minecraft:recipe_')) ?? '' : 'minecraft:'+kind;
    const data = doc[root];
    const def = ['recipe','item','entity','block'].includes(kind)
      ? declare(kind,data?.description?.identifier,[root,'description','identifier']) : file.definitions[0];
    // Resolve only documented condition/function operands. A missing actor ID
    // inherits at runtime and a similarly named custom field is not a link.
    function conditions(value:unknown, at:Field) {
      list(readField(value,'conditions')).forEach((condition,i)=>{
        const field=[...at,'conditions',i];
        if (!object(condition)) return;
        switch (String(condition.condition).replace(/^minecraft:/,'')) {
          case 'damaged_by_entity': case 'entity_killed': case 'passenger_of_entity': case 'killed_by_entity': link('entity',condition.entity_type,[...field,'entity_type'],def); break;
          case 'match_tool': link('stack',condition.item,[...field,'item'],def,{stack:{role:'loot'}}); break;
        }
      });
    }
    function functions(value:unknown,at:Field) {
      list(readField(value,'functions')).forEach((fn,i)=>{
        const field=[...at,'functions',i];
        if (!object(fn)) return;
        switch (String(fn.function).replace(/^minecraft:/,'')) {
          case 'set_actor_id': link('entity',fn.id,[...field,'id'],def); break;
          case 'fill_container': link('loot',fn.loot_table,[...field,'loot_table'],def); break;
        }
        if (kind==='loot') conditions(fn,field);
      });
    }
    function stack(value: unknown, field: Field) {
      if (Array.isArray(value)) value.forEach((v,i)=>stack(v,[...field,i]));
      else if (object(value)) {
        link('stack',value.item,[...field,'item'],def,kind==='trade' || kind==='recipe'?{stack:{role:kind,data:stackData(value)}}:undefined);
        if (kind==='trade') functions(value,field);
        list(value.choice).forEach((v,i)=>stack(v,[...field,'choice',i]));
      } else link('stack',value,field,def,kind==='recipe'?{stack:{role:kind}}:undefined);
    }
    if (kind === 'recipe') {
      for (const key of ['ingredients','result','input','output','template','base','addition','reagent','unlock']) {
        if (!root.endsWith('brewing_mix') || key === 'reagent') stack(data?.[key],[root,key]);
      }
      for (const [k,v] of rows(data?.key)) stack(v,[root,'key',k]);
    }
    if (kind === 'trade') {
      const trades = (group: unknown, at: Field) => list(readField(group,'trades')).forEach((trade,i) => {
        for (const side of ['wants','gives']) stack(readField(trade,side),[...at,'trades',i,side]);
      });
      list(doc.tiers).forEach((tier,i) => {
        trades(tier,['tiers',i]);
        list(readField(tier,'groups')).forEach((g,j)=>trades(g,['tiers',i,'groups',j]));
      });
    }
    if (kind === 'loot') {
      const pools = (v: unknown, at: Field) => list(readField(v,'pools')).forEach((pool,i) => {
        conditions(pool,[...at,'pools',i]);
        const entry = (e: unknown, p: Field) => {
          if (!object(e)) return;
          const type = typeof e.type === 'string' ? e.type.replace(/^minecraft:/,'') : '';
          if (type==='item') link('stack',e.name,[...p,'name'],def,{stack:{role:'loot',data:stackData(e)}});
          if (type==='loot_table') link('loot',e.name,[...p,'name'],def);
          conditions(e,p);
          functions(e,p);
          pools(e,p);
          list(e?.children).forEach((child,j)=>entry(child,[...p,'children',j]));
        };
        list(readField(pool,'entries')).forEach((e,j)=>entry(e,[...at,'pools',i,'entries',j]));
      });
      pools(doc,[]);
    }
    const description = (d: unknown, field: Field, owner?: Definition) => {
      for (const [k,id] of rows(readField(d,'animations'))) {
        const controller = typeof id === 'string' && id.startsWith('controller.');
        link(bp ? controller ? 'behaviorController' : 'behaviorAnimation' : controller ? 'controller' : 'animation',
          id,[...field,'animations',k],owner,{slot:'animations/'+k});
      }
      for (const k of ['render_controllers','animation_controllers']) list(readField(d,k)).forEach((v,i) => {
        const type = k === 'render_controllers' ? 'render' : bp ? 'behaviorController' : 'controller';
        if (typeof v === 'string') link(type,v,[...field,k,i],owner,{slot:k+'/'+i});
        else for (const [key,value] of rows(v)) link(type,k === 'render_controllers' ? key : value,
          [...field,k,i,key],owner,{key:k === 'render_controllers',slot:k+'/'+key});
      });
      for (const [key,type] of [['geometry','model'],['textures','texture'],['particle_effects','particle'],['sound_effects','sound']] as const)
        for (const [alias,v] of rows(readField(d,key))) link(type,v,[...field,key,alias],owner,{slot:key+'/'+alias});
      link('icon', readField(d,'spawn_egg','texture'),[...field,'spawn_egg','texture'],owner);
    };
    if (kind === 'entity') description(data?.description,[root,'description'],def);
    if (kind === 'appearance' || kind==='soundEvents' || kind==='soundDefinitions' || kind==='flipbook' || kind==='blockCatalog') {
      if (native.startsWith('items/') && doc['minecraft:item']?.description) {
        const item = doc['minecraft:item'];
        const owner = link('item',item.description.identifier,['minecraft:item','description','identifier'],undefined,{companion:true});
        const value = item.components?.['minecraft:icon'];
        const at = ['minecraft:item','components','minecraft:icon'];
        if (typeof value==='string') link('icon',value,at,owner);
        else {
          link('icon',value?.texture,[...at,'texture'],owner);
          for (const [slot,key] of rows(value?.textures)) link('icon',key,[...at,'textures',slot],owner);
        }
      }
      for (const key of ['minecraft:client_entity','minecraft:attachable','minecraft:spawn_rules']) {
        const d = doc[key]?.description;
        if (!d) continue;
        const field = [key,'description'];
        const type = key === 'minecraft:attachable' ? 'item' : 'entity';
        const explicit = type === 'item' && object(d.item) && Object.keys(d.item).length>0;
        const owners = explicit ? Object.keys(d.item) : [d.identifier];
        for (const id of owners) {
          const owner = link(type,id,explicit ? [...field,'item',id] : [...field,'identifier'],undefined,{key:explicit,companion:true});
          description(d,field,owner && { type, id:owner.id, path, field:owner.field });
          if (key==='minecraft:spawn_rules' && bp && native.startsWith('spawn_rules/'))
            for (const l of spawnFilters(doc)) link(l.type,l.id,l.field,owner);
        }
      }
      for (const [id,render] of rows(doc.render_controllers)) {
        const from = declare('render',id,['render_controllers',id],true);
        if (!from) continue;
        const visit = (value:unknown,field:Field) => {
          if (typeof value === 'string') for (const m of value.matchAll(/\b(geometry|texture)\.([\w.-]+)/gi))
            file.aliases.push({path,field,from,slot:(m[1].toLowerCase()==='texture'?'textures':'geometry')+'/'+m[2]});
          else if (Array.isArray(value)) value.forEach((v,i)=>visit(v,[...field,i]));
          else for (const [k,v] of rows(value)) visit(v,[...field,k]);
        };
        for (const k of ['geometry','textures','arrays']) visit(readField(render,k),['render_controllers',id,k]);
      }
      for (const [id,record] of rows(doc.sound_definitions)) {
        const field = ['sound_definitions',id];
        const sound = declare('sound',id,field,true);
        list(readField(record,'sounds')).forEach((v,i)=>object(v) ?
          link('audio',v.name,[...field,'sounds',i,'name'],sound) : link('audio',v,[...field,'sounds',i],sound));
      }
      if (native === 'blocks.json') for (const [id,v] of rows(doc)) if (object(v)) {
        const owner = link('block',id,[id],undefined,{key:true,companion:true});
        const textures = (value:unknown,at:Field) => {
          if (Array.isArray(value)) value.forEach((x,i)=>textures(x,[...at,i]));
          else if (object(value)) for (const [key,x] of rows(value)) textures(x,[...at,key]);
          else link('terrain',value,at,owner);
        };
        textures(v.textures,[id,'textures']);
        textures(v.carried_textures,[id,'carried_textures']);
      }
      if (native === 'textures/flipbook_textures.json') list(doc).forEach((v,i)=>{
        link('texture',readField(v,'flipbook_texture'),[i,'flipbook_texture'],def);
        link('terrain',readField(v,'atlas_tile'),[i,'atlas_tile'],def);
      });
      if (native === 'sounds.json') {
        const events = (v:unknown,at:Field) => {
          if (object(v)) for (const [k,x] of rows(v)) {
            if (!at.length && (k==='individual_named_sounds'||k==='block_sounds')) continue;
            if (k === 'sound' || at.at(-1)==='events' && typeof x === 'string') link('sound',x,[...at,k]);
            else events(x,[...at,k]);
          }
        };
        events(doc,[]);
      }
      if (native.startsWith('ui/')) {
        const ui = (v:unknown,at:Field) => {
          if (Array.isArray(v)) v.forEach((x,i)=>ui(x,[...at,i]));
          else for (const [k,x] of rows(v)) {
            if (k === 'texture' && typeof x === 'string' && x.startsWith('textures/')) link('texture',x,[...at,k]);
            else ui(x,[...at,k]);
          }
        };
        ui(doc,[]);
      }
    }
    function appearance(geo: unknown, map: unknown, path: Field, item = false, inherited = false) {
      const g = item ? 'geometry' : 'minecraft:geometry';
      const mat = item ? 'material_instances' : 'minecraft:material_instances';
      const id = geometryId(geo);
      if (geo !== undefined && !inherited)
        link('model',id,object(geo) ? [...path,g,'identifier'] : [...path,g],def);
      if (!object(map)) return;
      const info = model?.(id);
      const slots = materialSlots(geo,info);
      const used = new Set(slots.map(slot=>binding(map,slot).slot));
      for (const [name,record] of rows(map)) {
        const u = link('terrain',readField(record,'texture'),[...path,mat,name,'texture'],def);
        if (u && (builtinBlock(id) || info && !info.unsupported && !info.invalidUV) && !used.has(name)) u.inactive = true;
      }
    }
    function components(set: unknown, at: Field) {
      if (!object(set)) return;
      for (const [key,v] of rows(set)) {
        const p = [...at,key];
        if (kind==='item') {
          walkItemReferences(key,v,(type,value,path)=>link(type,value,[...p,...path],def));
          continue;
        }
        const field = (type: Registry, k: string) => link(type,readField(v,k),[...p,k],def);
        switch(key) {
          case 'minecraft:geometry':
            if (kind==='block') {
              field('culling','culling');
              field('voxelShape','culling_shape');
            }
            break;
          case 'minecraft:collision_box':
            if (kind==='block' && typeof v==='string') link('voxelShape',v,p,def);
            break;
          case 'minecraft:sound':
            if (kind==='block') field('blockSound','sound');
            break;
          case 'minecraft:loot': case 'minecraft:equipment':
            if (typeof v === 'string') link('loot',v,p,def);
            else field('loot','table');
            break;
          case 'minecraft:item_visual': appearance(readField(v,'geometry'),readField(v,'material_instances'),p,true); break;
          case 'minecraft:shooter': field('entity','def'); break;
          case 'minecraft:transformation': field('entity','into'); break;
          case 'minecraft:offspring':
            if(object(v) && object(v.offspring_pairs))for(const [mate,child] of Object.entries(v.offspring_pairs)){
              const field=[...p,'offspring_pairs',mate];
              link('entity',mate,field,def,{key:true});link('entity',child,field,def);
            }
            break;
          case 'minecraft:ageable': case 'minecraft:breedable':
            for(const name of key==='minecraft:ageable'?['feed_items','drop_items','pause_growth_items','reset_growth_items']:['breed_items']){
              stack(readField(v,name),[...p,name]);
              list(object(v) && v[name]).forEach((row:unknown,i:number)=>{
                if(object(row))for(const k of ['result_item','transform_to_item'])link('stack',row[k],[...p,name,i,k],def);
              });
            }
            if(key==='minecraft:ageable')break;
            if(object(v) && object(v.breeds_with))for(const mate of Object.keys(v.breeds_with))
              if(mate.includes(':'))link('entity',mate,[...p,'breeds_with',mate],def,{key:true});
            const partners = object(v) ? v.breeds_with : undefined;
            for (const [i,pair] of (Array.isArray(partners) ? partners : [partners]).entries())
              for (const k of ['mate_type','baby_type']) link('entity',pair?.[k],[...p,'breeds_with',...(Array.isArray(partners)?[i]:[]),k],def);
            break;
          case 'minecraft:tameable':
            stack(readField(v,'tame_items'),[...p,'tame_items']);
            list(object(v) && v.tame_items).forEach((row:unknown,i:number)=>{
              if(object(row))link('stack',row.result_item,[...p,'tame_items',i,'result_item'],def);
            });
            break;
          case 'minecraft:behavior.tempt': stack(readField(v,'items'),[...p,'items']); break;
          case 'minecraft:spawn_entity':
            list(readField(v,'entities')).forEach((r,i)=>{
              link('entity',readField(r,'spawn_entity'),[...p,'entities',i,'spawn_entity'],def);
              link('stack',readField(r,'spawn_item'),[...p,'entities',i,'spawn_item'],def);
            });
            break;
          default:
            if (traders.includes(key)) field('trade','table');
        }
      }
      if (kind === 'block') {
        const g = set['minecraft:geometry'];
        appearance(g ?? data?.components?.['minecraft:geometry'],set['minecraft:material_instances'],at,false,g===undefined);
      }
    }
    if (kind === 'item' || kind === 'block' || kind === 'entity') {
      if (kind==='block' && object(data?.description)){
        file.blockStates=stateSchema(data.description);
        if(waterRule(data,doc.format_version))file.blockWater=true;
      }
      components(data?.components,[root,'components']);
      for (const [k,set] of rows(data?.component_groups)) components(set,[root,'component_groups',k]);
      list(data?.permutations).forEach((v,i)=>components(readField(v,'components'),[root,'permutations',i,'components']));
      // Permutations can replace geometry and inherit base material slots.
      if (list(data?.permutations).some(p=>readField(p,'components','minecraft:geometry') && !readField(p,'components','minecraft:material_instances')))
        for (const u of file.uses) if (u.field[1] === 'components') u.inactive = false;
    }
    if (bp && (kind==='dialogue' || /"(?:commands?|on_entry|on_exit|timeline|queue_command|run_command)"/.test(text))) {
      const { embeddedCommands } = require('./code') as typeof import('./code');
      embeddedCommands(file,doc);
    }
  } catch (error) { file.issue = diagnostic(error); }
  return file;
}
