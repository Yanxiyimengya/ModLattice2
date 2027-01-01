import type {Box,Point} from '../../../electron/platforms/bedrock/native/voxel';

export type Grip={key:'min'|'max';axis:number;x:number;y:number;dx:number;dy:number};
// The voxel camera is orthographic. Project one unit along the face normal,
// then use that exact screen scale for the lifetime of the drag.
export function faceGrips(box:Box,project:(p:Point)=>[number,number]){
  const center=box.min.map((n,i)=>(n+box.max[i])/2) as Point;
  const grips:Grip[]=[];
  for(const key of ['min','max'] as const)for(let axis=0;axis<3;axis++){
    const p=[...center] as Point;
    p[axis]=box[key][axis];
    const [x,y]=project(p);
    p[axis]++;
    const [u,v]=project(p),dx=u-x,dy=v-y,length=Math.hypot(dx,dy);
    if(length<.75)continue;
    const gap=(key==='min'?-1:1)*13/length;
    grips.push({key,axis,x:x+dx*gap,y:y+dy*gap,dx,dy});
  }
  return grips;
}
export function resizeFace(box:Box,g:Grip,x:number,y:number,fine=false):Box{
  const {key,axis,dx,dy}=g;
  const step=fine?.25:1;
  const amount=Math.round((x*dx+y*dy)/(dx*dx+dy*dy)/step)*step;
  const next:Box={min:[...box.min],max:[...box.max]};
  const low=key==='min'?-30:Math.max(box.min[axis],0)+1;
  const high=key==='max'?30:Math.min(box.max[axis],16)-1;
  next[key][axis]=Math.min(high,Math.max(low,box[key][axis]+amount));
  return next;
}
