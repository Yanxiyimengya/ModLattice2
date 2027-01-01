import * as T from 'three';
import {structurePosition,type StructureView} from '../../../electron/platforms/bedrock/native/structureView';

// Markers use the same local space, cut height and camera as block picking.
export class SceneMarkers {
  readonly root=new T.Group();
  private actors=new T.InstancedMesh(new T.OctahedronGeometry(.28),
    new T.MeshBasicMaterial({color:0xffb448,depthTest:false,transparent:true}),512);
  private arrows=new T.Mesh(new T.BufferGeometry(),
    new T.MeshBasicMaterial({color:0xffca39,side:T.DoubleSide,depthTest:false,depthWrite:false,transparent:true}));
  private indices:number[]=[];
  constructor(){
    this.actors.frustumCulled=false;
    this.actors.renderOrder=this.arrows.renderOrder=9;
    this.actors.count=0;
    this.root.add(this.actors,this.arrows);
  }
  update(s:StructureView|undefined,cut:number,selected?:number){
    this.root.visible=!!s;
    this.indices=[];
    if(!s)return;
    const points:number[]=[];
    const shaft=(base:T.Vector3,d:T.Vector3)=>{
      const tip=base.clone().addScaledVector(d,.92);
      const side=new T.Vector3(d.z,0,-d.x);
      if(!side.lengthSq())side.x=1;
      side.normalize();
      // Cross two ribbons so the arrow stays visible in plan and side views.
      const neck=tip.clone().addScaledVector(d,-.3);
      for(const axis of [side,new T.Vector3().crossVectors(side,d)]){
        const edge=(p:T.Vector3,n:number)=>p.clone().addScaledVector(axis,n).toArray();
        points.push(...edge(base,-.035),...edge(base,.035),...edge(neck,.035),
          ...edge(neck,.035),...edge(neck,-.035),...edge(base,-.035),
          ...edge(neck,-.16),...edge(neck,.16),...tip.toArray());
      }
    };
    for(const c of s.connectors){
      const [x,y,z]=structurePosition(s.size,c.index);
      const face=Number(s.palette[s.layers![0][c.index]]?.states.facing_direction);
      if(y>cut||!Number.isInteger(face)||face<0||face>5)continue;
      const direction=[[0,-1,0],[0,1,0],[0,0,-1],[0,0,1],[-1,0,0],[1,0,0]][face];
      shaft(new T.Vector3(x+.5,y+1.15,z+.5),new T.Vector3(...direction));
    }
    s.actors?.forEach((actor,i)=>{
      if(!actor.position)return;
      const p=actor.position.map((n,k)=>n-s.origin[k]);
      if(p[1]>=cut+1||!p.every((n,k)=>n>=0&&n<s.size[k]))return;
      const center=new T.Vector3(...p);center.y+=.32;
      this.actors.setMatrixAt(this.indices.length,new T.Matrix4().setPosition(center));
      this.actors.setColorAt(this.indices.length,new T.Color(i===selected?0x58ffeb:0xffb448));
      this.indices.push(i);
      if(actor.rotation){
        const [yaw,pitch]=actor.rotation.map(T.MathUtils.degToRad);
        shaft(center,new T.Vector3(-Math.sin(yaw)*Math.cos(pitch),-Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)));
      }
    });
    this.actors.material.color.setHex(0xffffff);
    this.actors.count=this.indices.length;this.actors.instanceMatrix.needsUpdate=true;
    if(this.actors.instanceColor)this.actors.instanceColor.needsUpdate=true;
    this.actors.boundingSphere=null;
    this.arrows.geometry.dispose();
    this.arrows.geometry=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(points,3));
  }
  pick(ray:T.Raycaster){
    if(!this.root.visible||!this.indices.length)return;
    const slot=ray.intersectObject(this.actors,false)[0]?.instanceId;
    if(slot!==undefined)return this.indices[slot];
  }
  dispose(){
    this.actors.dispose();
    for(const obj of [this.actors,this.arrows]){obj.geometry.dispose();obj.material.dispose();}
  }
}
