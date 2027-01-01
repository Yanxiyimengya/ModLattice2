import { read as readField, text } from '../../../serialization/values';
import {failure,msg} from '../../../i18n';
import {Check,list,namespaced,obj} from './check';
import type {Change} from '../blocks/materials';

export const voxelRoot='minecraft:voxel_shape';
export const boxPath=[voxelRoot,'shape','boxes'];
export const builtInShapes=['minecraft:empty','minecraft:unit_cube'] as const;
export type Point=[number,number,number];
export type Box={min:Point;max:Point};
const axes=['x','y','z'] as const;
export const shapeBoxes=(doc:unknown)=>list(readField(doc,voxelRoot,'shape','boxes'));

// The Creator vec3 schema also permits an object with default-zero axes.
// Edits retain its spelling, omitted axes and any extension fields.
function vector(value:unknown):Point|undefined {
  const a=obj(value)?axes.map(k=>Object.hasOwn(value,k)?value[k]:0):value;
  return Array.isArray(a) && a.length===3 && a.every(Number.isFinite)?a as Point:undefined;
}
export function asBox(row:unknown):Box|undefined {
  const min=vector(readField(row,'min')),max=vector(readField(row,'max'));
  if (min && max && min.every((v,i)=>v>=-30 && max[i]<=30 && Math.min(max[i],16)-Math.max(v,0)>=1))
    return {min,max};
}
export function collisionBox({min,max}:Box):Box {
  return {min:min.map(n=>Math.max(n,0)) as Point,max:max.map((n,i)=>Math.min(n,i===1?24:16)) as Point};
}
export function clipped({min,max}:Box) {
  return min.some((v,i)=>v<0 || max[i]>(i===1?24:16));
}
export function voxelInfo(doc:unknown) {
  const rows=shapeBoxes(doc);
  const boxes=rows.slice(0,32).map(asBox);
  const valid=boxes.filter((b):b is Box=>!!b);
  const bounds=valid.length?{
    min:axes.map((_,i)=>Math.min(...valid.map(b=>b.min[i]))) as Point,
    max:axes.map((_,i)=>Math.max(...valid.map(b=>b.max[i]))) as Point,
  }:undefined;
  return {count:rows.length,boxes,bounds,clips:valid.some(clipped)};
}
export function checkShape(c:Check,body:unknown) {
  c.gate(['format_version'],'voxelShape.definition',true);
  const id=readField(body,'description','identifier');
  if (!namespaced(id) || id.startsWith('minecraft:') || id.length>256)
    c.add([voxelRoot,'description','identifier'],msg('native.shapeId'));
  const boxes=list(readField(body,'shape','boxes'));
  if (boxes.length<1 || boxes.length>32) c.add(boxPath,msg('native.shapeCount'));
  for (const [index,row] of boxes.slice(0,32).entries()) {
    const at=[...boxPath,index];
    if (!vector(readField(row,'min')) || !vector(readField(row,'max'))) c.add(at,msg('native.shapeVector'));
    else if (!asBox(row)) c.add(at,msg('native.shapeBounds'));
  }
}

export interface BoxEdit {
  operation:'add'|'set'|'remove'|'duplicate';
  index?:number;
  min?:number[];
  max?:number[];
}
export function voxelPlan(doc:unknown,edit:BoxEdit):Change[] {
  const rows=shapeBoxes(doc),index=edit.index??-1,adding=edit.operation==='add';
  const hasPoints=edit.max!==undefined || edit.min!==undefined;
  if (text(readField(doc,voxelRoot,'description','identifier'))?.startsWith('minecraft:')) throw failure('native.shapeId');
  if (!rows.length || rows.length>32 || (adding || edit.operation==='duplicate') && rows.length>=32 ||
    edit.operation==='remove' && rows.length<=1) throw failure('native.shapeCount');
  if (adding?edit.index!==undefined:!Number.isInteger(index)||index<0||index>=rows.length)
    throw failure('errors.fieldStructure');
  const row=rows[index],at=[...boxPath,index];
  if (edit.operation==='remove' && !hasPoints) return [{keys:at,value:undefined}];
  if (edit.operation==='duplicate' && !hasPoints && asBox(row))
    return [{keys:[...boxPath,rows.length],value:row}];
  if ((!adding && edit.operation!=='set') || !hasPoints || !obj(row) && !adding) throw failure('errors.fieldStructure');
  const next={...(adding||!obj(row)?{}:row),...(edit.min!==undefined?{min:edit.min}:{}),...(edit.max!==undefined?{max:edit.max}:{})};
  const box=asBox(next);
  if (!box) throw failure('native.shapeBounds');
  if (adding) return [{keys:[...boxPath,rows.length],value:box}];
  const changes:Change[]=[];
  for (const key of ['min','max'] as const) if (edit[key]!==undefined) {
    const prev=vector(readField(row,key));
    if (!prev) throw failure('native.shapeVector');
    for (const [i,name] of axes.entries()) if (prev[i]!==box[key][i])
      changes.push({keys:[...at,key,Array.isArray(readField(row,key))?i:name],value:box[key][i]});
  }
  return changes;
}
