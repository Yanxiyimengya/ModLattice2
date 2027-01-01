import { finite, isFiniteNumber, read as readField } from '../../../serialization/values';
import {id,list,obj,word} from './check';

export const aggregateStops=['none','first_failure','first_success'] as const;
const kinds={
  aggregate_feature:'features',sequence_feature:'features',weighted_random_feature:'features',
} as const;
export type GroupKind=keyof typeof kinds;
export const isGroup=(type:string):type is GroupKind=>Object.hasOwn(kinds,type);
export function groupId(value:unknown):string {
  if (word(value)) return value;
  const name=Array.isArray(value)?value[0]:undefined;
  return word(name)?name:'';
}
export const validWeight=(n:unknown):n is number=>isFiniteNumber(n) && n>0 && isFiniteNumber(Math.fround(n)) && Math.fround(n)>0;

// One row is one selection, even when the same identifier occurs twice.
// These are relative draw chances, not the probability of placing a block.
export function featureGroup(type:string,d:unknown) {
  if (!isGroup(type)||!obj(d)) return;
  const field=kinds[type],values=list(d[field]);
  const weighted=type==='weighted_random_feature';
  const total=weighted && values.length && values.every(v=>Array.isArray(v)&&v.length===2&&id(v[0])&&validWeight(v[1]))
    ? values.reduce((sum:number,v)=>sum+(finite(readField(v,1))??0),0):undefined;
  const rows=values.map((v,index)=>{
    const name=groupId(v);
    const weight=total!==undefined?finite(readField(v,1)):undefined;
    return {index,id:name,...weight!==undefined && total?{weight,share:weight/total}:{}};
  });
  return {type,field,rows,...total!==undefined?{total}:{}};
}
