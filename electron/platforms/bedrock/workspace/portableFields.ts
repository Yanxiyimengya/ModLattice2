import {projectedComponents,foodFields} from '../componentContract';
import {failure} from '../../../i18n';
import {isObject} from '../schema';
import {portableBlockIssue} from './portableBlock';

export const itemComponents=projectedComponents.item;

export function portableItemIssue(components:Record<string,unknown>){
  for(const key of Object.keys(components))if(!itemComponents.includes(key))return key;
  const food=components['minecraft:food'];
  if(isObject(food)){
    for(const key of Object.keys(food))
      if(!foodFields.some(field=>field===key))return 'minecraft:food.'+key;
    if(components['minecraft:use_animation']!=='eat')return 'minecraft:use_animation';
    const modifiers=components['minecraft:use_modifiers'];
    if(!isObject(modifiers)||typeof modifiers.use_duration!=='number')return 'minecraft:use_modifiers.use_duration';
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
