import {projectedComponents,materialFields,sharedRenderMethods} from '../componentContract';
import {storageProblem} from '../../../application/blockComponents';
import type {BlockBox} from '../../../application/itemTargets';
import {isObject} from '../schema';
import {boxFits} from '../compatibility/boxes';

type Reject=(field:string)=>never;
const cube:BlockBox=[0,0,0,16,16,16];

// Java boxes use the lower corner in sixteenths. Bedrock origin/size uses
// the horizontal centre, while min/max already use the lower corner.
export function blockBoxes(raw:unknown,kind:'collision'|'selection',fail:Reject):BlockBox[]{
  if(raw===false)return [];
  if(raw===undefined||raw===true)return [cube];
  const collision=kind==='collision',field='minecraft:'+kind+'_box';
  const parts=Array.isArray(raw)&&collision?raw:[raw];
  if(!parts.length||parts.length>16)return fail(field);
  const result:BlockBox[]=[];
  for(const part of parts){
    if(!isObject(part)||!boxFits(part,collision?24:16,collision))return fail(field);
    if('min' in part||'max' in part){
      const [x,y,z]=(part.min??[0,0,0]) as number[];
      const [a,b,c]=(part.max??[16,24,16]) as number[];
      result.push([x,y,z,a,b,c]);
    }else{
      const [x,y,z]=(part.origin??[-8,0,-8]) as number[];
      const [dx,dy,dz]=(part.size??[16,16,16]) as number[];
      if(dx&&dy&&dz)result.push([x+8,y,z+8,x+8+dx,y+dy,z+8+dz]);
    }
  }
  return result;
}

export const fullBlockBox=(boxes:BlockBox[])=>boxes.length===1&&cube.every((n,i)=>boxes[0][i]===n);

export const blockComponents=projectedComponents.block;

export function portableBlockIssue(body:Record<string,unknown>):string|undefined{
  const desc=body.description;
  if(isObject(desc)){
    if(isObject(desc.states)&&Object.keys(desc.states).length)return 'description.states';
    if(desc.traits!==undefined)return 'description.traits';
  }
  if(Array.isArray(body.permutations)&&body.permutations.length)return 'permutations';
  const c=body.components;
  if(!isObject(c))return;
  const issue=storageProblem(c);
  if(issue)return issue;
  for(const key of Object.keys(c))if(!blockComponents.includes(key))return key;
  const geo=c['minecraft:geometry'];
  if(geo!==undefined&&(isObject(geo)?geo.identifier:geo)!=='minecraft:geometry.full_block')return 'minecraft:geometry';
  if(isObject(geo)&&Object.keys(geo).some(k=>k!=='identifier'))return 'minecraft:geometry';
  const mining=c['minecraft:destructible_by_mining'];
  if(isObject(mining)&&mining.item_specific_speeds!==undefined)return 'minecraft:destructible_by_mining.item_specific_speeds';
  const instances=c['minecraft:material_instances'];
  if(isObject(instances)){
    if(Object.keys(instances).some(k=>k!=='*'))return 'minecraft:material_instances (single * material)';
    const material=instances['*'];
    if(!isObject(material))return 'minecraft:material_instances.*';
    for(const key of Object.keys(material))
      if(!materialFields.some(field=>field===key))return 'minecraft:material_instances.*.'+key;
    if(!sharedRenderMethods.some(method=>method===(material.render_method??'opaque')))return 'minecraft:material_instances.*.render_method';
  }
  if(typeof c['minecraft:collision_box']==='string')return 'minecraft:collision_box';
}
