<script setup lang="ts">
import { computed,onBeforeUnmount,ref,shallowRef,watch } from 'vue';
import { LButton } from 'lattice-ui';
import { display,t,type Text } from '../../../electron/i18n';
import { versions } from '../../../electron/platforms/bedrock/compatibility/target';
import { comparePackages } from '../../../electron/platforms/bedrock/compatibility/comparison';
import type { PackCheck,PackageRequest } from '../../../electron/platforms/bedrock/compatibility/report';
import type { Catalog } from '../../../electron/platforms/bedrock/bedrock';
import { errorMessage } from '../../start/projects';

const props=defineProps<{session:string;catalog:Catalog;output:PackageRequest;target:string;pending:boolean;busy:boolean}>();
const emit=defineEmits<{running:[value:boolean];select:[row:PackCheck];reset:[];failure:[message:Text]}>();
const rows=shallowRef<PackCheck[]>([]);
const running=ref(false);
const error=ref('');
const ok=computed(()=>rows.value.filter(row=>!row.errors).length);
const ordered=computed(()=>[...new Set([props.target,...versions])].filter(v=>versions.includes(v)));
const targets=shallowRef<string[]>([]);
let generation=0;
function cancel() {
  ++generation;
  rows.value=[];
  error.value='';
  if (running.value) {
    running.value=false;
    emit('running',false);
  }
}
watch([()=>props.catalog,()=>props.session,()=>props.pending,()=>props.output],cancel,{flush:'sync'});
onBeforeUnmount(cancel);

async function compare() {
  if (props.busy || props.pending || running.value) return;
  cancel();
  emit('reset');
  const id=generation;
  targets.value=ordered.value;
  running.value=true;
  emit('running',true);
  try {
    const results=await comparePackages(window.desktop.checkPackage,props.session,targets.value,props.output,
      ()=>{if (id!==generation) throw new Error('cancelled')},
      row=>{rows.value=[...rows.value,row]});
    const current=results.find(row=>row.target===props.target);
    if (id===generation && current) emit('select',current);
  } catch (reason) {
    if (id===generation) {
      rows.value=[];
      const message=errorMessage(reason);
      error.value=display(message);
      emit('failure',message);
    }
  } finally {
    if (id===generation) {
      running.value=false;
      emit('running',false);
    }
  }
}
</script>

<template>
  <div class="compare">
    <div class="heading">
      <LButton v-if="!running" type="button" size="small" data-pack-compare :disabled="busy || pending" @click="compare">
        {{ t('native.compare',{count:versions.length}) }}
      </LButton>
      <LButton v-else type="button" size="small" data-stop-compare @click="cancel">{{ t('native.compareStop') }}</LButton>
      <span v-if="running" aria-live="polite">{{ t('native.compareProgress',{version:targets[rows.length]??'',done:rows.length,total:targets.length}) }}</span>
      <span v-else-if="rows.length" aria-live="polite">{{ t('native.compareDone',{ok,blocked:rows.length-ok,total:rows.length}) }}</span>
    </div>
    <span v-if="error" role="alert">{{ error }}</span>
    <div v-if="rows.length" class="matrix" :aria-label="t('native.compareAll')">
      <button v-for="row of rows" :key="row.target" type="button" :data-check-target="row.target" :disabled="busy"
        :title="t('native.compareSelect',{version:row.target})+' / '+t('native.compareRow',{errors:row.errors,warnings:row.warnings})"
        :aria-pressed="target===row.target" @click="emit('select',row)">
        <span>{{ row.target }}</span>
        <b v-if="row.errors" class="fail">{{ t('native.issueError') }} {{ row.errors }}</b>
        <b v-else-if="row.warnings" class="warn">{{ t('native.issueWarning') }} {{ row.warnings }}</b>
        <b v-else>{{ t('native.compareOk') }}</b>
      </button>
    </div>
    <span v-if="rows.length&&!running">{{ t('native.compareHint') }}</span>
  </div>
</template>

<style scoped>
.compare { display:grid; gap:6px; min-width:0; color:var(--l-text-2); font-size:12px; }
.heading { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; }
.matrix { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(148px,100%),1fr)); gap:4px; max-height:min(22vh,170px); overflow:auto; padding:2px; }
.matrix button { display:flex; align-items:baseline; justify-content:space-between; gap:6px; min-width:0; padding:6px 8px; border:1px solid var(--l-line); color:var(--l-text); background:none; border-radius:6px; cursor:pointer; font-size:12px; }
.matrix span { font-family:var(--l-mono); }
.matrix button[aria-pressed=true],.matrix button:hover { border-color:var(--l-accent); background:color-mix(in srgb,var(--l-accent) 9%,transparent); }
.matrix button:disabled { cursor:default; }
.matrix b { font-weight:500; color:var(--l-accent); }
.matrix b.warn { color:var(--l-accent-amber); }
[role=alert],.matrix b.fail { color:var(--l-danger); }
</style>
