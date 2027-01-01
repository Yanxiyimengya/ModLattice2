import { read as readField } from '../../../serialization/values';
import catalog from '../compatibility/treeFields.json';
import type {Field} from '../references/graph';

export const treeRoot='minecraft:tree_feature';
export interface TreeField {
  key:string;
  type:'array'|'object'|'integer'|'intRange'|'choice'|'block'|'feature'|'decimal'|'boolean'|'chance';
  required?:boolean;
  min?:number;max?:number;minItems?:number;size?:number;
  choices?:string[];
  children?:number[];
}
const all:TreeField[]=catalog.fields as TreeField[];
const profiles:Record<string,number[]>=catalog.profiles;
const rows=(indices:number[]|undefined)=>(indices??[]).map(i=>all[i]);
export const treeProfile=(version:string)=>rows(Object.hasOwn(profiles,version)?profiles[version]:[]);
export const treeChildren=(s:TreeField)=>rows(s.children);
export const treeTrunk=(key:string)=>/(^|_)trunk$/.test(key);
export const treeCanopy=(key:string)=>/(^|_)canopy$/.test(key)&&key!=='branch_canopy';
export const treeDecoration=(key?:string)=>!!key && /^(?:trunk|canopy|root)_decoration$/.test(key);

// The three repeated names denote alternatives, not duplicate controls.
export function treeNodes(fields:TreeField[],data:unknown) {
  return fields.filter(({key,type})=>{
    const current=readField(data,key);
    if (key==='base_block') return type===(current===undefined||Array.isArray(current)?'array':'block');
    if (key==='can_be_submerged') return type===(record(current)?'object':'boolean');
    if (key==='variation_chance') return type===(Array.isArray(current)?'array':'chance');
    return true;
  });
}
const record=(d:unknown)=>!!d && typeof d==='object' && !Array.isArray(d);
// References must remain discoverable on older targets, including records
// with a version error. The last profile contains the union of known paths.
const known=treeProfile(Object.keys(profiles).at(-1)!);
export function treeReferences(d:unknown,block:(v:unknown,p:Field)=>void,feature:(v:unknown,p:Field)=>void) {
  function walk(fields:TreeField[],body:unknown,at:Field) {
    for (const s of treeNodes(fields,body)) {
      const value=readField(body,s.key);
      if (value===undefined) continue;
      const path=[...at,s.key];
      if (s.type==='object') {
        if (record(value)) walk(treeChildren(s),value,path);
      } else if (s.type==='feature') feature(value,path);
      else if (s.type==='block') block(value,path);
      else if (s.type==='array' && Array.isArray(value)) {
        const item=treeChildren(s)[0];
        if (item.type==='block'||s.key==='leaf_blocks') block(value,path);
        else if (item.type==='object') value.forEach((row,i)=>{
          if (record(row)) walk(treeChildren(item),row,[...path,i]);
        });
      }
    }
  }
  if (record(d)) walk(known,d,[]);
}
