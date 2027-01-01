import { read as readField } from '../../../serialization/values';
import {failure} from '../../../i18n';
import type {Field} from '../references/graph';
import {finiteFloat,id,int32,obj,word} from './check';
import type {FeatureEdit,FeatureField} from './featureFields';
import {validWeight} from './featureGroup';
import {integerSpan} from './featurePlants';
import {pairRange} from './treeChecks';

export type ValueUpdate={keys:Field;value:unknown;convert?:boolean};
export const plainInterval=(v:unknown)=>obj(v) && integerSpan(v) &&
  Object.keys(v).every(k=>k==='range_min' || k==='range_max');
export function scalar(spec:FeatureField,n:unknown,decimal=false):number {
  const min=spec.min??(decimal?-3.4028234663852886e38:-2147483648);
  const max=spec.max??(decimal?3.4028234663852886e38:2147483647);
  if (typeof n!=='number' || !(decimal?finiteFloat(n):int32(n)) || n<min || n>max)
    throw failure('native.range',{min,max});
  return n;
}
function interval(spec:FeatureField,edit:FeatureEdit) {
  if (edit.number!==undefined && edit.range===undefined) return scalar(spec,edit.number);
  if (edit.number!==undefined || !Array.isArray(edit.range) || edit.range.length!==2) throw failure('native.featureChanged');
  const range_min=scalar(spec,edit.range[0]),range_max=scalar(spec,edit.range[1]);
  if (range_min>range_max) throw failure('native.order');
  return {range_min,range_max};
}
function intervalChanges(keys:Field,from:unknown,value:ReturnType<typeof interval>):ValueUpdate[] {
  if (pairRange(from)) {
    if (obj(value)) return [value.range_min,value.range_max].flatMap((v,i)=>readField(from,i)===v?[]:[{keys:[...keys,i],value:v}]);
  } else if (obj(from)) {
    if (obj(value)) {
      if (!int32(from.range_min)||!int32(from.range_max)) throw failure('native.featureComplex');
      return (['range_min','range_max'] as const).flatMap(k=>from[k]===value[k]?[]:[{keys:[...keys,k],value:value[k]}]);
    }
    if (!plainInterval(from)) throw failure('native.featureComplex');
  } else if (from!==undefined&&!int32(from)) throw failure('native.featureComplex');
  if (from===value) return [];
  return [{keys,value,...from!==undefined && typeof value!==typeof from?{convert:true}:{}}];
}
export function intRangeChanges(spec:FeatureField,keys:Field,from:unknown,edit:FeatureEdit) {
  if (Array.isArray(from) && !spec.parent) throw failure('native.featureComplex');
  return intervalChanges(keys,from,interval(spec,edit));
}
export function weightedChanges(spec:FeatureField,keys:Field,item:unknown,edit:FeatureEdit) {
  const adding=edit.operation==='add';
  if (!adding && (!Array.isArray(item) || item.length!==2)) throw failure('native.featureComplex');
  const changes:ValueUpdate[]=[];
  if ((adding || edit.weight!==undefined) && !validWeight(edit.weight)) throw failure('native.groupWeight');
  if (edit.weight!==undefined && !adding && edit.weight!==readField(item,1)) changes.push({keys:[...keys,1],value:edit.weight});
  if (spec.type==='weightedRange') {
    if (adding) return [{keys,value:[interval(spec,edit),edit.weight]}];
    if (edit.number!==undefined || edit.range!==undefined) changes.push(...intRangeChanges(spec,[...keys,0],readField(item,0),edit));
  } else {
    if ((adding||edit.id!==undefined)&&!id(edit.id)) throw failure('errors.identifier');
    if (adding) return [{keys,value:[edit.id,edit.weight]}];
    if (edit.id!==undefined) {
      const before=readField(item,0),isObject=spec.type==='weightedBlock' && obj(before) && word(before.name);
      if (!isObject && !word(before)) throw failure('native.featureComplex');
      if (edit.id!==(isObject?before.name:before)) changes.push({keys:isObject?[...keys,0,'name']:[...keys,0],value:edit.id});
    }
  }
  if (!changes.length) throw failure('native.featureChanged');
  return changes;
}
