<script setup lang="ts">
import { read, text } from '../../../electron/serialization/values';
import {computed,ref,shallowRef,watch,toRefs} from 'vue';
import {LButton,LIcon,LNumber,LSegmentedControl} from 'lattice-ui';
import {documentJson} from '../../../electron/platforms/bedrock/bedrock';
import {diagnostic,display,t} from '../../../electron/i18n';
import {assemble,compose,spreadPoints,type Part,type GenerationKind} from '../../../electron/platforms/bedrock/native/generation';
import {structureIndex} from '../../../electron/platforms/bedrock/native/structureView';
import {WorldSurface,idx} from '../world/model';
import {Viewport} from '../world/viewport';
import {attachWorldArt,worldTiles} from '../world/worldAssets';
import {projectBlocks} from '../world/addonBlocks';
import {labels} from '../world/labels';
import type {NativeEditor} from './editor';
import GenerationNetwork from './GenerationNetwork.vue';
import {entryList} from './presentation';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,l=computed(labels),isSet=e.kind==='structureSet',isPool=e.kind==='templatePool';
const {mode,seed,lockSeed,limit,selected,solo,expanded,region}=toRefs(e.generation!);
const modes=computed(()=>[...(isSet?[{value:'spread',label:l.value.distribution}]:[]),
  {value:'perspective',label:l.value.perspective},{value:'plan',label:l.value.plan},{value:'network',label:l.value.network}]);
const body=computed(()=>e.data?.body);
const placement=computed(()=>body.value?.placement);
const points=computed(()=>spreadPoints(body.value,seed.value));
const point=computed(()=>points.value[region.value??24]);
const parts=shallowRef<Part[]>([]),issues=ref<string[]>([]),error=ref(''),busy=ref(false);
const current=computed(()=>parts.value[selected.value]);
const canvas=ref<HTMLCanvasElement>(),images=ref<string[]>([]);
const model=computed(()=>parts.value.length?compose(parts.value,solo.value?selected.value:-1):undefined);
const depth=computed(()=>e.kind==='jigsaw'?Math.min(20,Math.max(0,Number(body.value?.max_depth)||0)):isPool?3:20);
const map=computed(()=>mode.value==='spread');
const network=computed(()=>mode.value==='network');
const reroll=()=>{if(!lockSeed.value)seed.value=Math.floor(Math.random()*2147483647);};
const index=computed(()=>isPool?e.selection:isSet?point.value?.index:undefined);
const entries=computed(()=>isPool?entryList(e).slice(0,64):[]);
const step=computed(()=>placement.value?.spacing||1);
const separation=computed(()=>placement.value?.separation||0);
const scale=computed(()=>100/step.value);
const short=(name:string)=>name.split(/[:/]/).at(-1);
function enter(i:number){
  region.value=i;e.selection=points.value[i].index;mode.value='perspective';
}
function active(i:number,focus=false){
  selected.value=i;
  if(focus&&model.value&&!solo.value){
    const part=parts.value[i],local=model.value.local;
    stage?.focus([local(part.first),local(part.last)]);
  }
}
function openPort(p:Part,index?:number){
  if(index!==undefined)e.portRequest={path:p.path,index};
  emit('open',p.path);
}
function pick(ev:PointerEvent){
  const hit=stage?.pick(ev,undefined,true),d=model.value;
  if(!hit||!d)return;
  const id=d.owner[idx(d.volume,hit.point)]-1;
  if(id>=0)active(id);
}
watch([body,index,seed,limit,region,()=>e.referencedRevision,()=>e.catalog,map,network],async(_,__,cleanup)=>{
  let stale=false;cleanup(()=>{stale=true;});
  error.value='';issues.value=[];parts.value=[];busy.value=false;
  if(map.value||network.value||!body.value)return;
  busy.value=true;
  try{
    const result=await assemble(e.kind as GenerationKind,body.value,async(kind,id)=>{
      if(stale)throw Error();
      const matches=e.catalog.objects.filter(r=>r.kind===kind&&!r.issue&&(r.id===id||r.nativeIds?.includes(id)));
      if(matches.length!==1)return;
      const path=matches[0].path;
      try{
        const text=await e.readText(path);
        const data=kind==='structure'?JSON.parse(text):documentJson(path,text)?.[kind==='templatePool'?'minecraft:template_pool':'minecraft:jigsaw'];
        if(data)return {path,body:data};
      }catch{return;}
    },isSet?point.value?.seed??seed.value:seed.value,index.value,Math.min(depth.value,limit.value));
    if(!stale){
      if(!result.parts[selected.value]){selected.value=0;solo.value=false;}
      parts.value=result.parts;issues.value=[...result.issues];
    }
  }catch(err){if(!stale)error.value=display(diagnostic(err));}
  finally{if(!stale)busy.value=false;}
},{immediate:true});

// A small top-down footprint for each layer. No extra WebGL contexts.
function thumbnail(part:Part,colors:Record<string,string>){
  const c=document.createElement('canvas'),v=part.scene,[w,h,d]=v.size;
  c.width=w;c.height=d;
  const g=c.getContext('2d')!;
  for(let x=0;x<w;x++)for(let z=0;z<d;z++)for(let y=h-1;y>=0;y--){
    const i=structureIndex(v.size,x,y,z),b=v.palette[v.layers![0][i]];
    if(!b||b.name==='minecraft:air'||b.name==='minecraft:structure_void')continue;
    g.fillStyle=colors[b.name]??'#989898';g.fillRect(x,z,1,1);break;
  }
  return c.toDataURL();
}
let stage:Viewport|undefined;
function highlight(){
  const p=current.value,d=model.value;
  if(!stage||!p||!d)return;
  stage.setEditBounds([d.local(p.first),d.local(p.last)]);
  stage.mark(undefined,p.to&&d.local(p.to),0,false,!solo.value&&p.from?d.local(p.from):undefined);
}
watch([canvas,parts],async([el,list],_,cleanup)=>{
  if(!el||!list.length)return;
  let stale=false,detach:(()=>void)|undefined;
  cleanup(()=>{stale=true;detach?.();stage?.dispose();stage=undefined;});
  try{
    const names=[...new Set(list.flatMap(p=>p.scene.palette.map(b=>b.name)))];
    const tiles=await worldTiles(e.session,projectBlocks(e.catalog),names,n=>window.desktop.previewScene(e.session,{type:'atlas',names:n}));
    if(stale){tiles.texture.dispose();return;}
    images.value=list.map(p=>thumbnail(p,tiles.colors));
    stage=new Viewport(el);
    detach=attachWorldArt(stage,e.session,e.catalog);
    stage.setTiles(tiles,false);
    load();
  }catch(err){if(!stale)error.value=display(diagnostic(err));}
},{flush:'post'});
function load(){
  const d=model.value;
  if(!stage||!d)return;
  stage.load(new WorldSurface(d.volume),d.volume.size[1]-1,true,mode.value==='plan'?'plan':'perspective');
  highlight();
}
watch(mode,m=>{if(!map.value&&!network.value)stage?.setMode(m==='plan'?'plan':'perspective');});
watch([solo,selected],([alone],[prev])=>{if(alone||prev)load();else highlight();});

// Commit a drag as one document edit, even when the cursor crosses many ticks.
const drag=ref<{field:'spacing'|'separation';left:number;unit:number;revision:number;value:number}>();
function start(ev:PointerEvent,field:'spacing'|'separation'){
  if(e.locked||!e.state)return;
  const el=ev.currentTarget as SVGElement,box=el.ownerSVGElement!.getBoundingClientRect();
  el.setPointerCapture(ev.pointerId);
  drag.value={field,left:box.left+box.width*.1,unit:box.width*.6/step.value,revision:e.state.version,value:placement.value[field]};
}
function move(ev:PointerEvent){
  const d=drag.value;if(!d)return;
  const x=Math.round((ev.clientX-d.left)/d.unit);
  d.value=d.field==='spacing'?Math.min(65535,Math.max(separation.value+1,x)):Math.max(0,Math.min(step.value-1,x));
}
function finish(){
  const d=drag.value;drag.value=undefined;
  if(d&&d.value!==placement.value[d.field]&&!e.locked&&e.data?.root&&d.revision===e.state?.version)
    e.edit([e.data.root,'placement',d.field],d.value,d.revision);
}
const gauge=(field:'spacing'|'separation')=>drag.value?.field===field?drag.value.value:placement.value[field];
</script>
<template>
  <section data-generation :data-layers="parts.length">
    <header>
      <LSegmentedControl v-model="mode" :options="modes" :label="l.previewJoin"/>
      <LButton v-if="!map&&!network" icon="layers" icon-only variant="subtle" :title="l.templateInfo" :label="l.templateInfo" :aria-pressed="expanded" @click="expanded=!expanded"/>
      <span class="grow"/>
      <label v-if="!map&&!network&&depth" :title="l.depth">{{ l.depth }}<LNumber data-generation-depth :label="l.depth" :model-value="Math.min(limit,depth)" :min="0" :max="depth" :step="1" :precision="0" @update:model-value="limit=$event"/></label>
      <template v-if="!network">
        <label :title="l.seed">{{ l.seed }}<LNumber data-generation-seed :label="l.seed" v-model="seed" :min="0" :max="2147483647" :step="1" :precision="0" :disabled="lockSeed"/></label>
        <LButton data-generation-lock :icon="lockSeed?'link':'unlink'" icon-only variant="subtle" :aria-pressed="lockSeed" :title="l.lockSeed" :label="l.lockSeed" @click="lockSeed=!lockSeed"/>
        <LButton data-generation-reroll icon="reset" icon-only variant="subtle" :disabled="lockSeed" :title="l.rerollSeed" :label="l.rerollSeed" @click="reroll"/>
      </template>
    </header>
    <GenerationNetwork v-if="network" :editor="e" @open="emit('open',$event)"/>
    <div v-else-if="map&&points.length" class="map">
      <svg data-spread viewBox="0 0 700 700">
        <defs><pattern id="spread-cell" patternUnits="userSpaceOnUse" :width="scale" :height="scale">
          <path v-if="step<=24" :d="'M0 '+scale+'V0H'+scale" stroke="currentColor" opacity=".13" fill="none"/>
        </pattern></defs>
        <g v-for="(p,i) in points" :key="i" :transform="'translate('+((p.cx+3)*100)+','+((p.cz+3)*100)+')'"
          :data-region="i" role="button" tabindex="0" :aria-label="p.id" @click="enter(i)" @keydown.enter="enter(i)">
          <title>{{ p.id }} ({{ p.x }}, {{ p.z }})</title>
          <rect width="100" height="100" fill="url(#spread-cell)" stroke="currentColor" stroke-opacity=".35"/>
          <rect class="reach" :width="100-separation*scale" :height="100-separation*scale" fill="var(--l-accent)" :opacity="i===(region??24) ? .24 : .08"/>
          <circle :cx="(p.x-p.cx*step+.5)*scale" :cy="(p.z-p.cz*step+.5)*scale" r="7" :fill="'hsl('+(159+p.index*89)%360+' 62% 56%)'"/>
        </g>
      </svg>
      <svg class="gauge" viewBox="0 0 400 48" preserveAspectRatio="none" @pointermove="move" @pointerup="finish" @pointercancel="drag=undefined">
        <path d="M40 23H360" stroke="currentColor" opacity=".35"/>
        <g v-for="(field,i) in (['spacing','separation'] as const)" :key="field" :data-spread-handle="field"
          :transform="'translate('+(40+240*gauge(field)/step)+',23)'" @pointerdown="start($event,field)">
          <title>{{ t(i?'native.minimum':'native.spread') }}</title>
          <circle r="7" :fill="i?'var(--l-accent-amber)':'var(--l-accent)'"/>
          <text text-anchor="middle" :y="i?22:-10" fill="currentColor">{{ t(i?'native.minimum':'native.spread') }} {{ gauge(field) }}</text>
        </g>
      </svg>
    </div>
    <div v-else-if="!map&&!network" class="view">
      <canvas v-if="parts.length" data-generation-stage ref="canvas" @click="pick"/>
      <span v-if="!parts.length&&!busy">{{ error||l.emptyPiece }}</span>
      <aside v-if="expanded&&parts.length">
        <div v-for="(p,i) in parts" :key="i" :data-generation-part="i" :class="{selected:selected===i}" :style="{paddingLeft:Math.min(p.depth,5)*10+'px'}">
          <button :title="p.id+' ('+p.first.join(', ')+') '+p.turn*90+'°'" @click="active(i)" @dblclick="active(i,true)">
            <img v-if="images[i]" :src="images[i]" alt=""/><span>{{ e.namesByPath.get(p.path)??short(p.id) }}</span>
          </button>
          <LButton icon="arrowUpRight" icon-only variant="subtle" :label="p.id" :title="p.path" @click="$emit('open',p.path)"/>
        </div>
      </aside>
      <nav v-if="current">
        <LButton v-if="current.parent>=0" data-source-port icon="arrowUpRight" icon-only variant="subtle" :title="l.sourcePort" :label="l.sourcePort"
          @click="openPort(parts[current.parent],current.port)"/>
        <LButton v-if="current.scene.connectors.length" data-target-port icon="sliders" icon-only variant="subtle" :title="l.targetPort" :label="l.targetPort"
          @click="openPort(current,current.incoming??current.scene.connectors[0].index)"/>
        <LButton icon="eye" icon-only variant="subtle" data-isolate :label="l.isolated" :title="l.isolated" :aria-pressed="solo" @click="solo=!solo"/>
        <LButton icon="layers" variant="subtle" :title="l.fit" @click="active(selected,true)">{{ current.first.join(',') }} {{ current.turn*90 }}°</LButton>
        <LButton icon="reset" icon-only variant="subtle" :title="l.resetView" :label="l.resetView" @click="stage?.focus()"/>
      </nav>
    </div>
    <span v-else>{{ t('native.spacing') }}</span>
    <footer>
      <LIcon v-if="!network" name="info" class="sim-icon" :title="l.simulationHint"/>
      <template v-if="isPool&&entries.length>1">
        <button v-for="(o,i) in entries" :key="i" :title="o.label" :aria-pressed="e.selection===i" @click="e.selection=Number(i)">{{ o.caption??short(text(read(o.value,'element','location'))??'∅') }}</button>
      </template>
      <small v-if="issues.length||error" class="warning" :title="error||issues.join('\n')">{{ error||issues[0] }}</small>
    </footer>
  </section>
</template>
<style scoped>
section{display:grid;grid-template-rows:auto minmax(0,1fr) auto;height:100%;min-height:285px;overflow:hidden}
header,footer,nav,label,aside div,aside button{display:flex;align-items:center;gap:5px}
header,footer{padding:5px 9px;flex-wrap:wrap;background:var(--l-surface);border-block-end:1px solid var(--l-line)}
footer{white-space:nowrap;flex-wrap:nowrap;overflow:auto;min-height:25px;color:var(--l-text-2)}
.grow{flex:1}
label{font-size:11px;color:var(--l-text-2)}
label>*{width:100px}
label>[data-generation-seed]{width:146px}
.map,.view{min-height:0;position:relative;display:grid;place-items:center}
.map{grid-template-rows:minmax(0,1fr) 50px}
.map>svg,.view>canvas{display:block;min-height:0;width:100%;height:100%;touch-action:none}
.sim-icon{flex:none}
.gauge{max-width:430px;overflow:visible;font-size:11px}
.gauge g{cursor:ew-resize}
[data-region]{cursor:pointer}
[data-region]:hover .reach,[data-region]:focus .reach{opacity:.45}
aside,nav{position:absolute;border-radius:7px;background:color-mix(in srgb,var(--canvas) 94%,transparent);padding:4px;box-shadow:0 3px 14px #0002;backdrop-filter:blur(12px)}
aside{width:185px;left:10px;top:10px;max-height:55%;max-width:42%;overflow:auto}
nav{bottom:10px;right:10px}
img{height:24px;width:24px;object-fit:contain;image-rendering:pixelated}
aside button:first-child,footer button{min-width:0;flex:1;padding:4px 7px;font:inherit;border:none;background:none;color:inherit;cursor:pointer}
button span,.warning{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
footer button[aria-pressed=true],aside .selected,aside div:hover{background:color-mix(in srgb,var(--l-accent) 20%,transparent);border-radius:5px}
.warning{color:var(--l-accent-amber)}
</style>
