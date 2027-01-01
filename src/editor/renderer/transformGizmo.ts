import {Camera,Group,Object3D,Quaternion,Vector3} from 'three';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';

type Axis='X'|'Y'|'Z';
type Operation='translate'|'rotate'|'scale';
type Surface={
  canvas:HTMLCanvasElement;
  readonly camera:Camera;
  overlay(object:Object3D):()=>void;
  invalidate():void;
};
export type GizmoEdit={
  mode:Operation;
  axis:NonNullable<TransformControls['axis']>;
  position:Vector3;
  quaternion:Quaternion;
  scale:Vector3;
  fine:boolean;
  free:boolean;
  /** Radians from pointer-down, signed along the chosen axis. */
  angle:number;
};
export type GizmoOptions={
  translate?:readonly Axis[];
  rotate?:readonly Axis[];
  rotationSpace?:'local'|'world';
  rotationSize?:number;
  canStart?:()=>boolean;
  start?:()=>boolean;
  preview:(edit:GizmoEdit)=>void;
  finish:(commit:boolean)=>void;
};

// Both Three controls share a world-space proxy. Only the host knows how to
// apply the preview to a document, or which native fields may be written.
export class TransformGizmo {
  private readonly root=new Group();
  private readonly proxy=new Object3D();
  private readonly controls:TransformControls[]=[];
  private readonly input=new AbortController();
  private readonly detach:()=>void;
  private drag?:{id:number;control:TransformControls;position:Vector3;quaternion:Quaternion;angle:number};
  constructor(private view:Surface,private options:GizmoOptions){
    const {canvas}=view;
    this.root.add(this.proxy);
    for(const mode of ['translate','rotate'] as const){
      const axes=options[mode];
      if(!axes?.length)continue;
      // Route input ourselves so a handle and the orbit tool never own the same press.
      const control=new TransformControls(view.camera);
      control.setMode(mode);
      control.setSpace(mode==='translate'?'world':options.rotationSpace??'local');
      control.showX=axes.includes('X');control.showY=axes.includes('Y');control.showZ=axes.includes('Z');
      control.setColors(0xff475c,0x8ddd36,0x318bff,0xffde53);
      control.attach(this.proxy);
      this.root.add(control.getHelper());
      this.controls.push(control);
    }
    this.detach=view.overlay(this.root);
    const parent=canvas.parentElement!,host=canvas.ownerDocument.defaultView!;
    const capture={capture:true,signal:this.input.signal};
    parent.addEventListener('pointerdown',this.down,capture);
    parent.addEventListener('pointermove',this.move,capture);
    parent.addEventListener('pointerup',this.up,capture);
    parent.addEventListener('wheel',e=>{if(this.drag)this.consume(e);},{...capture,passive:false});
    canvas.addEventListener('pointerleave',()=>{if(!this.drag)this.clearHover();},capture);
    for(const name of ['pointercancel','lostpointercapture'] as const)
      canvas.addEventListener(name,e=>{if(this.drag?.id===e.pointerId)this.end(false);},capture);
    host.addEventListener('blur',()=>this.end(false),capture);
    host.addEventListener('keydown',e=>{
      if(this.drag&&e.key==='Escape'){this.consume(e);this.end(false);}
    },capture);
    this.update();
  }
  /** Call on viewport resize or projection change. */
  update(){
    const height=Math.max(260,this.view.canvas.clientHeight);
    for(const c of this.controls){
      c.camera=this.view.camera;
      c.size=(c.mode==='rotate'?this.options.rotationSize??485:760)/height;
    }
  }
  // A modeling tool switches the existing control instead of allocating
  // another set of pickers and materials on every tool change.
  tool(mode:Operation,local:boolean){
    const c=this.controls[0];
    const space=local||mode==='scale'?'local':'world';
    if(c.mode===mode && c.space===space)return;
    this.end(false);
    this.clearHover();
    c.setMode(mode);
    c.setSpace(space);
  }
  get dragging(){return !!this.drag;}
  alignTranslation(point:Vector3) {
    if(this.drag?.control.mode==='translate')this.proxy.position.copy(point);
  }
  setColors(x:string,y:string,z:string,active:string) {
    for(const control of this.controls)control.setColors(x,y,z,active);
  }
  sync(position:Vector3,orientation:Quaternion,visible=true,invalidate=true){
    if(!visible){this.end(false);this.clearHover();}
    this.root.visible=visible;
    if(this.drag)return;
    this.proxy.position.copy(position);
    this.proxy.quaternion.copy(orientation);
    this.proxy.scale.setScalar(1);
    if(invalidate)this.view.invalidate();
  }
  private consume(e:Event){e.stopImmediatePropagation();e.preventDefault();}
  private pointer(e:PointerEvent,button:number){
    const rect=this.view.canvas.getBoundingClientRect();
    // Three's manual handlers accept normalized device coordinates.
    return {x:2*(e.clientX-rect.left)/rect.width-1,y:1-2*(e.clientY-rect.top)/rect.height,button} as PointerEvent;
  }
  private clearHover(){
    for(const c of this.controls)c.axis=null;
    if(this.view.canvas.dataset.gizmo){
      delete this.view.canvas.dataset.gizmo;
      this.view.invalidate();
    }
  }
  private pick(e:PointerEvent){
    if(!this.root.visible||e.target!==this.view.canvas||this.options.canStart?.()===false)return;
    const point=this.pointer(e,0);
    let hit:TransformControls|undefined;
    for(const c of this.controls){
      if(hit)c.axis=null;
      else c.pointerHover(point);
      if(c.axis)hit=c;
    }
    const {dataset}=this.view.canvas;
    if(!hit)this.clearHover();
    else if(dataset.gizmo!==hit.mode+'-'+hit.axis){
      dataset.gizmo=hit.mode+'-'+hit.axis;
      this.view.invalidate();
    }
    return hit;
  }
  private down=(e:PointerEvent)=>{
    if(this.drag){if(e.target===this.view.canvas)this.consume(e);return;}
    if(e.button!==0||!e.isPrimary||e.target!==this.view.canvas||!this.root.visible)return;
    this.root.updateMatrixWorld(true);
    const control=this.pick(e);
    if(!control)return;
    this.consume(e);
    if(this.options.start?.()===false)return;
    const {canvas}=this.view;
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(e.pointerId);
    // A press can arrive before a hover has rendered, especially on touch.
    // Reorient Three's drag plane for the freshly picked axis before sampling it.
    control.getHelper().updateMatrixWorld(true);
    control.pointerDown(this.pointer(e,0));
    this.drag={id:e.pointerId,control,position:this.proxy.position.clone(),quaternion:this.proxy.quaternion.clone(),angle:0};
    this.view.invalidate();
  };
  private move=(e:PointerEvent)=>{
    const drag=this.drag;
    if(!drag){
      if(!e.buttons)this.pick(e);
      else this.clearHover();
      return;
    }
    if(drag.id!==e.pointerId)return;
    this.consume(e);
    const c=drag.control;
    c.pointerMove(this.pointer(e,-1));
    const axis=c.axis!;
    const {position,quaternion}=this.proxy;
    if(c.mode==='rotate'&&(axis==='X'||axis==='Y'||axis==='Z')){
      const inverse=drag.quaternion.clone().invert();
      const delta=c.space==='local'?inverse.multiply(quaternion):quaternion.clone().multiply(inverse);
      const angle=2*Math.atan2(delta[axis==='X'?'x':axis==='Y'?'y':'z'],delta.w);
      drag.angle=angle+Math.round((drag.angle-angle)/(2*Math.PI))*2*Math.PI;
    }
    this.options.preview({mode:c.mode as Operation,axis,position:position.clone(),quaternion:quaternion.clone(),
      angle:drag.angle,scale:this.proxy.scale.clone(),fine:e.shiftKey,free:e.ctrlKey||e.metaKey});
    this.view.invalidate();
  };
  private up=(e:PointerEvent)=>{
    if(this.drag?.id!==e.pointerId)return;
    this.consume(e);
    this.end(true);
  };
  end(commit:boolean){
    const drag=this.drag;
    if(!drag)return;
    this.drag=undefined;
    drag.control.pointerUp(null);
    if(!commit){
      this.proxy.position.copy(drag.position);
      this.proxy.quaternion.copy(drag.quaternion);
    }
    const {canvas}=this.view;
    if(canvas.hasPointerCapture(drag.id))canvas.releasePointerCapture(drag.id);
    this.clearHover();
    this.options.finish(commit);
    this.view.invalidate();
  }
  dispose(){
    this.input.abort();
    this.end(false);
    this.clearHover();
    this.detach();
    // The controls were never connected to a DOM element.
    for(const c of this.controls){c.detach();c.getHelper().dispose();}
  }
}
