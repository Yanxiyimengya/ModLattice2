<script setup lang="ts">
import {computed,ref,useId,watch} from 'vue';
import {LButton,LDialog,LInput,LNumber} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {machineProblem,newMachine,roles,type Role,type MachineConfig} from '../../../electron/application/blockComponents';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';

const props=defineProps<{config:MachineConfig;disabled:boolean;catalog:Catalog}>();
const emit=defineEmits<{save:[config:MachineConfig]}>();
const opened=ref(false),draft=ref(newMachine()),picked=ref<Role>(),over=ref(-1);
const labels={input:'components.inSlot',output:'components.outSlot',progress:'components.progressBar',energy:'components.energyBar'} as const;
const roleAt=(i:number)=>roles.find(k=>draft.value.layout[k]===i);
const error=computed(()=>machineProblem(draft.value));
const list=useId();
const items=computed(()=>[...new Set([...props.catalog.objects.flatMap(o=>(o.kind==='item'||o.kind==='block')&&o.id?[o.id]:[]),
  ...props.catalog.commonItems??[],'minecraft:cobblestone','minecraft:stone','minecraft:iron_ingot','minecraft:gold_ingot'])]);
const current=ref(0);
const recipe=computed(()=>draft.value.recipes[current.value]);
function show(){
  draft.value=JSON.parse(JSON.stringify(props.config));
  current.value=0;picked.value=undefined;over.value=-1;
  opened.value=true;
}
watch(()=>props.config,()=>{opened.value=false});
function select(i:number){
  const role=picked.value,other=roleAt(i),grid=draft.value.layout;
  if(!role){picked.value=other;return;}
  if(other)grid[other]=grid[role];
  grid[role]=i;
  picked.value=undefined;
  over.value=-1;
}
function drag(event:DragEvent,i:number){
  const role=roleAt(i);
  if(!role||!event.dataTransfer)return;
  event.dataTransfer.effectAllowed='move';
  event.dataTransfer.setData('text/plain',role);
  picked.value=role;
}
function add(){
  draft.value.recipes.push({...newMachine().recipes[0],input:'',output:''});
  current.value=draft.value.recipes.length-1;
}
function apply(){
  if(error.value||props.disabled)return;
  opened.value=false;
  emit('save',JSON.parse(JSON.stringify(draft.value)));
}
</script>

<template>
  <LButton icon="layers" variant="subtle" data-machine-edit :label="t('components.machineUI')" :title="t('components.machineUI')"
    :disabled="disabled" @click="show">{{config.recipes.length}}</LButton>
  <LDialog v-model="opened" class="machine-dialog" :title="t('components.machineUI')" :close-on-backdrop="false">
    <section v-if="opened" class="machine-editor">
      <div class="title-line">
        <LInput v-model="draft.title" data-machine-title :label="t('components.panelTitle')" :maxlength="32"/>
        <LButton variant="subtle" icon-only icon="reset" :title="t('common.reset')" :label="t('common.reset')"
          @click="draft.layout=newMachine().layout;picked=undefined"/>
      </div>
      <div class="board">
        <button v-for="(_,i) in 27" :key="i" type="button" :data-machine-cell="i" :data-role="roleAt(i)"
          :draggable="!!roleAt(i)" :class="{over:over===i}" :aria-pressed="!!picked&&picked===roleAt(i)"
          :title="(roleAt(i)?t(labels[roleAt(i)!])+' · ':'')+'#'+i"
          :aria-label="(roleAt(i)?t(labels[roleAt(i)!])+' · ':'')+'#'+i"
          @click="select(i)" @dragstart="drag($event,i)" @dragover.prevent="over=i" @dragleave="over=-1"
          @drop.prevent.stop="select(i)" @dragend="over=-1;picked=undefined">
          <svg v-if="roleAt(i)" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-if="roleAt(i)==='input'" d="M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5"/>
            <path v-else-if="roleAt(i)==='output'" d="M4 15v5h16v-5M12 15V3m-5 5 5-5 5 5"/>
            <path v-else-if="roleAt(i)==='energy'" d="M14 2 5 14h6l-1 8 9-12h-6Z"/>
            <path v-else d="M3 12h17m-6-6 6 6-6 6M4 7v10"/>
          </svg>
          <b v-if="roleAt(i)==='input'||roleAt(i)==='output'">{{roleAt(i)==='input'?recipe.take:recipe.give}}</b>
        </button>
      </div>
      <div class="recipes">
        <div class="line head">
          <span>{{t('components.inSlot')}}</span><span>{{t('components.outSlot')}}</span>
          <span>{{t('components.processSteps')}}</span><span>{{t('components.stepCost')}}</span>
          <LButton icon-only variant="subtle" icon="plus" data-machine-add :title="t('components.addRecipe')" :label="t('components.addRecipe')"
            :disabled="draft.recipes.length>=64" @click="add"/>
        </div>
        <datalist :id="list"><option v-for="id in items" :key="id" :value="id"/></datalist>
        <div v-for="(row,i) in draft.recipes" :key="i" class="line" :class="{invalid:error?.startsWith('modlattice:machine.recipes.'+i+'.')}"
             @focusin="current=i" @click="current=Math.min(i,draft.recipes.length-1)">
          <div v-for="k in (['input','output'] as const)" :key="k" class="pair">
            <input v-model.trim="row[k]" :list="list" :title="row[k]" :aria-label="t(labels[k])" placeholder="minecraft:…" spellcheck="false"/>
            <input v-model.number="row[k==='input'?'take':'give']" type="number" min="1" max="64" :aria-label="t(labels[k])+' ×'"/>
          </div>
          <LNumber v-model="row.steps" :min="1" :max="1000000" :precision="0" :label="t('components.processSteps')"/>
          <LNumber v-model="row.cost" :min="0" :max="draft.capacity" :precision="0" :label="t('components.stepCost')"/>
          <LButton icon-only variant="subtle" icon="trash" :disabled="draft.recipes.length===1" :label="t('common.remove')"
            @click.stop="current=0;draft.recipes.splice(i,1)"/>
        </div>
      </div>
      <footer>
        <small v-if="error" role="alert" :title="error">{{error.endsWith('.title')?t('components.panelTitle'):t('components.recipeProblem')}}</small>
        <code v-else>{{recipe.steps*draft.interval}} t　·　⚡ {{recipe.cost*recipe.steps}}</code>
        <LButton @click="opened=false">{{t('common.cancel')}}</LButton>
        <LButton variant="primary" data-machine-save :disabled="!!error||disabled" @click="apply">{{t('common.confirm')}}</LButton>
      </footer>
    </section>
  </LDialog>
</template>

<style scoped>
.machine-dialog{width:min(800px,calc(100vw - 32px))}
.machine-editor{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;font-size:12px}
.title-line,footer,.pair{display:flex;align-items:center;gap:6px}
.title-line{justify-content:center}
.title-line>:first-child{width:min(310px,80%)}
.board{display:grid;grid-template-columns:repeat(9,1fr);gap:4px;width:min(96%,488px,100vh);margin:6px auto 14px}
.board button{background:color-mix(in srgb,currentColor 5%,transparent);border:1px solid color-mix(in srgb,currentColor 12%,transparent);color:var(--l-text-2);border-radius:6px;aspect-ratio:1;display:grid;place-items:center;position:relative;padding:0;min-width:0}
.board button[data-role]{cursor:grab;background:color-mix(in srgb,currentColor 10%,transparent)}
.board [data-role=input]{color:light-dark(#217553,#7ad8ab)}
.board [data-role=output]{color:light-dark(#11649a,#89c7ff)}
.board [data-role=energy]{color:light-dark(#995910,#efb650)}
.board [data-role=progress]{color:light-dark(#6740b4,#bfabff)}
.board button:hover,.board button.over,.board button[aria-pressed=true]{outline:2px solid currentColor;cursor:pointer}
.board svg{width:48%;pointer-events:none}
.board b{position:absolute;bottom:2px;right:5px;font-size:10px;pointer-events:none}
.recipes{max-height:min(26vh,240px);overflow:auto}
.line{display:grid;grid-template-columns:repeat(2,minmax(190px,1fr)) repeat(2,minmax(98px,.48fr)) 30px;gap:6px;align-items:center;padding:3px}
.head{color:var(--l-text-2)}
.pair input{height:29px;min-width:0;width:100%;box-sizing:border-box;background:color-mix(in srgb,currentColor 5%,transparent);border:1px solid color-mix(in srgb,currentColor 14%,transparent);border-radius:4px;color:inherit;padding:0 5px;font:12px var(--l-mono)}
.pair input[type=number]{width:48px;flex:none}
.line.invalid input,small{color:var(--l-accent-amber)}
.board button:focus-visible{outline:2px solid currentColor;outline-offset:1px}
footer{justify-content:flex-end;gap:8px}
footer>:first-child{margin-right:auto}
code{color:var(--l-text-2)}
</style>
