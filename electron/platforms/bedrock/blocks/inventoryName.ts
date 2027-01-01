// Display aliases only. Neither block states nor the available Bedrock items change.
const item:Record<string,string>={
  redstone_wire:'redstone',unpowered_repeater:'repeater',powered_repeater:'repeater',
  unpowered_comparator:'comparator',powered_comparator:'comparator',unlit_redstone_torch:'redstone_torch',
  trip_wire:'string',lit_furnace:'furnace',lit_blast_furnace:'blast_furnace',lit_smoker:'smoker',
  lit_redstone_lamp:'redstone_lamp',lit_redstone_ore:'redstone_ore',lit_deepslate_redstone_ore:'deepslate_redstone_ore',
  standing_sign:'oak_sign',wall_sign:'oak_sign',standing_banner:'banner',wall_banner:'banner',
  carrots:'carrot',potatoes:'potato',reeds:'sugar_cane',cocoa:'cocoa_beans',sweet_berry_bush:'sweet_berries',
  bamboo_sapling:'bamboo',pumpkin_stem:'pumpkin_seeds',melon_stem:'melon_seeds',
  unlit_redstone_lamp:'redstone_lamp',daylight_detector_inverted:'daylight_detector',
};
export const inventoryName=(id:string)=>Object.hasOwn(item,id)?item[id]:
  id.replace(/_double_slab$/,'_slab').replace(/_(?:standing|wall)_sign$/,'_sign').replace(/^darkoak_/,'dark_oak_').replace(/_wall_fan$/,'_fan');

