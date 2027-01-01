import {versionNumber} from '../compatibility/target';

export const miningTicks=(format:unknown)=>versionNumber(format)>=versionNumber('1.26.70');
export const miningField=(format:unknown)=>miningTicks(format)?'base_time_to_destroy':'seconds_to_destroy';

export const otherMiningField=(format:unknown)=>miningTicks(format)?'seconds_to_destroy':'base_time_to_destroy';

export function miningSeconds(value:unknown,format:unknown){
  if(typeof value!=='number'||!Number.isFinite(value))return;
  if(miningTicks(format))return value<0?-1:value/20;
  if(value>=0)return value;
}
