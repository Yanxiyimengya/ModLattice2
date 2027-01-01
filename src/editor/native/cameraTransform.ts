import {computed} from 'vue';
import {patch} from '../../../electron/platforms/bedrock/bedrock';
import type {NativeEditor} from './editor';

export const poseKeys=['pos_x','pos_y','pos_z','rot_x','rot_y'] as const;
type PoseKey=typeof poseKeys[number];
type Pose=Record<PoseKey,number>;
export type CameraDraft={source:'gizmo'|'inspector';version:number;path:string;values:Partial<Pose>};
export const poseKey=(key:string):key is PoseKey=>poseKeys.some(k=>k===key);

export function useCameraTransform(e:NativeEditor){
  const enabled=computed(()=>e.kind==='camera'&&e.data?.body?.inherit_from==='minecraft:free');
  const base=computed(()=>{
    const body=e.data?.body;
    return Object.fromEntries(poseKeys.map(k=>[k,Number.isFinite(body?.[k])?body[k]:0])) as Pose;
  });
  const draft=computed(()=>{
    const d=e.cameraDraft;
    return d&&d.path===e.path&&d.version===e.state?.version&&!e.locked?d:undefined;
  });
  const frame=computed(()=>({...base.value,...draft.value?.values}));
  // Only the touched axes are overrides. Preserve inherited values and the
  // full precision of unrelated coordinates, even in the same vector.
  function changes(values:Partial<Pose>,exact:boolean){
    const next:Partial<Pose>={};
    for(const key of poseKeys){
      const n=values[key];
      if(n===undefined||!Number.isFinite(n)||n===base.value[key])continue;
      const v=key==='rot_x'?Math.max(-90,Math.min(n,90)):n;
      const value=exact?v:Number(v.toFixed(4));
      if(value!==base.value[key])next[key]=value;
    }
    return next;
  }
  function commit(values:Partial<Pose>,source:CameraDraft['source']='gizmo'){
    const state=e.state;
    if(!enabled.value||!state?.root||e.locked)return;
    const next=changes(values,source==='inspector');
    e.transform(text=>{
      for(const key of poseKeys)if(next[key]!==undefined)text=patch(text,[state.root!,key],next[key],e.path);
      return text;
    },state.version);
  }
  function preview(source:CameraDraft['source'],values:Partial<Pose>){
    if(enabled.value&&e.state&&!e.locked)e.cameraDraft={source,values:changes(values,source==='inspector'),version:e.state.version,path:e.path};
  }
  function finish(source:CameraDraft['source'],save:boolean){
    if(e.cameraDraft?.source!==source)return;
    const current=draft.value;
    e.cameraDraft=undefined;
    if(save&&current)commit(current.values,source);
  }
  return {base,frame,enabled,preview,finish,commit};
}
