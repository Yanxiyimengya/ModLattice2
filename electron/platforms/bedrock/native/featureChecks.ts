import { isFiniteNumber, read as readField, type Fields } from '../../../serialization/values';
import {biomeTypes} from '../compatibility/biomeFilters';
import { msg } from '../../../i18n';
import { versionNumber } from '../compatibility/target';
import type { Field } from '../references/graph';
import { block, expression, id, integer, int32, finiteFloat, list, obj, word, type Check } from './check';
import {checkTree} from './treeChecks';
import {checkGeology} from './featureGeology';
import {growthDirections,integerSpan,attachmentKeys} from './featurePlants';
import { featureBinding } from './features';
import { isFeature, isReservedFeature, placementPasses } from './registry';
import { filterGroups } from './links';
import {oreRules} from './preview';
import {attachmentFaces} from './placementRules';
import {aggregateStops,validWeight} from './featureGroup';
import {searchAxes,triple,orderedVolume} from './featureSearch';

import {checkScatter,scatterParams,nestedFormat} from './scatter';
export {distributions,coordinateOrders} from './scatter';
export function checkFilter(c:Check,v:unknown,p:Field) {
  if (Array.isArray(v)) {
    if (!v.length) c.add(p,msg('native.nonempty'),true);
    v.forEach((entry,i)=>checkFilter(c,entry,[...p,i]));
  } else if (!obj(v)) c.add(p,msg('native.expected',{type:'filter'}));
  else if (v.test!==undefined) {
    c.require(p,'test',v.test);
    if (v.test==='has_biome_tag' || v.test==='is_biome') c.require(p,'value',v.value);
    if (v.test==='is_biome' && word(v.value) && !biomeTypes(c.target).includes(v.value))
      c.add([...p,'value'],msg('native.biomeTypeUnknown',{id:v.value}),true,'unverified');
  } else {
    const groups=Object.keys(v).filter(k=>filterGroups.includes(k));
    if (!groups.length) c.add(p,msg('native.expected',{type:'test / all_of / any_of / none_of'}));
    for (const k of groups) checkFilter(c,v[k],[...p,k]);
  }
}
export function checkFeature(c:Check,root:string,d:Fields) {
  const p=[root],type=root.slice(10);
  const req=(k:string,valid:(v:unknown)=>boolean=id)=>c.require(p,k,d[k],valid);
  const many=(key:string,validate:(v:unknown,at:Field)=>void)=>{
    c.array([...p,key],d[key]).forEach((v,i)=>validate(v,[...p,key,i]));
  };
  const checkBlock=(value:unknown,at:Field)=>{
    if (!block(value)) c.add(at,msg('native.expected',{type:'block'}));
  };
  const bool=(v:unknown)=>typeof v==='boolean';
  const intRange=(v:unknown)=>integer(v) || obj(v) && integer(v.range_min) && integer(v.range_max) && v.range_min<=v.range_max;
  const weighted=(v:unknown,at:Field,valid:(v:unknown)=>boolean)=>{
    if (!Array.isArray(v) || v.length!==2 || !valid(v[0]) || !validWeight(v[1]))
      c.add(at,msg('native.expected',{type:'[value, weight > 0]'}));
  };
  const replace=(r:unknown,at:Field)=>{
    c.require(at,'places_block',readField(r,'places_block'),block);
    if (readField(r,'may_replace')!==undefined) c.array([...at,'may_replace'],readField(r,'may_replace')).forEach((v,i)=>checkBlock(v,[...at,'may_replace',i]));
  };
  if (type==='feature_rules') {
    c.require([...p,'description'],'places_feature',readField(d.description,'places_feature'),id);
    req('conditions',obj);
    if (obj(d.conditions)) {
      const at=[root,'conditions'];
      const pass=d.conditions.placement_pass;
      if (!word(pass)) c.require(at,'placement_pass',pass);
      else if (!placementPasses.includes(pass)) c.add([...at,'placement_pass'],msg('native.unknown',{name:pass}),true,'unverified');
      const filter=d.conditions['minecraft:biome_filter'];
      if (filter===undefined) c.add(at,msg('native.noFilter'),true);
      else checkFilter(c,filter,[...at,'minecraft:biome_filter']);
    }
    if (scatterParams.some(k=>d[k]!==undefined)) c.add(p,msg('native.distribution',{key:'distribution'}));
    if (d.distribution!==undefined) checkScatter(c,d.distribution,[...p,'distribution']);
    return;
  }
  if (isReservedFeature(type)) return c.gate(p,'feature.'+type);
  if (!isFeature(type)) return c.add(p,msg('native.unknown',{name:root}),true,'unverified');
  c.gate(p,'feature.'+type,true);
  if (featureBinding(type)==='feature' && ['search_feature','scatter_feature'].includes(type))
    req('places_feature');
  switch(type) {
    case 'height_difference_filter_feature':
      req('places_feature');
      if (versionNumber(c.target.format)<versionNumber('1.26.30'))
        c.add(['format_version'],msg('native.heightFormat'),true,'unverified');
      c.range([...p,'search_radius'],d.search_radius,0,2147483647,true);
      for (const side of ['upward','downward']) {
        const low='min_required_'+side+'_height_diff',high='max_allowed_'+side+'_height_diff';
        for(const key of [low,high]) if(d[key]!==undefined) c.range([...p,key],d[key],0,2147483647,true);
        if (integer(d[low]) && integer(d[high]) && d[low]>d[high])
          c.add([...p,high],msg('native.heightThreshold',{low,high}));
      }
      break;
    case 'multi_block_feature': case 'horizontal_tree_decoration_feature':
      req('places_block',block);
      for(const key of type==='multi_block_feature'?['enforce_placement_rules','randomize_rotation']:['allow_adjacent','bark_side_only'])
        if (d[key]!==undefined) req(key,bool);
      if (type==='multi_block_feature') {
        // Tagged Features.html uses 1.26.40 through v1.26.70.3. Learn now
        // specifies 1.26.50. Keep the sample and make the conflict visible.
        if (versionNumber(c.target.format)<versionNumber('1.26.50'))
          c.add(['format_version'],msg('native.multiFormat'),true,'unverified');
        if (d.may_replace!==undefined) many('may_replace',checkBlock);
        const part=readField(d.places_block,'states','minecraft:multi_block_part');
        if (part!==undefined && part!==0) c.add([...p,'places_block','states','minecraft:multi_block_part'],msg('native.multiPart'));
      }
      break;
    case 'multipart_block_column_feature':
      for(const key of ['tip_block','frustum_block','middle_block','base_block']) req(key,block);
      if ((d.weighted_heights===undefined)===(d.height_range===undefined)) c.add(p,msg('native.columnChoice'));
      if (d.height_range!==undefined) req('height_range',v=>intRange(v) && (integer(v)?v:obj(v) && integer(v.range_min)?v.range_min:0)>0);
      if (d.weighted_heights!==undefined) many('weighted_heights',(v,at)=>{
        if (Array.isArray(v)) weighted(v,at,n=>integer(n)&&n>0);
        else if (obj(v) && Object.hasOwn(v,'data')) weighted([v.data,v.weight],at,n=>integer(n)&&n>0);
        else c.add(at,msg('native.expected',{type:'weighted_choice'}),true,'unverified');
      });
      if (d.direction!==undefined) c.one([...p,'direction'],d.direction,['UP','DOWN','EAST','WEST','SOUTH','NORTH']);
      for (const key of ['may_replace','may_place_on']) if (d[key]!==undefined) many(key,checkBlock);
      break;
    case 'ore_feature':
      c.range([...p,'count'],d.count,1,2147483647,true);
      if (d.discard_chance_on_air_exposure!==undefined) c.range([...p,'discard_chance_on_air_exposure'],d.discard_chance_on_air_exposure,0,1);
      if (d.replace_rules!==undefined) {
        if (d.places_block!==undefined || d.may_replace!==undefined) c.add(p,msg('native.ambiguous',{keys:'replace_rules / places_block'}));
        many('replace_rules',replace);
        for (const row of oreRules(d)) {
          const at=[...p,'replace_rules',row.index];
          if (row.shadows!==undefined) c.add(at,msg('native.oreMasked',{index:row.shadows+1}),true);
          for (const {id,index,at:i} of row.covered) c.add([...at,'may_replace',i],msg(
            row.index===index?'native.oreDuplicate':'native.oreCovered',{id,index:index+1}),true);
        }
      } else {
        replace(d,p);
        if (d.places_block!==undefined) c.add([...p,'places_block'],msg('native.legacy'),true);
      }
      break;
    case 'single_block_feature':
      if (Array.isArray(d.places_block)) {
        c.gate([...p,'places_block'],'feature.weighted_blocks');
        many('places_block',(v,at)=>{
          c.require(at,'block',readField(v,'block'),block);
          c.require(at,'weight',readField(v,'weight'),x=>isFiniteNumber(x)&&x>0);
        });
      }
      else req('places_block',block);
      for (const key of ['enforce_placement_rules','enforce_survivability_rules']) req(key,bool);
      for (const key of ['randomize_rotation','may_not_attach_to']) if (d[key]!==undefined) {
        c.gate([...p,key],'feature.'+key);
        req(key,key==='randomize_rotation'?bool:obj);
      }
      if (d.may_attach_to!==undefined) req('may_attach_to',obj);
      for (const key of ['may_attach_to','may_not_attach_to']) {
        const rule=d[key];
        if (!obj(rule)) continue;
        const at=[...p,key];
        if (key==='may_attach_to') {
          if (rule.min_sides_must_attach!==undefined) c.range([...at,'min_sides_must_attach'],rule.min_sides_must_attach,1,4,true);
          if (rule.auto_rotate!==undefined) c.require(at,'auto_rotate',rule.auto_rotate,bool);
          if (rule.auto_rotate && d.randomize_rotation) c.add([...at,'auto_rotate'],msg('native.autoIgnored'),true);
        }
        for (const face of attachmentFaces) {
          if (rule[face]===undefined) continue;
          if (face==='diagonal') c.gate([...at,face],'feature.diagonal');
          if (Array.isArray(rule[face])) rule[face].forEach((v:unknown,i:number)=>checkBlock(v,[...at,face,i]));
          else checkBlock(rule[face],[...at,face]);
        }
      }
      if (d.may_replace!==undefined) c.array([...p,'may_replace'],d.may_replace,true).forEach((v,i)=>checkBlock(v,[...p,'may_replace',i]));
      break;
    case 'structure_template_feature':
      req('structure_name');
      req('constraints',obj);
      if (d.rotate_around_center!==undefined) {
        c.gate([...p,'rotate_around_center'],'feature.rotate_around_center',true);
        req('rotate_around_center',bool);
      }
      if (d.ground_level!==undefined) {
        c.gate([...p,'ground_level'],'feature.ground_level');
        c.range([...p,'ground_level'],d.ground_level,0,2147483647,true);
      }
      for (const name of ['grounded','unburied','leveled'] as const) if (readField(d,'constraints',name)!==undefined) {
        const at=[...p,'constraints',name];
        if (!obj(readField(d,'constraints',name))) c.add(at,msg('native.expected',{type:'object'}));
        if (name==='leveled') {
          c.gate(at,'feature.leveled');
          const max=readField(d,'constraints',name,'max_steepness');
          if (max!==undefined) c.range([...at,'max_steepness'],max,0,8,true);
        }
      }
      if (readField(d.constraints,'block_intersection')!==undefined) {
        const row=readField(d.constraints,'block_intersection');
        const motion='only_check_intersection_for_motion_blocking_blocks';
        if (readField(row,motion)!==undefined) {
          const at=[...p,'constraints','block_intersection',motion];
          c.gate(at,'feature.'+motion);
          if (!bool(readField(row,motion))) c.add(at,msg('native.expected',{type:'boolean'}));
        }
        if (readField(row,'block_whitelist')!==undefined && readField(row,'block_allowlist')!==undefined)
          c.add([...p,'constraints','block_intersection'],msg('native.ambiguous',{keys:'block_allowlist / block_whitelist'}));
        const key=readField(row,'block_whitelist')!==undefined?'block_whitelist':'block_allowlist';
        const at=[...p,'constraints','block_intersection',key];
        c.array(at,readField(row,key),true).forEach((v,i)=>checkBlock(v,[...at,i]));
      }
      if (d.adjustment_radius!==undefined) c.range([...p,'adjustment_radius'],d.adjustment_radius,0,16,true);
      if (d.facing_direction!==undefined) c.one([...p,'facing_direction'],d.facing_direction,['north','south','east','west','random']);
      break;
    case 'scatter_feature': {
      const nested=d.distribution!==undefined;
      if (d.project_input_to_floor!==undefined) req('project_input_to_floor',bool);
      const modern=versionNumber(c.target.format)>=versionNumber(nestedFormat);
      // Official Creator examples also contain a nested distribution with a pre-1.21.20 format.
      if (nested!==modern) c.add(p,msg('native.distribution',{key:modern?'distribution':root}),true,'component-version');
      if (nested && scatterParams.some(k=>d[k]!==undefined))
        c.add(p,msg('native.ambiguous',{keys:'distribution / x,y,z,iterations'}));
      checkScatter(c,nested?d.distribution:d,nested?[...p,'distribution']:p);
      break;
    }
    case 'sequence_feature': case 'aggregate_feature': case 'weighted_random_feature':
      if (type==='aggregate_feature' && d.early_out!==undefined)
        c.one([...p,'early_out'],d.early_out,[...aggregateStops]);
      many('features',(v,at)=>{
        if (type==='weighted_random_feature') {
          if (!Array.isArray(v) || v.length!==2) c.add(at,msg('native.expected',{type:'[feature, weight > 0]'}));
          else {
            if (!id(v[0])) c.add([...at,0],msg('native.expected',{type:'feature'}));
            if (!validWeight(v[1])) c.add([...at,1],msg('native.groupWeight'));
          }
        } else if (!id(v)) c.add(at,msg('native.expected',{type:'feature'}));
      });
      break;
    case 'search_feature':
      c.one([...p,'search_axis'],d.search_axis,searchAxes);
      for (const k of ['min','max']) c.require([...p,'search_volume'],k,readField(d,'search_volume',k),triple);
      if (triple(readField(d.search_volume,'min')) && triple(readField(d.search_volume,'max')) && !orderedVolume(d.search_volume))
        c.add([...p,'search_volume'],msg('native.order'));
      if (d.required_successes!==undefined) c.range([...p,'required_successes'],d.required_successes,1,2147483647,true);
      break;
    case 'snap_to_surface_feature': {
      req('feature_to_snap');
      const modern=versionNumber(c.target.format)>=versionNumber('1.26.50');
      if (d.search_range!==undefined && d.vertical_search_range!==undefined)
        c.add(p,msg('native.ambiguous',{keys:'search_range / vertical_search_range'}));
      if (d.search_range!==undefined) c.gate([...p,'search_range'],'feature.search_range');
      if (modern && d.vertical_search_range!==undefined) c.add([...p,'vertical_search_range'],msg('native.snapLegacy'),true,'unverified');
      req(d.search_range!==undefined || modern && d.vertical_search_range===undefined?'search_range':'vertical_search_range',integer);
      if (d.surface==='wall') c.gate([...p,'surface'],'feature.snap_wall');
      else if (d.surface!==undefined) c.one([...p,'surface'],d.surface,['ceiling','floor','random_horizontal','wall']);
      if (d.allowed_surface_blocks!==undefined) {
        c.gate([...p,'allowed_surface_blocks'],'feature.allowed_surface_blocks');
        const at=[...p,'allowed_surface_blocks'];
        c.array(at,d.allowed_surface_blocks,true).forEach((v,i)=>checkBlock(v,[...at,i]));
      }
      if (d.embed_in_surface!==undefined) c.gate([...p,'embed_in_surface'],'feature.embed_in_surface',true);
      if (d.allow_non_air_placement!==undefined) c.gate([...p,'allow_non_air_placement'],'feature.allow_non_air_placement');
      for (const key of ['allow_air_placement','allow_underwater_placement','allow_non_air_placement','embed_in_surface'])
        if (d[key]!==undefined) req(key,bool);
      break;
    }
    case 'surface_relative_threshold_feature':
      req('feature_to_place');
      if (d.minimum_distance_below_surface!==undefined)
        c.range([...p,'minimum_distance_below_surface'],d.minimum_distance_below_surface,-2147483648,2147483647,true);
      break;
    case 'vegetation_patch_feature':
      req('vegetation_feature'); req('ground_block',block); req('vertical_range',int32);
      c.array([...p,'replaceable_blocks'],d.replaceable_blocks,true).forEach((v,i)=>checkBlock(v,[...p,'replaceable_blocks',i]));
      req('depth',integerSpan); req('horizontal_radius',integerSpan);
      if (d.surface!==undefined) c.one([...p,'surface'],d.surface,['ceiling','floor']);
      for (const k of ['vegetation_chance','extra_deep_block_chance','extra_edge_column_chance']) if (d[k]!==undefined) {
        if (!finiteFloat(d[k]) || k==='extra_edge_column_chance' && d[k]<0) c.range([...p,k],d[k],0,1);
        else if (d[k]<0||d[k]>1) c.add([...p,k],msg('native.plantOutside'),true,'unverified');
      }
      if (d.waterlogged!==undefined) req('waterlogged',bool);
      break;
    case 'multiface_feature':
      req('places_block',block); c.range([...p,'search_range'],d.search_range,1,64,true);
      for (const k of attachmentKeys) req(k,bool);
      if (attachmentKeys.every(k=>d[k]===false)) c.add(p,msg('native.plantNoSurface'),true);
      if (d.can_place_on!==undefined) many('can_place_on',checkBlock);
      c.range([...p,'chance_of_spreading'],d.chance_of_spreading,0,1); break;
    case 'partially_exposed_blob_feature':
      if (d.exposed_face!==undefined) {
        if (!word(d.exposed_face)) req('exposed_face',word);
        else if (d.exposed_face!=='up') c.add([...p,'exposed_face'],msg('native.plantBadFace'),true,'unverified');
      }
      req('places_block',block); c.range([...p,'placement_radius_around_floor'],d.placement_radius_around_floor,1,8,true);
      c.range([...p,'placement_probability_per_valid_position'],d.placement_probability_per_valid_position,0,1); break;
    case 'growing_plant_feature':
      for (const key of ['height_distribution','body_blocks','head_blocks']) many(key,(v,at)=>weighted(v,at,key==='height_distribution'?integerSpan:block));
      if (d.age!==undefined) req('age',integerSpan);
      if (d.allow_water!==undefined) req('allow_water',bool);
      c.one([...p,'growth_direction'],d.growth_direction,growthDirections); break;
    case 'tree_feature': checkTree(c,d);break;
    case 'geode_feature': case 'fossil_feature':
    case 'cave_carver_feature': case 'underwater_cave_carver_feature': case 'nether_cave_carver_feature':
      checkGeology(c,root,d);
      break;
  }
}
