import { read as readField, text as stringField } from '../../../serialization/values';
import {capability} from '../compatibility/bedrock';
import {biomeTypes} from '../compatibility/biomeFilters';
import {context,requireAllowed,versionNumber,type TargetLike} from '../compatibility/target';
import {failure} from '../../../i18n';
import type {Field} from '../references/graph';
import {id,obj,word} from './check';
import {changeField,editFeature,moveElement,rawToken,renameKey,setToken} from './featureSource';
import {filterGroups} from './links';
import {placementPasses,steps} from './registry';
import {ruleRoot} from './scatter';

export const ruleGroups=['all_of','any_of','none_of'] as const;
export const ruleTests=['has_biome_tag','is_biome'] as const;
export const ruleComparisons=['==','!='] as const;
export const ruleActions=['binding','pass','step','test','add','group','wrap','unwrap','move','remove'] as const;
export type WorldRuleKind='featureRule'|'jigsaw';
type Group=typeof ruleGroups[number];
type Test=typeof ruleTests[number];
export interface RuleChange {
  operation:typeof ruleActions[number]; index?:number; to?:number; id?:string; pass?:string; step?:string;
  group?:Group; test?:Test; operator?:typeof ruleComparisons[number]; value?:string;
}
export interface FilterRow {
  index:number; field:Field; depth:number; parent?:number; position:number; siblings:number;
  kind:'list'|'group'|'test'|'other'; group?:string; children?:number; test?:string; operator?:string;
  value?:string; unwrap?:boolean;
}
const filterKey='minecraft:biome_filter';
const jigsawRoot='minecraft:jigsaw';
export function worldRule(kind:WorldRuleKind,doc:unknown) {
  const rule=kind==='featureRule';
  const root=rule?ruleRoot:jigsawRoot;
  const d=readField(doc,root);
  if (!obj(d) || !obj(d.description) || rule && !obj(d.conditions)) return;
  const field=rule?[root,'conditions',filterKey]:[root,'biome_filters'];
  const binding=rule?d.description.places_feature:d.start_pool;
  const phase=rule?readField(d,'conditions','placement_pass'):d.step;
  const filter=rule?readField(d,'conditions',filterKey):d.biome_filters;
  const rows:FilterRow[]=[];
  const walk=(node:unknown,path:Field,depth:number,parent?:number,position=0,siblings=1)=>{
    const row:FilterRow={index:rows.length,field:path,depth,parent,position,siblings,kind:'other'};
    rows.push(row);
    if (node===undefined || depth>=64) return;
    const groups=obj(node)?Object.keys(node).filter(k=>filterGroups.includes(k)):[];
    if (groups.length>1 || groups.includes('none')) return;
    if (obj(node) && 'test' in node) {
      if (!groups.length && word(node.test)) {
        row.test=node.test;
        if (word(node.operator)) row.operator=node.operator;
        if (typeof node.value==='string') row.value=node.value;
        if ((ruleTests as readonly string[]).includes(node.test) &&
            (node.operator===undefined || word(node.operator)) && (node.value===undefined || row.value!==undefined))
          row.kind='test';
      }
      return;
    }
    const group=groups[0];
    if (!Array.isArray(node) && !group) return;
    row.kind=group?'group':'list';
    if (group) row.group=group;
    const nested=group?readField(node,group):node;
    const at=group?[...path,group]:path;
    if (Array.isArray(nested)) {
      row.children=nested.length;
      if (group && nested.length===1 && obj(node) && Object.keys(node).length===1) row.unwrap=true;
      nested.forEach((child,i)=>walk(child,[...at,i],depth+1,row.index,i,nested.length));
    } else if (obj(nested)) {
      row.children=1;
      if (obj(node) && Object.keys(node).length===1) row.unwrap=true;
      walk(nested,at,depth+1,row.index);
    } else row.kind='other';
  };
  if (filter!==undefined) walk(filter,field,0);
  return {kind,root,field,rows,binding:word(binding)?binding:'',phase:word(phase)?phase:'',
    phases:rule?placementPasses:steps};
}
export type WorldRule=NonNullable<ReturnType<typeof worldRule>>;

function guard(valid:unknown):asserts valid {
  if (!valid) throw failure('native.ruleChanged');
}
function checkTest(edit:RuleChange,target:TargetLike,test?:string) {
  if (edit.test!==undefined) guard(ruleTests.includes(edit.test));
  if (edit.operator!==undefined) guard(ruleComparisons.includes(edit.operator));
  const type=edit.test??test;
  guard(type && (test===type && edit.value===undefined || word(edit.value)));
  if (edit.value!==undefined) {
    guard(edit.value===edit.value.trim() && edit.value.length<=256 && !/[\x00-\x1f]/.test(edit.value));
    if (type==='is_biome' && !biomeTypes(target).includes(edit.value))
      throw failure('native.biomeTypeUnknown',{id:edit.value});
  }
}

export function editWorldRule(raw:string,kind:WorldRuleKind,target:TargetLike,edit:RuleChange) {
  return editFeature(raw,(text,doc)=>{
    const view=worldRule(kind,doc);
    guard(view && (kind==='featureRule' || kind==='jigsaw'));
    requireAllowed(capability(context(target,stringField(readField(doc,'format_version'))),'resource.'+kind));
    if (kind==='jigsaw' && versionNumber(readField(doc,'format_version'))<versionNumber('1.21.20'))
      throw failure('compatibility.format',{name:jigsawRoot,required:'1.21.20',version:String(readField(doc,'format_version')??'')});
    const {field,root,rows}=view;
    const {operation,index,to,group}=edit;
    const only=(...keys:(keyof RuleChange)[])=>guard(Object.keys(edit).every(k=>k==='operation'||keys.some(key=>key===k)));
    if (operation==='binding') {
      only('id');
      if (!id(edit.id) || !word(edit.id) || edit.id.length>255) throw failure('errors.identifier');
      return changeField(text,kind==='featureRule'?[root,'description','places_feature']:[root,'start_pool'],edit.id);
    }
    if (operation==='pass') {
      only('pass');
      guard(kind==='featureRule' && edit.pass && placementPasses.includes(edit.pass));
      return changeField(text,[root,'conditions','placement_pass'],edit.pass);
    }
    if (operation==='step') {
      only('step');
      guard(kind==='jigsaw' && edit.step && steps.includes(edit.step));
      return changeField(text,[root,'step'],edit.step);
    }
    if (!rows.length && operation==='add') {
      only('test','operator','value');
      checkTest(edit,target);
      return changeField(text,field,[{test:edit.test,operator:edit.operator??'==',value:edit.value}]);
    }
    guard(index!==undefined && Number.isInteger(index) && index>=0 && index<rows.length);
    const row=rows[index],at=row.field;
    guard(row.kind!=='other');
    if (operation==='test') {
      only('index','test','operator','value');
      guard(row.kind==='test');
      checkTest(edit,target,row.test);
      for (const key of ['test','operator','value'] as const) if (edit[key]!==undefined)
        text=changeField(text,[...at,key],edit[key]);
      return text;
    }
    if (operation==='add') {
      only('index','test','operator','value');
      guard((row.kind==='list' || row.kind==='group') && row.depth<63);
      checkTest(edit,target);
      const path=row.group?[...at,row.group]:at;
      const parent=path.reduce<unknown>((v,k)=>readField(v,k),doc);
      const next={test:edit.test,operator:edit.operator??'==',value:edit.value};
      if (Array.isArray(parent)) return changeField(text,[...path,parent.length],next);
      guard(obj(parent));
      return setToken(text,path,'['+rawToken(text,path)+', '+JSON.stringify(next)+']');
    }
    if (operation==='wrap' || operation==='group') {
      only('index','group');
      guard(group && ruleGroups.includes(group));
      if (operation==='group') {
        guard(row.group);
        const holder=at.reduce<unknown>((v,k)=>readField(v,k),doc);
        guard(obj(holder) && !Object.hasOwn(holder,group));
        return renameKey(text,[...at,row.group],group);
      }
      guard(row.depth<63 && !rows.some(r=>r.depth>=63 && r.field.length>at.length && at.every((k,i)=>r.field[i]===k)));
      const token=rawToken(text,at);
      return setToken(text,at,'{'+JSON.stringify(group)+': '+(row.kind==='list'?token:'['+token+']')+'}');
    }
    if (operation==='unwrap') {
      only('index');
      guard(row.unwrap && rows[index+1]?.parent===index);
      return setToken(text,at,rawToken(text,rows[index+1].field));
    }
    guard(row.siblings>1 && typeof at.at(-1)==='number');
    if (operation==='remove') {
      only('index');
      return changeField(text,at,undefined);
    }
    only('index','to');
    guard(operation==='move' && to!==undefined && Number.isInteger(to) && to>=0 && to<row.siblings);
    return moveElement(text,at.slice(0,-1),row.position,to);
  });
}
