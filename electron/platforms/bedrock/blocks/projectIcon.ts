import { PNG } from 'pngjs';

export const blockIconSize = 128;
type Point = [number, number, number];
type Rect = [number, number, number, number];
export type Side = 'up' | 'down' | 'north' | 'south' | 'east' | 'west';
export interface Face { texture: string; uv?: Rect; rotation?: number; tintindex?: number }
export interface Element {
  from: Point;
  to: Point;
  faces: Partial<Record<Side, Face>>;
  rotation?: { axis: 'x'|'y'|'z'; angle: number; origin: Point; rescale?: boolean };
}
export type Pixels = Pick<PNG, 'data'|'width'|'height'>;

// Local models can refer to faces independently, including sub-rectangles,
// mirrored UVs, a zero-thickness saw blade and a tinted overlay on the same plane.
function corners({from:[x,y,z],to:[X,Y,Z]}:Element, side:Side): [Point,Point,Point,Rect] {
  switch (side) {
    case 'up': return [[x,Y,z],[X,Y,z],[x,Y,Z],[x,z,X,Z]];
    case 'down': return [[x,y,Z],[X,y,Z],[x,y,z],[x,16-Z,X,16-z]];
    case 'north': return [[X,Y,z],[x,Y,z],[X,y,z],[16-X,16-Y,16-x,16-y]];
    case 'south': return [[x,Y,Z],[X,Y,Z],[x,y,Z],[x,16-Y,X,16-y]];
    case 'east': return [[X,Y,Z],[X,Y,z],[X,y,Z],[16-Z,16-Y,16-z,16-y]];
    case 'west': return [[x,Y,z],[x,Y,Z],[x,y,z],[z,16-Y,Z,16-y]];
  }
}

function project(p:Point, rot?:Element['rotation']):Point {
  if (rot) {
    const i = ('xyz'.indexOf(rot.axis)+1)%3, j = (i+1)%3;
    const a = rot.angle * Math.PI/180, c = Math.cos(a), s = Math.sin(a);
    const u = p[i]-rot.origin[i], v = p[j]-rot.origin[j], scale = rot.rescale ? 1/c : 1;
    p[i] = rot.origin[i]+(u*c-v*s)*scale;
    p[j] = rot.origin[j]+(u*s+v*c)*scale;
  }
  const [x,y,z] = p, near = (x-z)*Math.SQRT1_2;
  return [-(x+z)*Math.SQRT1_2, near*.5-y*Math.sqrt(.75), near*Math.sqrt(.75)+y*.5];
}

type Surface = { a:Point; b:Point; c:Point; uv:Rect; rotation:number; light:number; color:number; image:Pixels };

// Inverse affine texture mapping with a depth buffer. Render at double the
// target size, then average premultiplied samples for transparent silhouettes.
export function projectIcon(elements:Element[], texture:(id:string)=>Pixels|undefined, tint=0xffffff) {
  if (!elements.length || elements.length>128) return;
  const faces:Surface[] = [];
  let left=Infinity, top=Infinity, right=-Infinity, bottom=-Infinity;
  for (const box of elements) {
    for (const side of Object.keys(box.faces) as Side[]) {
      const face=box.faces[side]!;
      const [p,q,r,uv]=corners(box,side);
      const a=project(p,box.rotation), b=project(q,box.rotation), c=project(r,box.rotation);
      if ((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])<1e-6) continue;
      const image=texture(face.texture);
      if (!image) return;
      for (const [x,y] of [a,b,c,[b[0]+c[0]-a[0],b[1]+c[1]-a[1]]]) {
        left=Math.min(left,x); right=Math.max(right,x);
        top=Math.min(top,y); bottom=Math.max(bottom,y);
      }
      const light=side==='up' ? 1 : side==='east'||side==='west' ? .72 : .87;
      faces.push({a,b,c,image,uv:face.uv??uv,rotation:face.rotation??0,light,color:face.tintindex===undefined?0xffffff:tint});
    }
  }
  const size=blockIconSize*2, span=Math.max(right-left,bottom-top);
  if (!Number.isFinite(span) || span<=0) return;
  const scale=size*.94/span, cx=(left+right)/2, cy=(top+bottom)/2;
  const depth=new Float32Array(size*size).fill(-Infinity);
  const pixels=new Uint8ClampedArray(size*size*4);
  for (const {a,b,c,uv,rotation,light,color,image} of faces) {
    const x=(a[0]-cx)*scale+size/2, y=(a[1]-cy)*scale+size/2;
    const ux=(b[0]-a[0])*scale, uy=(b[1]-a[1])*scale, vx=(c[0]-a[0])*scale, vy=(c[1]-a[1])*scale;
    const inv=1/(ux*vy-uy*vx);
    const minX=Math.floor(x+Math.min(0,ux)+Math.min(0,vx)), maxX=x+Math.max(0,ux)+Math.max(0,vx);
    const minY=Math.floor(y+Math.min(0,uy)+Math.min(0,vy)), maxY=y+Math.max(0,uy)+Math.max(0,vy);
    const w=image.width, h=Math.min(image.height,w); // first frame of animated strips
    const red=light*(color>>16&255)/255, green=light*(color>>8&255)/255, blue=light*(color&255)/255;
    for (let j=minY;j<maxY;j++) for (let i=minX;i<maxX;i++) {
      const dx=i+.5-x, dy=j+.5-y, pos=j*size+i;
      let u=(dx*vy-dy*vx)*inv, v=(ux*dy-uy*dx)*inv;
      if (u<0||u>1||v<0||v>1) continue;
      const z=a[2]+(b[2]-a[2])*u+(c[2]-a[2])*v;
      if (depth[pos]>z+.0001) continue;
      if (rotation===90) [u,v]=[1-v,u];
      if (rotation===180) [u,v]=[1-u,1-v];
      if (rotation===270) [u,v]=[v,1-u];
      const tx=Math.min(w-1,Math.max(0,Math.floor((uv[0]+(uv[2]-uv[0])*u)*w/16)));
      const ty=Math.min(h-1,Math.max(0,Math.floor((uv[1]+(uv[3]-uv[1])*v)*h/16)));
      const src=(ty*w+tx)*4, alpha=image.data[src+3];
      if (!alpha) continue;
      depth[pos]=z;
      const at=pos*4;
      pixels[at]=image.data[src]*red;
      pixels[at+1]=image.data[src+1]*green;
      pixels[at+2]=image.data[src+2]*blue;
      pixels[at+3]=alpha;
    }
  }
  const png=new PNG({width:blockIconSize,height:blockIconSize});
  let visible=false;
  for (let j=0;j<size;j+=2) for (let i=0;i<size;i+=2) {
    const p=(j*size+i)*4, q=p+4, r=p+4*size, s=r+4, at=j*size+2*i;
    const alpha=pixels[p+3]+pixels[q+3]+pixels[r+3]+pixels[s+3];
    if (!alpha) continue;
    visible=true;
    for (let k=0;k<3;k++) png.data[at+k]=Math.round((pixels[p+k]*pixels[p+3]+pixels[q+k]*pixels[q+3]+pixels[r+k]*pixels[r+3]+pixels[s+k]*pixels[s+3])/alpha);
    png.data[at+3]=Math.round(alpha/4);
  }
  if (visible) return PNG.sync.write(png,{filterType:0,deflateLevel:5,deflateStrategy:0});
}
