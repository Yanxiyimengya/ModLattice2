import { read as readField } from '../../../serialization/values';
import {failure} from '../../../i18n';
import {capability} from '../compatibility/bedrock';
import {context,type TargetLike} from '../compatibility/target';
import {leafBlock} from '../compatibility/blockNames';
import {regularCanopy,regularTrunk} from './treeDefaults';
import {block,obj} from './check';
import {treeCanopy,treeChildren,treeDecoration,treeProfile,treeRoot,treeTrunk,type TreeField} from './treeProfiles';
import type {TreeKey} from './treeLabels';
import type {ValueUpdate} from './featureValues';

export interface PartChange {
  operation:'addPart'|'removePart';
  field:TreeKey;
  parent:string[];
  replace?:TreeKey;
}
export interface PartOption extends PartChange {
  group:'trunk'|'canopy'|'other';
  node:TreeField;
}
export function partOptions(d:unknown,target:TargetLike) {
  const result:PartOption[]=[];
  const ctx=context(target);
  function visit(rows:TreeField[],body:unknown,parent:string[]) {
    const siblings=rows.filter(n=>n.type==='object' && readField(body,n.key)!==undefined);
    for (const node of rows) {
      if (node.type!=='object') continue;
      const field=node.key as TreeKey;
      const group=treeTrunk(field)?'trunk':treeCanopy(field)?'canopy':'other';
      const value=readField(body,field);
      const available=!field.startsWith('poplar_') || capability(ctx,'feature.poplar').allowed;
      if (value!==undefined) {
        if (!obj(value)) continue;
        if (!node.required && group!=='trunk') result.push({operation:'removePart',parent,field,group,node});
        if (available) visit(treeChildren(node),value,[...parent,field]);
      } else if (available) {
        const existing=group==='other'?[]:siblings.filter(n=>group==='trunk'?treeTrunk(n.key):treeCanopy(n.key));
        if (existing.length>1 || existing.length && !obj(readField(body,existing[0].key))) continue;
        result.push({operation:'addPart',parent,field,group,node,
          ...existing.length?{replace:existing[0].key as TreeKey}:{}});
      }
    }
  }
  if (obj(d)) visit(treeProfile(ctx.version),d,[]);
  return result;
}

// These are editable starting values. Only the required properties of this
// target's exact variant and documented, non-empty choices are initialized.
const amounts:Partial<Record<TreeKey,number>>={
  base:5,variance:2,scale:1,trunk_width:1,trunk_height:5,lean_height:2,lean_steps:2,
  height:3,radius:2,canopy_size:2,canopy_height:3,canopy_radius:2,
  outer_radius:3,inner_radius:2,core_width:1,base_radius:2,radius_step_modifier:0.5,
  lower_offset:1,upper_offset:2,max_radius:3,leaf_placement_attempts:40,
  log_length:4,branch_horizontal_length:3,branch_start_offset_from_top:-2,branch_end_offset_from_top:0,
  height_rand_a:2,height_rand_b:1,branch_length:2,branch_steps:2,branch_interval:2,branch_position:3,
  slope:0.4,density:1,min_altitude_factor:0.3,width_scale:1,foliage_altitude_factor:0.4,
  max_root_width:3,max_root_length:5,y_offset:0,cluster_radius:2,num_clusters:3,max_depth:2,
  min:0,max:1,one_branch:1,two_branches:1,two_branches_and_trunk:1,
};
const materials:Partial<Record<TreeKey,string>>={
  trunk_block:'oak_log',branch_block:'poplar_log',root_block:'mangrove_roots',
  hanging_block:'mangrove_propagule',mud_block:'mud',muddy_root_block:'muddy_mangrove_roots',
};
function initial(node:TreeField,parent:string,version:string):unknown {
  const key=node.key as TreeKey;
  switch (node.type) {
    case 'object': {
      if (key==='trunk') return regularTrunk();
      if (key==='canopy') return regularCanopy(version);
      const data:Record<string,unknown>={};
      for (const child of treeChildren(node)) if (child.required || key==='branch_canopy' && child.key==='acacia_canopy')
        data[child.key]=initial(child,key,version);
      if (key==='branches' && parent==='cherry_trunk')
        data.branch_start_offset_from_top={range_min:-3,range_max:-2};
      if (key==='poplar_canopy') data.height=4;
      if (key==='cherry_canopy') Object.assign(data,{height:4,radius:3});
      if (key==='acacia_trunk') Object.assign(data,{
        trunk_height:{base:4,intervals:[2],min_height_for_canopy:3},
        trunk_lean:{allow_diagonal_growth:true,lean_height:{range_min:2,range_max:3},
          lean_steps:{range_min:3,range_max:4},lean_length:{range_min:1,range_max:2}},
      });
      if (treeDecoration(key)) Object.assign(data,{decoration_block:'minecraft:vine',num_steps:1,step_direction:'down'});
      if (key==='above_root') Object.assign(data,{above_root_block:'minecraft:moss_block',above_root_chance:{numerator:1,denominator:4}});
      if (key==='canopy_slope') Object.assign(data,{rise:2,run:1});
      return data;
    }
    case 'block': {
      const species=parent.split('_')[0];
      if (key==='trunk_block' && ['acacia','cherry','mangrove','poplar'].includes(species)) return 'minecraft:'+species+'_log';
      if (key==='leaf_block' && species==='poplar') return 'minecraft:red_poplar_leaves';
      if (key==='leaf_block') return leafBlock(version,['spruce','acacia','cherry'].includes(species)?species:'oak');
      if (materials[key]) return 'minecraft:'+materials[key];
      break;
    }
    case 'array':
      if (key==='leaf_blocks') return [[leafBlock(version,parent==='mangrove_canopy'?'mangrove':'oak'),1]];
      if (key==='radius') return [{value:2,weight:1}];
      if (key==='may_replace') return ['minecraft:dirt'];
      if (key==='roots_may_grow_through') return ['minecraft:mud'];
      break;
    case 'integer':case 'decimal':case 'intRange':
      if (parent==='mega_trunk'&&key==='trunk_width') return 2;
      if (amounts[key]!==undefined) return amounts[key];
      if (key==='branch_slope') return 0.5;
      break;
    case 'boolean':return false;
    case 'chance':return {numerator:1,denominator:4};
  }
  throw failure('native.treeVariant');
}
export function partPlan(d:unknown,target:TargetLike,edit:PartChange):ValueUpdate[] {
  if (!Array.isArray(edit.parent) || Object.keys(edit).some(k=>!['field','operation','parent','replace'].includes(k)))
    throw failure('native.featureChanged');
  const current=partOptions(d,target).find(({field,parent,operation,replace})=>
    field===edit.field&&operation===edit.operation&&replace===edit.replace&&
    parent.length===edit.parent.length&&parent.every((k,i)=>edit.parent[i]===k));
  if (!current) throw failure('native.treeVariant');
  const keys=[treeRoot,...current.parent];
  const updates:ValueUpdate[]=[{keys:[...keys,current.field],
    value:edit.operation==='removePart'?undefined:initial(current.node,keys.at(-1)!,context(target).version)}];
  // Preserve an unambiguous leaf choice across single/weighted canopy variants.
  if (current.group==='canopy' && current.replace) {
    const old=readField(d,...current.parent,current.replace);
    const leaves=readField(old,'leaf_blocks');
    const material=readField(old,'leaf_block')??(Array.isArray(leaves)&&leaves.length===1?readField(leaves,0,0):undefined);
    const next=updates[0].value;
    if (block(material) && obj(next)) {
      if ('leaf_block' in next) next.leaf_block=material;
      else if ('leaf_blocks' in next) next.leaf_blocks=[[material,1]];
    }
  }
  if (current.replace) updates.push({keys:[...keys,current.replace],value:undefined});
  return updates;
}
