<script setup lang="ts">
import { record } from '../../../electron/serialization/values';
import {computed,ref,watch} from 'vue';
import {LButton,LInput,LDialog,LSelect} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {list,word} from '../../../electron/platforms/bedrock/native/check';
import {parseStep} from '../../../electron/platforms/bedrock/native/quest';
import SceneBranches from './SceneBranches.vue';
import DialogueRead from './DialogueRead.vue';
import CommandComposer from './CommandComposer.vue';
import {sceneText as text,summary,words} from './quest';
import {useNativePicker} from './resources';
import type {Field} from '../../../electron/platforms/bedrock/references/graph';
import type {NativeEditor} from './editor';
import {at} from './presentation';
import OrderedRows from './OrderedRows.vue';

import SceneTarget from './SceneTarget.vue';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string];source:[]}>();
const e=props.editor,root='minecraft:npc_dialogue',base=[root,'scenes'];
const scenes=computed(()=>list(e.data?.body?.scenes).map(record));
const scene=computed(()=>scenes.value[e.selection]);
const current=computed(()=>[...base,e.selection]);
const draft=ref(''),dialog=ref(false),rev=ref(0);
const l=computed(words),preview=ref(false),graph=ref<InstanceType<typeof SceneBranches>>();
const names=computed(()=>scenes.value.map((s,i)=>({label:String(s?.scene_tag??i),value:String(i)})));
const pick=useNativePicker(),functions=computed(()=>pick(e.catalog,'function'));
const pending=ref<{field:Field;lines:string[];index?:number;rev:number}>();
function edit(field:Field,index?:number){
  const lines=at(e.data?.data,field)??[];
  if(Array.isArray(lines)&&lines.every(l=>typeof l==='string'))pending.value={field,lines,index,rev:e.state!.version};
}
function commit(lines:string[]){
  const d=pending.value;if(!d||e.locked||e.state?.version!==d.rev)return;
  if(!d.lines.length)e.edit(d.field,lines,d.rev);
  else{
    // Touch only changed array entries. Keep source escapes and JSONC
    // comments on unaffected commands even when the sequence grows.
    const changes:{keys:Field;value?:string}[]=[];
    lines.forEach((value,i)=>{if(value!==d.lines[i])changes.push({keys:d.field.concat(i),value})});
    for(let i=d.lines.length-1;i>=lines.length;i--)changes.push({keys:d.field.concat(i)});
    if(changes.length)e.sideChanges(changes.map(({keys,value})=>({keys,value})));
  }
  pending.value=undefined;
}
function functionPath(line:string){
  const s=parseStep(line,true);
  return s?.kind==='function'?functions.value.exact(s.id)?.path:undefined;
}
const buttons=computed(()=>list(scene.value?.buttons).map(record));
const selectedButton=computed(()=>e.focus[0]==='buttons'?Number(e.focus[1]):-1);
function choose(i:number,b=-1){e.selection=i;button(b)}
function button(i:number){e.inspectLinked();e.focus=i<0?[]:['buttons',i]}
const events=computed(()=>selectedButton.value>=0&&buttons.value[selectedButton.value]?
  [{key:'commands',label:t('native.whenClick'),path:current.value.concat(e.focus,'commands')}]:
  [{key:'on_open_commands',label:t('native.onOpen'),path:current.value.concat('on_open_commands')},
   {key:'on_close_commands',label:t('native.onClose'),path:current.value.concat('on_close_commands')}]);
function add(){rev.value=e.state!.version;draft.value='';dialog.value=true}
const removing=ref(false);
const valid=computed(()=>!e.locked&&e.state?.version===rev.value&&word(draft.value)&&
  (!scenes.value.some(s=>s?.scene_tag===draft.value.trim())));
function submit(){
  if(!valid.value)return;
  const p=base,rows=at(e.data?.data,p);
  if(rows!==undefined&&!Array.isArray(rows))return;
  const value={scene_tag:draft.value.trim(),npc_name:'NPC',text:''};
  const index=rows?.length??0;
  if(rows===undefined)e.edit(p,[value],rev.value);else e.edit([...p,index],value,rev.value);
  choose(index);
  dialog.value=false;
}
function remove(){
  removing.value=false;
  if(!e.locked&&scenes.value.length>1){
    const i=e.selection;e.edit(current.value,undefined,e.state!.version);
    choose(Math.min(i,scenes.value.length-1));
  }
}
watch(()=>e.selection,()=>{e.focus=[]},{flush:'sync'});
watch(()=>scenes.value.length,n=>{if(e.selection>=n)choose(Math.max(0,n-1))});
watch(()=>buttons.value.length,n=>{if(selectedButton.value>=n)button(-1)});
</script>
<template>
  <div class="dialogue" data-dialogue-studio>
    <header>
      <strong>{{ l.branch }}</strong>
      <LSelect data-scene-select :options="names" :label="l.scene" :model-value="String(e.selection)" @update:model-value="choose(Number($event));graph?.focus(Number($event))"/>
      <LButton data-new-scene variant="subtle" icon-only icon="plus" :disabled="e.locked" :label="t('native.newScene')" :title="t('native.newScene')" @click="add"/>
      <LButton variant="subtle" icon-only icon="trash" :disabled="e.locked||scenes.length<2" :label="t('native.removeRow')" :title="t('native.removeRow')" @click="removing=true"/>
      <span style="flex:1"/>
      <LButton data-read-mode variant="subtle" icon="eye" :aria-pressed="preview" @click="preview=!preview">{{ l.preview }}</LButton>
    </header>
    <DialogueRead v-if="preview" :scenes="scenes" :initial="e.selection"/>
    <template v-else>
    <SceneBranches ref="graph" :editor="e" @choose="choose"/>
    <div v-if="scene&&e.data" class="stack">
      <LButton class="read" variant="subtle" :aria-pressed="selectedButton<0" @click="button(-1)">
        <span><b>{{ text(scene.npc_name) }}</b><br/>{{ text(scene.text) }}</span>
      </LButton>
      <OrderedRows :editor="e" :path="current.concat('buttons')" :label="t('native.newButton')" :selected="selectedButton"
        :seed="{name:t('native.buttonName'),commands:[]}" puzzle @select="button">
        <template #default="{value,index}">
          <LButton variant="subtle" :data-npc-button="index" :aria-pressed="index===selectedButton" @click="button(index===selectedButton?-1:index)">{{ text(record(value).name) }}</LButton>
        </template>
      </OrderedRows>
      <OrderedRows v-for="event of events" :key="event.path.join('/')" :editor="e" :path="event.path" :label="event.label" puzzle :compose="l.blocks"
        @append="edit(event.path)">
        <template #default="{value,path}">
          <template v-if="typeof value==='string'">
            <div class="command">
              <LButton variant="subtle" data-action-edit :title="value" @click="edit(event.path,Number(path.at(-1)))">{{ summary(value,true) }}</LButton>
              <LButton v-if="functionPath(value)" data-function-edit variant="subtle" icon="layers" icon-only :label="l.actions" :title="l.actions" @click="e.inspectLinked(functionPath(value))"/>
              <LButton v-if="functionPath(value)" variant="subtle" icon="arrowUpRight" icon-only :label="l.go" @click="emit('open',functionPath(value)!)"/>
            </div>
            <SceneTarget :key="e.data!.version" :editor="e" :revision="e.data!.version" :field="path" :command="value" @open="$emit('open',$event)"/>
          </template>
        </template>
      </OrderedRows>
    </div>
    </template>
    <CommandComposer v-if="pending" :editor="e" npc :lines="pending.lines" :index="pending.index" @cancel="pending=undefined" @apply="commit"/>
    <LDialog v-model="removing" :title="l.deleteScene">
      <div class="l-dialog-actions">
        <LButton @click="removing=false">{{ t('common.cancel') }}</LButton>
        <LButton icon="trash" @click="remove">{{ t('common.remove') }}</LButton>
      </div>
    </LDialog>
    <LDialog v-model="dialog" :title="t('native.newScene')">
      <form @submit.prevent="submit">
        <LInput v-model="draft" data-npc-new :label="t('native.sceneLabel')"/>
        <div class="l-dialog-actions">
          <LButton @click="dialog=false">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" variant="primary" :disabled="!valid">{{ t('native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </div>
</template>
<style scoped>
.dialogue{display:grid;height:100%;min-height:400px;grid-template-rows:auto minmax(185px,41%) minmax(0,1fr)}
.dialogue:has([data-npc-read]){grid-template-rows:auto 1fr}
header,.command{display:flex;align-items:center;gap:5px;min-width:0}
header{padding:5px 9px;border-bottom:1px solid var(--l-line);background:var(--l-surface);flex-wrap:wrap}
header [data-scene-select]{max-width:35%}
.stack{min-width:0;overflow:auto;padding:8px 14px 34px;border-top:1px solid var(--l-line)}
.command>:first-child{flex:1;min-width:0}
.l-button[aria-pressed=true]{background:color-mix(in srgb,var(--l-accent) 12%,transparent);color:var(--l-accent)}
.read.l-button{text-align:left;height:auto;white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%}
</style>
