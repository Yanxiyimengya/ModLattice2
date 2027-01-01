<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import IconButton from './IconButton.vue';
import type { PixelModel, Tool } from './model';
import { keys, labels, toolGroups } from './tools';

const props=defineProps<{model:PixelModel}>();
const emit=defineEmits<{choose:[tool:Tool]}>();
const rail=ref<HTMLElement>();
const l=computed(labels),id=useId();
const primary=ref(toolGroups.map(group=>group[0]));
const expanded=ref(-1);
let timer:number|undefined;
function close(){
  clearTimeout(timer);
  expanded.value=-1;
}
watch(()=>props.model.tool,tool=>{
  close();
  const i=toolGroups.findIndex(group=>group.includes(tool));
  primary.value[i]=tool;
},{immediate:true,flush:'sync'});

function open(i:number){
  clearTimeout(timer);
  expanded.value=!props.model.busy&&toolGroups[i].length>1?i:-1;
}
function enter(i:number,event:PointerEvent){
  if(event.pointerType==='touch'||event.buttons)return;
  clearTimeout(timer);
  if(expanded.value===i)return;
  close();
  if(toolGroups[i].length>1)timer=window.setTimeout(()=>open(i),210);
}
function leave(event:PointerEvent){
  if(event.pointerType==='touch')return;
  clearTimeout(timer);
  timer=window.setTimeout(close,100);
}
function select(i:number){
  emit('choose',primary.value[i]);
  open(i);
}
function choose(tool:Tool){
  close();
  emit('choose',tool);
}
function outside(e:Event){
  if(!rail.value?.contains(e.target as Node))close();
}
function key(e:KeyboardEvent){
  const el=rail.value;
  if(!el)return;
  const within=el.contains(e.target as Node);
  if(e.key==='Escape'&&expanded.value>=0){
    const index=expanded.value;
    close();
    if(within)el.querySelectorAll<HTMLElement>('[data-pixel-group]')[index]?.focus();
  }else if(within&&e.key.startsWith('Arrow')){
    const rows=[...el.querySelectorAll<HTMLElement>('.tool-group')];
    const index=rows.findIndex(row=>row.contains(e.target as Node));
    if(index<0)return;
    if(e.key==='ArrowUp'||e.key==='ArrowDown'){
      close();
      rows[(index+rows.length+(e.key==='ArrowUp'?-1:1))%rows.length].querySelector('button')?.focus();
    }else{
      open(index);
      void nextTick(()=>{
        const buttons=[...rows[index].querySelectorAll('button')];
        const current=buttons.indexOf(e.target as HTMLButtonElement);
        buttons[(current+buttons.length+(e.key==='ArrowRight'?1:-1))%buttons.length]?.focus();
      });
    }
  }else{
    if(e.key==='Tab'||!within)close();
    return;
  }
  e.preventDefault();e.stopPropagation();
}
onMounted(()=>{
  window.addEventListener('pointerdown',outside,true);
  window.addEventListener('keydown',key,true);
  window.addEventListener('blur',close);
});
onBeforeUnmount(()=>{
  close();
  window.removeEventListener('pointerdown',outside,true);
  window.removeEventListener('keydown',key,true);
  window.removeEventListener('blur',close);
});
</script>
<template>
  <div ref="rail" class="rail" role="toolbar" aria-orientation="vertical" :aria-label="l.title">
    <div v-for="(group,i) in toolGroups" :key="group[0]" class="tool-group"
      :class="{open:expanded===i,multiple:group.length>1,current:model.tool===primary[i]}"
      @pointerenter="enter(i,$event)" @pointerleave="leave" @contextmenu.prevent="open(i)">
      <IconButton :name="primary[i]" :shortcut="keys[primary[i]]" :data-pixel-tool="primary[i]" :data-pixel-group="group[0]"
        :pressed="model.tool===primary[i]" :aria-expanded="group.length>1?expanded===i:undefined"
        :aria-controls="expanded===i?id:undefined" @click="select(i)"/>
      <div v-if="expanded===i" :id="id" class="variants" role="group" :aria-label="l[primary[i]]" data-pixel-variants>
        <IconButton v-for="tool in group.filter(t=>t!==primary[i])" :key="tool" :name="tool"
          :data-pixel-tool="tool" :shortcut="keys[tool]" @click="choose(tool)"/>
        <IconButton v-if="group[0]==='pencil'" class="perfect" name="perfect" shortcut="P" data-pixel-quick-perfect
          :pressed="model.perfect" @click="model.perfect=!model.perfect;choose(primary[i])"/>
      </div>
    </div>
  </div>
</template>
<style scoped>
.rail,.variants{position:absolute;display:flex;align-items:center;gap:2px;padding:4px;background:var(--l-surface);
  border:1px solid var(--l-line);border-radius:9px;box-shadow:0 2px 8px #0000000d}
.rail{z-index:2;top:10px;left:10px;flex-direction:column;--l-control-h:32px;--icon-size:19px}
.tool-group{position:relative;display:flex}
.tool-group:nth-child(3),.tool-group:nth-child(5){margin-top:5px}
.tool-group.open{z-index:1}
.multiple::after{content:'';position:absolute;bottom:3px;right:3px;width:5px;height:5px;pointer-events:none;
  clip-path:polygon(100% 0,100% 100%,0 100%);background:var(--l-text-2);opacity:.7}
.multiple:is(.current,.open)::after{background:var(--l-accent);opacity:1}
.variants{left:calc(100% + 9px);top:50%;transform:translateY(-50%);width:max-content;box-shadow:0 3px 12px #0002}
.variants::before{content:'';position:absolute;right:100%;inset-block:0;width:11px}
.variants .perfect{margin-left:3px}
@media(prefers-reduced-motion:no-preference){
  .variants{animation:reveal .1s ease-out}
  @keyframes reveal{from{opacity:0;translate:-4px 0}}
}
@container pixel (height<244px){
  .rail{--l-control-h:26px;--icon-size:16px;gap:0;top:5px}
  .tool-group:nth-child(n){margin:0}
}
@container pixel (height<190px){
  .rail{display:grid;grid-template-columns:repeat(2,26px)}
  .tool-group:nth-child(odd) .variants{left:calc(200% + 9px)}
  .tool-group:nth-child(odd) .variants::before{width:37px}
}
@container pixel (width<340px){.rail{left:4px;top:4px}}
</style>
