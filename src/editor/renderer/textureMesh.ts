import {BufferAttribute,BufferGeometry,Euler,Matrix4,Vector3} from 'three';
import {failure} from '../../../electron/i18n';
import {extrude} from './extrude';
import {readPacket,type Point} from './packet';

export interface TextureMesh {
  texture:string;
  local_pivot?:Point;
  position?:Point;
  rotation?:Point;
  scale?:Point;
  use_pixel_depth?:boolean;
}
export interface MeshPixels { data:Uint8ClampedArray;width:number;height:number }

// Reuse sprite contour tracing and UVs. Position is an entity-space pivot,
// local_pivot is a texel offset. Only the preview uses the centered XZ plane.
export function makeTexturePart(pixels:MeshPixels) {
  const {width:w,height:h}=pixels;
  const bytes=extrude(pixels.data,w,h);
  const {layout,start}=readPacket(bytes);
  const {vertices:n,slots}=layout.nodes[0];
  const count=slots[0][1];
  if (layout.sprite?.flat) throw failure('preview.oversize');
  const texel=16/Math.max(w,h);
  let faces=0;
  return (mesh:TextureMesh,pivot:Vector3,angles:Euler,position:Vector3)=>{
    if ((faces+=count/6)>180000) throw failure('preview.oversize');
    const vector=(v:Point)=>{
      if (!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite)) throw failure('preview.coords');
      return new Vector3(...v);
    };
    const scale=vector(mesh.scale??[1,1,1]),local=vector(mesh.local_pivot??[0,0,0]);
    const depth=mesh.use_pixel_depth===false?texel:1;
    const shape=new BufferGeometry();
    const floats=new Float32Array(bytes.buffer,bytes.byteOffset+start,n*8).slice();
    shape.setAttribute('position',new BufferAttribute(floats.subarray(0,n*3),3));
    shape.setAttribute('normal',new BufferAttribute(floats.subarray(n*3,n*6),3));
    shape.setAttribute('uv',new BufferAttribute(floats.subarray(n*6),2));
    const indices=new Uint32Array(bytes.buffer,bytes.byteOffset+start+32*n,count).slice();
    if (scale.x*scale.y*scale.z<0) for(let i=0;i<count;i+=3) [indices[i],indices[i+1]]=[indices[i+1],indices[i]];
    shape.setIndex(new BufferAttribute(indices,1));
    const transform=new Matrix4().makeRotationFromEuler(angles).setPosition(position.clone().sub(pivot))
      .multiply(new Matrix4().makeScale(scale.x,scale.y,scale.z))
      .multiply(new Matrix4().makeTranslation(-local.x*texel,-local.y*depth,local.z*texel))
      .multiply(new Matrix4().makeRotationX(-Math.PI/2))
      .multiply(new Matrix4().makeScale(texel,texel,texel*depth))
      .multiply(new Matrix4().makeTranslation(-w/2,-h/2,0));
    shape.applyMatrix4(transform);
    return {geo:shape,slots:Array<string>(count/6).fill('*')};
  };
}
