import * as T from 'three';
import {smooth} from '../previewCamera';

export type WorldCamera=T.PerspectiveCamera|T.OrthographicCamera;
export const mapDistance=900;
export interface Pose {
  center:T.Vector3;
  distance:number;
  span:number; // vertical world units visible on the pivot plane
  yaw:number;
  pitch:number;
  ortho:number;
  map:number;
}
export function pose(cam:WorldCamera,radius:number,map=false):Pose{
  const flat=cam instanceof T.OrthographicCamera;
  const distance=flat?mapDistance:radius;
  const center=cam.getWorldDirection(new T.Vector3()).multiplyScalar(distance).add(cam.position);
  const span=flat?(cam.top-cam.bottom)/cam.zoom:2*distance*Math.tan(T.MathUtils.degToRad(cam.fov/2));
  return {center,distance,span,yaw:cam.rotation.y,pitch:-cam.rotation.x,ortho:Number(flat),map:Number(map)};
}
export function position(cam:WorldCamera,p:Pose){
  cam.rotation.set(-p.pitch,p.yaw,0,'YXZ');
  cam.position.set(0,0,p.distance).applyQuaternion(cam.quaternion).add(p.center);
}
export function extent(cam:T.OrthographicCamera,span:number,aspect:number){
  cam.left=-(cam.right=aspect*span/2);
  cam.bottom=-(cam.top=span/2);
  cam.updateProjectionMatrix();
}

// The heading takes the short arc. Going to the map, first lift above the
// pivot, then flatten perspective. Travel the same path in reverse on exit.
export function interpolate(from:Pose,to:Pose,t:number):Pose{
  const entering=to.ortho>=from.ortho;
  const angle=entering?smooth(0,.76,t):smooth(.24,1,t);
  const projection=entering?smooth(.55,1,t):smooth(0,.45,t);
  const f=smooth(0,1,t),turn=to.yaw-from.yaw;
  const lerp=T.MathUtils.lerp;
  const span=Math.exp(lerp(Math.log(from.span),Math.log(to.span),f));
  const ortho=lerp(from.ortho,to.ortho,projection);
  const distance=span/lerp(from.span/from.distance,to.span/to.distance,projection);
  return {center:from.center.clone().lerp(to.center,f),distance,span,
    yaw:from.yaw+Math.atan2(Math.sin(turn),Math.cos(turn))*angle,
    pitch:lerp(from.pitch,to.pitch,angle),ortho,map:lerp(from.map,to.map,projection)};
}

// Both frusta have w=1 at the pivot and use the same near/far clip planes.
// Blending them therefore keeps the same scale there, even in a close-up.
// Keep the actual perspective and orthographic cameras untouched during travel.
export function project(cam:T.PerspectiveCamera,p:Pose,aspect:number){
  position(cam,p);
  const {near:n,far:f}=cam;
  const a=(1-p.ortho)/p.distance,b=p.ortho;
  const nearW=a*n+b,farW=a*f+b;
  const z=-(farW+nearW)/(f-n);
  cam.projectionMatrix.set(
    2/(p.span*aspect),0,0,0,
    0,2/p.span,0,0,
    0,0,z,n*z-nearW,
    0,0,-a,b
  );
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
}

export class CameraMotion {
  readonly camera=new T.PerspectiveCamera(48,1,.04,2500);
  private trip?:{from:Pose;to:Pose;duration:number;start?:number};
  current?:Pose;
  begin(from:Pose,to:Pose,duration:number){
    this.current=from;
    this.trip={from,to,duration};
  }
  end(){this.current=undefined;this.trip=undefined;}
  tick(time:number,aspect:number){
    if(!this.trip)return;
    const travel=this.trip;
    travel.start??=time;
    const t=(time-travel.start)/travel.duration;
    if(t>=1){this.end();return;}
    this.current=interpolate(travel.from,travel.to,t);
    project(this.camera,this.current,aspect);
    return this.current;
  }
}
