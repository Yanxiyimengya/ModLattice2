import * as T from 'three';
import type {Vec} from '../../../electron/platforms/bedrock/world/types';
import {bounds,sizeOf,vec,type Box} from './model';

const colors=[0xff685b,0x66e294,0x56afff];
const direction=(axis:number,sign:number)=>new T.Vector3().setComponent(axis,sign);
const white=0xf4fcff;
type Camera=T.PerspectiveCamera|T.OrthographicCamera;
type Drag={axis:number;initial:Box;plane:T.Plane;offset:number};

// Handles are editor overlays. Keep their size in CSS pixels, independently
// of world scale, display DPI, docking or projection.
export class SelectionHandles {
  readonly root=new T.Group();
  private geometry=new T.BoxGeometry();
  private materials=[white,0x3ee6d1].map(color=>new T.MeshBasicMaterial({color,depthTest:false,depthWrite:false,transparent:true}));
  private points=Array.from({length:9},(_,i)=>{
    const point=new T.Mesh(this.geometry,this.materials[Number(i===8)]);
    point.renderOrder=12;
    return point;
  });
  private arrows=colors.map((color,i)=>{
    const arrow=new T.ArrowHelper(direction(i,1),new T.Vector3(),1,color);
    for(const obj of [arrow.line,arrow.cone]){
      Object.assign(obj.material,{depthTest:false,depthWrite:false,transparent:true});
      obj.renderOrder=13;
    }
    return arrow;
  });
  private box?:Box;
  private active=-1;
  private drag?:Drag;
  get adjusting(){return !!this.drag;}
  constructor(private canvas:HTMLCanvasElement,private camera:()=>Camera,private redraw:()=>void){
    this.root.add(...this.points,...this.arrows);
    this.root.visible=false;
  }
  set(box?:Box){
    this.box=box;
    this.root.visible=!!box;
    if(!box){this.release();this.active=-1;}
  }
  private screen(p:T.Vector3){
    const q=p.clone().project(this.camera());
    return new T.Vector2((q.x+1)*this.canvas.clientWidth/2,(1-q.y)*this.canvas.clientHeight/2);
  }
  private sign(axis:number){return this.active===8||this.active&(1<<axis)?1:-1;}
  update(){
    if(!this.box)return;
    const [a,b]=bounds(this.box),cam=this.camera(),h=Math.max(1,this.canvas.clientHeight);
    cam.updateMatrixWorld();
    for(const [i,point] of this.points.entries()){
      const p=vec(k=>i===8?(a[k]+b[k]+1)/2:i&(1<<k)?b[k]+1:a[k]);
      point.position.set(...p);
      const depth=-point.position.clone().applyMatrix4(cam.matrixWorldInverse).z;
      const unit=(cam instanceof T.PerspectiveCamera?2*depth*Math.tan(T.MathUtils.degToRad(cam.fov/2)):(cam.top-cam.bottom)/cam.zoom)/h;
      const size=sizeOf(this.box);
      const visible=cam instanceof T.OrthographicCamera?Math.max(size[0],size[2]):Math.max(...size);
      point.visible=depth>cam.near&&visible>unit*22&&(cam instanceof T.PerspectiveCamera||i===8||!!(i&2));
      point.scale.setScalar(unit*(i===8?9:6));
    }
    for(const [axis,arrow] of this.arrows.entries()){
      const point=this.points[this.active];
      arrow.visible=!!point?.visible&&!(axis===1&&cam instanceof T.OrthographicCamera);
      if(!arrow.visible)continue;
      const unit=point.scale.x/(this.active===8?9:6);
      arrow.position.copy(point.position);
      arrow.setDirection(direction(axis,this.sign(axis)));
      arrow.setLength(unit*68,unit*14,unit*8);
    }
  }
  private pointer(e:PointerEvent){
    const r=this.canvas.getBoundingClientRect();
    return new T.Vector2(e.clientX-r.left,e.clientY-r.top);
  }
  private planePoint(e:PointerEvent,plane:T.Plane){
    const p=this.pointer(e),ray=new T.Raycaster();
    ray.setFromCamera(new T.Vector2(p.x*2/this.canvas.clientWidth-1,1-p.y*2/this.canvas.clientHeight),this.camera());
    return ray.ray.intersectPlane(plane,new T.Vector3());
  }
  down(e:PointerEvent){
    if(!this.box||e.shiftKey||e.altKey)return false;
    this.update();
    const p=this.pointer(e);
    for(const [axis,arrow] of this.arrows.entries()){
      if(!arrow.visible)continue;
      const start=this.screen(arrow.position);
      const line=this.screen(arrow.position.clone().addScaledVector(direction(axis,this.sign(axis)),arrow.cone.position.y)).sub(start);
      const t=p.clone().sub(start).dot(line)/line.lengthSq();
      if(!Number.isFinite(t)||t<.1||t>1.12||start.addScaledVector(line,t).distanceTo(p)>9)continue;
      // Intersect a plane through the handle, parallel to the chosen axis.
      const origin=arrow.position.clone();
      const normal=this.camera().getWorldDirection(new T.Vector3()).setComponent(axis,0).normalize();
      const plane=new T.Plane().setFromNormalAndCoplanarPoint(normal,origin);
      const hit=this.planePoint(e,plane);
      if(!hit)continue;
      this.drag={axis,initial:bounds(this.box),plane,offset:hit.getComponent(axis)};
      return true;
    }
    let nearest=10;
    this.active=-1;
    for(const [i,point] of this.points.entries()){
      if(!point.visible)continue;
      const distance=this.screen(point.position).distanceTo(p);
      if(distance<nearest){this.active=i;nearest=distance;}
    }
    this.redraw();
    return this.active!==-1;
  }
  move(e:PointerEvent,max:Vec):Box|undefined{
    if(!this.drag)return;
    const {axis:k,initial,plane,offset}=this.drag;
    const hit=this.planePoint(e,plane);
    if(!hit)return;
    const [a,b]=bounds(initial);
    const delta=Math.round(hit.getComponent(k)-offset);
    if(this.active===8){
      const shift=T.MathUtils.clamp(delta,-a[k],max[k]-b[k]);
      a[k]+=shift;b[k]+=shift;
    }else if(this.sign(k)>0)b[k]=T.MathUtils.clamp(b[k]+delta,a[k],max[k]);
    else a[k]=T.MathUtils.clamp(a[k]+delta,0,b[k]);
    return [a,b];
  }
  release(){this.drag=undefined;}
  dispose(){
    this.geometry.dispose();
    this.materials.forEach(m=>m.dispose());
    this.arrows.forEach(a=>a.dispose());
  }
}
