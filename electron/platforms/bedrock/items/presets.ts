import { failure } from '../../../i18n';
import { itemCatalog } from './catalog';
import {usableKey,usableMinimum} from '../componentContract';
import {contentVersion,versionNumber,type Context} from '../compatibility/target';

export const itemPresets=['plain','weapon','tool','bow','armor','food','usable'] as const;
export const armorPieces=['helmet','chestplate','leggings','boots'] as const;
export type ItemPreset=typeof itemPresets[number];
export type ArmorPiece=typeof armorPieces[number];
// Editable starter balance. No template flag survives in the native file.
const gear = {
  helmet:     {slot:'slot.armor.head', enchant:'armor_head', protection:2, durability:165},
  chestplate: {slot:'slot.armor.chest',enchant:'armor_torso',protection:6, durability:240},
  leggings:   {slot:'slot.armor.legs', enchant:'armor_legs', protection:5, durability:225},
  boots:      {slot:'slot.armor.feet', enchant:'armor_feet', protection:2, durability:195},
};
export const playerArmor = (slot:unknown)=>armorPieces.find(p=>gear[p].slot===slot);

export function itemDocument(ctx:Context,id:string,name:string,preset:ItemPreset='plain',piece:ArmorPiece='helmet') {
  if (!itemPresets.includes(preset) || !armorPieces.includes(piece)) throw failure('errors.contentType');
  const components: Record<string,unknown>={};
  const catalog=itemCatalog(ctx);
  function put(key:string,value:unknown) {
    const entry=catalog.find(e=>e.key==='minecraft:'+key);
    if (!entry?.writable) throw failure('errors.contentType');
    components[entry.key]=value;
  }
  const equipment=preset!=='plain' && preset!=='food' && preset!=='usable';
  if(preset==='usable'){
    if(versionNumber(contentVersion(ctx))<versionNumber(usableMinimum))throw failure('components.usableHelp');
    components[usableKey]={};
  }
  put('display_name',{value:name.trim() || id.split(':')[1]});
  put('max_stack_size',equipment||preset==='usable'?1:64);
  if (equipment) {
    const armor=gear[piece];
    const durability=preset==='armor'?armor.durability:preset==='bow'?384:250;
    if (preset==='armor') put('wearable',{slot:armor.slot,protection:armor.protection});
    else put('hand_equipped',true);
    put('durability',{max_durability:durability});
    put('enchantable',{slot:preset==='armor'?armor.enchant:preset==='weapon'?'sword':preset==='tool'?'pickaxe':'bow',value:10});
    put('repairable',{repair_items:[{items:[preset==='bow'?'minecraft:string':'minecraft:iron_ingot'],repair_amount:Math.floor(durability/4)}]});
  }
  if (preset==='weapon') put('damage',5);
  if (preset==='tool') put('digger',{use_efficiency:true,destroy_speeds:[{block:'minecraft:stone',speed:6}]});
  if (preset==='bow') {
    put('use_animation','bow');
    put('use_modifiers',{use_duration:999,movement_modifier:0.35});
    put('shooter',{ammunition:[{item:'minecraft:arrow',search_inventory:true,use_offhand:true,use_in_creative:true}],
      max_draw_duration:1,scale_power_by_draw_duration:true,charge_on_draw:false});
  }
  if (preset==='food') {
    put('use_animation','eat');
    put('use_modifiers',{use_duration:1.6,movement_modifier:0.35});
    put('food',{nutrition:4,saturation_modifier:0.6,can_always_eat:false});
  }
  return {format_version:contentVersion(ctx),'minecraft:item':{
    description:{identifier:id,menu_category:{category:equipment?'equipment':'items'}},components,
  }};
}
