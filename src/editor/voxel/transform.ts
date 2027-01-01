import { Euler, Matrix3, Matrix4, Quaternion, Vector3, type Group } from 'three';
import { entityRadians } from '../renderer/bedrockSpace';
import { orientation as nativeRotation } from '../renderer/model';
import type { GizmoEdit } from '../renderer/transformGizmo';
import { angles, bindMatrix, centerOf, xyz, type Batch } from './batch';
import type { Stage } from './editor';
import { bonePath, center, changes, cubeAt, emptyDraft, partPath, round, slot, sum, translateBone, translateCube, zero,
  type Change, type Cube, type Draft, type ModelIndex, type Part, type Point } from './model';

const degrees=Math.PI/180;
const world=new Matrix4();
type Frame={position:Vector3; orientation:Quaternion; parent:Matrix4; unit:number; rotation:Euler};
export function modelFrame(stage:Stage,batch:Batch,p:Part):Frame {
  const m=stage.model!, b=batch.bone(p.bone);
  const parent=batch.mesh.matrixWorld.clone().multiply(batch.matrices[p.cube===undefined?m.parents[p.bone]:p.bone]??world);
  const cube=p.cube===undefined?undefined:batch.cube(p);
  const position=cube ? (stage.tool==='position'||stage.tool==='scale'?centerOf(cube):xyz(cube.pivot??center(cube))) : xyz(b.pivot);
  const rotation=nativeRotation((cube??b).rotation);
  const q=new Quaternion().setFromEuler(rotation);
  const orientation=new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(parent)).multiply(q);
  return {position:position.applyMatrix4(parent),parent,orientation,unit:1,rotation};
}
export function jointFrame(node:Group,player:boolean):Frame {
  node.updateWorldMatrix(true,false);
  return {position:node.getWorldPosition(new Vector3()),orientation:node.getWorldQuaternion(new Quaternion()),
    parent:node.parent!.matrixWorld.clone(),unit:player?1/16:1,
    rotation:node.rotation.order==='ZYX'?node.rotation.clone():node.rotation.clone().reorder('ZYX')};
}
function quantize(v:number,step:number) {
  return round(step?Math.round(v/step)*step:v);
}
function motion(edit:GizmoEdit,frame:Frame,stage:Stage,player=false) {
  const factor=!stage.snap||edit.free?0:edit.fine?.1:1;
  const translation=edit.position.clone().sub(frame.position);
  const q=stage.local?frame.orientation:new Quaternion();
  const step=new Vector3().setFromMatrixScale(frame.parent).x*frame.unit;
  if(factor&&step){
    translation.applyQuaternion(q.clone().invert());
    translation.fromArray(translation.toArray().map(v=>Math.round(v/(step*factor))*step*factor));
    translation.applyQuaternion(q);
  }
  // A displacement is a direction vector. Multiplying by the full inverse
  // including translation would apply the parent's pivot twice.
  const delta=(f:Frame)=>{
    const v=translation.clone().applyMatrix3(new Matrix3().setFromMatrix4(f.parent.clone().invert())).divideScalar(f.unit);
    return [round(v.x),round(player?-v.y:v.y),round(player?v.z:-v.z)] as Point;
  };
  const turn=edit.quaternion.clone().multiply(frame.orientation.clone().invert()).normalize();
  if(factor) {
    const n=new Vector3(turn.x,turn.y,turn.z);
    const a=2*Math.atan2(n.length(),turn.w);
    const step=15*factor*degrees;
    if(n.lengthSq()>1e-15)turn.setFromAxisAngle(n.normalize(),Math.round(a/step)*step);
    else turn.identity();
  }
  function rotation(f:Frame,base:Point,previous:Point=base) {
    const parent=f.orientation.clone().multiply(new Quaternion().setFromEuler(f.rotation).invert());
    const after=new Euler().setFromQuaternion(parent.invert().multiply(turn).multiply(f.orientation),'ZYX');
    const signs=player?[-degrees,degrees,-degrees]:entityRadians;
    const wrap=(v:number)=>v-Math.round(v/(2*Math.PI))*2*Math.PI;
    // ZYX has two equivalent solutions. Choose the representation closest
    // to the previous unwrapped sample. Always evaluate from the starting
    // orientation, so multiple turns stay continuous without adding drift.
    const ref=[f.rotation.x,f.rotation.y,f.rotation.z].map((v,i)=>v+(previous[i]-base[i])*signs[i]);
    const diff=(v:number[])=>v.map((a,i)=>wrap(a-ref[i]));
    const a=diff([after.x,after.y,after.z]),b=diff([after.x+Math.PI,Math.PI-after.y,after.z+Math.PI]);
    const values=Math.hypot(...a)<Math.hypot(...b)?a:b;
    return previous.map((v,i)=>round(v+values[i]/signs[i])) as Point;
  }
  const scale=(v:Point,model:boolean)=>v.map((n,i)=>{
    const k=edit.scale.getComponent(i);
    const value=n+quantize((n||1)*(k-1),factor*(model?1:.1));
    return round(model?Math.max(0,value):value);
  }) as Point;
  return {delta,rotation,scale};
}

const nativePoint=(p:Vector3):Point=>[round(p.x),round(p.y),round(-p.z)];
export function movePivot(m:ModelIndex,p:Part,pivot:Point,draft=emptyDraft()) {
  const c=cubeAt(m,p),b=m.bones[p.bone],joint=c??b;
  const delta=sum(pivot,joint.pivot??(c?center(c):zero),-1);
  const inverse=xyz(delta).applyQuaternion(angles(joint.rotation).invert());
  const correction=sum(delta,nativePoint(inverse),-1);
  if(c)draft.cubes.set(slot(m,p),{...c,pivot,origin:sum(c.origin,correction)});
  else {
    if(correction.some(Boolean))for(const i of m.branch(p.bone))
      draft.bones.set(i,translateBone(m.bones[i],correction));
    draft.bones.set(p.bone,{...draft.bones.get(p.bone)??b,pivot});
  }
  return draft;
}
export function centerPivot(c:Cube){return nativePoint(centerOf(c));}

// Transfer a rigid part between parent spaces without changing its rest pose.
// The new parent supplies a different rest rotation. Only the branch root
// absorbs that rotation, while all bind coordinates receive the pivot delta.
function adoption(m:ModelIndex,from:number,to:number) {
  function chain(i:number){
    const result=new Matrix4();
    for(;i>=0;i=m.parents[i])result.premultiply(bindMatrix(m.bones[i]));
    return result;
  }
  const basis=chain(to).invert().multiply(chain(from));
  const unchanged=basis.elements.every((v,i)=>Math.abs(v-world.elements[i])<1e-12);
  function offset(pivot:Point) {
    return sum(nativePoint(xyz(pivot).applyMatrix4(basis)),pivot,-1);
  }
  function turn(rotation?:Point) {
    const q=new Quaternion().setFromRotationMatrix(basis).multiply(angles(rotation));
    const a=new Euler().setFromQuaternion(q,'ZYX');
    return [a.x,a.y,a.z].map((v,i)=>round(v/entityRadians[i])) as Point;
  }
  function bone(i:number,draft:Draft) {
    const b=m.bones[i],parent=m.bones[to]?.name;
    if(unchanged){draft.bones.set(i,{...b,parent});return;}
    const delta=offset(b.pivot??zero);
    for(const j of m.branch(i))draft.bones.set(j,translateBone(m.bones[j],delta));
    draft.bones.set(i,{...draft.bones.get(i)!,rotation:turn(b.rotation),parent});
  }
  function cube(c:Cube) {
    const next=unchanged?{...c}:{...translateCube(c,offset(c.pivot??center(c))),rotation:turn(c.rotation)};
    const a=m.bones[from],b=m.bones[to];
    if(c.mirror===undefined && !!a.mirror!==!!b.mirror)next.mirror=!!a.mirror;
    if(c.inflate===undefined && (a.inflate??0)!==(b.inflate??0))next.inflate=a.inflate??0;
    return next;
  }
  return {bone,cube};
}
export function reparent(m:ModelIndex,p:Part,target:number):Change[] {
  if (target!==-1 && !m.bones[target]) return [];
  if (p.cube===undefined) {
    const parent=m.parents[p.bone];
    if(parent===target || m.branch(p.bone).includes(target))return [];
    const draft=emptyDraft();
    adoption(m,parent,target).bone(p.bone,draft);
    return changes(m,draft);
  }
  const cube=cubeAt(m,p),owner=m.bones[target];
  if(!cube||!owner||p.bone===target)return [];
  const adopted=adoption(m,p.bone,target).cube(cube);
  return [{keys:partPath(p),value:undefined},
    {keys:[...bonePath(target),'cubes'],value:[...owner.cubes??[],adopted]}];
}
export function ungroup(m:ModelIndex,i:number):Change[] {
  const owner=m.parents[i],bones=m.bones.slice(),b=bones[i];
  if(owner<0&&b.cubes?.length)return [];
  const transfer=adoption(m,i,owner),draft=emptyDraft();
  for(const j of m.children[i])transfer.bone(j,draft);
  for(const [j,child] of draft.bones)bones[j]=child;
  if(b.cubes?.length)bones[owner]={...bones[owner],cubes:[...bones[owner].cubes??[],...b.cubes.map(transfer.cube)]};
  bones.splice(i,1);
  return [{keys:['bones'],value:bones}];
}

export function beginModel(stage:Stage,batch:Batch) {
  const m=stage.model!;
  const frames=stage.selection.map(p=>modelFrame(stage,batch,p));
  const frame=frames.at(-1)!;
  let last:Draft|undefined;
  return {
    preview(edit:GizmoEdit) {
      const change=motion(edit,frame,stage);
      const draft=emptyDraft();
      for(const [index,item] of stage.selection.entries()) {
        const f=frames[index], b=m.bones[item.bone], c=cubeAt(m,item);
        const delta=change.delta(f);
        if(stage.tool==='pivot'){
          movePivot(m,item,sum((c??b).pivot??(c?center(c):zero),delta),draft);
        } else if(c) {
          const i=slot(m,item);
          if(stage.tool==='position')draft.cubes.set(i,translateCube(c,delta));
          if(stage.tool==='rotation')draft.cubes.set(i,{...c,rotation:change.rotation(f,c.rotation??zero,last?.cubes.get(i)?.rotation)});
          if(stage.tool==='scale') {
            const size=change.scale(c.size,true);
            draft.cubes.set(i,{...c,size,origin:sum(c.origin,sum(c.size,size,-1),.5)});
          }
        } else if(stage.tool==='rotation')draft.bones.set(item.bone,{...b,rotation:change.rotation(f,b.rotation??zero,last?.bones.get(item.bone)?.rotation)});
        else if(stage.tool==='position'&&delta.some(Boolean)) {
          for(const j of m.branch(item.bone))draft.bones.set(j,translateBone(m.bones[j],delta));
        }
      }
      last=draft;
      stage.preview(draft);
    },
    finish(commit:boolean) {
      if(commit&&last)stage.commit(m,last);
      else stage.preview();
    },
  };
}
export function beginJoint(stage:Stage,frame:Frame,player:boolean) {
  const ch=stage.tool;
  if(!stage.animation || ch==='pivot'||ch==='select')return;
  const gesture=stage.animation.beginTransform(ch);
  if(!gesture)return;
  const start=gesture.initial;
  let previous=start;
  return {preview(edit:GizmoEdit) {
    const c=motion(edit,frame,stage,player);
    const value=ch==='position'?sum(start,c.delta(frame)):ch==='rotation'?c.rotation(frame,start,previous):c.scale(start,false);
    if(value.every(Number.isFinite)){previous=value;gesture.preview(value);}
  },finish:gesture.finish};
}
