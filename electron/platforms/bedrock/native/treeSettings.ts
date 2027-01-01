import { read as readField } from '../../../serialization/values';
import {treeMinimum} from './treeDefaults';
import {failure} from '../../../i18n';
import type {Field} from '../references/graph';
import {capability} from '../compatibility/bedrock';
import {context,versionNumber,type TargetLike} from '../compatibility/target';
import {id,int32,obj,word} from './check';
import type {FeatureEdit,FeatureField,SettingType} from './featureFields';
import {intRangeChanges,scalar,type ValueUpdate} from './featureValues';
import {treeChildren,treeNodes,treeProfile,type TreeField} from './treeProfiles';
import {chanceShape,fraction} from './treeChecks';
import type {TreeKey} from './treeLabels';

const lists:Record<string,SettingType>={
  intervals:'numbers',leaf_blocks:'weightedBlock',variation_chance:'fractions',
  decoration_blocks_sequence:'decorations',radius:'radii',
};
export const treeRows=(type?:string)=>type==='numbers'||type==='fractions'||type==='decorations'||type==='radii';
export const treeKey=(s:FeatureField)=>[...s.parent??[],s.key].join('.');
export function treeSettings(data:unknown,target:TargetLike) {
  const ctx=context(target),fields:FeatureField[]=[];
  function collect(nodes:TreeField[],body:unknown,parent:string[]) {
    for (const s of treeNodes(nodes,body)) {
      const key=s.key as TreeKey,value=readField(body,key);
      if (s.type==='object') {
        if (key.startsWith('poplar_') && !capability(ctx,'feature.poplar').allowed) continue;
        if (obj(value)) collect(treeChildren(s),value,[...parent,key]);
        continue;
      }
      if (s.type==='chance' && value!==undefined && !chanceShape(value) && !(key==='variation_chance' && value===null)) continue;
      const type=s.type==='array'?lists[key]??'blocks':s.type;
      if (type==='fractions' && (!Array.isArray(value)||!value.every(chanceShape))) continue;
      const required=!!s.required || key==='variation_chance' && versionNumber(ctx.version)>=versionNumber('1.26.70');
      const spec:FeatureField={key,type,parent,required};
      if (type==='numbers') spec.min=treeChildren(s)[0].min;
      else if (s.min!==undefined) spec.min=s.min;
      if (s.type==='intRange') spec.min=treeMinimum(parent.at(-1),key);
      if (s.max!==undefined) spec.max=s.max;
      if (s.choices) spec.choices=s.choices;
      if (type==='blocks' && required && !s.minItems) spec.keepEmpty=true;
      fields.push(spec);
    }
  }
  collect(treeProfile(ctx.version),data,[]);
  return fields;
}
export function treeOrder(d:unknown,spec:FeatureField,n:number) {
  if (spec.key!=='min'&&spec.key!=='max') return;
  const group=spec.parent?.reduce((v,k)=>readField(v,k),d);
  const limit=readField(group,spec.key==='min'?'max':'min');
  if (typeof limit==='number' && (spec.key==='min'?n>limit:n<limit)) throw failure('native.order');
}
type Only=(...keys:(keyof FeatureEdit)[])=>void;
export function treeChanges(spec:FeatureField,keys:Field,current:unknown,edit:FeatureEdit,only:Only) {
  const updates:ValueUpdate[]=[];
  const add=edit.operation==='add';
  const set=(path:Field,value:unknown)=>updates.push({keys:path,value});
  switch (spec.type) {
    case 'numbers':
      only('index','number');
      set(keys,scalar(spec,edit.number));
      break;
    case 'chance':case 'fractions': {
      if (spec.type==='chance') only('numerator','denominator');
      else only('index','numerator','denominator');
      const {numerator,denominator}=edit;
      if (!fraction(numerator,denominator)) throw failure('native.treeFraction');
      if (current===undefined || spec.key==='variation_chance' && current===null) set(keys,{numerator,denominator});
      else {
        if (!chanceShape(current)) throw failure('native.featureComplex');
        if (readField(current,'numerator')!==numerator) set([...keys,'numerator'],numerator);
        if (readField(current,'denominator')!==denominator) set([...keys,'denominator'],denominator);
      }
      break;
    }
    case 'radii': {
      only('index','number','weight');
      const {number:value,weight}=edit;
      if (add && (value===undefined || weight===undefined) ||
          value!==undefined && !int32(value) || weight!==undefined && (!int32(weight)||weight<1))
        throw failure('native.featureChanged');
      if (add) set(keys,{value,weight});
      else {
        if (!obj(current)) throw failure('native.featureComplex');
        if (value!==undefined && current.value!==value) set([...keys,'value'],value);
        if (weight!==undefined && current.weight!==weight) set([...keys,'weight'],weight);
      }
      break;
    }
    case 'decorations': {
      only('index','id','number','range');
      if (edit.id!==undefined && !id(edit.id) || add && !edit.id) throw failure('errors.identifier');
      if (!add && !obj(current)) throw failure('native.featureComplex');
      const count=edit.number!==undefined || edit.range!==undefined?
        intRangeChanges(spec,[...keys,'count'],readField(current,'count'),edit):[];
      if (add) set(keys,{block:edit.id,...count.length?{count:count[0].value}:{}});
      else {
        updates.push(...count);
        if (edit.id!==undefined) {
          const before=readField(current,'block');
          if (obj(before)&&word(before.name)) {
            if (before.name!==edit.id) set([...keys,'block','name'],edit.id);
          } else if (before===undefined || word(before)) {
            if (before!==edit.id) set([...keys,'block'],edit.id);
          } else throw failure('native.featureComplex');
        }
      }
      break;
    }
  }
  if (!updates.length) throw failure('native.featureChanged');
  return updates;
}
