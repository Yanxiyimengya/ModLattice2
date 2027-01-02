import type {Scope} from '../../application/itemTargets';
import {machineKey,storageKey} from '../../application/blockComponents';
import type {Subject} from './components';

export type ComponentFamily=Subject|'particle'|'biome';
const names=(...keys:string[])=>keys.map(k=>'minecraft:'+k);

// The same projection is used by selectors, schema queries and the Java converters.
// Entity and particle support is field-specific. Their original BP/RP documents can
// also contain native-only behavior, which stays intact in the Bedrock projection.
export const usableKey='modlattice:usable';
export const usableMinimum='1.21.100';
export const projectedComponents:Record<ComponentFamily,string[]>={
  block:[...names('display_name','material_instances','geometry','collision_box','selection_box','light_emission',
    'destructible_by_mining','destructible_by_explosion','friction','loot','map_color'),storageKey,machineKey],
  item:[...names('display_name','icon','max_stack_size','food','use_animation','use_modifiers'),usableKey],
  entity:names('collision_box','health','movement','attack','navigation.walk','behavior.random_stroll',
    'behavior.melee_attack','behavior.delayed_attack','behavior.nearest_attackable_target','behavior.hurt_by_target','type_family','timer','loot'),
  particle:names('particle_lifetime_expression','particle_appearance_tinting'),
  biome:names('climate')
};
export const dedicatedComponents:Record<Subject,string[]>={
  entity:names('loot','trade_table','economy_trade_table'),item:names('icon','display_name'),
  block:names('material_instances','geometry','display_name','loot')
};
export const sharedRenderMethods=['opaque','alpha_test','blend'] as const;
export const materialFields=['texture','render_method','ambient_occlusion','face_dimming'] as const;
export const foodCompanions=['minecraft:use_animation','minecraft:use_modifiers'];
export const foodFields=['nutrition','saturation_modifier','can_always_eat'] as const;
export const blockToolFields:Record<string,string[]>={
  collision_box:['collision','collisionBoxes'],selection_box:['selection','selectionBox'],
  light_emission:['light'],friction:['friction'],destructible_by_mining:['breakTime'],
  destructible_by_explosion:['blastResistance'],material_instances:['texture','renderMethod','ambientOcclusion','faceDimming'],
  map_color:['mapColor']
};
export function supportsComponent(kind:ComponentFamily,key:string,scope:Scope='bedrock'){
  return scope==='bedrock'||projectedComponents[kind].includes(key);
}
const fields:Partial<Record<ComponentFamily,Record<string,readonly string[]>>>={
  block:{material_instances:materialFields,geometry:['identifier'],destructible_by_mining:['base_time_to_destroy','seconds_to_destroy'],
    destructible_by_explosion:['explosion_resistance'],map_color:['color']},
  item:{food:foodFields,use_modifiers:['use_duration']},
  particle:{particle_lifetime_expression:['max_lifetime'],particle_appearance_tinting:['color']},
  entity:{health:['value','max'],movement:['value'],collision_box:['width','height'],attack:['damage'],
    'behavior.nearest_attackable_target':['entity_types'],'behavior.melee_attack':['speed_multiplier'],
    'behavior.delayed_attack':['speed_multiplier'],timer:['time'],type_family:['family']},
  biome:{climate:['temperature','downfall']}
};
export function componentKeys(kind:ComponentFamily,key:string,scope:Scope){
  if(scope==='bedrock')return;
  if(!supportsComponent(kind,key,scope))return [];
  return fields[kind]?.[key.slice(10)];
}
