import * as T from 'three';
import {directions,type Axis,type View} from '../previewCamera';
import {CameraMotion,extent,mapDistance,pose,position,type Pose} from './cameraMotion';
import {Navigation} from './navigation';

export type Mode='perspective'|'plan';
export type CameraUpdate=(view:View,speed:number)=>void;
export class CameraRig {
  readonly navigation:Navigation;
  readonly perspective=new T.PerspectiveCamera(48,1,.04,2500);
  private plan=new T.OrthographicCamera(-1,1,1,-1,.04,2500);
  private aligned?:T.OrthographicCamera;
  private motion=new CameraMotion();
  private reduced:MediaQueryList;
  private mapReady=false;
  private threeReady=false;
  mode:Mode='perspective';
  get camera(){return this.motion.current?this.motion.camera:this.target;}
  get moving(){return !!this.motion.current;}
  private get target(){return this.mode==='plan'?this.plan:this.aligned??this.perspective;}
  private get snapshot(){return pose(this.target,this.navigation.radius,this.mode==='plan');}
  constructor(canvas:HTMLCanvasElement,private draw:()=>void,tap?:(e:PointerEvent)=>void,private update?:CameraUpdate,orbitOnLeft=false,
    zoomPoint?:(e:MouseEvent)=>T.Vector3|undefined){
    this.reduced=canvas.ownerDocument.defaultView!.matchMedia('(prefers-reduced-motion: reduce)');
    this.navigation=new Navigation(canvas,()=>this.target,draw,tap,rotate=>this.interrupt(rotate),orbitOnLeft,zoomPoint);
  }
  reset(mode:Mode){
    this.mode=mode;this.motion.end();this.navigation.stop();
    this.mapReady=this.threeReady=false;this.aligned=undefined;
  }
  resize(aspect:number){
    this.perspective.aspect=aspect;this.perspective.updateProjectionMatrix();
    for(const cam of [this.plan,this.aligned])if(cam)extent(cam,cam.top-cam.bottom,aspect);
  }
  focus(center:T.Vector3,scale:number[],drafting:boolean,lift=0){
    this.motion.end();
    const aspect=this.perspective.aspect;
    const width=Math.max(scale[0],scale[2]);
    if(this.mode==='plan'){
      this.plan.up.set(0,0,-1);
      this.plan.position.copy(center).add(new T.Vector3(0,mapDistance,0));
      this.plan.zoom=1;
      extent(this.plan,Math.max(3,Math.max(scale[0]/aspect,scale[2])*1.16),aspect);
      this.mapReady=true;
    }else{
      this.aligned=undefined;
      const dir=(drafting?new T.Vector3(-.58,.52,1):new T.Vector3(.52,.88,1)).normalize();
      let dist=Math.max(3,Math.max(width/aspect,width*.72,scale[1])*(drafting?2.06:1.85));
      // A tall empty template or a wide dock can put the near corners outside
      // the initial view. Fit all eight corners, leaving room above the hotbar.
      if(drafting){
        const right=new T.Vector3().crossVectors(this.perspective.up,dir).normalize();
        const up=new T.Vector3().crossVectors(dir,right);
        const slope=Math.tan(T.MathUtils.degToRad(this.perspective.fov/2));
        for(const x of [0,scale[0]])for(const y of [0,scale[1]])for(const z of [0,scale[2]]){
          const offset=new T.Vector3(x-scale[0]/2,y-scale[1]/2+lift,z-scale[2]/2);
          const h=offset.dot(up);
          dist=Math.max(dist,offset.dot(dir)+Math.max(Math.abs(offset.dot(right))/(aspect*.91),h/.9,-h/.74)/slope);
        }
      }
      this.perspective.position.copy(center).addScaledVector(dir,dist);
      this.threeReady=true;
    }
    this.navigation.frame(center);
  }
  private travel(from:Pose,ms:number){
    const to=this.snapshot;
    this.motion.end();
    if(!this.reduced.matches)this.motion.begin(from,to,ms);
    this.draw();
  }
  switchMode(mode:Mode,frame:()=>void){
    if(this.mode===mode)return;
    const from=this.motion.current??this.snapshot;
    this.navigation.stop();
    this.mode=mode;
    if(mode==='plan'?!this.mapReady:!this.threeReady)frame();
    const remaining=Math.abs(Number(mode==='plan')-from.map);
    this.travel(from,Math.max(240,560*remaining));
  }
  align(axis:Axis){
    if(this.mode==='plan')return;
    const from=this.motion.current??this.snapshot;
    this.navigation.stop();
    const [yaw,pitch]=directions[axis];
    this.aligned=this.plan.clone();
    this.aligned.zoom=1;
    extent(this.aligned,from.span,this.perspective.aspect);
    position(this.aligned,{...from,yaw,pitch,distance:mapDistance});
    this.travel(from,330);
  }
  rotate(dx:number,dy:number){
    if(this.mode==='plan')return;
    this.interrupt(true);
    this.navigation.rotate(dx*.011,dy*.011);
  }
  private interrupt(rotate:boolean){
    this.motion.end();
    if(!rotate||!this.aligned||this.mode==='plan')return;
    const from=this.snapshot;
    this.aligned=undefined;
    const distance=from.span/(2*Math.tan(T.MathUtils.degToRad(this.perspective.fov/2)));
    position(this.perspective,{...from,distance});
    this.navigation.frame(from.center,false);
  }
  step(time:number,dt:number){
    this.navigation.step(dt);
    const p=this.motion.tick(time,this.perspective.aspect)??this.snapshot;
    if(this.moving)this.draw();
    this.update?.({yaw:p.yaw,pitch:p.pitch,ortho:p.ortho,zoom:1,imageZoom:1,blend:p.map},this.navigation.moveSpeed);
    return p;
  }
  dispose(){this.navigation.dispose();this.motion.end();}
}
