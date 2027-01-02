import {projectedComponents,foodFields,usableKey} from '../componentContract';
import {failure} from '../../../i18n';
import {isObject} from '../schema';
import {portableBlockIssue} from './portableBlock';

export const itemComponents=projectedComponents.item;

// Keep admission and export bounds identical, including finite and integer checks.
export const portableItemBounds={
  maxStackSize:[1,64], nutrition:[0,20], saturation_modifier:[0,10], use_duration:[0.05,60]
} as const;
export function portableNumber(field:keyof typeof portableItemBounds,value:unknown):value is number {
  const [min,max]=portableItemBounds[field];
  return typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max&&
    (field!=='nutrition'&&field!=='maxStackSize'||Number.isInteger(value));
}

export function portableItemIssue(components:Record<string,unknown>){
  for(const key of Object.keys(components))if(!itemComponents.includes(key))return key;
  const stack=components['minecraft:max_stack_size'];
  if(stack!==undefined&&!portableNumber('maxStackSize',stack))return 'minecraft:max_stack_size';
  const usable=components[usableKey];
  if(usable!==undefined&&(!isObject(usable)||Object.keys(usable).length||components['minecraft:food']!==undefined))return usableKey;
  const food=components['minecraft:food'];
  if(food!==undefined&&!isObject(food))return 'minecraft:food';
  if(isObject(food)){
    for(const key of Object.keys(food))
      if(!foodFields.some(field=>field===key))return 'minecraft:food.'+key;
    if(!portableNumber('nutrition',food.nutrition))return 'minecraft:food.nutrition';
    if(!portableNumber('saturation_modifier',food.saturation_modifier))return 'minecraft:food.saturation_modifier';
    if(food.can_always_eat!==undefined&&typeof food.can_always_eat!=='boolean')return 'minecraft:food.can_always_eat';
    if(components['minecraft:use_animation']!=='eat')return 'minecraft:use_animation';
    const modifiers=components['minecraft:use_modifiers'];
    if(!isObject(modifiers)||!portableNumber('use_duration',modifiers.use_duration))return 'minecraft:use_modifiers.use_duration';
    if(modifiers.movement_modifier!==undefined&&modifiers.movement_modifier!==0.35)return 'minecraft:use_modifiers.movement_modifier';
  }else if(components['minecraft:use_animation']||components['minecraft:use_modifiers'])return 'minecraft:food';
}

export function validatePortableFields(kind:string,doc:unknown,id:string){
  if((kind!=='item'&&kind!=='block')||!isObject(doc))return;
  const body=doc['minecraft:'+kind];
  if(!isObject(body))return;
  const field=kind==='block'?portableBlockIssue(body):isObject(body.components)?portableItemIssue(body.components):undefined;
  if(field)throw failure('studio.sharedInvalid',{id,field});
}
