<script setup lang="ts">
import {ref,watchEffect,computed} from 'vue';
import type {Snapshot} from '../../../electron/platforms/bedrock/world/types';
import type {SceneModel} from './model';
import type {Tiles} from './tiles';
import {labels} from './labels';
const props=defineProps<{map:Snapshot;model:SceneModel;tiles?:Tiles;revision:number}>();
const emit=defineEmits<{jump:[x:number,z:number]}>();
const l=computed(labels);
const canvas=ref<HTMLCanvasElement>();
let scale=1,u=0,v=0;
watchEffect(()=>{
  const el=canvas.value;if(!el)return;
  const m=props.map,c=el.getContext('2d')!,w=el.width,h=el.height;
  void props.revision;
  let xmin=Infinity,xmax=-Infinity,zmin=Infinity,zmax=-Infinity;
  for(const [x,z] of m.chunks){
    xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);zmin=Math.min(zmin,z);zmax=Math.max(zmax,z);
  }
  scale=Math.max(.6,Math.min((w-26)/(xmax-xmin+1),(h-26)/(zmax-zmin+1)));
  u=w/2-(scale>.6?(xmin+xmax+1)/2:m.x/16)*scale;
  v=h/2-(scale>.6?(zmin+zmax+1)/2:m.z/16)*scale;
  c.fillStyle='#10171d';c.fillRect(0,0,w,h);
  for(const [x,z,bad] of m.chunks){
    c.fillStyle=bad?'#9e7053':'#41545f';
    c.fillRect(u+x*scale,v+z*scale,Math.max(1,scale-1),Math.max(1,scale-1));
  }
  const model=props.model,{size,origin,palette,cells}=model.v;
  const step=scale/16,ox=u+origin[0]*step,oz=v+origin[2]*step;
  if(props.tiles)for(let x=0;x<size[0];x++)for(let z=0;z<size[2];z++){
    const y=model.surface(x,z);
    if(y<0)continue;
    const b=palette[cells[(x*size[1]+y)*size[2]+z]-1];
    c.fillStyle=props.tiles.colors[b.name]||'#738655';
    c.fillRect(ox+x*step,oz+z*step,step+.3,step+.3);
  }
  c.lineWidth=3;c.strokeStyle='#53fbea';c.strokeRect(ox,oz,step*size[0],step*size[2]);
  c.fillStyle='#d9f3f9';c.font='bold 19px monospace';c.fillText('N ↑',12,26);
});
function click(e:MouseEvent){
  const c=canvas.value!,r=c.getBoundingClientRect();
  const x=Math.floor(((e.clientX-r.left)/r.width*c.width-u)/scale);
  const z=Math.floor(((e.clientY-r.top)/r.height*c.height-v)/scale);
  if(props.map.chunks.some(p=>p[0]===x&&p[1]===z))emit('jump',x*16+8,z*16+8);
}
</script>
<template><canvas ref="canvas" width="480" height="210" data-world-map @click="click" :title="l.map"/></template>
<style scoped>canvas{width:100%;border-radius:5px;cursor:crosshair}</style>
