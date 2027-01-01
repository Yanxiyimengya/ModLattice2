import { finite, read as readField, text, type Fields } from '../../../serialization/values';
import { msg } from '../../../i18n';
import { versionNumber } from '../compatibility/target';
import type { Field } from '../references/graph';
import { block, id, list, obj, word, type Check } from './check';
import { checkFilter } from './featureChecks';
import {checkClientBiome} from './clientBiome';
import {checkReplacements} from './biomeReplacement';
import { checkHeight,checkLimit,checkPlacementBounds } from './jigsaw';
import { steps, needsProcessor, numericHeight, type NativeKind } from './registry';
export {checkDimension} from './dimension';


export {steps} from './registry';

export function checkJigsaw(c:Check,kind:NativeKind,root:string,d:Fields) {
  const p=[root];
  if (versionNumber(c.target.format)<versionNumber('1.21.20')) c.add(['format_version'],msg('compatibility.format',
    {name:root,required:'1.21.20',version:c.target.format??''}),false,'format');
  function processor(v:unknown,at:Field,child=false) {
    c.require(at,'processor_type',readField(v,'processor_type'),id);
    switch (readField(v,'processor_type')) {
      case 'minecraft:capped':
        if (child) { c.add(at,msg('native.cappedDelegate')); return; }
        checkLimit(c,[...at,'limit'],readField(v,'limit'));
        processor(readField(v,'delegate'),[...at,'delegate'],true);
        return;
      case 'minecraft:protected_blocks':
        c.require(at,'value',readField(v,'value'));
        return;
      case 'minecraft:block_ignore':
        c.array([...at,'blocks'],readField(v,'blocks'),true).forEach((b,i)=>{
          if (!id(b)) c.add([...at,'blocks',i],msg('native.expected',{type:'block id'}));
        });
        return;
      case 'minecraft:rule': break;
      default:
        if (obj(v) && word(v.processor_type)) c.add(at,msg('native.unknown',{name:v.processor_type}),true);
        return;
    }
    c.array([...at,'rules'],readField(v,'rules')).forEach((r,i)=>{
      const path=[...at,'rules',i];
      c.require(path,'output_state',readField(r,'output_state'),block);
      for (const k of ['input_predicate','location_predicate']) {
        const test=readField(r,k);
        if (test===undefined) continue;
        c.require([...path,k],'predicate_type',readField(test,'predicate_type'),id);
        if (['minecraft:random_blockstate_match','minecraft:blockstate_match'].includes(text(readField(test,'predicate_type'))??'')) {
          c.gate([...path,k],'jigsaw.blockstate_match');
          c.require([...path,k],'block_state',readField(test,'block_state'),block);
        }
        if (['minecraft:random_block_match','minecraft:block_match'].includes(text(readField(test,'predicate_type'))??''))
          c.require([...path,k],'block',readField(test,'block'),id);
        if (readField(test,'predicate_type')==='minecraft:tag_match') c.require([...path,k],'tag',readField(test,'tag'));
        if (readField(test,'probability')!==undefined || String(readField(test,'predicate_type')).startsWith('minecraft:random_block'))
          c.range([...path,k,'probability'],readField(test,'probability'),0,1);
      }
      const pos=readField(r,'position_predicate'),loc=[...path,'position_predicate'];
      if (pos!==undefined) {
        c.require(loc,'predicate_type',readField(pos,'predicate_type'),id);
        if (readField(pos,'predicate_type')==='minecraft:axis_aligned_linear_pos') {
          if (readField(pos,'axis')!==undefined) c.one([...loc,'axis'],readField(pos,'axis'),['x','y','z']);
          for (const k of ['min_chance','max_chance']) if (readField(pos,k)!==undefined) c.range([...loc,k],readField(pos,k),0,1);
          for (const k of ['min_dist','max_dist']) if (readField(pos,k)!==undefined) c.range([...loc,k],readField(pos,k),0,2147483647,true);
          if ((finite(readField(pos,'min_dist'))??NaN)>(finite(readField(pos,'max_dist'))??NaN)) c.add(loc,msg('native.order'));
        }
      }
      if (readField(r,'block_entity_modifier')!==undefined) c.require([...path,'block_entity_modifier'],'type',readField(r,'block_entity_modifier','type'),id);
      if (readField(r,'block_entity_modifier','type')==='minecraft:append_loot')
        c.require([...path,'block_entity_modifier'],'loot_table',readField(r,'block_entity_modifier','loot_table'),id);
    });
  }
  switch(kind) {
    case 'jigsaw': {
      c.require(p,'start_pool',d.start_pool,id);
      c.one([...p,'step'],d.step,steps);
      c.range([...p,'max_depth'],d.max_depth,0,20,true);
      const height=d.start_height,at=[...p,'start_height'];
      for (const k of ['dimension_padding','pool_aliases','max_distance_from_center','start_jigsaw_name','liquid_settings'])
        if (d[k]!==undefined) c.gate([...p,k],'jigsaw.'+k);
      if (d.liquid_settings!==undefined) c.one([...p,'liquid_settings'],d.liquid_settings,['apply_waterlogging','ignore_waterlogging']);
      if (d.heightmap_projection==='none') c.gate([...p,'heightmap_projection'],'jigsaw.heightmap_none');
      else if (d.heightmap_projection!==undefined) c.one([...p,'heightmap_projection'],d.heightmap_projection,['world_surface','ocean_floor']);
      if (d.terrain_adaptation!==undefined) c.one([...p,'terrain_adaptation'],d.terrain_adaptation,['none','bury','beard_thin','beard_box','encapsulate']);
      if (numericHeight(c.target.version)) {
        if (!Number.isInteger(height) || !d.heightmap_projection) c.add(at,msg('native.numericHeight'),false,'component-version');
      }
      else if (Number.isInteger(height)) c.add(at,msg('native.legacy'),true);
      else if (!obj(height)) c.add(at,msg('native.expected',{type:'start_height'}));
      else checkHeight(c,at,height);
      checkPlacementBounds(c,root,d);
      if (d.biome_filters!==undefined) checkFilter(c,d.biome_filters,[...p,'biome_filters']);
      break;
    }
    case 'structureSet': {
      const pl=d.placement,at=[...p,'placement'];
      c.require(p,'placement',pl,obj);
      c.require(at,'type',readField(pl,'type'),id);
      if (readField(pl,'type')==='minecraft:random_spread') {
        c.range([...at,'salt'],readField(pl,'salt'),-2147483648,2147483647,true);
        c.range([...at,'spacing'],readField(pl,'spacing'),1,65535,true);
        c.range([...at,'separation'],readField(pl,'separation'),0,65535,true);
        if ((finite(readField(pl,'spacing'))??NaN)<=(finite(readField(pl,'separation'))??NaN)) c.add([...at,'spacing'],msg('native.spacing'));
        if (readField(pl,'spread_type')!==undefined) c.one([...at,'spread_type'],readField(pl,'spread_type'),['linear','triangular']);
      }
      c.array([...p,'structures'],d.structures).forEach((v,i)=>{
        c.require([...p,'structures',i],'structure',readField(v,'structure'),id);
        c.range([...p,'structures',i,'weight'],readField(v,'weight'),1,200,true);
      });
      break;
    }
    case 'templatePool':
      if (d.fallback!==undefined) c.require(p,'fallback',d.fallback,id);
      c.array([...p,'elements'],d.elements,true).forEach((v,i)=>{
        const path=[...p,'elements',i,'element'];
        if (readField(v,'weight')!==undefined) c.range([...p,'elements',i,'weight'],readField(v,'weight'),1,200,true);
        const e=readField(v,'element');
        c.require(path,'element_type',readField(e,'element_type'),id);
        if (readField(e,'element_type')==='minecraft:empty_pool_element') c.gate(path,'jigsaw.empty_pool_element');
        else if (readField(e,'element_type')==='minecraft:single_pool_element') {
          c.require(path,'location',readField(e,'location'),id);
          if (readField(e,'projection')!==undefined) {
            c.gate([...path,'projection'],'jigsaw.pool_projection');
            c.one([...path,'projection'],readField(e,'projection'),['rigid','terrain_matching']);
          }
          if (needsProcessor(c.target.version)) {
            if (!id(readField(e,'processors'))) c.add([...path,'processors'],msg('native.processorNeeded'),false,'component-version');
            if (text(readField(e,'location'))?.includes(':'))
              c.add([...path,'location'],msg('native.poolPath'),false,'component-version');
          }
          if (obj(readField(e,'processors'))) c.add([...path,'processors'],msg('native.inlineProcessor'));
          else if (readField(e,'processors')!==undefined && readField(e,'processors')!=='') c.require(path,'processors',readField(e,'processors'),id);
        } else if (['minecraft:feature_pool_element','minecraft:list_pool_element','minecraft:legacy_single_pool_element'].includes(text(readField(e,'element_type'))??''))
          c.add([...path,'element_type'],msg('native.poolUnsupported'),false,'component-version');
        else if (obj(e) && word(e.element_type)) c.add(path,msg('native.unknown',{name:e.element_type}),true);
      });
      break;
    case 'processorList':
      c.array([...p,'processors'],d.processors,true).forEach((v,i)=>processor(v,[...p,'processors',i]));
      break;
  }
}

export function checkBiome(c:Check,kind:NativeKind,root:string,d:Fields) {
  const components=d.components,p=[root,'components'];
  c.require([root],'components',components,obj);
  if (!obj(components)) return;
  if (kind==='clientBiome') return checkClientBiome(c,root,d);
  const identifier=readField(d.description,'identifier');
  const custom=word(identifier) && identifier.includes(':') && !identifier.startsWith('minecraft:');
  if (custom) {
    c.gate([root,'description','identifier'],'biome.custom');
    if (versionNumber(c.target.version)>=versionNumber('1.21.110') && versionNumber(c.target.format)<versionNumber('1.21.110'))
      c.add(['format_version'],msg('compatibility.format',{name:root,required:'1.21.110',version:c.target.format??''}),false,'format');
  }
  checkReplacements(c,components);
  const tags=components['minecraft:tags'];
  if (tags!==undefined) c.array([...p,'minecraft:tags','tags'],readField(tags,'tags'),true).forEach((t,i)=>{
    if (!word(t)) c.add([...p,'minecraft:tags','tags',i],msg('native.expected',{type:'tag'}));
  });
  for (const key of ['minecraft:surface_parameters','minecraft:surface_builder']) {
    if (components[key]===undefined) continue;
    const builder=key.endsWith('builder'),surface=builder?readField(components[key],'builder'):components[key];
    const path=builder?[...p,key,'builder']:[...p,key];
    if (builder) c.require(path,'type',readField(surface,'type'),id);
    for (const k of ['top_material','mid_material','sea_material','foundation_material','sea_floor_material'])
      if (readField(surface,k)!==undefined) c.require(path,k,readField(surface,k),block);
  }
  const climate=components['minecraft:climate'];
  if (readField(climate,'downfall')!==undefined) c.range([...p,'minecraft:climate','downfall'],readField(climate,'downfall'),0,1);
  if (readField(climate,'snow_accumulation')!==undefined && list(readField(climate,'snow_accumulation')).length!==2)
    c.add([...p,'minecraft:climate','snow_accumulation'],msg('native.expected',{type:'[min, max]'}));
}
