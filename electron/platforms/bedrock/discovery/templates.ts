import {read, isObject} from '../../../serialization/values';
import {atLeast,short} from './native';
import {properties,valid} from './properties';
import type {Context} from '../compatibility/target';
import type {Data} from '../entities/schema';

// Safe templates are explicit. A component's presence in a schema alone is not a reason to create it.
const goals=new Set(('break_door celebrate celebrate_survive circle_around_anchor door_interact drink_milk eat_carried_item '+
  'find_mount follow_mob go_home jump_to_block look_at_entity look_at_target mount_pathing move_to_liquid nap panic pickup_items '+
  'play play_dead random_sitting restrict_open_door run_around_like_crazy scare_mob stop_riding take_flower teleport_to_owner ').trim().split(' '));
const seeds:Record<string,Data>={
  // Exact target only. These templates are checked against the projected shape below.
  bucketable:{},
  rideable:{seat_count:1,family_types:['player','chicken'],pull_in_entities:false,seats:[{position:[0,1,0]}]},
  addrider:{riders:[{entity_type:'minecraft:chicken'}]},
  'behavior.eat_mob':{priority:7,run_speed:2,eat_animation_time:0.3,pull_in_force:0.75,reach_mob_distance:1.75,loot_table:'loot_tables/entities/frog.json'},
  'behavior.move_to_poi':{priority:5,poi_type:'bed',speed_multiplier:1},
  'behavior.random_search_and_dig':{priority:5,target_blocks:['minecraft:dirt'],speed_multiplier:1.25,search_range_xz:20,search_range_y:3,
    goal_radius:2,cooldown_range:{min:10,max:20},digging_duration_range:{min:8,max:10},spawn_item_after_seconds:6,
    item_table:'loot_tables/gameplay/entities/sniffer_seeds.json'},
  'behavior.send_event':{priority:3,event_choices:[{weight:3,cast_duration:3,cooldown_time:5,min_activation_range:0,max_activation_range:16,
    filters:{all_of:[{subject:'other',test:'is_family',value:'sheep'},{subject:'other',test:'is_color',value:'blue'}]},
    sequence:[{base_delay:2,event:'wololo'}]}]},
  'behavior.summon_entity':{priority:3,summon_choices:[{weight:1,cast_duration:2,cooldown_time:5,min_activation_range:0,max_activation_range:3,
    sequence:[{base_delay:1,shape:'circle',num_entities_spawned:1,entity_lifespan:1.1,entity_type:'minecraft:evocation_fang',size:1.5,target:'self'}]}]},
  ignore_cannot_be_attacked:{filters:{test:'is_family',subject:'other',value:'monster'}},
  explode:{fuse_lit:false,fuse_length:4,power:1,breaks_blocks:false,causes_fire:false},
  transformation:{into:'minecraft:cow',delay:{value:15}},
  // Reviewed retail examples. Leave optional sound, particle and animation hooks unset.
  anger_level:{angry_threshold:80,angry_boost:20,anger_decrement_interval:1,default_annoyingness:35,default_projectile_annoyingness:10,max_anger:150},
  apply_knockback_rules:{presets:[{vertical_power:0.1,vertical_velocity_cap:0.1}]},
  barter:{barter_table:'loot_tables/entities/piglin_barter.json',cooldown_after_being_attacked:20},
  'behavior.aquatic_charge_attack':{priority:3,charge_speed:0.96,charge_cooldown_time:{min:4,max:4}},
  'behavior.croak':{priority:6,duration:{min:4.5,max:4.5},interval:{min:10,max:20},filters:{test:'in_water',value:false}},
  'behavior.drink_potion':{priority:4,potions:[{id:7,chance:1,filters:{all_of:[{test:'is_daytime',value:false},{test:'is_visible',value:true}]}}]},
  'behavior.sonic_boom':{priority:3,duration:3,attack_damage:10,attack_cooldown:2,speed_multiplier:1.2},
  'behavior.use_kinetic_weapon':{priority:3,approach_distance:10,reposition_distance:{min:6,max:7},cooldown_distance:{min:9,max:11},track_target:true},
  'behavior.transport_items':{priority:3,source_container_types:[{name:'minecraft:copper_chest'}],destination_container_types:[{name:'minecraft:chest'}],
    max_stack_size:16,search_strategy:'nearest',search_distance:[32,8],initial_cooldown:3,idle_cooldown:7,place_strategy:'with_matching_or_empty'},
  dash_action:{cooldown_time:2.75,horizontal_momentum:20,vertical_momentum:0.6},
  game_event_movement_tracking:{emit_move:true},
  hurt_on_condition:{damage_conditions:[{cause:'lava',damage_per_tick:4,filters:{subject:'self',test:'in_lava',value:true}}]},
  spell_effects:{add_effects:[{effect:'speed',duration:10}]},
  'behavior.tempt':{priority:4,items:['minecraft:wheat'],speed_multiplier:1.1},
  'behavior.beg':{priority:5,items:['minecraft:wheat']},
  'behavior.avoid_block':{priority:4,target_blocks:['minecraft:fire']},
  'behavior.move_to_block':{priority:5,target_blocks:['minecraft:grass_block']},
  'behavior.avoid_mob_type':{priority:4,entity_types:[{filters:{test:'is_family',subject:'other',value:'monster'},max_dist:8}]},
  'behavior.follow_caravan':{priority:4,entity_types:[{filters:{test:'is_family',subject:'other',value:'animal'}}]},
  'behavior.jump_to_block':{priority:5,preferred_blocks:['minecraft:grass_block']},
  'behavior.hold_ground':{priority:5},'behavior.ocelot_sit_on_block':{priority:6},
  'behavior.jump_around_target':{priority:5},'behavior.move_around_target':{priority:5},
  'behavior.stalk_and_pounce_on_target':{priority:4},'behavior.stomp_attack':{priority:4},
  'behavior.float_tempt':{priority:5,items:['minecraft:wheat']},
  'behavior.nearest_prioritized_attackable_target':{priority:3,entity_types:[{filters:{test:'is_family',subject:'other',value:'monster'},max_dist:12}]},
  'behavior.target_when_pushed':{priority:4,entity_types:[{filters:{test:'is_family',subject:'other',value:'monster'}}]},
  'behavior.nap':{priority:7},'behavior.look_at_entity':{priority:6,filters:{test:'is_family',subject:'other',value:'player'}},
  'behavior.timer_flag_1':{priority:5},'behavior.timer_flag_2':{priority:5},'behavior.timer_flag_3':{priority:5},
  absorption:{value:1},attack_damage:{value:2},follow_range:{value:16},knockback_resistance:{value:0.1},
  'horse.jump_strength':{value:0.5},lava_movement:{value:0.02},luck:{value:0},
  angry:{duration:20},area_attack:{damage_range:1,damage_per_tick:1,damage_cooldown:1},attack_cooldown:{attack_cooldown_time:1},
  break_blocks:{breakable_blocks:['minecraft:short_grass']},bribeable:{bribe_items:['minecraft:wheat']},
  color:{value:0},color2:{value:0},combat_regeneration:{apply_to_self:true},is_collidable:{},
  custom_hit_test:{hitboxes:[{width:0.6,height:1,pivot:[0,0.5,0]}]},despawn:{despawn_from_simulation_edge:true},
  equip_item:{excluded_items:[]},experience_reward:{on_death:'0'},flocking:{in_water:false},free_camera_controlled:{},
  grows_crop:{chance:0.1},healable:{items:[{item:'minecraft:wheat',heal_amount:2}]},insomnia:{},
  is_dyeable:{interact_text:'action.interact.dye'},item_controllable:{control_items:['minecraft:carrot_on_a_stick']},
  mob_effect_immunity:{mob_effects:['poison']},scale_by_age:{start_scale:0.5,end_scale:1},strength:{value:1,max:5},
  teleport:{random_teleports:true},trusting:{probability:0.33,trust_items:['minecraft:wheat']},
  underwater_mount_breathing:{},variable_max_auto_step:{base_value:1},vertical_movement_action:{vertical_velocity:0},
  wants_jockey:{},'jump.dynamic':{},
  buoyant:{apply_gravity:true,base_buoyancy:1,liquid_blocks:['minecraft:water','minecraft:flowing_water']},
  'behavior.eat_block':{priority:5,eat_and_replace_block_pairs:[{eat_block:'minecraft:grass_block',replace_block:'minecraft:dirt'}]},
  'behavior.hide':{priority:5},'behavior.play_dead':{priority:5},
  'behavior.raid_garden':{priority:5},'behavior.stomp_turtle_egg':{priority:5},
  'behavior.ocelotattack':{priority:5},'behavior.offer_flower':{priority:5},
  'behavior.share_items':{priority:5},'behavior.follow_target_leader':{priority:5},
  'behavior.defend_village_target':{priority:5},'behavior.defend_trusted_target':{priority:5},
  'behavior.admire_item':{priority:5},admire_item:{duration:10,cooldown_after_being_attacked:20},
  boss:{hud_range:55,should_darken_sky:false},heartbeat:{interval:'1.0'},
  damage_over_time:{damage_per_hurt:1,time_between_hurt:5},group_size:{radius:16},
  celebrate_hunt:{celebration_targets:{test:'is_family',subject:'other',value:'monster'}},
  drying_out_timer:{total_time:120},mob_effect:{effect_range:5,mob_effect:'speed',effect_time:5},
  reflect_projectiles:{reflected_projectiles:['minecraft:arrow']},giveable:{items:['minecraft:wheat']},
  shooter:{def:'minecraft:arrow'},projectile:{power:1,gravity:0.05},
  equippable:{slots:[{slot:0,accepted_items:['minecraft:saddle']}]},
  leashable:{can_be_cut:true},leashable_to:{can_retrieve_from:true},spawn_egg_interaction:{},balloonable:{},
  air_drag_modifier:{value:1},friction_modifier:{value:1},bounciness:{value:0},
  dweller:{dwelling_type:'village',dweller_role:'passive',update_interval_base:60,update_interval_variant:40,can_find_poi:false,can_migrate:true,first_founding_reward:0},
  boostable:{duration:3,speed_multiplier:1.35,boost_items:[{item:'minecraft:carrot_on_a_stick',damage:2,replace_item:'minecraft:fishing_rod'}]},
  conditional_bandwidth_optimization:{},block_movement_slowdown_immunity:{blocks:['minecraft:web']},
  preferred_path:{max_fall_blocks:3},rail_sensor:{check_block_types:true},
  shareables:{items:[{item:'minecraft:wheat',priority:0,surplus_amount:2,want_amount:1}]},
  equipment:{table:'loot_tables/empty.json'},
  spawn_entity:{entities:{min_wait_time:300,max_wait_time:600,spawn_item:'minecraft:egg',single_use:true}},
  spawn_on_death:{entity_to_spawn:'minecraft:chicken',spawn_amount:1},
  trail:{block_type:'minecraft:snow_layer',placement_filter:{test:'is_temperature_value',operator:'<',value:0.15}},
  'behavior.charge_held_item':{priority:5,items:['minecraft:crossbow']},
  'behavior.knockback_roar':{priority:5,duration:1,attack_time:0.5,knockback_range:4},
  'behavior.roar':{priority:5,duration:1},'behavior.swell':{priority:5,start_distance:3,stop_distance:6},
  'behavior.ranged_attack':{priority:4,attack_interval:{min:1,max:3},attack_range:{min:2,max:12}},
  'behavior.stay_near_noteblock':{priority:5,start_distance:16,stop_distance:4},
  'behavior.go_and_give_items_to_owner':{priority:5},'behavior.go_and_give_items_to_noteblock':{priority:5},
  'behavior.find_underwater_treasure':{priority:5},'behavior.investigate_suspicious_location':{priority:5},
  'behavior.rise_to_liquid_level':{priority:5},'behavior.sniff':{priority:5},'behavior.sneeze':{priority:5},
  'behavior.snacking':{priority:5,items:[{name:'minecraft:bamboo'}]},
  'behavior.take_block':{priority:11,chance:0.05,blocks:['minecraft:dirt'],affected_by_griefing_rule:true},
  'behavior.place_block':{priority:10,chance:0.0005,affected_by_griefing_rule:true},
  'behavior.fire_at_target':{priority:4,attack_cooldown:1,attack_range:{min:2,max:12}},
  'behavior.ram_attack':{priority:5,min_ram_distance:4},
};
export const lifecycle=['breedable','offspring','ageable','behavior.breed','behavior.follow_parent','is_baby'];
const hooks=new Set(('on_death on_friendly_anger on_hurt on_hurt_by_player on_ignite on_start_landing on_start_takeoff on_target_acquired on_target_escape on_wake_with_owner').split(' '));
export function needsLocalEvent(key:string){
  const id=short(key);
  return hooks.has(id)||['target_nearby_sensor','entity_sensor','scheduler','looked_at','block_sensor','inside_block_notifier','interact',
    'behavior.dig','behavior.emerge','behavior.lay_egg','behavior.drop_item_for','on_equipment_changed','tamemount','peek','genetics'].includes(id);
}
function withEvent(id:string,event:string):Data|undefined{
  if(!event)return;
  const self={event,target:'self'},player={test:'is_family',subject:'other',value:'player'};
  if(hooks.has(id))return self;
  switch(id){
    case 'behavior.dig':return {priority:5,duration:5.5,idle_time:60,on_start:self};
    case 'behavior.emerge':return {priority:5,duration:7,on_done:self};
    case 'behavior.lay_egg':return {priority:5,speed_multiplier:1,search_range:16,search_height:4,goal_radius:1.5,on_lay:self};
    case 'behavior.drop_item_for':return {priority:5,loot_table:'loot_tables/entities/cat_gift.json',
      entity_types:[{filters:player,max_dist:6}],cooldown:0.25,drop_item_chance:0.7,on_drop_attempt:self};
    case 'on_equipment_changed':return {slots:[{slot:'slot.weapon.mainhand',on_equip:event}]};
    case 'tamemount':return {min_temper:0,max_temper:30,feed_items:[{item:'minecraft:wheat',temper_mod:3}],tame_event:self};
    case 'peek':return {on_open:{event}};
    case 'genetics':return {genes:[{name:'variant',use_simplified_breeding:true,allele_range:{range_min:1,range_max:100},
      genetic_variants:[{main_allele:{range_min:1,range_max:100},birth_event:self}]}]};
    case 'entity_sensor':return {subsensors:[{event,range:8,event_filters:player}]};
    case 'target_nearby_sensor':return {inside_range:2,outside_range:5,on_inside_range:event};
    case 'scheduler':return {min_delay_secs:5,max_delay_secs:10,scheduled_events:[{event,filters:{test:'is_daytime',value:true}}]};
    case 'looked_at':return {find_players_only:true,looked_at_event:event};
    case 'block_sensor':return {sensor_radius:8,on_break:[{block_list:['minecraft:grass_block'],on_block_broken:event}]};
    case 'inside_block_notifier':return {block_list:[{block:{name:'minecraft:water'},entered_block_event:self}]};
    case 'interact':return {interactions:[{on_interact:{...self,filters:player}}]};
  }
}
export function detailedSeed(ctx:Context,key:string,owner:string,event=''):Data|undefined{
  const id=short(key);
  if(id==='breedable')return {require_tame:false,breed_items:['minecraft:wheat'],breeds_with:atLeast(ctx,'1.26.0')?{[owner]:{}}:
    {mate_type:owner,baby_type:owner,breed_event:{event:'minecraft:entity_born',target:'baby'}}};
  if(id==='offspring'&&atLeast(ctx,'1.26.0'))return {offspring_pairs:{[owner]:owner}};
  if(id==='ageable')return {duration:1200,feed_items:'minecraft:wheat',grow_up:{event:'minecraft:ageable_grow_up',target:'self'}};
  if(id==='behavior.breed'||id==='behavior.follow_parent')return {priority:id==='behavior.breed'?3:4,speed_multiplier:1};
  if(id==='is_baby')return {};
  const shape=properties(ctx,'entity',key);
  const spec=shape?.choices?.find(x=>x.type==='object')??shape;
  if(!spec||spec.type!=='object')return;
  if(['rideable','addrider','transformation'].includes(id)&&!owner)return;
  const seed=withEvent(id,event)??seeds[id]??(id.startsWith('behavior.')&&goals.has(id.slice(9))?{priority:5}:undefined);
  if(seed&&valid(spec,seed)&&Object.keys(seed).every(k=>spec.fields?.[k])){
    const result=structuredClone(seed);
    if(id==='transformation'&&owner===result.into)result.into='minecraft:pig';
    const rider=read(result,'riders',0);
    if(id==='addrider'&&isObject(rider)&&owner===rider.entity_type)rider.entity_type='minecraft:pig';
    return result;
  }
}
// The group names and event keys are public Bedrock data. Never replace an existing group or event.
export function lifePlan(ctx:Context,body:Data,food:string,duration:number,adultScale:number,babyScale:number){
  const id=read(body,'description','identifier');
  if(!atLeast(ctx,'1.26.0')||typeof id!=='string'||!id.includes(':')||!food||
    ![duration,adultScale,babyScale].every(n=>Number.isFinite(n)&&n>0))return;
  const ns=id.split(':')[0],adult=ns+':adult',baby=ns+':baby',grow='minecraft:ageable_grow_up';
  const entries=[
    ['components','minecraft:offspring',detailedSeed(ctx,'offspring',id)],
    ['component_groups',adult,{'minecraft:scale':{value:adultScale},'minecraft:behavior.breed':{priority:3,speed_multiplier:1},
      'minecraft:breedable':{...detailedSeed(ctx,'breedable',id),breed_items:[food]}}],
    ['component_groups',baby,{'minecraft:is_baby':{},'minecraft:scale':{value:babyScale},
      'minecraft:ageable':{duration,feed_items:food,grow_up:{event:grow,target:'self'}},
      'minecraft:behavior.follow_parent':{priority:4,speed_multiplier:1.1}}],
    ['events','minecraft:entity_spawned',{add:{component_groups:[adult]}}],
    ['events','minecraft:entity_born',{add:{component_groups:[baby]}}],
    ['events',grow,{remove:{component_groups:[baby]},add:{component_groups:[adult]}}],
  ] as const;
  if(lifecycle.some(k=>Object.hasOwn(body.components??{},'minecraft:'+k)))return;
  if(entries.some(([part,k])=>body[part]!==undefined&&(!body[part]||typeof body[part]!=='object'||Array.isArray(body[part])||Object.hasOwn(body[part],k))))return;
  return {entries,adult,baby};
}
const blockSeeds:Record<string,unknown>={
  item_visual:{geometry:'minecraft:geometry.full_block',material_instances:{'*':{texture:'stone',render_method:'opaque'}}},
  embedded_visual:{geometry:'minecraft:geometry.full_block',material_instances:{'*':{texture:'stone',render_method:'opaque'}}},
  block_entity:{dynamic_properties:true},instrument_sound:{up:'note.harp'},
  destruction_particles:{texture:'stone'},random_offset:{x:{range:{min:0,max:2},steps:2}},
  crafting_table:{crafting_tags:['crafting_table']},entity_fall_on:{min_fall_distance:1},flower_pottable:{},
  precipitation_interactions:{precipitation_behavior:'none'},redstone_conductivity:{redstone_conductor:false},
  replaceable:{},leashable:{offset:[0,0.25,0]},tick:{interval_range:[20,20],looping:true},
  vibration_properties:{dampen_vibrations:true},enchantment_power_transmitter:true,
  tags:['minecraft:is_pickaxe_item_destructible'],neighbor_change:{neighbor_directions:['up']},
  placement_filter:{conditions:[{allowed_faces:['up']}]},sound:{sound:'stone'},
  liquid_detection:{detection_rules:[{liquid_type:'water',on_liquid_touches:'no_reaction'}]},
};
export const biomeSeeds={
  biome:{creature_spawn_probability:{probability:0.1},humidity:{is_humid:true},partially_frozen:{},
    overworld_generation_rules:{generate_for_climates:[['medium',1]]},
    subsurface_builder:{builder:{type:'minecraft:noise_gradient',noise_descriptor:{name:'minecraft:sulfur_cave_gradient',first_octave:-5,amplitudes:[1,0,1]},
      non_replaceable_blocks:['minecraft:bedrock'],noise_block_specifiers:[{range:{min:-0.4,max:-0.1},block:'minecraft:cinnabar'},
        {range:{min:0,max:0.4},block:'minecraft:sulfur'},{range:{min:0.4,max:1},block:'minecraft:cinnabar'}]}},
    mountain_parameters:{top_slide:{enabled:false}},
    multinoise_generation_rules:{target_temperature:0,target_humidity:0,target_altitude:0,target_weirdness:0,weight:0.4},
    surface_builder:{builder:{type:'minecraft:overworld',sea_floor_depth:7,sea_floor_material:'minecraft:gravel',
      foundation_material:'minecraft:stone',mid_material:'minecraft:dirt',top_material:'minecraft:grass_block',sea_material:'minecraft:water'}},
    surface_material_adjustments:{adjustments:[{materials:{mid_material:'minecraft:stone',top_material:'minecraft:stone'},
      noise_frequency_scale:0.0625,noise_range:[0.121,1]}]},
    village_type:{type:'default'},map_tints:{foliage:'#71a74d'},overworld_height:{noise_params:[0.1,0.2]}},
  clientBiome:{ambient_sounds:{underwater_loop:'ambient.underwater.loop'},precipitation:{ash:0},dry_foliage_color:{color:'#b99c6b'}}
} as const;
export function biomeTemplate(ctx:Context,kind:'biome'|'clientBiome',key:string){
  const id=short(key),s=properties(ctx,kind,id),seeds:Record<string,unknown>=biomeSeeds[kind];
  if(s&&Object.hasOwn(seeds,id)&&valid(s,seeds[id]))return structuredClone(seeds[id]);
}
export function blockTemplate(ctx:Context,key:string){
  const id=short(key),spec=properties(ctx,'block',key),seed=blockSeeds[id];
  if(id==='instrument_sound'&&!ctx.experiments?.upcomingCreatorFeatures)return;
  if(spec&&seed!==undefined&&valid(spec,seed))return structuredClone(seed);
}

