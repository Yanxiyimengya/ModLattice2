<script setup lang="ts">
import {computed,ref} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {at} from './presentation';
import type {NativeEditor} from './editor';
import type {Field} from '../../../electron/platforms/bedrock/references/graph';
import PuzzleOutline from '../composition/PuzzleOutline.vue';

const props=defineProps<{editor:NativeEditor;path:Field;label:string;selected?:number;min?:number;seed?:unknown;puzzle?:boolean;compose?:string}>();
const emit=defineEmits<{select:[index:number];append:[]}>();
const e=props.editor;
const value=computed(()=>at(e.data?.data,props.path));
const rows=computed<unknown[]>(()=>Array.isArray(value.value)?value.value:[]);
const valid=computed(()=>!e.locked&&(value.value===undefined||Array.isArray(value.value)));
const drag=ref<{from:number;rev:number;path:string}>();
function move(i:number,to:number){
  if(!valid.value||to<0||to>=rows.value.length||i===to)return;
  e.reorder(props.path,i,to,e.state!.version);emit('select',to);
}
function remove(i:number) {
  if(!valid.value||rows.value.length<=(props.min??0))return;
  const last=rows.value.length-2;
  e.edit(props.path.concat(i),undefined,e.state!.version);
  emit('select',Math.min(i,last));
}
function add(){
  if(!valid.value)return;
  if(props.seed===undefined)return emit('append');
  const i=rows.value.length;
  if(value.value===undefined)e.edit(props.path,[props.seed],e.state!.version);
  else e.edit(props.path.concat(i),props.seed,e.state!.version);
  emit('select',i);
}
function start(ev:DragEvent,from:number) {
  if(!valid.value)return;
  drag.value={from,rev:e.state!.version,path:JSON.stringify(props.path)};
  ev.dataTransfer?.setData('application/x-native-order',String(from));
}
function drop(to:number){
  if(drag.value?.rev===e.state?.version&&drag.value&&drag.value.path===JSON.stringify(props.path))move(drag.value.from,to);
  drag.value=undefined;
}
</script>
<template>
  <section class="sequence" :data-sequence="path.join('/')">
    <header><strong>{{ label }}</strong><slot name="tools"/>
      <LButton :icon="compose?'layers':'plus'" variant="subtle" data-sequence-add :icon-only="!compose" :title="compose||t('native.addRow')" :label="compose||t('native.addRow')" :disabled="!valid" @click="add">{{ compose }}</LButton>
    </header>
    <div v-for="(v,i) of rows" :key="i" :data-sequence-index="i" :class="{part:puzzle,chosen:selected===i}" class="row"
      @dragover="drag&&$event.preventDefault()" @drop="drop(i)" @keydown.alt.up.stop.prevent="move(i,i-1)" @keydown.alt.down.stop.prevent="move(i,i+1)">
      <PuzzleOutline v-if="puzzle" :flat-top="i===0"/>
      <span :draggable="valid" @dragstart="start($event,i)" @dragend="drag=undefined">{{ i+1 }}</span>
      <div class="content"><slot :value="v" :index="i" :path="path.concat(i)"/></div>
      <div class="ops">
        <LButton icon="chevronDown" class="up" variant="subtle" icon-only :title="t('native.moveEarlier')" :label="t('native.moveEarlier')" :disabled="!valid||!i" @click="move(i,i-1)"/>
        <LButton icon="chevronDown" variant="subtle" icon-only :title="t('native.moveLater')" :label="t('native.moveLater')" :disabled="!valid||i===rows.length-1" @click="move(i,i+1)"/>
        <LButton icon="trash" icon-only variant="subtle" :label="t('native.removeRow')" :title="t('native.removeRow')" :disabled="!valid||rows.length<=(min??0)" @click="remove(i)"/>
      </div>
    </div>
    <small v-if="!Array.isArray(value)&&value!==undefined">{{ t('native.noCommandEdit') }}</small>
  </section>
</template>
<style scoped>
.sequence{min-width:0;container-type:inline-size}
header,.row,.ops{display:flex;align-items:center;gap:4px}
header{justify-content:space-between;padding:5px 0}
strong{font-size:12px;font-weight:550;flex:1}
.row{min-width:0;padding:5px 3px;border-top:1px solid var(--l-line);position:relative}
.part{--piece:var(--l-accent-steel);border:0;padding:9px 6px}
.part.chosen{--piece:var(--l-accent)}
.row>span{position:relative;cursor:grab;color:var(--l-text-2);font:11px var(--l-mono);min-width:15px}
.content{min-width:0;flex:1;display:grid;grid-template-columns:minmax(0,1fr);gap:4px;position:relative;overflow:hidden}
.content :deep(.l-button){min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere;text-align:left;height:auto;justify-content:start}
.ops{position:relative;gap:0;flex:none}
.ops .l-button{width:23px;padding:1px}
.up :deep(svg){transform:rotate(180deg)}
@container (max-width:290px){.row{flex-wrap:wrap}.content{min-width:65%}.ops{margin-left:auto}}
</style>
