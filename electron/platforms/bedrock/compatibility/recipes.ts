// Native recipe types, supported tags and the two additional station-specific creation templates.
export const stations = {
  shaped: ['crafting_table'], shapeless: ['crafting_table', 'stonecutter', 'cartography_table'],
  furnace: ['furnace', 'blast_furnace', 'smoker', 'campfire', 'soul_campfire'],
  smithing_transform: ['smithing_table'], smithing_trim: ['smithing_table'],
  brewing_mix: ['brewing_stand'], brewing_container: ['brewing_stand'],
};
export type RecipeType = keyof typeof stations;
export const recipeTypes = Object.keys(stations) as RecipeType[];
const variants = {stonecutter:'shapeless',cartography_table:'shapeless'} as const;
export type Preset = RecipeType | keyof typeof variants;
export const presets:Preset[] = recipeTypes.flatMap(type=>[type,
  ...(Object.keys(variants) as (keyof typeof variants)[]).filter(name=>variants[name]===type)]);
export const workstations = [...new Set([...stations.shapeless,...stations.brewing_mix,
  ...stations.smithing_transform,...Object.values(stations).flat()])];
export const nativeType = (preset:Preset):RecipeType =>
  Object.hasOwn(variants,preset) ? variants[preset as keyof typeof variants] : preset as RecipeType;
export const stationFor = (preset:Preset) => nativeType(preset) === preset ? stations[nativeType(preset)][0] : preset;
