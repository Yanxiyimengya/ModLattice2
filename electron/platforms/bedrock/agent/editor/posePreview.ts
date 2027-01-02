import {PNG} from 'pngjs';
import {object,type Dict} from '../../../../agent/node/data';
import {rigShape,bakeRig} from '../../workspace/rig';
import {faceAtlas} from '../../workspace/faceAtlas';
import {checkPng} from '../../schema';
import type {JsonObject} from '../../../../kernel';

// A bounded orthographic view of the common cuboid subset. All frames share
// the same camera and scale so that translations remain visible in a strip.
type Point=[number,number,number];
type Quad={p:Point[];uv:number[]};
const faces=[[7,3,5],[2,6,0],[2,3,6],[4,5,0],[6,7,4],[3,2,1]];
const rad=Math.PI/180;
const vector=(value:unknown,defaults:Point=[0,0,0]):Point=>{
  if(!Array.isArray(value)||value.length!==3||!value.every(Number.isFinite))return defaults;
  return [value[0],value[1],value[2]];
};
const fail=():never=>{throw Error('preview_unsupported');};

function scene(model:JsonObject,pose:Dict,angle:number,tilt:number){
  const {pending}=rigShape(model,fail);
  const transforms=new Map<string,(p:Point)=>Point>();
  const result:Quad[]=[];
  const pitch=tilt*rad,yaw=angle*rad;
  while(pending.size){
    const before=pending.size;
    for(const [name,bone] of pending){
      const parent=transforms.get(String(bone.parent));
      if(bone.parent!==undefined&&!parent)continue;
      const value=pose[name],delta=object(value)?value:{};
      const [px,py,pz]=vector(bone.pivot);
      const offset=vector(delta.position),scale=vector(delta.scale,[1,1,1]);
      const rotation=vector(delta.rotation);
      const [a,b,c]=vector(bone.rotation).map((x,i)=>(x+rotation[i])*rad*(i===0?1:-1));
      const transform=([u,v,w]:Point):Point=>{
        const x=(u-px)*scale[0],y=(v-py)*scale[1],z=(w+pz)*scale[2];
        const y1=y*Math.cos(a)-z*Math.sin(a),z1=y*Math.sin(a)+z*Math.cos(a);
        const x2=x*Math.cos(b)+z1*Math.sin(b),z2=-x*Math.sin(b)+z1*Math.cos(b);
        const point:Point=[x2*Math.cos(c)-y1*Math.sin(c)+px+offset[0],
          x2*Math.sin(c)+y1*Math.cos(c)+py+offset[1],z2-pz-offset[2]];
        return parent?parent(point):point;
      };
      transforms.set(name,transform);
      pending.delete(name);
      for(const cube of (bone.cubes??[]) as JsonObject[]){
        const [x,y,z]=vector(cube.origin),[w,h,d]=vector(cube.size),[u,v]=cube.uv as number[];
        const pad=Number(cube.inflate??bone.inflate??0),mirror=!!(cube.mirror??bone.mirror);
        const corners=Array.from({length:8},(_,i):Point=>{
          const [X,Y,Z]=transform([x+(i&1?w+pad:-pad),y+(i&2?h+pad:-pad),-z-(i&4?-pad:d+pad)]);
          const depth=X*Math.sin(yaw)+Z*Math.cos(yaw);
          return [X*Math.cos(yaw)-Z*Math.sin(yaw),depth*Math.sin(pitch)-Y*Math.cos(pitch),
            depth*Math.cos(pitch)+Y*Math.sin(pitch)];
        });
        const rects=[[d+w,d,d,h],[0,d,d,h],[d,0,w,d],[d+w,d,w,-d],[d,d,w,h],[d*2+w,d,w,h]];
        for(const [i,face] of faces.entries()){
          const [dx,dy,du,dv]=rects[mirror&&i<2?1-i:i];
          result.push({p:face.map(k=>corners[k]),uv:[u+dx+(mirror?du:0),v+dy,mirror?-du:du,dv]});
        }
      }
    }
    if(pending.size===before)fail();
  }
  return result;
}

export function renderPoseStrip(source:JsonObject,texture:Buffer,poses:Dict[],angle=28,tilt=16){
  if(!poses.length||poses.length>4)fail();
  const model=structuredClone(source);
  const atlas=checkPng(faceAtlas(model,texture,fail),'texture');
  const rig=bakeRig(model,undefined,fail);
  const frames=poses.map(pose=>scene(model,pose,angle,tilt));
  const size=poses.length===1?288:192;
  const pixels=new PNG({width:size*frames.length,height:size,fill:true});
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const frame of frames)for(const {p} of frame)for(const [x,y] of p){
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  const extent=Math.max(right-left,bottom-top);
  if(!Number.isFinite(extent)||extent<=0)fail();
  const zoom=size*0.83/extent;
  const z=new Float64Array(pixels.width*size).fill(-Infinity);
  let work=12000000;
  for(const [index,frame] of frames.entries())for(const {p,uv} of frame){
    const [A,B,C]=p;
    const x=(A[0]-(left+right)/2)*zoom+size/2,y=(A[1]-(top+bottom)/2)*zoom+size/2;
    const a=(B[0]-A[0])*zoom,b=(B[1]-A[1])*zoom,c=(C[0]-A[0])*zoom,d=(C[1]-A[1])*zoom;
    const det=a*d-b*c;
    if(det<1e-6)continue;
    const l=Math.max(0,Math.floor(x+Math.min(0,a)+Math.min(0,c)));
    const r=Math.min(size,Math.ceil(x+Math.max(0,a)+Math.max(0,c)));
    const t=Math.max(0,Math.floor(y+Math.min(0,b)+Math.min(0,d)));
    const bottomY=Math.min(size,Math.ceil(y+Math.max(0,b)+Math.max(0,d)));
    if((work-=(r-l)*(bottomY-t))<0)fail();
    const dz1=B[2]-A[2],dz2=C[2]-A[2];
    const nx=(b*dz2-d*dz1)*zoom,ny=(c*dz1-a*dz2)*zoom;
    const light=0.63+0.37*Math.max(0,(-0.32*nx-0.65*ny+0.68*det)/Math.hypot(nx,ny,det));
    for(let j=t;j<bottomY;j++)for(let i=l;i<r;i++){
      const U=((i+0.5-x)*d-(j+0.5-y)*c)/det,V=((j+0.5-y)*a-(i+0.5-x)*b)/det;
      if(U<0||U>=1||V<0||V>=1)continue;
      const depth=A[2]+U*dz1+V*dz2,at=j*pixels.width+index*size+i;
      if(depth<=z[at])continue;
      const tx=Math.floor((uv[0]+uv[2]*U)*atlas.width/Number(rig.width));
      const ty=Math.floor((uv[1]+uv[3]*V)*atlas.height/Number(rig.height));
      if(tx<0||tx>=atlas.width||ty<0||ty>=atlas.height)continue;
      const src=4*(ty*atlas.width+tx);
      if(!atlas.data[src+3])continue;
      z[at]=depth;
      for(let k=0;k<3;k++)pixels.data[4*at+k]=Math.round(atlas.data[src+k]*light);
      pixels.data[4*at+3]=atlas.data[src+3];
    }
  }
  return pixels;
}
