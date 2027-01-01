import * as T from 'three';

const clamp=T.MathUtils.clamp;
const dragThreshold=3;
const modified=(e:PointerEvent)=>e.shiftKey||e.ctrlKey||e.altKey||e.metaKey;
const sensitivity=T.MathUtils.degToRad(.17);
export const defaultMoveSpeed=10;
const codes=/^(Key[WASDQE]|ShiftLeft|ShiftRight|AltLeft|AltRight)$/;

// Orbit and freelook share one camera. Each gesture holds either the pivot
// or the eye fixed. The other end is derived from the same view direction.
export class Navigation {
  private drag?:{id:number;button:number;x:number;y:number;moved:boolean;canTap:boolean;since:number};
  private keys=new Set<string>();
  private distance=20;
  private speed=defaultMoveSpeed;
  get moveSpeed(){return this.speed;}
  setSpeed(value:number){
    if(Number.isFinite(value))this.speed=clamp(value,.1,250);
    this.render();
  }
  get radius(){return this.distance;}
  private locked=false;
  private input=new AbortController();
  private doc:Document;
  private host:Window;
  get active(){return !!this.drag;}
  get freelook(){return this.drag?.button===2&&this.camera() instanceof T.PerspectiveCamera;}
  constructor(private canvas:HTMLCanvasElement,private camera:()=>T.PerspectiveCamera|T.OrthographicCamera,
    private render:()=>void,private tap?:(event:PointerEvent)=>void,
    private prepare:(rotate:boolean)=>void=()=>{},private orbitOnLeft=false,
    private zoomPoint?:(e:MouseEvent)=>T.Vector3|undefined){
    this.doc=canvas.ownerDocument;
    this.host=this.doc.defaultView!;
    const signal=this.input.signal;
    canvas.addEventListener('pointerdown',this.down,{signal,capture:true});
    canvas.addEventListener('pointermove',this.motion,{signal,capture:true});
    canvas.addEventListener('pointerup',this.up,{signal,capture:true});
    canvas.addEventListener('wheel',this.wheel,{signal,passive:false});
    canvas.addEventListener('contextmenu',e=>e.preventDefault(),{signal});
    canvas.addEventListener('pointercancel',this.stop,{signal});
    this.host.addEventListener('blur',this.stop,{signal});
    this.host.addEventListener('keydown',this.key,{signal,capture:true});
    this.host.addEventListener('keyup',this.key,{signal,capture:true});
    this.doc.addEventListener('pointerlockchange',()=>{
      if(this.doc.pointerLockElement===canvas){
        this.locked=true;
        if(!this.freelook)this.stop();
      }else if(this.locked)this.stop();
    },{signal});
  }
  frame(center:T.Vector3,orient=true){
    if(orient)this.stop();
    const cam=this.camera();
    cam.rotation.order='YXZ';
    if(orient)cam.lookAt(center);
    if(cam instanceof T.PerspectiveCamera)this.distance=cam.position.distanceTo(center);
    this.render();
  }
  private down=(e:PointerEvent)=>{
    const orbit=this.orbitOnLeft&&e.button===0;
    if(this.drag||!orbit&&(!(e.button===2||e.button===1)||e.buttons&1))return;
    e.preventDefault();
    if(e.button===1||orbit)this.prepare(false);
    this.canvas.focus({preventScroll:true});
    this.drag={id:e.pointerId,button:e.button,x:e.clientX,y:e.clientY,moved:false,
      canTap:!modified(e),since:e.timeStamp};
    if(this.canvas.isConnected)this.canvas.setPointerCapture(e.pointerId);
    if(e.button===2){
      if(e.shiftKey&&!this.keys.has('ShiftRight'))this.keys.add('ShiftLeft');
      if(e.altKey&&!this.keys.has('AltRight'))this.keys.add('AltLeft');
      if(this.keys.size)this.drag.canTap=false;
    }
    this.render();
  };
  private up=(e:PointerEvent)=>{
    const drag=this.drag;
    if(!drag||drag.id!==e.pointerId)return;
    this.stop();
    if(drag.button!==e.button||drag.moved||!drag.canTap||modified(e))return;
    if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>=dragThreshold)return;
    // A stationary hold can be a pause during navigation, never an erase.
    if(e.button===1||e.timeStamp-drag.since<=350)this.tap?.(e);
  };
  private motion=(e:PointerEvent)=>{
    const drag=this.drag;
    if(!drag||drag.id!==e.pointerId)return;
    const dx=this.locked?e.movementX:e.clientX-drag.x,dy=this.locked?e.movementY:e.clientY-drag.y;
    // A small pointer jitter during left-orbit placement is still a tap.
    // Chording the primary button during right navigation still cancels erase.
    if(modified(e)||drag.button!==0&&(e.buttons&1))drag.canTap=false;
    if(!drag.moved&&Math.hypot(dx,dy)<dragThreshold)return;
    this.prepare(drag.button===2||(!e.shiftKey&&!e.ctrlKey));
    // Keep the cursor and aligned projection intact until a real drag starts.
    if(!drag.moved&&this.freelook&&e.isTrusted&&this.doc.hasFocus())
      this.canvas.requestPointerLock()?.catch(()=>{});
    drag.moved=true;drag.x=e.clientX;drag.y=e.clientY;
    const cam=this.camera();
    if((cam instanceof T.OrthographicCamera&&!e.ctrlKey)||(!this.freelook&&e.shiftKey)){
      const span=cam instanceof T.OrthographicCamera?(cam.top-cam.bottom)/cam.zoom:
        2*this.distance*Math.tan(T.MathUtils.degToRad(cam.fov/2));
      cam.position.addScaledVector(new T.Vector3(-dx,dy,0).applyQuaternion(cam.quaternion),span/Math.max(1,this.canvas.clientHeight));
    }else if(!this.freelook&&e.ctrlKey){
      this.zoom(Math.exp(-dy*.01),e);
    }else{
      this.rotate(dx*sensitivity,dy*sensitivity,this.freelook);
    }
    this.render();
  };
  rotate(yaw:number,pitch:number,firstPerson=false){
    const cam=this.camera();
    const pivot=firstPerson?undefined:cam.getWorldDirection(new T.Vector3()).multiplyScalar(this.distance).add(cam.position);
    cam.rotation.y-=yaw;
    cam.rotation.x=clamp(cam.rotation.x-pitch,-Math.PI/2,Math.PI/2);
    if(pivot)cam.position.copy(pivot).addScaledVector(cam.getWorldDirection(new T.Vector3()),-this.distance);
    this.render();
  }
  private zoom(factor:number,e:MouseEvent){
    const cam=this.camera();
    if(cam instanceof T.OrthographicCamera){
      const r=this.canvas.getBoundingClientRect(),next=clamp(cam.zoom*factor,.1,256);
      const offset=new T.Vector3(((e.clientX-r.left)/r.width-.5)*(cam.right-cam.left),(.5-(e.clientY-r.top)/r.height)*(cam.top-cam.bottom),0);
      cam.position.addScaledVector(offset.applyQuaternion(cam.quaternion),1/cam.zoom-1/next);
      cam.zoom=next;cam.updateProjectionMatrix();
    }else{
      const target=this.drag?undefined:this.zoomPoint?.(e);
      const ray=target?target.sub(cam.position):cam.getWorldDirection(new T.Vector3()).multiplyScalar(this.distance);
      const depth=ray.dot(cam.getWorldDirection(new T.Vector3()));
      if(depth<=0)return;
      const next=clamp(depth/factor,.14,1200);
      cam.position.addScaledVector(ray,1-next/depth);
      this.distance=next;
    }
  }
  private wheel=(e:WheelEvent)=>{
    e.preventDefault();
    if(this.drag){
      this.drag.canTap=false;
      if(this.drag.button===2)this.prepare(true);
    }
    // Windows may remap a Shift-wheel event to horizontal scrolling.
    const units=e.deltaMode===1?3:e.deltaMode===2?1:100;
    const steps=clamp(-(e.deltaY||e.deltaX)/units,-5,5);
    if(this.freelook||e.shiftKey)
      this.speed=clamp(this.speed*1.08**steps,.1,250);
    else{
      this.prepare(false);
      this.zoom(1.16**steps,e);
    }
    this.render();
  };
  private key=(e:KeyboardEvent)=>{
    if(!this.drag){
      if(e.type==='keyup')this.keys.delete(e.code);
      else if(this.doc.activeElement===this.canvas&&!e.ctrlKey&&!e.metaKey&&codes.test(e.code))this.keys.add(e.code);
      return;
    }
    this.drag.canTap=false;
    if(this.drag.button===2&&codes.test(e.code))this.prepare(true);
    if(!this.freelook)return;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.code==='Escape')this.stop();
    else if(codes.test(e.code)){
      if(e.type==='keydown')this.keys.add(e.code);
      else this.keys.delete(e.code);
      this.render();
    }
  };
  step(dt:number){
    if(!this.freelook||!this.keys.size)return;
    const has=(key:string)=>Number(this.keys.has(key));
    const cam=this.camera();
    const dir=new T.Vector3(has('KeyD')-has('KeyA'),0,has('KeyS')-has('KeyW')).applyQuaternion(cam.quaternion);
    dir.y+=has('KeyE')-has('KeyQ');
    if(dir.lengthSq()<1e-10)return;
    const fast=has('ShiftLeft')||has('ShiftRight'),slow=has('AltLeft')||has('AltRight');
    cam.position.addScaledVector(dir.normalize(),this.speed*dt*3**(fast-slow));
    this.render();
  }
  stop=()=>{
    const id=this.drag?.id;
    this.keys.clear();this.drag=undefined;this.locked=false;
    if(id!==undefined&&this.canvas.hasPointerCapture(id))this.canvas.releasePointerCapture(id);
    if(this.doc.pointerLockElement===this.canvas)this.doc.exitPointerLock();
  };
  dispose(){this.stop();this.input.abort();}
}
