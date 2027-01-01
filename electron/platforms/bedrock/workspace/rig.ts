import {isObject} from '../schema';
import type {JsonObject} from '../../../kernel';

import {motionProgram,type Playback} from './motion';


type Vector=number[];
type Reject=(field:string)=>never;
const radians=Math.PI/180;
const round=(n:number)=>Math.round(n*100000)/100000;

// A deliberately small geometry contract. Never evaluate arbitrary MoLang or
// replace unsupported curves with a fixed pose during export.
export function rigShape(model:JsonObject,fail:Reject) {
  const list=model['minecraft:geometry'];
  if(!Array.isArray(list)||list.length!==1||!isObject(list[0]))return fail('minecraft:geometry');
  const {description,bones}=list[0];
  if(!isObject(description)||!Array.isArray(bones)||!bones.length)return fail('bones');
  if(bones.length>128)return fail('bones '+bones.length+' > 128');
  const pending=new Map<string,JsonObject>();
  let count=0;
  for(const [i,bone] of bones.entries()){
    if(!isObject(bone)||typeof bone.name!=='string'||pending.has(bone.name))return fail('bones['+i+'].name');
    pending.set(bone.name,bone);
    if(bone.cubes===undefined)continue;
    if(!Array.isArray(bone.cubes))return fail('bones['+i+'].cubes');
    for(const [j,cube] of bone.cubes.entries()){
      const field='bones['+i+'] '+bone.name.slice(0,64)+'.cubes['+j+']';
      if(!isObject(cube))return fail(field);
      if(cube.rotation!==undefined)return fail(field+'.rotation (use bone rotation)');
      if(cube.pivot!==undefined)return fail(field+'.pivot (use bone pivot)');
      if(++count>2048)return fail(field+' cube count > 2048');
    }
  }
  return {description,pending,count};
}

export function bakeRig(model:JsonObject,animation:JsonObject|undefined,fail:Reject,play?:Playback,packed?:WeakSet<JsonObject>) {
  const {description,pending,count}=rigShape(model,fail);
  const {texture_width:width,texture_height:height}=description;
  const scalar=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=4096?n:fail('number');
  function vec(v:unknown,fallback?:Vector,n=3){
    if(v===undefined&&fallback)return fallback;
    if(!Array.isArray(v)||v.length!==n)return fail('vector');
    return v.map(scalar);
  }
  const zero=[0,0,0];
  const result:{parent:number;pose:number[];boxes:number[][]}[]=[];
  const index=new Map<string,{id:number;pivot:number[]}>();
  // Culling is independent of the gameplay hitbox. Include author-supplied
  // visible bounds and the furthest corner of every cube in model units.
  let radius=1;
  const offset=vec(description.visible_bounds_offset,zero);
  for(const key of ['visible_bounds_width','visible_bounds_height']){
    if(description[key]!==undefined)radius=Math.max(radius,scalar(description[key])/2+Math.hypot(...offset));
  }
  while(pending.size){
    const previous=pending.size;
    for(const [name,bone] of pending){
      const parent=bone.parent===undefined?{id:0,pivot:[0,24,0]}:index.get(String(bone.parent));
      if(!parent)continue;
      const pivot=vec(bone.pivot,zero),[x,y,z]=pivot,[a,b,c]=vec(bone.rotation,zero);
      const pose=[parent.pivot[0]-x,parent.pivot[1]-y,z-parent.pivot[2],-a*radians,-b*radians,c*radians].map(round);
      const boxes:number[][]=[];
      for(const cube of (bone.cubes??[]) as JsonObject[]){
        const [ox,oy,oz]=vec(cube.origin),[w,h,d]=vec(cube.size),uv=vec(cube.uv,undefined,2);
        if(Math.min(w,h,d)<0)return fail('cube.size');
        radius=Math.max(radius,(Math.hypot(Math.max(Math.abs(ox),Math.abs(ox+w)),
          Math.max(Math.abs(oy),Math.abs(oy+h)),Math.max(Math.abs(oz),Math.abs(oz+d)))+
          Math.abs(scalar(cube.inflate??bone.inflate??0)))/16);
        boxes.push([x-ox-w,y-oy-h,oz-z,w,h,d,...uv,scalar(cube.inflate??bone.inflate??0),(cube.mirror??bone.mirror)?1:0,
          ...(packed?.has(cube)&&![w,h,d].every(Number.isInteger)?[1]:[])]);
      }
      result.push({parent:parent.id,pose,boxes});
      index.set(name,{id:result.length,pivot});
      pending.delete(name);
    }
    if(previous===pending.size)return fail('bone.parent');
  }
  if(!count||!Number.isInteger(width)||!Number.isInteger(height)||scalar(width)<=0||scalar(height)<=0)return fail('texture dimensions');
  const motion=animation?motionProgram(index,animation,fail,play):undefined;
  return {width,height,radius:Math.min(128,Math.ceil(radius*1.25)),bones:result,motion};
}
