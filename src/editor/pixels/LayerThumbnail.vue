<script setup lang="ts">
import { ref, watchPostEffect } from 'vue';
import type { Layer } from './model';
const props=defineProps<{layer:Layer;width:number;height:number}>();
const canvas=ref<HTMLCanvasElement>();
watchPostEffect(()=>{
  const {width,height,layer:{data}}=props;
  if(!canvas.value)return;
  const g=canvas.value.getContext('2d')!,image=g.createImageData(32,32);
  const out=new Uint32Array(image.data.buffer);
  const scale=32/Math.max(width,height),dx=(32-width*scale)/2,dy=(32-height*scale)/2;
  for(let y=0;y<32;y++)for(let x=0;x<32;x++){
    const i=Math.floor((x+.5-dx)/scale),j=Math.floor((y+.5-dy)/scale);
    if(i>=0&&i<width&&j>=0&&j<height)out[y*32+x]=data[j*width+i];
  }
  g.putImageData(image,0,0);
});
</script>
<template><canvas ref="canvas" width="32" height="32" aria-hidden="true"/></template>
<style scoped>
canvas{width:26px;height:26px;border-radius:3px;image-rendering:pixelated;background:repeating-conic-gradient(var(--l-line) 0 25%,var(--l-surface) 0 50%) 0 0 / 8px 8px}
</style>
