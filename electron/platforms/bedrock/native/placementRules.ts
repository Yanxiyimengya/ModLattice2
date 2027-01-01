import { array, finite, read as readField, record } from '../../../serialization/values';
import {capability} from '../compatibility/bedrock';
import {context,versionNumber,type TargetLike} from '../compatibility/target';
import {blockStates,stateValue,type StateSource} from '../compatibility/blockStates';
import {block,obj,word} from './check';

export const placementRoot='minecraft:single_block_feature';
export const attachmentFaces=['all','sides','top','bottom','north','south','east','west','diagonal'] as const;
export const conditions=['may_replace','may_attach_to','may_not_attach_to','min_sides_must_attach','auto_rotate','randomize_rotation'] as const;
export const placementActions=['add','set','remove','single','weight','state',...conditions] as const;
export type PlacementAction=typeof placementActions[number];
export type Condition=typeof conditions[number];
export type Face=typeof attachmentFaces[number];
export const weightedFormat='1.21.40';
export const attach=(key:string)=>key==='may_attach_to' || key==='may_not_attach_to';
export const modernPlacement=(key:string,face?:string)=>key==='add' || key==='weight' || key==='randomize_rotation' ||
  key==='may_not_attach_to' || key==='may_attach_to' && face==='diagonal';
export const conditionPath=(key:Condition,face?:Face)=>[placementRoot,...attach(key)?[key,face!]:
  key==='auto_rotate'||key==='min_sides_must_attach'?['may_attach_to',key]:[key]];
export const placedPath=(weighted:boolean,index:number)=>[placementRoot,'places_block',...weighted?[index,'block']:[]];

export function plainDescriptor(v:unknown) {
  return block(v) && (typeof v==='string' || obj(v) && Object.keys(v).every(k=>k==='name'||k==='states') &&
    Object.values(readField(v,'states')??{}).every(stateValue));
}
export function placementInfo(doc:unknown,target:TargetLike,source?:StateSource) {
  const body=readField(doc,placementRoot);
  if (!obj(body)) return;
  const supported=capability(context(target),'feature.weighted_blocks').allowed;
  const weighted=Array.isArray(body.places_block);
  const rows:unknown[]=weighted?array(body.places_block):[{block:body.places_block,weight:1}];
  function positiveWeight(row:unknown) {
    const value=finite(readField(row,'weight'));
    return value!==undefined && value>0 ? value : null;
  }
  const sum=rows.reduce<number>((total,r)=>total+(positiveWeight(r)??0),0);
  const items=rows.map((row,index)=>{
    const value=readField(row,'block');
    const name=readField(value,'name');
    const id=word(value)?value:word(name)?name:'';
    const selected=record(readField(value,'states'));
    const known=blockStates(target,id,source);
    const regular=plainDescriptor(value);
    const simple=regular && obj(row) && Object.keys(row).every(k=>k==='block'||k==='weight');
    const weight=positiveWeight(row);
    return {index,id,selected,known,regular,nameEditable:regular && !Object.keys(selected).length,
      removable:weighted && rows.length>1 && simple,single:weighted && rows.length===1 && simple && !!weight,
      weight,share:weight && Number.isFinite(sum) && sum>0?weight/sum:null};
  });
  const active:{key:Condition;face?:Face;value:unknown}[]=[];
  for (const key of conditions) {
    if (attach(key)) {
      for (const face of attachmentFaces) {
        const value=readField(body,key,face);
        if (value!==undefined) active.push({key,face,value});
      }
    } else {
      const value=conditionPath(key).reduce((v,k)=>readField(v,k),doc);
      if (value!==undefined) active.push({key,value});
    }
  }
  const format=versionNumber(readField(doc,'format_version'));
  return {weighted,supported,older:!!format && format<versionNumber(weightedFormat),items,active};
}
