import {structureIndex,structurePosition,newStructureSize,type StructureView} from './structureView';
import type {Vec,Volume} from '../world/types';

// One direct, rigid pool element. Both anchors are integer block coordinates.
// Rotate about the matching child anchor, then move it ONE cell outwards.
const faces=[2,5,3,4];
const vectors:Vec[]=[[0,0,-1],[1,0,0],[0,0,1],[-1,0,0]];
const map=(f:(k:number)=>number):Vec=>[f(0),f(1),f(2)];
export function horizontalFace(v:StructureView,index:number){
  const face=v.palette[v.layers?.[0][index]??-1]?.states.facing_direction;
  return typeof face==='number'?faces.indexOf(face):-1;
}
export function alignPort(p:number[],a:number,child:StructureView,to:number){
  const b=horizontalFace(child,to);
  const rotation=(a+6-b)%4;
  const q=structurePosition(child.size,to);
  const anchor=map(k=>p[k]+vectors[a][k]);
  function move(r:number[]){
    let x=r[0]-q[0],z=r[2]-q[2];
    for(let i=0;i<rotation;i++)[x,z]=[-z,x];
    return [x+anchor[0],r[1]-q[1]+anchor[1],z+anchor[2]];
  }
  const first=move([0,0,0]),last=move(child.size.map(n=>n-1));
  return {rotation,anchor,move,first,last};
}
export function rotatedPalette(child:StructureView,rotation:number){
  // Rotate the directional states the viewport uses for common block shapes.
  // These temporary palette rows never enter the editable document.
  const cardinal=['north','east','south','west'];
  return child.palette.map(row=>{
    if(!rotation)return row;
    const states={...row.states};
    const d=faces.indexOf(Number(states.facing_direction)),key='minecraft:cardinal_direction';
    if(d!==-1)states.facing_direction=faces[(d+rotation)%4];
    const c=cardinal.indexOf(String(states[key]));
    if(c!==-1)states[key]=cardinal[(c+rotation)%4];
    if(rotation%2&&['x','z'].includes(String(states.pillar_axis)))states.pillar_axis=states.pillar_axis==='x'?'z':'x';
    const stairs=[0,2,1,3],f=stairs.indexOf(Number(states.weirdo_direction));
    if(f>=0)states.weirdo_direction=stairs[(f+rotation)%4];
    return {...row,states};
  });
}
export function jointPreview(parent:StructureView,from:number,child:StructureView,to:number,facing=horizontalFace(parent,from)){
  const a=facing,b=horizontalFace(child,to);
  if(!vectors[a]||b<0||!newStructureSize(parent.size)||!newStructureSize(child.size)||!parent.layers||!child.layers||
    parent.palette.length+child.palette.length>65534)return;
  const p=structurePosition(parent.size,from);
  const {rotation,anchor,move,first,last}=alignPort(p,a,child,to);
  const lo=map(k=>Math.min(0,first[k],last[k]));
  const size=map(k=>Math.max(parent.size[k]-1,first[k],last[k])-lo[k]+1);
  const n=size[0]*size[1]*size[2];
  if(n>128**3||n<=0)return;
  const palette=rotatedPalette(child,rotation);
  const volume:Volume={size,origin:[0,0,0],cells:new Uint16Array(n),secondary:new Uint16Array(n),
    locked:new Uint8Array(n),palette:[...parent.palette,...palette]};
  let overlap=0;
  for(const [v,isChild] of [[parent,false],[child,true]] as const){
    const offset=isChild?parent.palette.length:0;
    for(let i=0;i<v.layers![0].length;i++){
      const base=v.layers![0][i],extra=v.layers![1][i];
      const name=v.palette[base]?.name;
      if((!name||name==='minecraft:air'||name==='minecraft:structure_void')&&extra===-1)continue;
      const r=structurePosition(v.size,i),s=isChild?move(r):r;
      const cell=structureIndex(size,s[0]-lo[0],s[1]-lo[1],s[2]-lo[2]);
      if(volume.cells[cell]||volume.secondary![cell]){overlap++;continue;}
      if(base>=0)volume.cells[cell]=base+offset+1;
      if(extra>=0)volume.secondary![cell]=extra+offset+1;
    }
  }
  return {volume,rotation,overlap,source:map(k=>p[k]-lo[k]),target:map(k=>anchor[k]-lo[k]),
    start:map(k=>Math.min(first[k],last[k])-lo[k]),end:map(k=>Math.max(first[k],last[k])-lo[k])};
}
