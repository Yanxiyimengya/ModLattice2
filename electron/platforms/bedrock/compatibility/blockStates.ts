import data from './blockStates.json';
import type {Entry} from '../bedrock';
import type {ReferenceGraph} from '../references/graph';
import {context,type TargetLike} from './target';
import {declaredVanilla} from './vanilla';
import type {StateValue} from '../blocks/state';

export interface BlockState {name:string;values:StateValue[]}
const profiles=new Map<string,Map<string,BlockState[]>>();
const shapes=data.shapes.map(keys=>keys.map(i=>data.states[i]));
const empty:BlockState[]=[];

// Keep an unknown ID distinct from a declared block with no states. The
// comparison is against that release's metadata, including experimental IDs.
export function vanillaStates(input:TargetLike,id:string):readonly BlockState[]|undefined {
  const {platform,version}=context(input);
  if (platform!=='bedrock' || !Object.hasOwn(data.profiles,version)) return;
  let map=profiles.get(version);
  if (!map) {
    map=new Map(declaredVanilla(version,'block').map(name=>[name.slice(10),empty]));
    for (const group of data.profiles[version as keyof typeof data.profiles]) {
      const {blocks,shape}=data.groups[group];
      for (const name of blocks) map.set(name,shapes[shape]);
    }
    profiles.set(version,map);
  }
  return map.get(id.replace(/^minecraft:/,''));
}

export type StateSource=Entry[]|ReferenceGraph;
export function blockStates(target:TargetLike,id:string,source?:StateSource):readonly BlockState[]|undefined {
  if (id.startsWith('minecraft:') || !id.includes(':')) return vanillaStates(target,id);
  if (!source) return;
  if (Array.isArray(source)) {
    const matches=source.filter(row=>row.kind==='block' && row.id===id && !row.issue);
    return matches.length===1?matches[0].blockStates:undefined;
  }
  const matches=source.resolve('block',id);
  return matches.length===1?source.files.get(matches[0].path)?.blockStates:undefined;
}

export function stateEvidence(id:string,key:string,value?:StateValue):string[] {
  return Object.keys(data.profiles).filter(v=>vanillaStates(v,id)?.some(s=>
    s.name===key && (value===undefined || s.values.includes(value))));
}

export function stateValue(v:unknown):v is StateValue {
  return typeof v==='boolean' || typeof v==='string' || typeof v==='number' && Number.isInteger(v) && v>=-2147483648 && v<=2147483647;
}
