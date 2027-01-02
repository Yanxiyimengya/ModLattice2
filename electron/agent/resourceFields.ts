import type {SharedFields} from '../kernel/shared';
import {int,shape,str,type Schema} from './core/schema';

const number=(minimum:number,maximum:number):Schema=>({type:'number',minimum,maximum});
const fields={
  particle:{lifetime:{...number(.05,120),description:'Seconds'},color:str(7,'#RRGGBB')},
  entity:{health:number(1,1024),movementSpeed:number(0,4),attackDamage:number(0,2048),
    collisionWidth:number(.01,32),collisionHeight:number(.01,32),spawnable:{type:'boolean'}},
  item:{maxStackSize:int(1,64),
    nutrition:{...int(0,100),description:'Shared and Java items accept 0..20.'},
    saturationModifier:{...number(0,100),description:'Shared and Java items accept 0..10.'}}
} satisfies {[K in 'particle'|'entity'|'item']:Partial<Record<keyof SharedFields[K],Schema>>};

export const particleFields=shape({...fields.particle,texture:str(260,'Optional /textures/...png or texture UUID')},[]);
export const entityFields=shape(fields.entity,[]);
export const itemFields=shape(fields.item,[]);
