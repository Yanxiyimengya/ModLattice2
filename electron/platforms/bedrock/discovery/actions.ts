import {inventory,observed,tests} from './native';
import {versionNumber} from '../compatibility/target';

const examples:Record<string,string>={
  has_equipment:'minecraft:iron_sword',has_damaged_equipment:'minecraft:iron_sword',has_equipment_tag:'minecraft:is_sword',
  actor_has_item_with_enchantment_in_slot:'sharpness',
  has_tag:'friendly',is_family:'player',has_component:'minecraft:health',has_biome_tag:'plains',
  is_biome:'plain',has_mob_effect:'speed',in_block:'minecraft:water',is_block:'minecraft:stone',
  is_controlling_passenger_family:'player',is_vehicle_family:'mob',has_item_with_component:'minecraft:food',
  is_weather:'rain',weather:'rain',weather_at_position:'rain'
};
export const equipmentSlots='any armor body feet hand head interaction_hand inventory leg main_hand torso'.split(' ');
export function testDomain(id:string){
  if(id==='is_game_rule')return 'domobspawning';
  if(['has_equipment','has_damaged_equipment','has_equipment_tag','has_same_equipment_in_slot_as','actor_has_item_with_enchantment_in_slot'].includes(id))return 'any';
}
export function testSeed(id:string,version:string,biome=false){
  if(!Object.hasOwn(tests,id)||!observed('filter',id,version))return;
  if(biome&&!['is_biome','has_biome_tag'].includes(id))return;
  const spec=tests[id];
  if(spec.domain&&!testDomain(id)||id==='has_property')return;
  if(spec.type==='Boolean')return true;
  if(spec.type==='Integer'||spec.type==='Decimal')return id==='random_chance'?2:0;
  return examples[id]??spec.values?.[0];
}
const additional:Record<string,Record<string,unknown>>={
  delay_filter:{min:1,max:10,spawn_chance:100},player_in_village_filter:{distance:32},
  spawns_on_block_filter:{name:'minecraft:grass_block'},spawns_on_block_prevented_filter:{name:'minecraft:lava'},
  spawns_above_block_filter:{blocks:['minecraft:grass_block'],distance:1},
  distance_filter:{min:24,max:128},height_filter:{min:0,max:128},
  difficulty_filter:{min:'peaceful',max:'hard'},density_limit:{surface:4,underground:4},
  world_age_filter:{min:0,max:24000},disallow_spawns_in_bubble:{},is_persistent:{},
  spawns_underground:{},spawns_underwater:{},spawns_lava:{},
};
export function spawnFields(id:string,version:string,owner?:string,events:string[]=[]):unknown{
  if(versionNumber(version)<versionNumber('1.21.50'))return;
  if(id==='mob_event_filter'&&version==='1.26.70')return {event:'minecraft:pillager_patrols_event'};
  if(id==='spawn_event'&&events.length)return {event:events[0]};
  if(id==='permute_type'&&owner)return [{weight:1,entity_type:owner}];
  return Object.hasOwn(additional,id)?structuredClone(additional[id]):undefined;
}
export const spawnBasics=['biome_filter','brightness_filter','herd','spawns_on_surface','weight'];
export const eventActions=Object.keys(inventory.event);

