<script setup lang="ts">
import {computed,ref,shallowRef} from 'vue';
import {LButton,LInput,LDialog,LSelect,LNumber,LSegmentedControl,LSwitch} from 'lattice-ui';
import {diagnostic,display,t} from '../../../electron/i18n';
import {structurePosition,type StructureView,type SlotStack} from '../../../electron/platforms/bedrock/native/structureView';
import {addStorage,storageEdit,removeStorage,storageTypes,storageId,slots,lootPath,mappedLoot,host} from '../../../electron/platforms/bedrock/native/containers';
import {directions} from '../../../electron/platforms/bedrock/native/structureLayout';
import {labels} from '../world/labels';
import {useLoot} from '../loot/editor';
import ItemImage from '../loot/ItemImage.vue';
import ResourceGrid from '../resources/ResourceGrid.vue';
import ResourceField from '../resources/ResourceField.vue';
import {select,type Choice} from '../resources/selection';
import {beginDrag,resourceType} from '../drag';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:Pick<NativeEditor,'applyScene'|'catalog'|'locked'>&{target:import('../../../electron/platforms/bedrock/compatibility/target').Target;state?:{version:number}};view:StructureView;index:number}>();
const e=props.editor,l=computed(labels),{library,external,choices}=useLoot();
const existing=computed(()=>props.view.blockEntities?.find(b=>b.index===props.index));
const adding=computed(()=>!existing.value);
const visible=ref(false),revision=ref<number>(),error=ref(''),query=ref(''),current=ref(0),over=ref(-1);
const type=ref<typeof storageTypes[number]>('chest'),face=ref('2'),double=ref(false),confirm=ref(false),removing=ref(false);
const options=computed(()=>storageTypes.map((value,i)=>({value,label:l.value.storageTypes.split('|')[i]})));
const chest=computed(()=>type.value==='chest'||type.value==='trapped_chest');
const faces=computed(()=>Object.entries(directions).map(([key,n])=>({value:String(n),label:t(('native.'+key) as 'native.north')})));
const draft=shallowRef<StructureView>();
const count=computed(()=>slots(existing.value?.id??storageId('minecraft:'+type.value)!));
type Side={index:number;list:(SlotStack|undefined)[];random:boolean;loot:string;oldLoot?:string;filled:boolean};
const sides=ref<Side[]>([]);
const side=computed(()=>sides.value[Math.floor(current.value/count.value)]);
const selected=computed(()=>side.value?.list[current.value%count.value]);
const title=computed(()=>adding.value?l.value.storage:(existing.value?.customName||options.value.find(o=>host(props.view,props.index)?.name==='minecraft:'+o.value)?.label||existing.value?.id||l.value.storage));
const modes=computed(()=>[{value:'fixed',label:l.value.fixedItems},{value:'loot',label:t('kind.loot')}]);
const items=computed(()=>choices.value('stack',e.target));
const materials=computed(()=>{
  if(!visible.value||side.value?.random)return [];
  const index=items.value,term=query.value.trim().toLowerCase();
  return select<Choice>(index.rows,{accept:r=>index.exact(r.id)===r&&r.id!=='minecraft:air'},term)
    .sort((a,b)=>Number(b.id.endsWith(':'+term))-Number(a.id.endsWith(':'+term))||Number(a.origin==='vanilla')-Number(b.origin==='vanilla')||
      Number(!!b.thumbnail||!!b.baked)-Number(!!a.thumbnail||!!a.baked));
});
const destructive=computed(()=>removing.value||sides.value.some(b=>b.random?b.filled:!!b.oldLoot));
const invalid=computed(()=>!draft.value||revision.value!==e.state?.version||e.locked||!removing.value&&sides.value.some(b=>b.random&&!lootPath(b.loot)));
const stackDrag='application/x-lattice-storage-slot';
function setup(){
  error.value='';draft.value=undefined;sides.value=[];current.value=0;confirm.value=removing.value=false;
  try{
    const v=adding.value?addStorage(props.view,props.index,type.value,+face.value,chest.value&&double.value,
      {target:e.target,source:e.catalog.objects}):props.view;
    const row=v.blockEntities!.find(b=>b.index===props.index)!;
    const pair=row.container!.pair;
    const rows=pair===undefined?[row]:[row,v.blockEntities!.find(b=>b.index===pair)!].sort((a,b)=>Number(!!b.container?.lead)-Number(!!a.container?.lead));
    sides.value=rows.map(b=>{
      const list=Array<SlotStack|undefined>(slots(b.id)).fill(undefined);
      for(const s of b.container!.stacks)list[s.slot]={...s};
      const oldLoot=b.loot===undefined?undefined:v.loot[b.loot];
      return {index:b.index,list,random:oldLoot!==undefined,loot:oldLoot??'',oldLoot,filled:!!b.items};
    });
    draft.value=v;
  }catch(err){error.value=display(diagnostic(err));}
}
function open(){revision.value=e.state?.version;query.value='';setup();visible.value=true;}
const started=computed(()=>sides.value.some(b=>b.list.some(Boolean)||b.random||b.loot));
function setItem(n:number,name?:string){
  const b=sides.value[Math.floor(n/count.value)],slot=n%count.value;
  if(!b||b.random||b.list[slot]?.preserve||name&&!items.value.exact(name))return;
  if(name&&b.list[slot]?.name===name)return;
  b.list[slot]=name?{name,slot,count:1,damage:0}:undefined;
  current.value=n;confirm.value=false;
}
function drop(event:DragEvent,n:number){
  over.value=-1;
  const data=event.dataTransfer;
  if(!data)return;
  const from=data.getData(stackDrag);
  if(!from){
    const name=data.getData(resourceType);
    if(name&&materials.value.some(r=>r.id===name))setItem(n,name);
    return;
  }
  const i=Number(from),a=sides.value[Math.floor(i/count.value)],b=sides.value[Math.floor(n/count.value)];
  if(!a||!b||a.random||b.random||!Number.isInteger(i))return;
  const x=i%count.value,y=n%count.value,src=a.list[x],dest=b.list[y];
  if(!src||src.preserve||dest?.preserve)return;
  a.list[x]=dest?{...dest,slot:x}:undefined;b.list[y]={...src,slot:y};current.value=n;
}
function apply(){
  if(invalid.value)return;
  if(destructive.value&&!confirm.value){confirm.value=true;return;}
  try{
    const next=removing.value?props.view.layers?removeStorage(props.view,props.index):{...props.view,blockEntities:undefined}:storageEdit(draft.value!,sides.value.map(b=>{
      // Keep the original list order, including unprojected item compounds.
      const rows=draft.value!.blockEntities!.find(r=>r.index===b.index)!.container!.stacks;
      const order=new Set([...rows.map(r=>r.slot),...b.list.keys()]);
      const stacks=b.random?[]:[...order].flatMap(i=>b.list[i]?[{...b.list[i]!}]:[]);
      return {index:b.index,stacks,loot:b.random?b.loot:undefined};
    }));
    e.applyScene(next,revision.value);visible.value=false;
  }catch(err){error.value=display(diagnostic(err));}
}
</script>
<template>
  <LButton data-storage-open :title="existing?.loot!==undefined?view.loot[existing.loot]:undefined" :icon="adding?'plus':'layers'" :disabled="e.locked" @click="open">
    {{ adding?l.storage:existing?.loot!==undefined?t('kind.loot'):l.contents+' ('+(existing?.items??0)+')' }}
  </LButton>
  <LDialog class="storage-dialog" v-model="visible" :title="title" :close-on-backdrop="false">
    <section v-if="visible" class="storage item-slots" :class="{'has-selection-sprite':!!external?.slotSelection}"
      :style="{'--slot-sprite':external?.slotSprite&&'url('+external.slotSprite+')',
        '--slot-highlight-back':external?.slotHighlightBack&&'url('+external.slotHighlightBack+')',
        '--slot-highlight-front':external?.slotHighlightFront&&'url('+external.slotHighlightFront+')',
        '--slot-selection':external?.slotSelection&&'url('+external.slotSelection+')'}">
      <div v-if="adding" class="settings">
        <LSelect data-storage-type v-model="type" :label="l.storage" :options="options" :disabled="started" @update:model-value="setup"/>
        <LSelect v-if="type!=='undyed_shulker_box'" data-storage-face v-model="face" :label="t('native.direction')" :options="faces" :disabled="started" @update:model-value="setup"/>
        <LSwitch v-if="chest" data-large-chest v-model="double" :label="l.bigChest" :disabled="started" @update:model-value="setup"/>
      </div>
      <template v-if="draft&&side">
        <div class="bar">
          <LSegmentedControl v-if="mappedLoot(draft)" data-storage-mode :model-value="side.random?'loot':'fixed'" :label="l.contents" :options="modes"
            :disabled="side.list.some(s=>s?.preserve)" @update:model-value="side.random=$event==='loot';confirm=false"/>
          <code v-if="sides.length===2">{{ structurePosition(view.size,side.index).join(', ') }}</code>
          <span>{{ count*sides.length }} {{ l.slotUnit }}</span>
        </div>
        <div class="board" :style="{'--columns':count===27?9:count===9?3:5}">
          <div v-for="(half,k) in sides" :key="half.index" class="half">
            <LButton v-if="half.random" :data-loot-side="k" icon="layers" :aria-pressed="side===half" @click="current=k*count">
              {{ half.loot||t('kind.loot') }}
            </LButton>
            <template v-else>
              <LButton v-for="(s,i) in half.list" :key="i" variant="subtle" class="item-slot"
                :data-storage-slot="k*count+i" :aria-pressed="current===k*count+i" :class="{over:over===k*count+i}"
                :label="s?.name||String(k*count+i+1)" :title="(s?.name??'')+' #'+(k*count+i+1)" :draggable="!!s&&!s.preserve"
                @click="current=k*count+i" @keydown.delete.prevent.stop="setItem(k*count+i)"
                @dragstart.stop="beginDrag($event,stackDrag,String(k*count+i))"
                @dragover.stop.prevent="over=k*count+i" @dragleave="over=-1" @drop.stop.prevent="drop($event,k*count+i)">
                <ItemImage v-if="s" :id="s.name"/><b v-if="s&&s.count>1">{{ s.count }}</b>
              </LButton>
            </template>
          </div>
        </div>
        <template v-if="!side.random">
          <div class="bar"><code :title="selected?.name">#{{ current+1 }}　{{ selected?.name }}</code>
            <LNumber data-storage-count :label="l.count" :model-value="selected?.count??1" :disabled="!selected" :min="1" :max="64" :precision="0"
              @update:model-value="selected&&(selected.count=$event)"/>
            <LButton icon="trash" icon-only :label="l.clear" :title="l.clear" data-storage-clear :disabled="!selected||!!selected.preserve" @click="setItem(current)"/>
          </div>
          <small v-if="selected?.preserve">{{ l.keepItem }}</small>
          <LInput data-storage-search type="search" v-model="query" icon="search" :label="t('recipe.find')" :placeholder="t('recipe.find')"/>
          <ResourceGrid :reset-key="query" :entries="materials" :label="r=>r.name+' / '+r.id" layout="slots" :size="36" :active="selected?.name" :locked="!!selected?.preserve"
            @choose="setItem(current,$event.id)" @drag="(event,r)=>beginDrag(event,resourceType,r.id)">
            <template #empty>{{ t('loot.noMatch') }}</template>
          </ResourceGrid>
        </template>
        <ResourceField v-else data-storage-loot :label="t('kind.loot')" :provider="library.inventory.loot" :model-value="side.loot||null"
          @update:model-value="side.loot=$event??'';confirm=false"/>
      </template>
      <small v-if="error" role="alert">{{ error }}</small>
      <footer>
        <LButton v-if="!adding&&view.layout" variant="subtle" icon="trash" :aria-pressed="removing" @click="removing=!removing;confirm=removing">{{ l.removeStorage }}</LButton>
        <LButton @click="visible=false">{{ t('common.cancel') }}</LButton>
        <LButton data-storage-apply variant="primary" :disabled="invalid" @click="apply">{{ removing?l.removeStorage:confirm&&destructive?l.confirmStorage:l.apply }}</LButton>
      </footer>
    </section>
  </LDialog>
</template>
<style scoped>
.storage-dialog{width:var(--l-dialog-md)}
.storage{display:flex;flex-direction:column;gap:10px;font-size:12px;--unit:clamp(1px,min(2.65vh,4.8vw) / 9,2.7px);--cell:calc(18 * var(--unit))}
.settings,.bar,footer{display:flex;align-items:center;gap:8px}
.settings>*{flex:1;min-width:0}
.bar>span{margin-left:auto;color:var(--l-text-2)}
.bar code{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-storage-count]{width:86px}
.board{margin:0 auto;max-width:100%;background:#c6c6c6;padding:6px;border-radius:4px}
.half{display:grid;grid-template-columns:repeat(var(--columns),var(--cell))}
.half>[data-loot-side]{grid-column:1/-1;height:calc(2 * var(--cell));overflow:hidden;color:#242424}
.storage .item-slot{height:var(--cell);width:var(--cell);padding:0;min-width:0;min-height:0}
.storage .item-slot[draggable=true]{cursor:grab}
.storage .item-slot :deep(*){pointer-events:none}
.storage .item-slot :deep(:is(.loot-image,.thumbnail)){width:88.89%;height:88.89%}
.item-slot b{position:absolute;bottom:0;right:2px;color:white;font:700 14px var(--l-mono);text-shadow:1px 2px #222,-1px 0 #333}
.storage :deep(.tray){flex:none;height:clamp(90px,18vh,180px);--unit:2px}
footer{justify-content:flex-end}
footer [aria-pressed]{margin-right:auto}
small{color:var(--l-accent-amber)}
</style>
