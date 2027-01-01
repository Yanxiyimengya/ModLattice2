<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue';
import {LButton,LSegmentedControl,LTooltip,type SegmentOption} from 'lattice-ui';
import {Quaternion,Vector3,LineSegments,BufferGeometry,LineBasicMaterial} from 'three';
import {t,diagnostic} from '../../../electron/i18n';
import {TransformGizmo,type GizmoEdit} from '../renderer/transformGizmo';
import {useCameraTransform} from './cameraTransform';
import {WorldSurface} from '../world/model';
import {Viewport} from '../world/viewport';
import {cameraSample} from '../world/flatWorld';
import {worldTiles,attachWorldArt} from '../world/worldAssets';
import {projectBlocks} from '../world/addonBlocks';
import type {NativeEditor} from './editor';
const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const canvas=ref<HTMLCanvasElement>(),ready=ref(false);
const {frame,base,commit,preview,finish}=useCameraTransform(e);
type Mode='transform'|'place'|'aim'|'view';
const mode=ref<Mode>('transform');
const tools=computed(()=>{
  const options:SegmentOption<Mode>[]=[
    {value:'transform',icon:'vector2',label:t('cameraTools.move')},
    {value:'place',icon:'vector3',label:t('cameraTools.place'),disabled:e.locked},
    {value:'aim',icon:'arrowUpRight',label:t('cameraTools.aim'),disabled:e.locked},
    {value:'view',icon:'eye',label:t('cameraTools.preview')}
  ];
  return options.map(item=>({...item,attrs:{'data-camera-mode':item.value}}));
});
const recenter=computed(()=>t('cameraTools.recenter'));
const adopt=computed(()=>t('cameraTools.adopt'));
const rad=Math.PI/180;
function direction(yaw:number,pitch:number){
  return new Vector3(-Math.sin(yaw*rad)*Math.cos(pitch*rad),-Math.sin(pitch*rad),Math.cos(yaw*rad)*Math.cos(pitch*rad));
}
function angles(v:Vector3){
  const h=Math.hypot(v.x,v.z);
  return {rot_x:-Math.atan2(v.y,h)/rad,rot_y:h<1e-7?frame.value.rot_y:Math.atan2(-v.x,v.z)/rad};
}
const marker=new LineSegments(new BufferGeometry(),new LineBasicMaterial({color:0xffcc42,depthTest:false,transparent:true}));
marker.renderOrder=80;
const origin=new Vector3();
let view:Viewport|undefined,disposed=false,detach:(()=>void)|undefined,remove:(()=>void)|undefined;
let gizmo:TransformGizmo|undefined;
const vertical=new Vector3(0,1,0);
const eye=()=>new Vector3(frame.value.pos_x,frame.value.pos_y,frame.value.pos_z).sub(origin);
function drag(edit:GizmoEdit){
  if(edit.mode==='translate'){
    const p=edit.position.add(origin);
    preview('gizmo',{
      pos_x:edit.axis.includes('X')?p.x:undefined,
      pos_y:edit.axis.includes('Y')?p.y:undefined,
      pos_z:edit.axis.includes('Z')?p.z:undefined
    });
  }else if(edit.axis==='X')preview('gizmo',{rot_x:base.value.rot_x+edit.angle/rad});
  else if(edit.axis==='Y')preview('gizmo',{rot_y:base.value.rot_y-edit.angle/rad});
}
function saveDrag(){gizmo?.end(true);}
function capture(){
  if(!view)return;
  const cam=view.camera,p=cam.position.clone().add(origin);
  commit({pos_x:p.x,pos_y:p.y,pos_z:p.z,...angles(cam.getWorldDirection(new Vector3()))});
}
function tap(event:PointerEvent){
  if(!view||event.button!==0||mode.value==='view'||mode.value==='transform'||e.locked)return;
  const hit=view.pick(event);
  if(!hit)return;
  const [x,y,z]=hit.point;
  if(mode.value==='place')commit({pos_x:x+.5+origin.x,pos_z:z+.5+origin.z});
  else{
    const v=new Vector3(x+.5,y+1,z+.5).sub(eye());
    if(v.lengthSq()>1e-8)commit(angles(v));
  }
}
function update(){
  if(!view)return;
  const p=eye(),d=direction(frame.value.rot_y,frame.value.rot_x);
  // Pitch turns about the yawed local X axis. Yaw always turns about world Y.
  gizmo?.sync(p,new Quaternion().setFromAxisAngle(vertical,-frame.value.rot_y*rad),mode.value==='transform'&&!e.locked);
  marker.visible=mode.value!=='view';
  if(!marker.visible){
    view.rig.reset('perspective');
    view.rig.perspective.position.copy(p);
    view.navigation.frame(p.addScaledVector(d,6));
    return;
  }
  const line=[p,new Vector3(p.x,4,p.z),p,p.clone().addScaledVector(d,7)];
  const right=direction(frame.value.rot_y+90,0);
  const up=new Vector3().crossVectors(right,d);
  const depth=3.5,h=depth*Math.tan(view.rig.perspective.fov*rad/2);
  const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>p.clone().addScaledVector(d,depth)
    .addScaledVector(right,x*h*view!.rig.perspective.aspect).addScaledVector(up,y*h));
  corners.forEach((q,i)=>line.push(p,q,q,corners[(i+1)%4]));
  marker.geometry.setFromPoints(line);
  marker.geometry.computeBoundingSphere();
  view.invalidate();
}
function overview(){
  if(!view)return;
  view.rig.reset('perspective');
  const target=eye().lerp(new Vector3(32.5,5,32.5),.5);
  view.rig.perspective.position.copy(target).add(new Vector3(10,9,-11));
  view.navigation.frame(target);
}
function center(){
  const {pos_x:x,pos_y:y,pos_z:z,rot_y:yaw}=frame.value;
  const floor=y>0&&y<=10?0:Math.floor(y)-6;
  origin.set(Math.floor(x)-32,floor-4,Math.floor(z)-32).addScaledVector(direction(yaw,0),6).round();
  update();if(mode.value!=='view')overview();
}
watch(frame,update);
watch(()=>e.locked,()=>{if(mode.value!=='view')update();});
watch([()=>e.path,()=>e.state?.version,()=>e.locked],()=>gizmo?.end(false),{flush:'sync'});
watch(mode,(_,last)=>{gizmo?.end(false);if(last==='view')overview();update();});
const resize=new ResizeObserver(()=>{gizmo?.update();if(mode.value!=='view')update();});
onMounted(async()=>{
  try{
    const v=cameraSample();
    const tiles=await worldTiles(e.session,projectBlocks(e.catalog),v.palette.map(b=>b.name),names=>window.desktop.previewScene(e.session,{type:'atlas',names}));
    if(disposed){tiles.texture.dispose();return;}
    view=new Viewport(canvas.value!,tap,undefined,true);
    detach=attachWorldArt(view,e.session,e.catalog);
    view.setGrid(false);view.setTiles(tiles,false);view.load(new WorldSurface(v),8,false);
    gizmo=new TransformGizmo(view,{
      translate:['X','Y','Z'],rotate:['X','Y'],
      canStart:()=>!e.locked&&!view!.navigation.active,
      preview:drag,finish:save=>{finish('gizmo',save);if(!disposed)update();}
    });
    e.commitAction=saveDrag;
    remove=view.overlay(marker);center();resize.observe(canvas.value!);ready.value=true;
  }catch(reason){if(!disposed)e.issue=diagnostic(reason);}
});
onBeforeUnmount(()=>{
  disposed=true;
  if(e.commitAction===saveDrag)e.commitAction=undefined;
  resize.disconnect();gizmo?.dispose();remove?.();detach?.();
  marker.material.dispose();marker.geometry.dispose();view?.dispose();
});
</script>
<template>
  <section class="stage" data-camera-stage :data-ready="ready" :data-mode="mode">
    <header>
      <LSegmentedControl v-model="mode" icon-only :options="tools" :disabled="!ready" :label="t('cameraTools.tools')"/>
      <LTooltip :text="recenter">
        <LButton icon-only variant="subtle" icon="reset" :disabled="!ready" :label="recenter" @click="center"/>
      </LTooltip>
      <LTooltip :text="adopt">
        <LButton icon-only variant="subtle" icon="check" data-capture :disabled="!ready||e.locked" :label="adopt" @click="capture"/>
      </LTooltip>
    </header>
    <canvas ref="canvas" tabindex="0" @contextmenu.prevent/>
  </section>
</template>
<style scoped>
.stage{display:grid;grid-template-rows:auto minmax(0,1fr)}
header{display:flex;align-items:center;gap:6px;padding:4px 8px;flex-wrap:wrap}
canvas{display:block;width:100%;height:100%;min-width:0;min-height:0;touch-action:none}
</style>
