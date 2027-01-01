import type {Volume} from '../../../electron/platforms/bedrock/world/types';
import {liquidDepth,shapeAt,type Shape} from './shape';
export {liquidDepth};

type Palette=(Shape|undefined)[];
// Order on the upper face is SW, SE, NE, NW. Triangles share the NW–SE diagonal.
export type Surface=[number,number,number,number];

function liquid(v:Volume,shapes:Palette,i:number,lava=false){
  const b=shapes[v.cells[i]];
  if(lava)return b?.lava?b:undefined;
  if(b?.water)return b;
  const extra=shapes[v.secondary?.[i]??0];
  if(extra?.water)return extra;
}

// Direction from differences in the native liquid levels. A drop over a
// ledge can drain towards water in the layer one block below.
export function waterFlow(v:Volume,shapes:Palette,x:number,y:number,z:number,lava=false){
  const [sx,sy,sz]=v.size;
  const level=(i:number)=>{
    const s=liquid(v,shapes,i,lava);
    return s?liquidDepth(Number(s.block.states.liquid_depth??0)):0;
  };
  const self=level((x*sy+y)*sz+z);
  function drop(a:number,b:number){
    if(a<0||a>=sx||b<0||b>=sz)return 0;
    const i=(a*sy+y)*sz+b;
    const h=level(i);
    if(h)return self-h;
    if(!y||shapes[v.cells[i]]?.solid)return 0;
    const lower=level(i-sz);
    return lower?self-lower+8/9:0;
  }
  const dx=drop(x+1,z)-drop(x-1,z),dz=drop(x,z+1)-drop(x,z-1);
  return dx||dz?Math.atan2(dz,dx)-Math.PI*.5:undefined;
}

// Vertical sky light in the wet column outside a visible face. The lightmap
// response is evaluated in display space, then converted to linear vertex color.
export function waterSkylight(v:Volume,shapes:Palette,i:number,y:number,cut:number){
  let depth=0;
  while(depth<15&&y+depth<=cut&&liquid(v,shapes,i+depth*v.size[2]))depth++;
  if(!depth)return 1;
  const level=(15-depth)/15;
  return Math.pow(level/(4-3*level),2.2);
}

// Sample both Bedrock storages, including neighbors outside the current mesh chunk.
// A negative sample is a wall, zero is an unoccupied cell that lowers the edge.
export function waterSurface(v:Volume,shapes:Palette,cut:number,x:number,y:number,z:number,lava=false):Surface|undefined{
  const [sx,sy,sz]=v.size;
  const stride=sy*sz;
  if(x<0||x>=sx||y<0||y>cut||y>=sy||z<0||z>=sz)return;
  function height(a:number,b:number){
    if(a<0||a>=sx||b<0||b>=sz)return 0;
    const i=a*stride+y*sz+b;
    const s=liquid(v,shapes,i,lava);
    if(!s)return shapes[v.cells[i]]?.solid?-1:0;
    if(y<cut&&y+1<sy&&liquid(v,shapes,i+sz,lava))return 1;
    return liquidDepth(Number(s.block.states.liquid_depth??0));
  }
  const h=height(x,z);
  if(h<=0)return;
  if(h===1)return [1,1,1,1];
  const w=height(x-1,z),e=height(x+1,z),n=height(x,z-1),s=height(x,z+1);
  function corner(a:number,b:number,dx:number,dz:number){
    if(a===1||b===1)return 1;
    const diagonal=a>0||b>0?height(x+dx,z+dz):-1;
    if(diagonal===1)return 1;
    let sum=0,total=0;
    for(const d of [h,a,b,diagonal]){
      if(d<0)continue;
      const weight=d>=.8?10:1;
      sum+=weight*d;total+=weight;
    }
    return sum/total-.001;
  }
  return [corner(w,s,-1,1),corner(e,s,1,1),corner(e,n,1,-1),corner(w,n,-1,-1)];
}

// Use the two actual mesh triangles, including the shallow edges of a stream.
export function waterHeight([sw,se,ne,nw]:Surface,u:number,v:number){
  return u<v?nw*(1-v)+sw*(v-u)+se*u:nw*(1-u)+se*v+ne*(u-v);
}

export function eyeInWater(v:Volume,shapes:Palette,cut:number,eye:{x:number;y:number;z:number}){
  const x=Math.floor(eye.x),y=Math.floor(eye.y),z=Math.floor(eye.z);
  const h=waterSurface(v,shapes,cut,x,y,z);
  if(!h||eye.y-y>=waterHeight(h,eye.x-x,eye.z-z))return false;
  const spaces=shapeAt(v,shapes,(x*v.size[1]+y)*v.size[2]+z,x,y,z)?.waterSpace;
  if(!spaces)return true;
  const point=[(eye.x-x)*16,(eye.y-y)*16,(eye.z-z)*16];
  return spaces.some(box=>point.every((p,i)=>p>=box.from[i]&&p<box.to[i]));
}

// Only open water is a safe camera destination. Waterlogged walls still
// affect a free camera's medium, but must not attract the jump command.
export function divePoint(v:Volume,shapes:Palette,cut:number){
  const [sx,sy,sz]=v.size;
  if(!shapes.some(s=>s?.water))return;
  let best=Infinity,point;
  const cx=Math.floor(sx/2),cz=Math.floor(sz/2);
  for(let x=0;x<sx;x++)for(let z=0;z<sz;z++){
    const d=(x-cx)**2+(z-cz)**2;
    if(d>=best)continue;
    for(let y=Math.min(cut,sy-1);y>=0;y--){
      const i=(x*sy+y)*sz+z;
      if(!shapes[v.cells[i]]?.water)continue;
      const h=waterSurface(v,shapes,cut,x,y,z)!;
      const surface=waterHeight(h,.5,.5);
      if(surface<.2)continue;
      const down=y>0&&shapes[v.cells[i-sz]]?.water;
      point={x:x+.5,y:y+surface-(down?1:surface*.5),z:z+.5};
      best=d;
      break;
    }
  }
  return point;
}

export function waterFrame(timeMs:number,frames:number,ticks:number){
  return frames>1?Math.floor(timeMs/(50*ticks))%frames:0;
}
