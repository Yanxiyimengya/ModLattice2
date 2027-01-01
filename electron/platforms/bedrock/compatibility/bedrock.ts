import {entityKeys} from './entityKeys';
import {locomotion} from '../entities/movement';
import { workstations } from './recipes';
import { nativeKinds, profile, featureTypes, reservedFeatures, pointLightsRemoved } from '../native/registry';
import { msg, type Message } from '../../../i18n';
import { getComponentStoppedAt, getEventTriggerReplacementHook, HOLIDAY_CREATOR_FEATURES_REMOVED_IN, isHolidayCreatorFeature } from '../language/mct/minecraft/ComponentFormatHistory';
import { checkVersion, context, denied, experimental, platformIssue, release, supported, unknown, versionNumber,
  type Context, type Decision, type Experiment, type TargetLike } from './target';

// Dates refer to different axes. A station may exist long before a JSON recipe is legal on it.
interface Rule {
  internal?:boolean;
  legacyBelow?:string;
  minimumWhenSpecified?:string;
  game?: string;
  format?: string;
  removed?: string;
  removedGame?: string;
  deprecated?: string;
  experiment?: Experiment;
  stableGame?: string;
  // Some traits keep accepting older documents under the experiment even
  // after the game ships the stable variant. stableFormat is a hard floor.
  experimentalBelow?: string;
  // Collision arrays shipped without the preview's document floor in 26.0.
  retireFormatFloor?:string;
  stableFormat?: string;
  advice?: Message;
  source: string;
}
const rules = new Map<string, Rule>();
const add = (names: string, rule: Rule) => names.split(' ').forEach(name => rules.set(name,rule));
const native = (names: string, format: string, source = 'learn', extra: Partial<Rule> = {}) =>
  add(names,{ format,game:format,source,...extra });
const upcoming = (stableGame?: string) => ({ experiment:'upcomingCreatorFeatures' as const,stableGame });
const baseline = { source:'samples' };
for (const kind of ['item','block','entity','recipe','script','trade','loot','animation','controller','behaviorController','behaviorAnimation','model','texture','audio','particle','appearance'])
  add('resource.'+kind,baseline);
add('export',baseline);
// Command availability is independent of authoring custom worldgen files.
add('command.place.feature command.place.featurerule',{game:'1.21.60',...upcoming('1.21.70'),source:'creator'});
add('command.place.structure command.place.jigsaw',{game:'1.21.50',experiment:'dataDrivenJigsaw',stableGame:'1.21.80',source:'creator'});
add('command.place.liquidSettings',{game:'1.21.90',source:'creator'});
add('command.aimassist',{game:'1.21.50',experiment:'aimAssist',stableGame:'1.21.70',source:'creator'});
add('command.controlscheme',{game:'1.21.80',experiment:'creatorCameras',stableGame:'1.21.90',source:'creator'});
native('clientBiome.cubemap_identifier cubemap.settings','1.21.130','vibrant');
native('clientBiome.document','1.21.40','clientBiomes');
native('clientBiome.ambient_sounds clientBiome.biome_music','1.21.50','clientBiomes');
native('clientBiome.dry_foliage_color','1.21.70','clientBiomes');
native('clientBiome.visuals','1.21.70','vibrant',{game:'1.21.90'});
native('clientBiome.grass_is_shaded','1.21.100','clientBiomes');
native('clientBiome.precipitation','1.21.110','clientBiomes');
native('clientBiome.underwater','1.21.120','clientBiomes');
native('localLights.settings','1.21.120','vibrant');
native('lighting.sky','1.21.70','vibrant');
native('lighting.orbital lighting.flash','1.21.80','vibrant');
native('lighting.ambient_keyframes lighting.sky_keyframes water.biome_water_color_contribution','1.26.0','vibrant');
native('colorGrading.temperature','1.21.90','vibrant');
for (const kind of nativeKinds) {
  const {game, experiment, stableGame, source}=profile(kind);
  add('resource.'+kind,{game,experiment,stableGame,source,...kind==='pointLights'?
    {removedGame:pointLightsRemoved,advice:msg('native.oldLights')}:{}});
}
// Vanilla biome overrides and custom IDs have different prerequisites.
add('biome.custom',{experiment:'customBiomes',stableGame:'1.21.110',source:'biomes'});
native('voxelShape.definition','1.21.110','creator');
native('block.geometry.culling','1.20.60','creator');
native('block.block_entity','1.26.20','creator',{game:'1.26.30',...upcoming('1.26.50')});
native('block.instrument_sound','1.26.20','creator',upcoming());
native('block.jukebox_playlist_source','1.26.70','samples',upcoming());
native('block.sound','1.26.20','creator',{game:'1.26.40',...upcoming('1.26.50')});
add('block.geometry.culling_shape',{game:'1.26.10',source:'creator',experiment:'voxelShapes',
  stableGame:'1.26.30',stableFormat:'1.26.30',experimentalBelow:'1.26.30'});
native('block.collision_box.voxel','1.26.70','creator',{experiment:'voxelShapes'});
native('biome.replace_biomes','1.21.80','biomes',{experiment:'customBiomes',stableGame:'1.21.110',stableFormat:'1.21.110'});
native('biome.replace_biomes.nether','1.26.0','https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.26.0');
const dimensions='https://learn.microsoft.com/en-us/minecraft/creator/documents/scripting/custom-dimension-api-tutorial';
native('dimension.custom dimension.dimension_height dimension.default_biome','1.26.50',dimensions);
// Clouds were added in 26.60, still using the 1.26.50 dimension schema.
native('dimension.clouds','1.26.50','https://www.minecraft.net/en-us/article/minecraft--bedrock-edition-26-60-changelog',{game:'1.26.60'});
native('feature.scatter_distribution','1.21.20','features');
add('feature.weighted_blocks feature.randomize_rotation feature.may_not_attach_to feature.diagonal',{game:'1.21.40',source:'features'});
add('feature.allowed_surface_blocks',{game:'1.21.50',source:'samples'});
native('feature.embed_in_surface feature.rotate_around_center','1.26.20','features');
add('feature.ground_level feature.leveled feature.max_steepness feature.only_check_intersection_for_motion_blocking_blocks',
  {game:'1.26.30',source:'https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.26.30'});
add('feature.decoration_blocks_sequence',{game:'1.26.10',source:'https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.26.10'});
add('feature.poplar',{game:'1.26.40',experiment:'drop2026_3',stableGame:'1.26.50',
  source:'https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.26.40'});
add('feature.mega_trunk_width_range',{game:'1.26.60',source:'https://www.minecraft.net/en-us/article/minecraft--bedrock-edition-26-60-changelog'});
add('feature.snap_wall feature.search_range feature.allow_non_air_placement',
  {game:'1.26.50',source:'https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.26.50'});
add('jigsaw.dimension_padding jigsaw.pool_aliases jigsaw.max_distance_from_center jigsaw.start_jigsaw_name',
  {game:'1.21.80',source:'jigsaw'});
add('jigsaw.liquid_settings',{game:'1.21.90',source:'jigsaw'});
native('culling.condition','1.21.80','samples');
add('camera.control_scheme',{game:'1.21.80',experiment:'creatorCameras',stableGame:'1.21.90',source:'creator'});
add('camera.strafe',{game:'1.21.80',experiment:'creatorCameras',stableGame:'1.21.110',source:'creator'});
// Mojang kept the worldgen data schema at 1.21.20 while adding these in
// engine 1.21.100. There is no independent 1.21.100 format requirement.
add('jigsaw.empty_pool_element jigsaw.blockstate_match jigsaw.directional_distance jigsaw.heightmap_none jigsaw.pool_projection',
  {game:'1.21.100',source:'jigsaw'});
const addedFeatures:Record<string,string>={
  height_difference_filter_feature:'1.26.30',horizontal_tree_decoration_feature:'1.26.40',
  multi_block_feature:'1.26.40',multipart_block_column_feature:'1.26.50',
};
const featureReference='https://learn.microsoft.com/en-us/minecraft/creator/reference/content/featuresreference/examples/features/minecraft_';
for (const type of featureTypes) {
  const game=addedFeatures[type];
  // The generated reference lists 1.20.30 on earlier families, but Mojang
  // and Microsoft still ship examples with legacy layouts. Preserve them.
  add('feature.'+type,{source:featureReference+type,game,
    minimumWhenSpecified:type==='height_difference_filter_feature'||type==='multi_block_feature'?game:undefined,
    legacyBelow:type==='multi_block_feature'?'1.26.50':!game?'1.20.30':undefined});
}
export function featureFormatBounds(type:string) {
  const spec=rules.get('feature.'+type);
  if (!spec || spec.internal) return;
  return {minimum:spec.minimumWhenSpecified,documented:spec.legacyBelow??spec.minimumWhenSpecified};
}
for (const type of reservedFeatures) add('feature.'+type,{internal:true,source:type==='crevasse_feature'
  ?'https://www.minecraft.net/en-us/article/minecraft--bedrock-edition-26-70-changelog':featureReference+type});


add('entity.breedable entity.ageable entity.behavior.breed entity.behavior.follow_parent entity.is_baby',baseline);
native('entity.offspring','1.26.0','samples');
native('entity.ageable.pause_growth_items entity.ageable.reset_growth_items entity.ageable.pause_growth entity.ageable.reset_growth','1.26.10','creator');
native('entity.ageable.result_item entity.breedable.result_item','1.21.130','creator');
add('entity.variant entity.mark_variant entity.skin_id entity.sound_volume entity.default_look_angle entity.ground_offset '+
    'entity.movement_sound_distance_offset entity.push_through entity.walk_animation_speed entity.ambient_sound_interval',baseline);
add('entity.tameable entity.is_tamed entity.sittable entity.behavior.trade_with_player entity.behavior.look_at_trading_player '+
    'entity.behavior.follow_owner entity.behavior.stay_while_sitting',baseline);
native('entity.tameable.result_item','1.21.130','creator');
native('entity.behavior.follow_owner.post_teleport_distance','1.21.20','samples');
add('entity.movement.basic entity.navigation.walk entity.jump.static entity.can_climb entity.behavior.float '+
    'entity.behavior.random_stroll entity.behavior.look_at_player entity.behavior.melee_attack entity.behavior.delayed_attack entity.behavior.hurt_by_target '+
    'entity.behavior.nearest_attackable_target entity.damage_sensor entity.timer entity.environment_sensor',baseline);
for(const name of Object.keys(locomotion))add('entity.'+name,baseline);
const pushSource='https://learn.microsoft.com/en-us/minecraft/creator/reference/content/entityreference/examples/entitycomponents/minecraftcomponent_pushable';
const pushSplit='1.26.10';
add('entity.pushable',{removed:pushSplit,source:pushSource,advice:msg('mob.pushAdvice')});
native('entity.pushable_by_entity entity.pushable_by_block',pushSplit,pushSource);
native('entity.target.attack_interval_range','1.21.130','https://learn.microsoft.com/minecraft/creator/reference/content/entityreference/examples/entitygoals/minecraftbehavior_nearest_attackable_target');
native('entity.event.root_filter','1.19.20','https://learn.microsoft.com/minecraft/creator/documents/entityevents');
add('entity.damage_sensor.deals_damage_enum',{game:'1.21.40',source:'https://learn.microsoft.com/minecraft/creator/documents/update1.21.40'});
add('controller.state_time',{ game:'1.21.20',source:'https://learn.microsoft.com/minecraft/creator/documents/update1.21.20' });
add('controller.device_query controller.schedule_delay',{ game:'1.21.50',source:'https://learn.microsoft.com/minecraft/creator/documents/update1.21.50' });
add('trade.set_ominous_bottle_amplifier potion.trials',{game:'1.21.0',source:'trials'});
add('potion.freezing',{game:'1.26.60',experiment:'drop2026_4',stableGame:'1.26.70',source:'drops'});
native('recipe.smithing_transform recipe.smithing_trim','1.20.0');
add('recipe.shaped recipe.shapeless recipe.furnace recipe.brewing_mix recipe.brewing_container',baseline);
native('recipe.assume_symmetry','1.20.80','symmetry');
add('smithing.mounts',{game:'1.21.130',source:'mounts'});
add('smithing.tagged_addition',{game:'1.26.40',source:'https://learn.microsoft.com/minecraft/creator/documents/update1.26.40#crafting'});
native('recipe.tag','1.19.40');
native('recipe.unlock','1.20.10','unlock');
add('recipe.data',{deprecated:'1.20.0',source:'learn',advice:msg('compatibility.data')});
for (const station of workstations) add('station.'+station,baseline);

native('item.max_stack_size item.cooldown item.record item.repairable item.entity_placer item.shooter item.projectile '+
    'item.can_destroy_in_creative item.throwable item.hover_text_color item.block_placer','1.20.10');
native('item.hand_equipped item.glint item.allow_off_hand item.damage item.should_despawn item.wearable item.enchantable '+
    'item.digger item.food item.liquid_clipped item.stacked_by_data item.use_animation','1.20.30');
native('item.durability item.fuel item.icon item.display_name','1.20.0');
native('item.tags item.use_modifiers item.interact_button','1.20.50');
native('item.block_placer.replace_block_item','1.21.40','https://www.minecraft.net/en-us/article/minecraft-1-21-40-bedrock-changelog');
native('item.wearable.hides_player_location','1.21.90','https://www.minecraft.net/en-us/article/minecraft-1-21-90-bedrock-changelog');
native('item.fire_resistant','1.21.110','https://feedback.minecraft.net/hc/en-us/articles/39932063411213');
native('item.use_modifiers.start_sound item.use_modifiers.emit_vibrations','1.21.130','samples');
native('item.block_placer.aligned_placement','1.26.0');
native('item.use_modifiers.start_using','1.26.30');
native('item.damage_absorption item.durability_sensor','1.21.20');
native('item.rarity item.dyeable','1.21.30');
native('item.storage_item item.bundle_interaction','1.21.40','storage',upcoming('1.21.110'));
native('item.storage_weight_limit item.storage_weight_modifier','1.21.60','storage',{...upcoming('1.21.110'),stableFormat:'1.21.110'});
for (const [field,component] of [['max_weight_limit','minecraft:storage_weight_limit'],['weight_in_storage_item','minecraft:storage_weight_modifier']])
  add('item.storage_item.'+field,{ removed:'1.21.60',source:'storage',advice:msg('compatibility.storage',{component:component+'.'+field}) });
native('item.compostable','1.21.60');
native('item.swing_duration','1.21.120');
native('item.cooldown.type item.kinetic_weapon item.piercing_weapon item.swing_sounds','1.21.130');
native('block.transformation','1.19.80');
native('block.appearance','1.19.40');
native('block.fullBlock','1.20.60');
add('block.full_block_v1',{game:'1.26.0',source:'creator'});
native('block.placement','1.20.20');
native('block.transformation.rotation_pivot block.transformation.scale_pivot geometry.uv_rotation','1.21.0');
native('geometry.item_display_transforms','1.21.0','https://www.minecraft.net/en-us/article/minecraft-1-21-30-bedrock-changelog',
  {game:'1.21.20', ...upcoming('1.21.30')});
native('block.destructible_by_mining.item_specific_speeds','1.21.30','mining',upcoming('1.21.50'));
native('block.item_visual','1.21.60');
native('block.replaceable','1.21.70');
native('block.map_color.tint_method block.material_instances.tint_method block.material_instances.isotropic block.pair','1.21.80');
native('block.destruction_particles','1.21.80','learn',upcoming('1.21.100'));
native('block.movable block.geometry.uv_lock block.random_offset','1.21.100');
native('block.precipitation_interactions','1.21.120','mounts',upcoming('1.21.130'));
native('block.embedded_visual block.flower_pottable block.redstone_producer','1.21.120');
native('block.collision_box.extended','1.21.130','creator',{...upcoming('1.26.0'),retireFormatFloor:'1.26.0'});
native('block.connection','1.21.130','creator',upcoming('1.26.0'));
native('block.connection_rule block.support block.redstone_consumer','1.21.130','creator',
  {...upcoming('1.26.0'),experimentalBelow:'1.26.0'});
native('block.chest_obstruction','1.26.10');
native('block.multi_block','1.26.0','creator',{game:'1.26.10',...upcoming('1.26.40'),experimentalBelow:'1.26.40'});
native('block.multi_block.horizontal','1.26.0','creator',{game:'1.26.40',...upcoming('1.26.50'),experimentalBelow:'1.26.50'});
add('block.sixteen_way_rotation',{game:'1.26.30',...upcoming('1.26.40'),source:'creator'});
add('block.sixteen_way_rotation.y_rotation_offset',{game:'1.26.40',source:'creator'});
add('block.light_emission block.light_dampening block.friction block.destructible_by_mining block.destructible_by_explosion '+
    'block.collision_box block.selection_box block.map_color block.flammable block.geometry block.material_instances block.loot '+
    'block.placement_filter block.display_name entity.health entity.movement entity.collision_box entity.trade_table '+
    'entity.economy_trade_table entity.loot entity.type_family entity.physics entity.scale entity.attack entity.nameable',baseline);
add('block.custom_components',{game:'1.21.0',format:'1.21.0',deprecated:'1.21.90',source:'custom'});
native('item.custom_components','1.21.0','custom',{deprecated:'1.21.90',...upcoming('1.21.10'),stableFormat:'1.21.10'});

export const formats = { animation:'1.8.0',controller:'1.10.0',behaviorAnimation:'1.10.0',particle:'1.10.0',attachable:'1.10.0',manifest:2 };
export const componentId = (subject:string,key:string) => subject+'.'+key.replace(/^minecraft:/,'');
export const featureNames = () => rules.keys();
export function ruleFor(id:string): Rule | undefined {
  const rule = rules.get(id);
  if (rule) return rule;
  const [kind,name,field] = id.split('.');
  if (!field && (kind === 'item' || kind === 'block')) {
    const removed = getComponentStoppedAt(kind,'minecraft:'+name);
    if (removed) {
      const hook = getEventTriggerReplacementHook(kind,'minecraft:'+name);
      const advice = hook ? msg('compatibility.hook',{hook}) : undefined;
      return isHolidayCreatorFeature(kind,'minecraft:'+name)
        ? {removed,source:'mct',experiment:'holidayCreatorFeatures',removedGame:HOLIDAY_CREATOR_FEATURES_REMOVED_IN,advice}
        : {removed,source:'mct'};
    }
  }
}
export const formatAtLeast = (format:unknown,id:string) => {
  const required = rules.get(id)?.format;
  return !!required && versionNumber(format) >= versionNumber(required);
};
export function capability(ctx:Context, id:string): Decision {
  const bad = platformIssue(ctx);
  if (bad) return denied(bad);
  const rule = ruleFor(id);
  if (!release(ctx.version)) return unknown(id,ctx.version);
  if (!rule) return id.startsWith('entity.')&&!id.includes(':') ? entityRegistration(ctx,'minecraft:'+id.slice(7)) : unknown(id,ctx.version);
  const { source,game,format,removed,removedGame,deprecated,experiment,stableGame,stableFormat,advice } = rule;
  if (rule.internal) return denied(msg('native.internalOnly',{id}),source);
  if (game && versionNumber(ctx.version) < versionNumber(game))
    return denied(msg('compatibility.game',{ name:id,required:game,version:ctx.version }),source);
  if (ctx.format !== undefined) {
    const error = checkVersion(ctx.format,ctx.version);
    if (error) return denied(error,source);
  }
  const fv = versionNumber(ctx.format);
  if (fv && rule.minimumWhenSpecified && fv<versionNumber(rule.minimumWhenSpecified))
    return denied(msg('compatibility.format',{name:id,required:rule.minimumWhenSpecified,version:ctx.format!}),source);
  if (fv && rule.legacyBelow && fv<versionNumber(rule.legacyBelow))
    return {status:'unknown',allowed:true,source,reason:id==='feature.multi_block_feature'?msg('native.multiFeatureFormat'):
      msg('native.legacyFeatureFormat',{id,version:ctx.format!,required:rule.legacyBelow})};
  if ((format || removed || deprecated) && !fv) return unknown(id,ctx.format ?? 'format_version');
  if (format && fv < versionNumber(format) && (!rule.retireFormatFloor || versionNumber(ctx.version)<versionNumber(rule.retireFormatFloor)))
    return denied(msg('compatibility.format',{name:id,required:format,version:ctx.format!}),source);
  if (removed && fv >= versionNumber(removed))
    return denied(msg('compatibility.removed',{name:id,version:removed,advice:advice ?? msg('compatibility.action')}),source);
  if (removedGame && versionNumber(ctx.version)>=versionNumber(removedGame))
    return denied(msg('compatibility.retired',{name:id,version:removedGame,advice:advice ?? msg('compatibility.action')}),source);
  if (deprecated && fv >= versionNumber(deprecated))
    return { status:'deprecated',allowed:true,source,reason:msg('compatibility.deprecated',
      {name:id,version:deprecated,advice:advice ?? msg('compatibility.action')}) };
  if (experiment && (!stableGame || versionNumber(ctx.version) < versionNumber(stableGame) ||
      rule.experimentalBelow && fv < versionNumber(rule.experimentalBelow))) return experimental(ctx,id,experiment,source);
  // A stable component may require a newer format than its former experimental spelling.
  if (stableFormat && fv < versionNumber(stableFormat))
    return denied(msg('compatibility.format',{name:id,required:stableFormat,version:ctx.format!}),source);
  return supported(source);
}
function entityRegistration(ctx:Context,key:string):Decision {
  const snapshot=entityKeys(ctx),format=ctx.format;
  if(!format||!snapshot||snapshot.sampleOnly.includes(key))return unknown(componentId('entity',key),ctx.version);
  const source='server/entity/'+format;
  if(snapshot.keys.has(key)||snapshot.patterns.some(re=>re.test(key)))return supported(source);
  return denied(msg(key==='minecraft:movement.swim'?'mob.invalidSwim':'mob.noComponent',{key,version:ctx.version,format}),source);
}
// Snapshot evidence applies to this format only. Do not infer historical cutoffs.
const currentBlockSchemas=new Set(('crafting_table entity_fall_on leashable tick redstone_conductivity vibration_properties '+
  'enchantment_power_transmitter tags neighbor_change liquid_detection').split(' ').map(id=>'minecraft:'+id));
export function componentDecision(input:TargetLike, format:string, kind:string, key:string) {
  const ctx=context(input,format),id=componentId(kind,key);
  const result=capability(ctx,id);
  if(kind==='block'&&result.status==='unknown'&&ctx.version==='1.26.70'&&format==='1.26.70'&&
    currentBlockSchemas.has(key))return supported('samples');
  // Feature rules also cover field paths, which are not component keys.
  // Keep the legacy push split, whose runtime gate depends on format_version.
  if(kind!=='entity'||!key.startsWith('minecraft:')||!result.allowed||key==='minecraft:pushable'||!rules.has(id))return result;
  const snapshot=entityKeys(ctx);
  return snapshot&&!snapshot.keys.has(key)?entityRegistration(ctx,key):result;
}
