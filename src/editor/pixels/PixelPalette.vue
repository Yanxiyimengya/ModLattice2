<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { LColorPicker } from 'lattice-ui';
import IconButton from './IconButton.vue';
import { byHue, palettes, swatches } from './palette';
import { color, hex } from './raster';
import { labels } from './tools';
import type { PixelModel } from './model';

const props=defineProps<{model:PixelModel}>();
const l=computed(labels);
const prefs=computed(()=>props.model.preferences);
const foreground=computed(()=>hex(color(props.model.foreground)));
const background=computed(()=>hex(color(props.model.background)));
const stored=computed(()=>prefs.value.favorites.includes(foreground.value));
const ramp=computed(()=>prefs.value.ramp(foreground.value,background.value));
const colors=computed(()=>{
  const p=prefs.value;
  const inks=p.source==='swatches'?swatches:p.source==='sampled'?props.model.palette:p[p.source];
  return p.sorted?byHue(inks):inks;
});
const grid=ref<HTMLElement>();
const manual=computed(()=>prefs.value.source==='favorites'&&!prefs.value.sorted);
const dragging=ref(''),over=ref('');
function enterHex(event:Event) {
  const field=event.target as HTMLInputElement;
  const value=field.value.trim();
  if(/^#?([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value))props.model.foreground=hex(color(value));
  field.value=foreground.value;
}
function add(...inks:string[]){
  prefs.value.add(...inks);
  void nextTick(()=>{if(grid.value)grid.value.scrollTop=grid.value.scrollHeight;});
}
function drag(e:DragEvent,ink:string){
  if(!manual.value||!e.dataTransfer)return;
  e.dataTransfer.effectAllowed='move';
  e.dataTransfer.setData('application/x-modlattice-color',ink);
  dragging.value=ink;
}
function finish(){
  dragging.value=over.value='';
}
function reorder(index:number){
  if(dragging.value&&manual.value)prefs.value.move(dragging.value,index);
  finish();
}
function key(e:KeyboardEvent,ink:string,i:number){
  if(!grid.value)return;
  const columns=getComputedStyle(grid.value).gridTemplateColumns.split(' ').length;
  const offset=({ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns} as Record<string,number>)[e.key];
  if(!offset)return;
  e.preventDefault();e.stopPropagation();
  if(e.altKey&&manual.value)prefs.value.move(ink,i+offset);
  else grid.value.querySelectorAll('button')[i+offset]?.focus();
}
</script>

<template>
  <div class="colors">
    <LColorPicker v-model="model.foreground" data-pixel-fg alpha :label="l.foreground"/>
    <IconButton name="swap" shortcut="X" @click="model.swap()"/>
    <LColorPicker v-model="model.background" data-pixel-bg alpha :label="l.background"/>
    <label class="l-control l-field">
      <input type="text" spellcheck="false" data-pixel-hex :aria-label="l.foreground" maxlength="9"
        :value="foreground" @change="enterHex" @keydown.enter="($event.target as HTMLInputElement).blur()"/>
    </label>
  </div>
  <div class="palette-bar">
    <IconButton v-for="source in palettes" :key="source" :name="source" :pressed="prefs.source===source"
      :data-pixel-palette="source" :disabled="source==='recent'&&!prefs.recent.length" @click="prefs.source=source"/>
    <span/>
    <IconButton name="sortHue" data-pixel-sort :pressed="prefs.sorted" @click="prefs.sorted=!prefs.sorted"/>
    <IconButton name="ramp" data-pixel-ramp :disabled="!prefs.canAdd(ramp)||foreground===background" @click="add(...ramp)"/>
    <IconButton :name="stored?'unpin':'pin'" data-pixel-pin :disabled="!stored&&!prefs.canAdd([foreground])"
      @click="stored?prefs.remove(foreground):add(foreground)"/>
  </div>
  <div ref="grid" :key="prefs.source" class="palette" role="group" :aria-label="l[prefs.source]" :data-pixel-swatches="prefs.source">
    <button v-for="(ink,index) in colors" :key="ink" type="button" :style="{'--ink':ink}" :title="ink" :aria-label="ink"
      :aria-pressed="ink===foreground" :data-pixel-color="ink" :class="{back:ink===background,drop:over===ink}"
      :draggable="manual" @dragstart="drag($event,ink)" @dragend="finish" @dragover.prevent="dragging&&(over=ink)"
      @dragleave="over=''" @drop.stop.prevent="reorder(index)" @keydown="key($event,ink,index)"
      @click="$event.shiftKey?model.background=ink:model.foreground=ink" @contextmenu.prevent="model.background=ink"/>
    <button v-if="prefs.source==='favorites'&&!colors.length" class="empty" type="button" :title="l.pin" :aria-label="l.pin" @click="add(foreground)">+</button>
    <button v-if="prefs.source==='sampled'&&!colors.length" class="clear" type="button" title="#00000000" aria-label="#00000000" @click="model.foreground='#00000000'"/>
  </div>
</template>

<style scoped>
.colors,.palette-bar{display:flex;align-items:center;gap:4px;min-width:0}
.colors .l-field{margin-left:4px;flex:1;min-width:72px}
.colors input{min-width:0;width:100%;border:0;outline:none;color:inherit;background:transparent;padding:0 4px;font:12px var(--l-mono);letter-spacing:.04em;text-align:center}
.colors :deep(.l-color-trigger){width:35px}
.palette-bar{gap:2px;--l-control-h:24px;--icon-size:15px}
.palette-bar span{flex:1}
.palette{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:3px;max-height:145px;overflow:hidden auto;
  padding:2px;margin:-2px;scrollbar-width:thin}
.palette button{position:relative;--ink:transparent;
  background:linear-gradient(var(--ink),var(--ink)),repeating-conic-gradient(var(--l-line) 0 25%,var(--l-surface) 0 50%) 0 0/8px 8px;
  border:0;border-radius:3px;box-shadow:inset 0 0 0 1px #0001;height:clamp(16px,6.5cqw,22px);padding:0;cursor:pointer}
.palette button[draggable=true]{cursor:grab}
.palette button:is(:hover,:focus-visible,.drop,[aria-pressed=true]){outline:1.5px solid var(--l-accent);outline-offset:1px;z-index:1}
.palette button[aria-pressed=true]::before,.palette button.back::after{content:'';position:absolute;width:5px;height:5px;
  background:white;box-shadow:0 0 0 1px #17181c;border-radius:50%;left:3px;top:3px}
.palette button.back::after{inset:auto 3px 3px auto;border-radius:1px}
.palette button.empty{background:none;border:1px dashed var(--l-line);color:var(--l-text-2)}
@container l-inspector (width < 245px){.palette{gap:2px;grid-template-columns:repeat(10,minmax(0,1fr))}.palette-bar{--l-control-h:22px;gap:1px}}
@container l-inspector (width < 195px){.palette{grid-template-columns:repeat(8,minmax(0,1fr))}.palette-bar,.colors{flex-wrap:wrap}}
</style>
