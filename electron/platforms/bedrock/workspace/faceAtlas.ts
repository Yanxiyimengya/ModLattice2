import {PNG} from 'pngjs';
import type {JsonObject} from '../../../kernel';
import {isObject,checkPng} from '../schema';

// The Java renderer consumes box UVs. Repack the six independent rectangles
// only in the generated Java texture. Source JSON and source pixels are immutable.
export function faceAtlas(model:JsonObject,bytes:Uint8Array,fail:(field:string)=>never,packed?:WeakSet<JsonObject>){
  const list=model['minecraft:geometry'];
  if(!Array.isArray(list)||!isObject(list[0]))return bytes;
  const {bones,description}=list[0];
  if(!Array.isArray(bones)||!isObject(description))return bytes;
  const cubes=bones.flatMap(b=>isObject(b)&&Array.isArray(b.cubes)?b.cubes:[]);
  if(!cubes.some(c=>isObject(c)&&isObject(c.uv)))return bytes;
  if(cubes.length>2048)return fail('cube limit');
  const source=checkPng(bytes,'texture');
  if(description.texture_width!==source.width||description.texture_height!==source.height)return fail('UV dimensions');
  const rects:{x:number;y:number;w:number;h:number;u:number;v:number;du:number;dv:number}[]=[];
  let left=0,top=0,line=0,width=0;
  for(const c of cubes){
    if(!isObject(c)||!isObject(c.uv)||!Array.isArray(c.size)||c.size.length!==3||
        !c.size.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>0&&n<=2048))return fail('per-face UV / size');
    // Only the atlas layout is integral. Keep fractional geometry for the renderer.
    const [w,h,d]=(c.size as number[]).map(Math.ceil);
    packed?.add(c);
    const span=2*(w+d);
    if(left+span>4096){left=0;top+=line;line=0;}
    if(span>4096||top+h+d>4096)return fail('UV atlas size');
    const faces:Record<string,number[]>={
      east:[0,d,d,h],north:[d,d,w,h],west:[d+w,d,d,h],south:[d+w+d,d,w,h],
      up:[d,0,w,d],down:[d+w,0,w,d]
    };
    for(const [name,[x,y,rw,rh]] of Object.entries(faces)){
      const f=c.uv[name];
      if(f===undefined)continue;
      if(!isObject(f)||!Array.isArray(f.uv)||!Array.isArray(f.uv_size)||f.uv.length!==2||f.uv_size.length!==2||
        f.uv_rotation||![...f.uv,...f.uv_size].every(Number.isInteger))return fail('cube.uv.'+name);
      const [u,v]=f.uv as number[],[du,dv]=f.uv_size as number[];
      if(!du||!dv||Math.min(u,u+du,v,v+dv)<0||Math.max(u,u+du)>source.width||Math.max(v,v+dv)>source.height)
        return fail('cube.uv bounds');
      rects.push({x:left+x,y:top+y,w:rw,h:rh,u,v:name==='down'?v+dv:v,du,dv:name==='down'?-dv:dv});
    }
    c.uv=[left,top];
    left+=span;
    line=Math.max(line,h+d);
    width=Math.max(width,left);
  }
  const height=top+line;
  const atlas=new PNG({width,height,fill:true});
  for(const r of rects)for(let y=0;y<r.h;y++)for(let x=0;x<r.w;x++){
    const u=Math.floor(r.u+(x+0.5)*r.du/r.w),v=Math.floor(r.v+(y+0.5)*r.dv/r.h);
    const pixel=(v*source.width+u)*4;
    atlas.data.writeUInt32LE(source.data.readUInt32LE(pixel),((r.y+y)*width+r.x+x)*4);
  }
  description.texture_width=width;
  description.texture_height=height;
  return PNG.sync.write(atlas);
}
