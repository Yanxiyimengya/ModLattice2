<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LIcon,LSwitch} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import type {AssemblyReport,AssemblyRow} from '../../../electron/platforms/bedrock/native/assembly';

const props=defineProps<{network:AssemblyReport;path:string;names:ReadonlyMap<string,string>}>();
defineEmits<{open:[path:string]}>();
const checks=ref(false),limit=ref(8);
const review=(row:AssemblyRow)=>row.status!=='local' && row.status!=='empty';
const count=computed(()=>props.network.rows.filter(review).length);
const rows=computed(()=>checks.value?props.network.rows.filter(review):props.network.rows);
watch(()=>props.path,()=>{checks.value=false;limit.value=8});
watch(count,n=>{if (!n) checks.value=false;});
function notes(r:AssemblyRow) {
  return [
    r.cell!==undefined?t('native.link.cell',{cell:r.cell}):'',
    r.name?t('native.link.name')+' '+r.name:'',
    r.matches?t('native.link.hits',{count:r.matches}):'',
    r.alias?t('native.link.alias',{alias:r.alias}):'',
    r.group?t('native.link.group',{index:r.group.index+1,weight:r.group.weight}):'',
    r.weight!==undefined?t('native.link.weight',{weight:r.weight}):'',
    r.repeated?t('native.link.repeat'):'',
  ].filter(Boolean).join(', ');
}
</script>
<template>
  <section v-if="network.rows.length" class="network" data-jigsaw-network>
    <div class="head">
      <strong>{{ t('native.network') }} ({{ network.rows.length }})</strong>
      <LSwitch v-if="count" :label="t('native.networkIssues')+' ('+count+')'" v-model="checks"/>
    </div>
    <div v-for="(r,i) in rows.slice(0,limit)" :key="i" :data-assembly-edge="r.relation" :data-match="r.matches" class="edge" :class="{review:review(r)}">
      <div>
        <small>{{ t(`native.link.${r.relation}`) }}</small>
        <LButton v-if="r.source!==path" :title="r.from+'\n'+r.source" variant="subtle" @click="$emit('open',r.source)">{{ names.get(r.source)??r.from }}</LButton>
        <code v-else :title="r.from">{{ names.get(r.source)??r.from }}</code>
      </div>
      <LIcon name="chevronRight"/>
      <div>
        <LButton v-if="r.path" :data-assembly-path="r.path" :title="r.id+'\n'+r.path" variant="subtle"
          :disabled="r.path===path" @click="$emit('open',r.path)">{{ names.get(r.path)??r.id }}</LButton>
        <code v-else>{{ r.id }}</code>
        <small v-if="notes(r)">{{ notes(r) }}</small>
        <small v-if="review(r)" class="warn">{{ t(`native.link.${r.status}`) }}</small>
      </div>
    </div>
    <small v-if="network.truncated" class="warn">{{ t('native.networkStopped') }}</small>
    <LButton v-if="rows.length>limit" variant="subtle" @click="limit+=20">{{ t('native.more') }}</LButton>
  </section>
</template>
<style scoped>
.network{display:grid;gap:6px;grid-template-columns:minmax(0,1fr)}
.head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:5px}
.edge{display:grid;grid-template-columns:minmax(0,2fr) 14px minmax(0,3fr);align-items:center;gap:10px;border-top:1px solid var(--l-line);padding-top:5px}
.edge>div{display:grid;align-content:center;min-width:0;gap:2px}
.edge .l-button{width:fit-content;text-align:left;white-space:normal;overflow-wrap:anywhere;height:auto;max-width:100%;padding:1px 0;color:var(--l-accent);font:12px/1.5 var(--l-mono)}
.l-icon,small{color:var(--l-text-2);font-size:11.5px;line-height:1.55;overflow-wrap:anywhere}
strong{font-size:12px;font-weight:600}
code{overflow-wrap:anywhere;font:12px/1.5 var(--l-mono);user-select:text}
.review>.l-icon,.warn{color:var(--l-accent-amber)}
</style>
