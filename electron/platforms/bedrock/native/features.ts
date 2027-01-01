import { regularCanopy,regularTrunk } from './treeDefaults';
import { versionNumber } from '../compatibility/target';
import { grassSurface,leafBlock } from '../compatibility/blockNames';
import type { Entry } from '../bedrock';
import { isCarver, type FeatureType } from './registry';

// Only children actually consumed by the engine are offered as required bindings.
// An ore vein is one Feature, the rule selecting biomes is a separate file.
export function featureBinding(type:FeatureType) {
  switch(type) {
    case 'structure_template_feature': return 'structure';
    case 'multi_block_feature': case 'horizontal_tree_decoration_feature': return 'block';
    case 'height_difference_filter_feature': return 'feature';
    case 'aggregate_feature': case 'sequence_feature':
    case 'weighted_random_feature': case 'scatter_feature':
    case 'snap_to_surface_feature': case 'search_feature': case 'surface_relative_threshold_feature':
    case 'vegetation_patch_feature': return 'feature';
  }
}

const uniform=(low:number,high:number)=>({distribution:'uniform',extent:[low,high]});
const range=(range_min:number,range_max:number)=>({range_min,range_max});
export const spread = (surface=false) => ({
  iterations:surface?3:6, x:uniform(0,15), z:uniform(0,15),
  y:surface?'query.heightmap(variable.worldx, variable.worldz)':uniform(-32,48),
});

// Resolve only a unique project definition. Names and paths do not describe placement.
export function ruleDefaults(objects:readonly Entry[]|undefined,binding?:string) {
  const entries=binding?objects?.filter(o=>o.kind==='feature' && (o.id===binding||o.nativeIds?.includes(binding))):undefined;
  const root=entries?.length===1?entries[0].nativeRoot:undefined;
  const carver=isCarver(root);
  const surface=['tree_feature','structure_template_feature','vegetation_patch_feature','growing_plant_feature',
    'single_block_feature','multipart_block_column_feature','multi_block_feature','snap_to_surface_feature',
    'height_difference_filter_feature'].includes(root?.slice(10)??'');
  const scatter=root==='minecraft:scatter_feature';
  const placement_pass=carver?'pregeneration_pass':surface||scatter?'surface_pass':'underground_pass';
  const value=root==='minecraft:nether_cave_carver_feature'?'nether':'overworld';
  return {
    conditions:{placement_pass,'minecraft:biome_filter':[{test:'has_biome_tag',operator:'==',value}]},
    distribution:carver||scatter?{iterations:1,x:0,y:0,z:0}:surface?
      {...spread(true),coordinate_eval_order:'zxy'}:spread(),
  };
}

export function featureBody(type:FeatureType,version:string,binding?:string):Record<string,unknown> {
  const placed=binding || 'minecraft:iron_ore';
  const stone='minecraft:stone', air='minecraft:air';
  const ground=['minecraft:dirt',grassSurface(version)];
  const child={places_feature:binding};
  switch(type) {
    case 'height_difference_filter_feature': return {...child,search_radius:4,min_required_upward_height_diff:2};
    case 'horizontal_tree_decoration_feature': return {places_block:binding,allow_adjacent:false,bark_side_only:true};
    case 'multi_block_feature': return {places_block:binding,enforce_placement_rules:true,may_replace:[air]};
    case 'multipart_block_column_feature': return {tip_block:'minecraft:blue_ice',frustum_block:'minecraft:packed_ice',
      middle_block:'minecraft:ice',base_block:'minecraft:snow',direction:'UP',height_range:range(2,5),may_replace:[air]};
    case 'ore_feature': return {count:6,replace_rules:[{places_block:placed,may_replace:[stone]}]};
    case 'single_block_feature': return {places_block:binding || 'minecraft:pumpkin',
      enforce_placement_rules:true,enforce_survivability_rules:true,may_replace:[air]};
    case 'structure_template_feature': return {structure_name:binding,adjustment_radius:2,facing_direction:'random',
      constraints:{grounded:{},unburied:{},block_intersection:{block_allowlist:[air]}}};
    case 'scatter_feature': return {...child,...(versionNumber(version)>=versionNumber('1.21.20')?
      {distribution:spread(true)}:spread(true))};
    case 'aggregate_feature': case 'sequence_feature': return {features:[binding]};
    case 'weighted_random_feature': return {features:[[binding,1]]};
    case 'search_feature': return {...child,search_volume:{min:[-2,-4,-2],max:[2,4,2]},search_axis:'-y',required_successes:1};
    case 'snap_to_surface_feature': return {feature_to_snap:binding,surface:'floor',
      [versionNumber(version)>=versionNumber('1.26.50')?'search_range':'vertical_search_range']:8};
    case 'surface_relative_threshold_feature': return {feature_to_place:binding,minimum_distance_below_surface:5};
    case 'tree_feature': return {
      trunk:regularTrunk(),canopy:regularCanopy(version),
      base_block:['minecraft:dirt'],may_grow_on:ground,may_replace:[air,leafBlock(version,'oak')],may_grow_through:[air]};
    case 'growing_plant_feature': return {height_distribution:[[range(2,5),1]],growth_direction:'UP',
      body_blocks:[['minecraft:cactus',1]],head_blocks:[['minecraft:cactus',1]]};
    case 'vegetation_patch_feature': return {ground_block:'minecraft:moss_block',replaceable_blocks:ground,
      vegetation_feature:binding,surface:'floor',depth:1,vertical_range:4,vegetation_chance:0.25,horizontal_radius:range(2,4)};
    case 'multiface_feature': return {places_block:'minecraft:glow_lichen',search_range:8,can_place_on_wall:true,
      can_place_on_ceiling:true,can_place_on_floor:false,chance_of_spreading:0.25,can_place_on:[stone]};
    case 'partially_exposed_blob_feature': return {places_block:binding || 'minecraft:calcite',placement_radius_around_floor:2,
      placement_probability_per_valid_position:0.4,exposed_face:'up'};
    case 'geode_feature': return {filler:air,inner_layer:'minecraft:amethyst_block',alternate_inner_layer:'minecraft:budding_amethyst',
      middle_layer:'minecraft:calcite',outer_layer:'minecraft:smooth_basalt',min_outer_wall_distance:3,max_outer_wall_distance:6,
      min_distribution_points:3,max_distribution_points:4,min_point_offset:1,max_point_offset:2,max_radius:12,
      crack_point_offset:1,generate_crack_chance:0.5,base_crack_size:1.5,noise_multiplier:0.04,
      use_potential_placements_chance:0.2,use_alternate_layer0_chance:0.15,placements_require_layer0_alternate:true,
      invalid_blocks_threshold:1};
    case 'fossil_feature': return {ore_block:placed,max_empty_corners:3};
    case 'cave_carver_feature': case 'nether_cave_carver_feature': return {fill_with:air,width_modifier:0,skip_carve_chance:12};
    case 'underwater_cave_carver_feature': return {fill_with:'minecraft:water',width_modifier:0,replace_air_with:'minecraft:water'};
  }
}
