export {initialBlock,changeState,encoded} from '../../../electron/platforms/bedrock/world/stateRules';
import type {BlockState} from '../../../electron/platforms/bedrock/compatibility/blockStates';
import {locale} from '../../../electron/i18n';
import {labels} from './labels';
import data from '../../../electron/platforms/bedrock/compatibility/blockStates.json';
const allowed=new Set(data.states.map(s=>s.name));
export function canCreate(states:readonly BlockState[]){
  return states.every(s=>allowed.has(s.name)&&s.values.length>0);
}
import {localized,names,connectionSuffix} from '../../../electron/i18n/scene';
const compass=['down','up','north','south','west','east'];

export function stateLabel(name:string){
  const l=labels();
  if(name==='pillar_axis')return l.axis;
  if(name==='persistent_bit')return l.leafPersistent;
  if(name==='update_bit')return l.leafUpdate;
  if(name==='minecraft:vertical_half')return l.half;
  if(name==='minecraft:corner')return l.corner;
  if(name==='upside_down_bit')return l.upsideDown;
  if(/^(?:@facing|(?:minecraft:)?(?:cardinal_direction|facing_direction|direction|weirdo_direction|lever_direction|torch_facing_direction|block_face|orientation))$/.test(name))return l.directionState;
  const k=name.replace(/^minecraft:/,'');
  const d=k.match(/^(connection|wall_connection_type|redstone|pale_moss_carpet_side)_(north|east|west|south)$/);
  if(locale()==='zh-CN'){
    if(d)return names[d[2]]+connectionSuffix;
    if(localized[k])return localized[k];
  }
  return k.replaceAll('_',' ');
}
export function stateOptions(s:BlockState,id=''){
  return s.values.map(v=>{
    const n=Number(v);
    if(s.name==='candles')return {value:String(v),label:String(n+1)};
    if(s.name==='ground_sign_direction')return {value:String(v),label:(n*22.5)+'°'};
    if(s.name==='rail_direction'&&locale()==='zh-CN')
      return {value:String(v),label:['南北','东西','向东上坡','向西上坡','向北上坡','向南上坡','东南','西南','西北','东北'][n]??String(v)};
    let label=String(v);
    if(s.name==='weirdo_direction'||s.name==='direction'&&id.endsWith('trapdoor'))label=['east','west','south','north'][n];
    if(s.name==='direction'&&!id.endsWith('trapdoor'))label=['south','west','north','east'][n];
    if(s.name==='facing_direction'||s.name==='@facing')label=compass[n];
    if(locale()==='zh-CN')label=names[label]??label;
    return {value:String(v),label:label!==String(v)&&typeof v==='number'?label+' / '+n:label};
  });
}
