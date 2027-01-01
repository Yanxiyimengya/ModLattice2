import { read as readField, text as stringField } from '../../../serialization/values';
import {failure,msg} from '../../../i18n';
import {capability} from '../compatibility/bedrock';
import {requireAllowed,type Context} from '../compatibility/target';
import {Check,obj,word} from '../native/check';
import {builtInShapes} from '../native/voxel';
import type {Change,Data} from './materials';

const geo='minecraft:geometry',collision='minecraft:collision_box';
export const shapeSlots=['culling','collision','rules'] as const;
type Slot=typeof shapeSlots[number];
export interface BindingEdit {
  slot:Slot;
  operation:'set'|'clear';
  id?:string;
  permutation?:number;
  replaceInline?:boolean;
}
export const shapeCapability=(ctx:Context,slot:Slot)=>capability(ctx,slot==='collision'?'block.collision_box.voxel':
  slot==='rules'?'block.geometry.culling':'block.geometry.culling_shape');
const cube=(geo:unknown)=>/^minecraft:geometry\.full_block(?:_v1)?$/.test(typeof geo==='string'?geo:stringField(readField(geo,'identifier'))??'');
const name=/^[a-z0-9](?:[a-z0-9_.-]*[a-z0-9])?$/;
function reference(id:unknown,slot:Slot) {
  if (!word(id) || id.length>256) return false;
  if (slot==='rules') return /^[a-z0-9_.-]+(?::[a-z0-9_.-]+)?$/.test(id);
  if (id.startsWith('minecraft:')) return builtInShapes.some(s=>s===id);
  const pieces=id.split(':');
  return pieces.length<=2 && pieces.every(s=>name.test(s));
}
export function checkShapeReferences(c:Check,components:Data,path:(string|number)[]) {
  if (typeof components[collision]==='string') {
    const at=[...path,collision];
    c.gate(at,'block.collision_box.voxel',true);
    if (!reference(components[collision],'collision')) c.add(at,msg('native.shapeRef'));
  }
  const g=components[geo];
  if (readField(g,'culling_shape')!==undefined) {
    const at=[...path,geo,'culling_shape'];
    c.gate(at,'block.geometry.culling_shape',true);
    if (!reference(readField(g,'culling_shape'),'culling')) c.add(at,msg('native.shapeRef'));
    else if (cube(g)) c.add(at,msg('native.shapeDisabled'),true);
    else if (!word(readField(g,'culling')) && readField(g,'culling_shape')!=='minecraft:empty') c.add(at,msg('native.shapeRules'),true);
  }
}

export function currentBindings(local:Data,base:Data={}) {
  const g=local[geo]??base[geo],value=local[collision]??base[collision];
  return {culling:readField(g,'culling_shape'),collision:typeof value==='string'?value:undefined,rules:readField(g,'culling'),
    fullBlock:g===undefined||cube(g),inline:local[collision]!==undefined && typeof local[collision]!=='string',
    inherited:{collision:local[collision]===undefined,culling:local[geo]===undefined,rules:local[geo]===undefined}};
}

// A permutation overrides an entire component. Snapshot the inherited
// geometry *only* when creating that override. Never mutate the base in place.
export function bindingPlan(body:Data,ctx:Context,edit:BindingEdit):Change[] {
  const {slot,id,operation,permutation:index,replaceInline}=edit;
  const prefix=index===undefined?[]:['permutations',index];
  const scope=index===undefined?body:Array.isArray(body?.permutations)&&Number.isInteger(index)?body.permutations[index]:undefined;
  const remove=operation==='clear';
  if (!shapeSlots.includes(slot) || (remove?id!==undefined:operation!=='set'||!reference(id,slot)))
    throw failure('native.shapeRef');
  if (!obj(scope) || scope.components!==undefined&&!obj(scope.components) ||
      body.components!==undefined&&!obj(body.components) || replaceInline!==undefined && (remove||slot!=='collision'))
    throw failure('errors.fieldStructure');
  const local=scope.components??{},key=slot==='collision'?collision:geo;
  const path=[...prefix,'components',key];
  const field=slot==='rules'?'culling':'culling_shape';
  const existing=local[key];
  if (remove) {
    if (typeof (slot==='collision'?existing:readField(existing,field))!=='string') throw failure('errors.fieldStructure');
    return [{keys:slot==='collision'?path:[...path,field],value:undefined}];
  }
  requireAllowed(shapeCapability(ctx,slot));
  const changes:Change[]=[];
  if (slot==='collision') {
    if (existing!==undefined && typeof existing!=='string') {
      if (!replaceInline) throw failure('native.shapeReplace');
      changes.push({keys:path,value:undefined});
    }
    changes.push({keys:path,value:id});
  } else {
    const value=existing??body.components?.[geo];
    if (value===undefined || cube(value)) throw failure('native.shapeDisabled');
    if (typeof value!=='string' && (!obj(value) || !word(value.identifier))) throw failure('errors.fieldStructure');
    if (obj(existing)) changes.push({keys:[...path,field],value:id});
    else {
      if (typeof existing==='string') changes.push({keys:path,value:undefined});
      changes.push({keys:path,value:{...typeof value==='string'?{identifier:value}:value,[field]:id}});
    }
  }
  return changes;
}
