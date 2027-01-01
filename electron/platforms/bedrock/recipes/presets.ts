import { contentVersion, context, denied, requireAllowed, type Context, type TargetLike } from '../compatibility/target';
import { capability } from '../compatibility/bedrock';
import { vanillaDecision } from '../compatibility/vanilla';
import { msg, failure } from '../../../i18n';
import { nativeType, presets, stationFor, stations, type Preset, type RecipeType } from '../compatibility/recipes';
export * from '../compatibility/recipes';

export const potions = ('water awkward mundane long_mundane thick fire_resistance harming healing infested invisibility leaping ' +
  'long_fire_resistance long_invisibility long_leaping long_nightvision long_poison long_regeneration long_slow_falling ' +
  'long_slowness long_strength long_swiftness long_turtle_master long_water_breathing long_weakness nightvision oozing poison ' +
  'regeneration slow_falling slowness strength strong_harming strong_healing strong_leaping strong_poison strong_regeneration ' +
  'strong_slowness strong_strength strong_swiftness strong_turtle_master swiftness turtle_master water_breathing weakness weaving wind_charged')
  .split(' ').map(id => 'minecraft:potion_type:' + id);
// Keep the older sprite set separate. The new Bedrock aliases can use
// native RP bottle textures, including extended-duration variants.
export const brewingPotions=[...potions,'minecraft:potion_type:freezing','minecraft:potion_type:long_freezing'];
export const containers = ['minecraft:potion', 'minecraft:splash_potion', 'minecraft:lingering_potion'];

export function stationDecision(ctx:Context, station:string, type?:RecipeType) {
  // Query the actual workstation without applying a document format requirement.
  const physical = capability({...ctx,format:undefined},'station.'+station);
  if (!physical.allowed || !type) return physical;
  if (!stations[type].includes(station)) return denied(msg('compatibility.station',{station,type}),'samples');
  return capability(ctx,'recipe.'+type);
}
export const presetDecision = (ctx:Context,preset:Preset) => stationDecision(ctx,stationFor(preset),nativeType(preset));
export function recipeOptions(target:TargetLike, format=contentVersion(target)) {
  const ctx = context(target,format);
  return presets.map(value => ({value, decision:presetDecision(ctx,value)}));
}
export const potionDecision = (ctx:Context,id:string) => /:(?:long_)?freezing$/.test(id)
  ? capability(ctx,'potion.freezing') : /:(?:infested|oozing|weaving|wind_charged)$/.test(id)
    ? capability(ctx,'potion.trials') : capability(ctx,'recipe.brewing_mix');

// An incomplete native document is editable and discoverable by the catalog.
// Only the generated draft may skip completeness checks at creation time.
export function recipeDraft(id: string, input: TargetLike, preset: Preset = 'shaped', format=contentVersion(input)) {
  if (!presets.includes(preset)) throw failure('errors.contentType');
  requireAllowed(presetDecision(context(input,format),preset));
  const type = nativeType(preset);
  return { format_version:format, ['minecraft:recipe_' + type]: {
    description:{ identifier:id }, tags:[stationFor(preset)],
    ...(type === 'shaped' ? {pattern:[], key:{}} : type === 'shapeless' ? {ingredients:[]} : {}),
  } };
}

// Native type and station are distinct. Layout and the editor's preset name never enter a pack.
export function recipeDocument(id: string, input: TargetLike, preset: Preset = 'shapeless', format=contentVersion(input)) {
  if (!presets.includes(preset)) throw failure('errors.contentType');
  const ctx = context(input,format);
  requireAllowed(presetDecision(ctx,preset));
  const type = nativeType(preset);
  const item = (name: string) => ({ item: 'minecraft:' + name });
  const tag = (name: string) => ({ tag: 'minecraft:' + name });
  const fields = {
    shaped: { pattern: ['##', '##'], key: { '#': item('oak_planks') }, result: item('crafting_table') },
    shapeless: { ingredients: [item('oak_planks')], result: { ...item('stick'), count: 2 } },
    stonecutter: { ingredients: [item('stone')], result: item(vanillaDecision(ctx,'stone_bricks').allowed ? 'stone_bricks' : 'stonebrick') },
    cartography_table: { ingredients: [item('paper')], result: item('empty_map') },
    furnace: { input: 'minecraft:raw_iron', output: 'minecraft:iron_ingot' },
    smithing_transform: { template:'minecraft:netherite_upgrade_smithing_template', base:'minecraft:diamond_sword',
      addition:'minecraft:netherite_ingot', result:'minecraft:netherite_sword' },
    smithing_trim: { template:tag('trim_templates'), base:tag('trimmable_armors'), addition:tag('trim_materials') },
    brewing_mix: { input:'minecraft:potion_type:awkward', reagent:'minecraft:blaze_powder', output:'minecraft:potion_type:strength' },
    brewing_container: { input:containers[0], reagent:'minecraft:gunpowder', output:containers[1] },
  };
  return { format_version:format, ['minecraft:recipe_' + type]: {
    description:{ identifier:id }, tags:[stationFor(preset)],
    ...(capability(ctx,'recipe.unlock').allowed && (type === 'shaped' || type === 'shapeless' || type === 'furnace') ? { unlock:{context:'AlwaysUnlocked'} } : {}),
    ...fields[preset],
  } };
}
