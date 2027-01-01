import * as T from 'three';
import type {EnvironmentFrame} from './environmentFrame';

// One mask texel is a 12 × 4 × 12 cell. Wrapping the neighbour lookup keeps
// the seam of the texture as well as the inside of a bank free of vertical faces.
export type CloudMask={size:number;alpha:Uint8Array};
export function cloudFaces(mask:CloudMask,cx:number,cz:number,radius:number){
  const {size,alpha}=mask;
  const wrap=(v:number)=>(v%size+size)%size;
  const filled=(x:number,z:number)=>alpha[wrap(cx+x)+size*wrap(cz+z)]>=10;
  const faces:number[]=[];
  for(let z=-radius;z<=radius;z++)for(let x=-radius;x<=radius;x++){
    if(x*x+z*z>radius*radius||!filled(x,z))continue;
    faces.push(x,z,2,x,z,3);
    if(!filled(x+1,z))faces.push(x,z,0);
    if(!filled(x-1,z))faces.push(x,z,1);
    if(!filled(x,z+1))faces.push(x,z,4);
    if(!filled(x,z-1))faces.push(x,z,5);
  }
  return new Int16Array(faces);
}
function defaultClouds():CloudMask{
  const size=128,alpha=new Uint8Array(size*size);
  // Stable, tileable groups of cells for installations without local textures.
  const noise=(x:number,y:number)=>{
    const n=Math.sin(x*127.1+y*311.7)*43758.5453;
    return n-Math.floor(n);
  };
  for(let z=0;z<size;z++)for(let x=0;x<size;x++)
    if(noise(x>>2,z>>2)*.49+noise(x>>1,z>>1)*.32+noise(x,z)*.19>.625)alpha[x+z*size]=255;
  return {size,alpha};
}
function geometry(data:Int16Array){
  const g=new T.InstancedBufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0],3));
  g.setAttribute('cell',new T.InstancedBufferAttribute(data,3).setUsage(T.DynamicDrawUsage));
  g.setIndex([0,1,2,0,2,3]);
  g.instanceCount=data.length/3;
  return g;
}

// Keep two draw calls for the entire cloud layer, but submit only bins
// intersecting the camera. Bounds are local to the drifting cloud grid.
function bins(data:Int16Array){
  const groups=new Map<number,number[]>();
  for(let i=0;i<data.length;i+=3){
    const x=data[i]>>4,z=data[i+1]>>4,key=x*256+z;
    let group=groups.get(key);
    if(!group){group=[];groups.set(key,group);}
    group.push(data[i],data[i+1],data[i+2]);
  }
  return Array.from(groups.values(),values=>{
    const x=(values[0]>>4)*192,z=(values[1]>>4)*192;
    const box=new T.Box3(new T.Vector3(x,0,z),new T.Vector3(x+192,4,z+192));
    return {box,faces:new Int16Array(values),visible:false};
  });
}

// One depth pass and one colour pass prevent translucent faces from stacking
// when several banks overlap. Both passes use the same instanced geometry.
export class CloudLayer {
  private mask=defaultClouds();
  private regions:ReturnType<typeof bins>=[];
  private clip=new T.Matrix4();
  private frustum=new T.Frustum();
  private x=NaN;
  private z=NaN;
  private uniforms={tint:{value:new T.Color()},opacity:{value:0}};
  private material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:this.uniforms,
    vertexShader:`
      attribute vec3 cell;
      varying float shade;
      varying float distanceXZ;
      void main(){
        float u=position.x, v=position.y, f=cell.z;
        vec3 p;
        if(f<.5)p=vec3(1.,v,1.-u);
        else if(f<1.5)p=vec3(0.,v,u);
        else if(f<2.5)p=vec3(u,1.,1.-v);
        else if(f<3.5)p=vec3(u,0.,v);
        else if(f<4.5)p=vec3(u,v,1.);
        else p=vec3(1.-u,v,0.);
        p=vec3(cell.x+p.x,p.y,cell.y+p.z)*vec3(12.,4.,12.);
        shade=f<1.5?.9:f<2.5?1.:f<3.5?.7:.8;
        distanceXZ=length((modelMatrix*vec4(p,1.)).xz-cameraPosition.xz);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }
    `,
    fragmentShader:`
      varying float shade,distanceXZ;
      uniform vec3 tint;
      uniform float opacity;
      void main(){
        float alpha=opacity*(1.-smoothstep(620.,936.,distanceXZ));
        if(alpha<=.002) discard;
        gl_FragColor=vec4(tint*pow(shade,2.2),alpha);
        #include <colorspace_fragment>
      }
    `
  });
  private depthMaterial=this.material.clone();
  private depth=new T.Mesh(geometry(new Int16Array()),this.depthMaterial);
  private color=new T.Mesh(this.depth.geometry,this.material);
  readonly group=new T.Group();
  constructor(){
    this.depthMaterial.uniforms=this.uniforms;
    this.depthMaterial.colorWrite=false;
    this.depthMaterial.depthWrite=true;
    this.depth.frustumCulled=this.color.frustumCulled=false;
    this.depth.renderOrder=-90;
    this.color.renderOrder=-89;
    this.group.add(this.depth,this.color);
  }
  texture(mask:CloudMask){
    this.mask=mask;
    this.x=NaN;
  }
  update(p:EnvironmentFrame){
    const u=this.uniforms;
    u.tint.value.set('#25304c').lerp(new T.Color('#ffffff'),p.daylight)
      .lerp(new T.Color('#ee986f'),p.dusk*.48).multiplyScalar(p.exposure);
    u.opacity.value=p.submerged?0:.8;
  }
  move(camera:T.Camera,height:number,ortho:number,now:number){
    const eye=camera.position;
    this.group.visible=ortho<.01&&this.uniforms.opacity.value>0;
    if(!this.group.visible)return;
    const offset=now*.0006;
    const x=Math.round((eye.x+offset)/96)*8,z=Math.round(eye.z/96)*8;
    if(this.x!==x||this.z!==z){
      this.x=x;this.z=z;
      this.depth.geometry.dispose();
      const cells=cloudFaces(this.mask,x,z,86);
      this.regions=bins(cells);
      this.color.geometry=this.depth.geometry=geometry(cells);
      this.depth.geometry.instanceCount=0;
    }
    this.group.position.set(x*12-offset,height,z*12);
    this.group.updateMatrix();
    this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(this.group.matrix);
    this.frustum.setFromProjectionMatrix(this.clip);
    let changed=false;
    for(const region of this.regions){
      const inside=this.frustum.intersectsBox(region.box);
      if(inside!==region.visible){region.visible=inside;changed=true;}
    }
    if(!changed)return;
    const attr=this.depth.geometry.getAttribute('cell') as T.InstancedBufferAttribute;
    let count=0;
    for(const region of this.regions)if(region.visible){
      attr.array.set(region.faces,count);
      count+=region.faces.length;
    }
    this.depth.geometry.instanceCount=count/3;
    if(count){
      attr.clearUpdateRanges();
      attr.addUpdateRange(0,count);
      attr.needsUpdate=true;
    }
  }
  dispose(){
    this.depth.geometry.dispose();this.material.dispose();this.depthMaterial.dispose();
  }
}
