import {read} from '../../../serialization/values';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { object, patch, resourceJson } from '../bedrock';
import { failure } from '../../../i18n';
import { renameKey, type Data } from './model';

export type ActionType = 'commandKind' | 'eventKind' | 'expressionKind';
export const actionType = (value:string):ActionType => value.trimStart().startsWith('/') ? 'commandKind'
  : value.trimStart().startsWith('@') ? 'eventKind' : 'expressionKind';
export const templates: Record<ActionType,string> = {
  eventKind:'@s namespace:event', commandKind:'/tag @s add ready', expressionKind:'variable.ready = 1;'
};
export function keyframes(clip?:Data) {
  return Object.entries(object(clip?.timeline) ? clip.timeline : {}).flatMap(([key,raw])=>{
    if (!key.trim() || !Number.isFinite(+key) || +key<0) return [];
    const list=Array.isArray(raw) ? raw : [raw];
    const editable=list.every(v=>typeof v==='string');
    const actions:string[]=editable ? list : [];
    return [{key,time:+key,actions,editable}];
  }).sort((a,b)=>a.time-b.time);
}
export const keyTime=(n:number)=>Math.round(n*1e6)/1e6;
type Edit = {op:'add';time:number;value:string} | {op:'move';keys:string[];delta:number}
  | {op:'delete';keys:string[]} | {op:'action';key:string;index:number;value?:string;move?:1|-1};

// Keep time keys, the order of simultaneous actions and the string/array form
// intact. Rename only the property token when a marker moves.
export function editTimeline(text:string,id:string,edit:Edit) {
  const clip=resourceJson(text)?.animations?.[id], at=['animations',id,'timeline'];
  if (!object(clip) || (clip.timeline!==undefined && !object(clip.timeline))) throw failure('errors.fieldStructure');
  const rows=keyframes(clip), lookup=new Map(rows.map(row=>[row.key,row]));
  const atTime=(time:number)=>rows.find(r=>r.time===time);
  function check(time:number) {
    if (!Number.isFinite(time) || time<0 || (clip.animation_length>0 && time>clip.animation_length)) throw failure('ac.timeRange');
  }
  if (edit.op==='move' || edit.op==='delete') {
    const keys=new Set(edit.keys);
    if (keys.size!==edit.keys.length || edit.keys.some(k=>!lookup.has(k))) throw failure('errors.fieldStructure');
    if (edit.op==='delete') {
      for (const key of keys) text=patch(text,[...at,key],undefined);
      return text;
    }
    if (!Number.isFinite(edit.delta)) throw failure('ac.timeRange');
    if (edit.delta===0) return text;
    // Moving the leading end first allows groups to slide through their own slots.
    const taken=new Set(rows.filter(r=>!keys.has(r.key)).map(r=>r.time));
    const points=rows.filter(r=>keys.has(r.key));
    if (edit.delta>0) points.reverse();
    for (const row of points) {
      const time=keyTime(row.time+edit.delta);
      check(time);
      if (taken.has(time)) throw failure('ac.timeTaken');
      taken.add(time);
      if (time!==row.time) text=renameKey(text,[...at,row.key],String(time));
    }
    return text;
  }
  const time=edit.op==='add' ? keyTime(edit.time) : +edit.key;
  const row=edit.op==='add' ? atTime(time) : lookup.get(edit.key);
  if (edit.op==='add') check(time);
  if (!row && edit.op==='add') return patch(text,[...at,String(time)],[edit.value]);
  if (!row?.editable) throw failure('ac.nativeShape');
  const values=[...row.actions];
  if (edit.op==='add') values.push(edit.value);
  else {
    const i=edit.index,j=i+(edit.move??0);
    if (!(i in values) || !(j in values)) throw failure('errors.fieldStructure');
    if (edit.move) [values[i],values[j]]=[values[j],values[i]];
    else if (edit.value===undefined) values.splice(i,1);
    else values[i]=edit.value;
  }
  const path=[...at,row.key];
  if (!values.length) return patch(text,path,undefined);
  const next=Array.isArray(read(clip,'timeline',row.key)) || values.length>1 ? values : values[0];
  const node=findNodeAtLocation(parseTree(text.replace(/^\uFEFF/,' '))!,path)!;
  return text.slice(0,node.offset)+JSON.stringify(next)+text.slice(node.offset+node.length);
}
