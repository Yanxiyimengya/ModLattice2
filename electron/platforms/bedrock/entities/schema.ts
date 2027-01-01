import {isObject} from '../../../serialization/values';
import {locomotion,movementDefaults,movementInteger} from './movement';
import {componentDecision} from '../compatibility/bedrock';
import type {Context,TargetLike} from '../compatibility/target';

// Presets expand once into ordinary Bedrock components. None is serialized as an editor flag.
export const root='minecraft:entity', client='minecraft:client_entity', spawn='minecraft:spawn_rules';
export const eggName=(translation:string)=>'item.spawn_egg.'+translation;
export const presets=['empty','effect','friendly','neutral','hostile','aquatic','aerial'] as const;
export type Preset=typeof presets[number];
export type SideFile='client'|'spawn';
// Only a pre-existing native definition can use the built-in namespace.
export const vanillaIdentifier=(id:unknown)=>typeof id==='string'&&/^minecraft:[a-z0-9_][a-z0-9_.-]{0,119}$/.test(id);
export type Path=(string|number)[];
export type Data=Record<string,unknown>;
export const kinds=['int','float','bool','enum'] as const;
export const combinations=['all_of','any_of','none_of'] as const;
export const family=(value='player',subject='other')=>({test:'is_family',subject,value});
export const targeting='minecraft:behavior.nearest_attackable_target';
export const swimWith='minecraft:behavior.swim_with_entity';
export const retaliate='minecraft:behavior.hurt_by_target';
export const damage='minecraft:damage_sensor';
export const base='minecraft:';
export const targetRow=()=>({filters:family(),max_dist:16});
export const triggerRow=()=>({cause:'entity_attack',deals_damage:true});
// Defaults are creation templates, independent of the game's implicit field defaults.
export const companionDefaults:Record<string,Data>={
  'minecraft:behavior.trade_with_player':{priority:1,max_distance_from_player:8},
  'minecraft:behavior.look_at_trading_player':{priority:2},
  'minecraft:tameable':{probability:1,tame_items:['minecraft:bone']},
  'minecraft:is_tamed':{},
  'minecraft:sittable':{},
  'minecraft:behavior.follow_owner':{priority:3,speed_multiplier:1.2,start_distance:4,stop_distance:2},
  'minecraft:behavior.stay_while_sitting':{priority:1},
};
export const componentDefaults:Record<string,Data>={
  ...movementDefaults,
  ...companionDefaults,
  'minecraft:health':{value:20,max:20},
  'minecraft:collision_box':{width:.65,height:1},
  'minecraft:type_family':{family:['mob']},
  'minecraft:movement':{value:.23},
  'minecraft:physics':{has_gravity:true,has_collision:true},
  'minecraft:scale':{value:1},
  'minecraft:movement.basic':{},
  'minecraft:navigation.walk':{can_walk:true,avoid_water:true,can_pass_doors:true},
  'minecraft:jump.static':{},
  'minecraft:can_climb':{},
  'minecraft:pushable':{is_pushable:true,is_pushable_by_piston:true},
  'minecraft:pushable_by_block':{},
  'minecraft:pushable_by_entity':{},
  'minecraft:nameable':{},
  'minecraft:behavior.float':{priority:0},
  'minecraft:behavior.random_stroll':{priority:6,speed_multiplier:1},
  'minecraft:behavior.look_at_player':{priority:7,look_distance:6,probability:.02},
  'minecraft:attack':{damage:3},
  'minecraft:behavior.melee_attack':{priority:3,speed_multiplier:1.2,track_target:true},
  'minecraft:behavior.delayed_attack':{priority:3,speed_multiplier:1.2,attack_duration:.55,hit_delay_pct:.5},
  [swimWith]:{priority:4,entity_types:[{filters:family()}]},
  [retaliate]:{priority:1},
  [targeting]:{priority:2,within_radius:24,must_see:true,reselect_targets:true,entity_types:[targetRow()]},
  [damage]:{triggers:[triggerRow()]},
  'minecraft:timer':{looping:false,time:3,time_down_event:{event:'',target:'self'}},
  'minecraft:environment_sensor':{triggers:[{filters:{test:'is_daytime',value:true},event:''}]},
};
export const numFields:Record<string,string[]>={
  health:['value','max'],collision_box:['width','height'],movement:['value'],scale:['value'],attack:['damage'],
  'behavior.look_at_player':['look_distance','probability'],
  'behavior.melee_attack':['speed_multiplier','reach_multiplier'],'behavior.delayed_attack':['speed_multiplier','attack_duration','hit_delay_pct'],'behavior.nearest_attackable_target':['within_radius'],timer:['time']
};
export function numberField(name:string,field:string) {
  const fractional=!movementInteger(name,field)&&!['damage','max'].includes(field) && name!=='health';
  return {min:['suffocate_time','y_offset','inhale_time'].includes(field)?-1e7:0, max:['probability','hit_delay_pct','success_rate','chance_to_stop','chance_per_tick_to_float'].includes(field)?1:1e7,
    precision:fractional?(field==='interval'?5:4):0, step:!fractional?1:name==='scale'?.05:.01,
    optional:!Object.hasOwn(componentDefaults[base+name]??{},field),
    unit:field==='attack_duration'||name==='timer'?'s':['width','height','within_radius','look_distance'].includes(field)?'blocks':''};
}
export const flagFields:Record<string,string[]>={
  physics:['has_gravity','has_collision'],pushable:['is_pushable','is_pushable_by_piston'],
  'behavior.nearest_attackable_target':['must_see','reselect_targets','must_reach'],
  'behavior.melee_attack':['track_target'],timer:['looping']
};
for(const [name,fields] of Object.entries(locomotion)){
  numFields[name]=Object.keys(fields).filter(k=>typeof fields[k]==='number');
  flagFields[name]=Object.keys(fields).filter(k=>typeof fields[k]==='boolean');
}
// A conversion is offered only when all fields and destinations are understood.
export const pushFlags = {is_pushable:'minecraft:pushable_by_entity',is_pushable_by_piston:'minecraft:pushable_by_block'};
export function pushMigration(data:Data,ctx:Context) {
  const value=data['minecraft:pushable'];
  if (!ctx.format || componentDecision(ctx,ctx.format,'entity','minecraft:pushable').allowed ||
      !isObject(value) ||
      Object.entries(value).some(([k,v])=>!Object.hasOwn(pushFlags,k)||typeof v!=='boolean') ||
      Object.values(pushFlags).some(key=>Object.hasOwn(data,key)||!componentDecision(ctx,ctx.format!,'entity',key).allowed))return;
  return Object.entries(pushFlags).filter(([flag])=>value[flag]!==false).map(([,name])=>name);
}
export const effectMaterials=['cutout','translucent','emissive'] as const;
export function effectDocument(identifier:string,version:string,ticks=60,radius=4,material='cutout'){
  return {format_version:version,[root]:{
    description:{identifier,is_spawnable:false,is_summonable:true,properties:{
      'modlattice:radius':{type:'int',range:[1,64],default:radius},
      'modlattice:material':{type:'enum',values:[...effectMaterials],default:material}}},
    component_groups:{'modlattice:expired':{'minecraft:instant_despawn':{}}},
    components:{
      'minecraft:type_family':{family:['modlattice_effect']},
      'minecraft:physics':{has_gravity:false,has_collision:false},
      'minecraft:collision_box':{width:0.01,height:0.01},
      'minecraft:damage_sensor':{triggers:[{cause:'all',deals_damage:false}]},
      'minecraft:timer':{time:ticks/20,looping:false,time_down_event:{event:'modlattice:expire',target:'self'}}
    },
    events:{'modlattice:expire':{add:{component_groups:['modlattice:expired']}}}
  }};
}
export function entityDocument(id:string,version:string,preset:Preset='empty',target:TargetLike=version){
  if(preset==='effect')return effectDocument(id,version);
  const components:Record<string,Data>={};
  if(preset!=='empty'){
    const name=id.split(':')[1];
    const keys=['health','collision_box','physics','movement'];
    if(preset==='aquatic')keys.push('underwater_movement','movement.sway','navigation.generic','breathable','behavior.random_swim','behavior.swim_wander');
    else if(preset==='aerial')keys.push('can_fly','flying_speed','navigation.hover','movement.hover','behavior.random_hover');
    else keys.push('movement.basic','navigation.walk','jump.static','can_climb',
      'pushable','pushable_by_block','pushable_by_entity','behavior.float','behavior.random_stroll','behavior.look_at_player');
    if(preset==='neutral'||preset==='hostile')keys.push('attack','behavior.melee_attack','behavior.hurt_by_target');
    if(preset==='hostile')keys.push('behavior.nearest_attackable_target');
    components['minecraft:type_family']={family:[name,preset==='hostile'?'monster':'animal','mob']};
    for(const key of keys) {
      if(componentDecision(target,version,'entity',base+key).allowed)
        components[base+key]=structuredClone(componentDefaults[base+key]);
    }
    if(preset==='aquatic'&&components[base+'physics']&&components[base+'behavior.random_swim']){
      components[base+'physics'].has_gravity=false;
      components[base+'behavior.random_swim'].interval=0;
    }
    if(components[retaliate])components[retaliate].entity_types=[{filters:{...family(name),operator:'!='}}];
  }
  return {format_version:version,[root]:{description:{identifier:id,is_spawnable:true,is_summonable:true},components}};
}
export function clientDocument(identifier:string){
  return {format_version:'1.10.0',[client]:{description:{identifier,materials:{default:'entity_alphatest'},
    textures:{default:'textures/entity/iron_golem'},geometry:{default:'geometry.irongolem'},
    render_controllers:['controller.render.default'],spawn_egg:{base_color:'#2C7568',overlay_color:'#BFEAD5'}}}};
}
export function spawnCondition(){
  return {'minecraft:spawns_on_surface':{},'minecraft:brightness_filter':{min:7,max:15,adjust_for_weather:true},
    'minecraft:weight':{default:5},'minecraft:herd':{min_size:1,max_size:2},
    'minecraft:biome_filter':{test:'has_biome_tag',operator:'==',value:'plains'}};
}
export function spawnDocument(identifier:string){
  return {format_version:'1.8.0',[spawn]:{description:{identifier,population_control:'animal'},conditions:[spawnCondition()]}};
}
export function property(type:string):Data{
  if(type==='enum')return {type,values:['idle','active'],default:'idle'};
  if(type==='bool')return {type,default:false};
  return {type,range:[0,10],default:0};
}
