import {entityKeys} from '../compatibility/entityKeys';
import {detailedSeed} from './templates';
import {properties} from './properties';
import type {Context} from '../compatibility/target';
import {componentDecision} from '../compatibility/bedrock';
import {companionDefaults,componentDefaults,type Data} from '../entities/schema';
import {atLeast,entityShape,short,minimal,type FieldSpec,type Shape} from './native';

const priority:FieldSpec={type:'integer',initial:0,min:0};
const number=(initial:number,min=0,max?:number):FieldSpec=>({type:'number',initial,min,max});
const bool=(initial:boolean):FieldSpec=>({type:'boolean',initial});
const chance=number(.02,0,1);
// The retail schema calls these "Dynamic value". The Server Entity Properties
// reference specifies the object variant and its defaults. Keep scalar forms intact.
const variant:FieldSpec={type:'integer',initial:0,min:0};
const attributes:Record<string,FieldSpec>={
  variant,mark_variant:variant,skin_id:variant,sound_volume:number(1),
  default_look_angle:number(0,-360,360),ground_offset:number(0,-1e6),
  movement_sound_distance_offset:number(1),push_through:number(0),walk_animation_speed:number(1),
  ambient_sound_interval:number(8),
};
export const attributeKeys=Object.keys(attributes).map(id=>'minecraft:'+id);
function attributeShape(id:string):Shape|undefined{
  if(!Object.hasOwn(attributes,id))return;
  const value=attributes[id];
  return id==='ambient_sound_interval'?{fields:{value,range:number(16)},complex:['event_name','event_names'],required:[]}:
    {fields:{value},complex:[],required:[]};
}
const goals=['behavior.trade_with_player','behavior.look_at_trading_player','behavior.follow_owner','behavior.stay_while_sitting'];
export const focused=(key:string)=>Object.hasOwn(companionDefaults,key);
export const specialFields:Record<string,string[]>={
  tameable:['tame_items','tame_event'],sittable:['sit_event','stand_event'],
  'behavior.trade_with_player':['filters'],'behavior.look_at_trading_player':['look_time'],
};
// The retail dynamic-value nodes do not describe these fields. Keep the documented
// legacy shapes separate from the exact game/format snapshots.
export function editShape(ctx:Context,key:string):Shape|undefined{
  const id=short(key),raw=entityShape(ctx,key);
  if(!focused(key))return raw??attributeShape(id);
  const fields:Record<string,FieldSpec>=goals.includes(id)?{priority}:{};
  if(id==='tameable')fields.probability={...chance,initial:1};
  if(id==='behavior.trade_with_player')fields.max_distance_from_player={type:'number',initial:8,gt:0};
  if(id==='behavior.look_at_trading_player')Object.assign(fields,{
    probability:chance,look_distance:number(8),
    angle_of_view_horizontal:{...number(360,0,360),type:'integer'},angle_of_view_vertical:{...number(360,0,360),type:'integer'}
  });
  if(id==='behavior.follow_owner'){
    Object.assign(fields,{speed_multiplier:number(1),start_distance:number(10),stop_distance:number(2),
      can_teleport:bool(true),ignore_vibration:bool(!atLeast(ctx,'1.26.20')),max_distance:number(60)});
    if(atLeast(ctx,'1.21.20'))fields.post_teleport_distance={type:'integer',initial:3,min:0};
  }
  const complex=[...specialFields[id]??[]];
  if(raw?.complex.includes('control_flags'))complex.push('control_flags');
  return {fields,complex,required:[]};
}
// A few registered keys describe a specific vanilla actor or are engine-provided.
export const contextual=['behavior.enderman_leave_block','behavior.enderman_take_block','entity_armor_equipment_slot_mapping',
  'exhaustion_values','ravager_blocked','wither_target_highest_damage'];
const restricted=/^(?:player\.|memory_|behavior\.(?:dragon|wither_|vex_|squid_|slime_|silverfish_|skeleton_horse_trap|guardian_attack)|uses_legacy_|vibration_listener$|managed_wandering_trader$|npc$|raid_trigger$|tick_world$|instant_despawn$|transient$|is_illager_captain$)/;
export const internal=(key:string)=>restricted.test(short(key));
// Additional reviewed goals with scalar properties and no mandatory target/event payload.
const ordinary=new Set(('follow_parent flee_sun find_cover lay_down move_indoors move_outdoors move_to_lava move_towards_target '+
  'open_door pet_sleep_with_owner random_sitting random_look_around_and_sit restrict_sun roll stroll_towards_village '+
  'move_to_village move_through_village move_to_random_block random_breach').split(' ').map(n=>'behavior.'+n));
export function seedEntity(ctx:Context,key:string,owner='',event=''):Data|undefined{
  const decision=componentDecision(ctx,ctx.format??'','entity',key);
  if(!decision.allowed||decision.status==='deprecated'||internal(key)||contextual.includes(short(key)))return;
  if(Object.hasOwn(componentDefaults,key))return structuredClone(componentDefaults[key]);
  if(!owner&&['breedable','offspring'].includes(short(key)))return;
  const specific=entityKeys(ctx)&&detailedSeed(ctx,key,owner,event);
  if(specific)return specific;
  const name=short(key),shape=entityShape(ctx,key);
  if(!shape&&Object.hasOwn(attributes,name))return {value:attributes[name].initial};
  if(['loot','trade_table','economy_trade_table','rideable','on_target_acquired','on_target_escape','spell_effects'].includes(name))return;
  if(!shape||shape.deprecated||shape.required.length||(!minimal.has(name)&&!ordinary.has(name)))return;
  if(shape.complex.some(k=>k!=='control_flags')&&!minimal.has(name))return;
  if(name.startsWith('behavior.'))return shape.fields.priority?{priority:5}:undefined;
  return {};
}
export function entityMode(ctx:Context,key:string){
  if(!componentDecision(ctx,ctx.format??'','entity',key).allowed)return 'unavailable';
  if(internal(key)||contextual.includes(short(key))||entityShape(ctx,key)?.deprecated)return 'restricted';
  if(focused(key))return 'focused';
  if(Object.hasOwn(componentDefaults,key))return 'existing';
  if(entityKeys(ctx)&&detailedSeed(ctx,key,'minecraft:cow','qa:local'))return 'native';
  if(seedEntity(ctx,key))return 'schema';
  if(Object.keys(entityShape(ctx,key)?.fields??{}).length)return 'editOnly';
  if(Object.keys(properties(ctx,'entity',key)?.fields??{}).length)return 'editOnly';
  return 'source';
}
