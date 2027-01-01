import {msg,type Message} from '../../../i18n';
import {stateEvidence,stateValue,type BlockState} from '../compatibility/blockStates';
import {obj} from './check';

export interface StateFinding {key?:string;message:Message;warning?:boolean}
export function multiIssue(id:string,placement:'rotate'|'fixed',specs:readonly BlockState[]|undefined) {
  // Missing external packs are handled by the reference graph. An indexed
  // block with zero states is positive evidence that it cannot be used here.
  if (specs===undefined) return;
  if (!specs.some(s=>s.name==='minecraft:multi_block_part' && s.values[0]===0)) return msg('native.multiRequired',{id});
  if (placement==='rotate' && !specs.some(s=>s.name==='minecraft:cardinal_direction')) return msg('native.multiCardinal',{id});
}

// State names can disappear as a block is flattened into named variants.
// Historical uses deserve a warning. Only a proven value/type contradiction
// or a malformed descriptor should prevent an otherwise lossless import.
export function stateIssues(id:string,states:unknown,specs:readonly BlockState[]|undefined,vanilla:boolean):StateFinding[] {
  if (!obj(states)) return [{message:msg('native.expected',{type:'states'})}];
  const issues:StateFinding[]=[];
  for (const [key,value] of Object.entries(states)) {
    if (!key.trim() || !stateValue(value)) {
      issues.push({key,message:msg('native.statePrimitive')});
      continue;
    }
    if (!specs) continue;
    const spec=specs.find(e=>e.name===key);
    if (spec?.values.includes(value)) continue;
    const earlier=vanilla && stateEvidence(id,key,spec?value:undefined);
    if (earlier && earlier.length) {
      issues.push({key,message:msg('native.stateOtherVersions',{id,key,versions:earlier.join(', ')}),warning:true});
    } else if (!spec || !spec.values.length) {
      issues.push({key,message:msg('native.stateMissing',{id,key}),warning:true});
    } else {
      issues.push({key,message:msg('native.stateValues',{id,key,values:JSON.stringify(spec.values)})});
    }
  }
  return issues;
}
