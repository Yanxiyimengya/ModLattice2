// Primitive inspector fields only. Defaults below describe omitted native values.
// Adding a component and choosing a preset are separate authoring operations.
type Values=Record<string,number|boolean>;
const navigation={
  can_swim:false,can_walk:true,can_sink:true,can_breach:false,is_amphibious:false,avoid_water:false,
  can_path_over_water:false,can_path_from_air:false,can_jump:true,avoid_damage_blocks:false,
  avoid_sun:false,avoid_portals:false,can_pass_doors:true,can_open_doors:false,can_open_iron_doors:false,
  can_break_doors:false,can_path_over_lava:false,can_walk_in_lava:false,
};
const movement={max_turn:30};
const roam={speed_multiplier:1,xz_dist:10,y_dist:7};
const seek={speed_multiplier:1,goal_radius:.5,search_count:10,search_height:1,search_range:0};
export const locomotion:Record<string,Values>={
  underwater_movement:{value:.12}, water_movement:{drag_factor:.8},flying_speed:{value:.02},
  breathable:{breathes_air:true,breathes_water:false,total_supply:15,suffocate_time:-20,inhale_time:0,
    generates_bubbles:true,breathes_lava:true,breathes_solids:false},
  'navigation.generic':navigation,'navigation.swim':navigation,'navigation.walk':navigation,
  'navigation.fly':navigation,'navigation.hover':navigation,'navigation.float':navigation,'navigation.climb':navigation,
  'movement.basic':movement,'movement.generic':movement,'movement.amphibious':movement,'movement.fly':movement,
  'movement.hover':movement,'movement.sway':{...movement,sway_amplitude:.05,sway_frequency:.5},
  'movement.glide':{...movement,start_speed:.1,speed_when_turning:.2},'movement.jump':movement,
  'movement.skip':movement,'movement.dolphin':{},can_fly:{},floats_in_liquid:{},
  'jump.static':{jump_power:.42},
  'behavior.random_swim':{...roam,interval:120,avoid_surface:true},
  'behavior.swim_wander':{speed_multiplier:1,interval:.00833,look_ahead:5,wander_time:5},
  'behavior.swim_with_entity':{catch_up_multiplier:2.5,catch_up_threshold:12,chance_to_stop:.0333,
    match_direction_threshold:2,search_range:20,speed_multiplier:1.5,state_check_interval:.5,stop_distance:5,success_rate:.1},
  'behavior.swim_idle':{idle_time:5,success_rate:.1},
  'behavior.swim_up_for_breath':{speed_mod:1.4,search_height:16,search_radius:4},
  'behavior.move_to_water':seek,'behavior.move_to_land':seek,
  'behavior.random_stroll':{...roam,interval:120},
  'behavior.random_fly':{...roam,can_land_on_trees:true},
  'behavior.random_hover':{...roam,interval:120,y_offset:0},
  'behavior.float_wander':{xz_dist:10,y_dist:7,y_offset:0,random_reselect:false,must_reach:false,
    navigate_around_surface:false,allow_navigating_through_liquids:false,additional_collision_buffer:false,
    float_wander_has_move_control:true,surface_xz_dist:8,surface_y_dist:8,use_home_position_restriction:true},
  'behavior.hover':{},
  'behavior.float':{chance_per_tick_to_float:.8,sink_with_passengers:false,time_under_water_to_dismount_passengers:0}
};
export function movementInteger(name:string,field:string) {
  return ['priority','xz_dist','y_dist','surface_xz_dist','surface_y_dist','search_count','search_height','search_radius','total_supply','suffocate_time'].includes(field)
    || field==='interval'&&name!=='behavior.swim_wander'
    || field==='search_range'&&name!=='behavior.swim_with_entity';
}
export const movementDefaults:Record<string,Values>={};
for(const name of Object.keys(locomotion)){
  movementDefaults['minecraft:'+name]=name.startsWith('behavior.')?{priority:5}:{};
}
Object.assign(movementDefaults,{
  'minecraft:navigation.generic':{can_swim:true,can_walk:false,can_sink:false},
  'minecraft:navigation.swim':{can_swim:true,can_walk:false},
  'minecraft:navigation.fly':{can_path_from_air:true,can_path_over_water:true},
  'minecraft:navigation.hover':{can_path_from_air:true,can_sink:false},
  'minecraft:underwater_movement':{value:.12},'minecraft:flying_speed':{value:.02},
  'minecraft:breathable':{breathes_air:true,breathes_water:true,total_supply:15},
  'minecraft:behavior.random_swim':{priority:3,speed_multiplier:1},
  'minecraft:behavior.swim_up_for_breath':{priority:1},
});

