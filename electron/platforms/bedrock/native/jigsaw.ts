import { finite, read as readField, type Fields } from '../../../serialization/values';
import type {Field} from '../references/graph';
import {msg} from '../../../i18n';
import {id,list,obj,word,type Check} from './check';
import {versionNumber} from '../compatibility/target';

export interface PoolChoice {
  alias:string;
  target:string;
  field:Field;
  weight?:number;
  // All bindings in one selected group are applied together.
  group?:{set:number;index:number;weight:number};
}
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>0&&v<=4294967295;
const choices=['direct','random','random_group'];

// Shared by inspection, indexing and the static connection view. The alias
// itself belongs to this Jigsaw. Only the destinations are external resources.
export function poolChoices(value:unknown,c?:Check,root='minecraft:jigsaw',empty=false) {
  const base:Field=[root,'pool_aliases'];
  const result:PoolChoice[]=[];
  if (value===undefined) return result;
  function read(row:unknown,p:Field,set:number,group?:PoolChoice['group']) {
    if (!obj(row)) { c?.add(p,msg('native.expected',{type:'pool_alias'})); return; }
    const fields=['target','targets','groups'].filter(k=>Object.hasOwn(row,k));
    const implied=fields.length===1?choices[['target','targets','groups'].indexOf(fields[0])]:undefined;
    const type=row.type??implied;
    if (!implied || type!==implied || type==='random_group' && (group || row.alias!==undefined)) {
      c?.add(p,msg('native.aliasShape'));
      return;
    }
    // The tagged schemas omit the discriminator. Learn examples spell it out.
    if (row.type===undefined) c?.add([...p,'type'],msg('native.aliasType',{type}),true);
    else if (!word(row.type)) c?.add([...p,'type'],msg('native.aliasShape'));
    if (type==='random_group') {
      c?.array([...p,'groups'],row.groups);
      list(row.groups).forEach((g,index)=>{
        const at=[...p,'groups',index];
        c?.range([...at,'weight'],readField(g,'weight'),1,4294967295,true);
        c?.array([...at,'data'],readField(g,'data'));
        const weight=readField(g,'weight');
        list(readField(g,'data')).forEach((child,j)=>read(child,[...at,'data',j],set,{set,index,weight:positive(weight)?weight:0}));
      });
      return;
    }
    c?.require(p,'alias',row.alias,id);
    const add=(target:unknown,field:Field,weight?:unknown)=>{
      if (typeof target==='string' && (target || empty))
        result.push({alias:word(row.alias)?row.alias:'',target,field,...(positive(weight)?{weight}:{}),...(group?{group}:{})});
    };
    if (type==='direct') {
      c?.require(p,'target',row.target,id);
      add(row.target,[...p,'target']);
    } else {
      c?.array([...p,'targets'],row.targets);
      list(row.targets).forEach((entry,i)=>{
        const at=[...p,'targets',i];
        c?.range([...at,'weight'],readField(entry,'weight'),1,4294967295,true);
        c?.require(at,'data',readField(entry,'data'),id);
        add(readField(entry,'data'),[...at,'data'],readField(entry,'weight'));
      });
    }
  }
  c?.array(base,value,true);
  list(value).forEach((row,i)=>read(row,[...base,i],i));
  return result;
}

const anchors=['absolute','above_bottom','below_top','from_sea'];
export function checkHeight(c:Check,p:Field,height:unknown) {
  c.one([...p,'type'],readField(height,'type'),['constant','uniform']);
  const keys=readField(height,'type')==='uniform'?['min','max']:['value'];
  const kinds=keys.map(key=>{
    const value=readField(height,key),at=[...p,key];
    const kinds=anchors.filter(k=>obj(value)&&Object.hasOwn(value,k));
    if (kinds.length!==1) { c.add(at,msg('native.heightAnchor')); return; }
    const k=kinds[0];
    if (versionNumber(c.target.version)>=versionNumber('1.21.130')) c.range([...at,k],readField(value,k),-32768,32767,true);
    else c.require(at,k,readField(value,k),Number.isInteger);
    return k;
  });
  const k=kinds[0];
  // Learn's below_top example uses 100..200 (offsets from the top). Do
  // not treat these as absolute Y or infer an order across unlike anchors.
  if (keys.length===2 && k && k!=='below_top' && k===kinds[1] && (finite(readField(height,'min',k))??NaN)>(finite(readField(height,'max',k))??NaN)) c.add(p,msg('native.order'));
}
export function checkPlacementBounds(c:Check,root:string,d:Fields) {
  const radius=d.max_distance_from_center,at=[root,'max_distance_from_center'];
  if (obj(radius)) {
    c.gate(at,'jigsaw.directional_distance');
    c.range([...at,'horizontal'],radius.horizontal,1,128,true);
    if (radius.vertical!==undefined) c.range([...at,'vertical'],radius.vertical,1,2147483647,true);
  } else if (radius!==undefined) c.range(at,radius,1,128,true);
  const padding=d.dimension_padding,path=[root,'dimension_padding'];
  if (obj(padding)) {
    for (const k of ['top','bottom']) if (padding[k]!==undefined) c.range([...path,k],padding[k],0,4294967295,true);
  } else if (padding!==undefined) c.range(path,padding,0,4294967295,true);
  if (d.start_jigsaw_name!==undefined && typeof d.start_jigsaw_name!=='string')
    c.add([root,'start_jigsaw_name'],msg('native.expected',{type:'string'}));
  poolChoices(d.pool_aliases,c,root);
}

export function checkLimit(c:Check,p:Field,v:unknown) {
  const number=(path:Field,n:unknown)=>c.range(path,n,-2147483648,2147483647,true);
  if (!obj(v)) return number(p,v);
  c.one([...p,'type'],v.type,['constant','uniform']);
  if (v.type==='uniform') {
    for(const k of ['min_inclusive','max_inclusive']) number([...p,k],v[k]);
    if ((finite(readField(v,'min_inclusive'))??NaN)>(finite(readField(v,'max_inclusive'))??NaN)) c.add(p,msg('native.order'));
  } else number([...p,'value'],v.value);
}
