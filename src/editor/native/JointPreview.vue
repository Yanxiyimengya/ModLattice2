<script setup lang="ts">
import {computed,ref,shallowRef,watch} from 'vue';
import {LButton,LDialog,LSelect} from 'lattice-ui';
import {documentJson} from '../../../electron/platforms/bedrock/bedrock';
import {diagnostic,display,t} from '../../../electron/i18n';
import {assemblyNode} from '../../../electron/platforms/bedrock/native/assembly';
import type {Direction} from '../../../electron/platforms/bedrock/native/structureLayout';
import {horizontalFace,jointPreview} from '../../../electron/platforms/bedrock/native/jointPreview';
import {structurePosition,structureBlock,type StructureView} from '../../../electron/platforms/bedrock/native/structureView';
import {WorldSurface} from '../world/model';
import {attachWorldArt} from '../world/worldAssets';
import {Viewport} from '../world/viewport';
import type {Tiles} from '../world/tiles';
import {labels} from '../world/labels';
import ResourceField from '../resources/ResourceField.vue';
import {nativePicker} from './resources';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;view:StructureView;link:StructureView['connectors'][number];tiles?:Tiles}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,l=computed(labels);
type Choice={path:string;id:string;source:StructureView;index:number;name:string;weight:number};
const pools=computed(()=>nativePicker(e.catalog,'templatePool'));
const pool=ref<string>(''),selected=ref(''),error=ref(''),visible=ref(false),pending=ref(false),limited=ref(false);
const choices=shallowRef<Choice[]>([]),canvas=ref<HTMLCanvasElement>(),plan=ref(false);
const unique=(kind:'structure'|'templatePool',id:string)=>{
  const rows=e.catalog.objects.filter(r=>r.kind===kind&&!r.issue&&(r.id===id||r.nativeIds?.includes(id)));
  return rows.length===1?rows[0].path:undefined;
};
const poolPath=computed(()=>unique('templatePool',pool.value));
const headings:Direction[]=['north','east','south','west'];
const initial=computed(()=>headings[horizontalFace(props.view,props.link.index)]);
const facing=ref<Direction>('north');
const orientations=computed(()=>headings.map(value=>({value,label:t(('native.'+value) as 'native.north')})));
const matches=(r:Choice)=>r.name===props.link.target;
const options=computed(()=>choices.value.map((r,i)=>({value:String(i),label:(matches(r)?'✓ ':'')+r.name+' / '+r.id+'  ['+
  structurePosition(r.source.size,r.index).join(', ')+']  ×'+r.weight})));
const choice=computed(()=>selected.value===''?undefined:choices.value[Number(selected.value)]);
const data=computed(()=>{
  const r=choice.value;
  return r&&jointPreview(props.view,props.link.index,r.source,r.index,headings.indexOf(facing.value));
});
let revision:number|undefined;
function show(){
  revision=e.state?.version;facing.value=initial.value;pool.value=props.link.target_pool??'';plan.value=false;visible.value=true;
}
watch([visible,poolPath,()=>e.referencedRevision],async([open,file],_,cleanup)=>{
  let stale=false;cleanup(()=>{stale=true;});
  choices.value=[];selected.value=error.value='';limited.value=false;pending.value=false;
  if(!open||!file)return;
  pending.value=true;
  try{
    const doc=documentJson(file,await e.readText(file));
    const node=assemblyNode('templatePool',doc?.['minecraft:template_pool']);
    if(node?.kind!=='templatePool'||stale)return;
    const rows:Choice[]=[],seen=new Set<string>();
    let cells=0;
    for(const part of node.pieces){
      if(!part.id||part.weight<=0)continue;
      const path=unique('structure',part.id);
      if(!path){limited.value=true;continue;}
      if(seen.has(path))continue;
      if(seen.size>=32||cells>=262144||rows.length>=512){limited.value=true;break;}
      seen.add(path);
      let source:StructureView;
      try{source=JSON.parse(await e.readText(path));}catch{limited.value=true;continue;}
      if(stale)return;
      if(!source?.layers||!Array.isArray(source.connectors)){limited.value=true;continue;}
      cells+=source.layers[0].length;
      for(const c of source.connectors){
        if(!structureBlock(c.name)||horizontalFace(source,c.index)<0)continue;
        rows.push({id:part.id,path,source,index:c.index,name:c.name,weight:part.weight});
      }
    }
    choices.value=rows.sort((a,b)=>Number(matches(b))-Number(matches(a)));
    // This selects a preview only. Binding always requires an explicit action.
    if(rows.length)selected.value='0';
  }catch(err){if(!stale)error.value=display(diagnostic(err));}
  finally{if(!stale)pending.value=false;}
});
watch([canvas,data,()=>props.tiles],([el,d,tiles],_,cleanup)=>{
  if(!el||!d||!tiles)return;
  try{
    const stage=new Viewport(el);
    const detach=attachWorldArt(stage,e.session,e.catalog);
    cleanup(()=>{detach();stage.dispose();});
    stage.setTiles({...tiles,texture:tiles.texture.clone()},false);
    stage.load(new WorldSurface(d.volume),d.volume.size[1]-1,true,plan.value?'plan':'perspective');
    stage.setEditBounds([d.start,d.end]);
    stage.mark(undefined,d.target,0,false,d.source);
    const stop=watch(plan,v=>stage.setMode(v?'plan':'perspective'));
    cleanup(stop);
  }catch(err){error.value=display(diagnostic(err));}
},{flush:'post'});
function openFile(path:string){
  visible.value=false;emit('open',path);
}
function apply(){
  const r=choice.value;if(!r||!data.value)return;
  try{
    if(props.view.layout)e.structureEdit({action:'updateConnector',from:structurePosition(props.view.size,props.link.index),
      targetPool:pool.value,target:r.name,facing:facing.value},revision);
    else e.applyScene({...props.view,connectors:props.view.connectors.map(c=>c.index===props.link.index?
      {...c,target_pool:pool.value,target:r.name}:c)},revision);
    visible.value=false;
  }catch(err){error.value=display(diagnostic(err));}
}
</script>
<template>
  <LButton data-joint-preview icon="link" @click="show">{{ l.previewJoin }}</LButton>
  <LDialog v-model="visible" class="joint-dialog" :title="l.previewJoin">
    <section v-if="visible">
      <div class="joint-control">
        <ResourceField data-joint-pool :model-value="pool||null" :label="t('native.connectorPool')" :provider="pools.provider" @update:model-value="pool=$event??''"/>
        <LButton v-if="poolPath" data-open-pool variant="subtle" icon="arrowUpRight" icon-only :label="poolPath" :title="poolPath" @click="openFile(poolPath)"/>
      </div>
      <div v-if="choices.length" class="joint-control">
        <LSelect data-joint-choice v-model="selected" :options="options" :label="l.matchPort"/>
        <LButton v-if="choice" data-open-child variant="subtle" icon="arrowUpRight" icon-only :label="choice.path" :title="choice.path" @click="openFile(choice.path)"/>
      </div>
      <canvas v-if="data" data-joint-stage ref="canvas" tabindex="0"/>
      <small v-else-if="!pending">{{ l.noMatch }}</small>
      <small v-if="limited">{{ t('native.networkStopped') }}</small>
      <small v-if="error" role="alert">{{ error }}</small>
      <footer v-if="data&&choice">
        <LButton variant="subtle" icon="layers" :aria-pressed="plan" :title="plan?l.perspective:l.plan" @click="plan=!plan">{{ plan?l.plan:l.perspective }}</LButton>
        <LSelect v-if="view.layout" data-joint-face v-model="facing" :options="orientations" :label="t('native.direction')"/>
        <code><span>{{ link.target||'—' }}</span> → <em>{{ choice.name }}</em></code>
        <span>{{ data.rotation*90 }}°</span>
        <span :class="{warn:data.overlap}">{{ l.overlap }} {{ data.overlap }}</span>
        <LButton data-bind-joint icon="link" variant="primary" :disabled="e.locked||revision!==e.state?.version||link.target===undefined||link.target_pool===undefined||matches(choice)&&pool===link.target_pool&&facing===initial" @click="apply">{{ l.apply }}</LButton>
      </footer>
    </section>
  </LDialog>
</template>
<style scoped>
.joint-dialog{width:var(--l-dialog-lg)}
section{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;font-size:12px}
.joint-control,footer{display:flex;gap:8px;align-items:center;min-width:0}
[data-joint-face]{width:84px}
.joint-control>:first-child,code{flex:1;min-width:0}
.joint-dialog footer code{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
code span{color:var(--l-accent)}em{font-style:normal}em,.warn{color:var(--l-accent-amber)}
canvas{display:block;width:100%;height:min(50vh,430px);border-radius:5px;touch-action:none}
</style>
