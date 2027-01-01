import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import type {Context} from '../../../electron/platforms/bedrock/compatibility/target';
import type {Path} from '../../../electron/platforms/bedrock/entities/schema';
import {append,changeName,removeAt} from '../../../electron/platforms/bedrock/entities/edit';
import type {EntityEditor} from './editor';

export interface FieldHost {
  ctx:Context; catalog:Catalog; locked:boolean; editor?:EntityEditor;
  set:(path:Path,value:unknown)=>void;
  append?:(path:Path,value:unknown)=>void;
  remove?:(path:Path,index:number)=>void;
  rename?:(path:Path,next:string)=>void;
}
export function entityHost(e:EntityEditor):FieldHost{
  return {get ctx(){return e.ctx},get catalog(){return e.catalog},get locked(){return e.locked},editor:e,
    set:(p,v)=>e.set(p,v),append:(p,v)=>e.edit(append(p,v)),remove:(p,i)=>e.edit(removeAt(p,i)),
    rename:(p,next)=>e.edit(changeName(p,next))};
}
