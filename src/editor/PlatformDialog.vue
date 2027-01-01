<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { LDialog, LButton, LCheckbox, LSelect, LSegmentedControl, LIcon } from 'lattice-ui';
import { t,display } from '../../electron/i18n';
import { loaders, tabs, type PlatformEntry, type PlatformSetting, type Scope, type Link, type Tab } from '../../electron/application/itemTargets';
import { errorMessage } from '../start/projects';
import { platformOptions } from './platformOptions';

const props=defineProps<{session:string;resources:PlatformEntry[];revision:number;dirty:boolean}>();
const emit=defineEmits<{changed:[]}>();
const open=ref(false),busy=ref(false),ready=ref(false),error=ref('');
const scope=ref<Scope>('bedrock'),tab=ref<Tab>('auto'),selection=ref<PlatformEntry[]>([]);
const enabled=ref({fabric:true,forge:true,neoforge:true});
const labels={fabric:'Fabric',forge:'Forge',neoforge:'NeoForge'};
const bindings=ref<Record<Link,string>>({texture:'',model:'',animation:'',loot:'',biome:''});
const linked=ref<string[]>([]);
const kind=computed(()=>selection.value.length===1?selection.value[0].kind:'');
const kinds:Record<string,Link[]>={item:['texture'],block:['texture','loot'],entity:['model','texture','animation','loot'],
  dimension:['biome'],particle:['texture']};
const fields=computed(()=>kinds[kind.value]??[]);
const hasTab=computed(()=>['item','block'].includes(kind.value));
const options=computed(()=>tabs.map(value=>({value,label:t(`studio.scope.${value}`)})));
const selected=computed(()=>loaders.filter(l=>enabled.value[l]));
function choices(key:Link){
  return [{value:'',label:t('studio.scope.auto')},...props.resources.filter(r=>r.kind===key)
    .map(r=>({value:r.id,label:r.key??r.path}))];
}
const setting=computed<PlatformSetting>(()=>{
  const result:PlatformSetting={scope:scope.value};
  if(scope.value==='bedrock')return result;
  if(scope.value==='java')result.loaders=[...selected.value];
  if(hasTab.value)result.tab=tab.value;
  if(fields.value.length)result.links=Object.fromEntries(fields.value.map(k=>[k,bindings.value[k]]));
  return result;
});
let ticket=0,base=0;
function show(entries:PlatformEntry[]){
  const first=entries[0];
  if(!first)return;
  base=props.revision;
  selection.value=entries;
  scope.value=first.scope;
  for(const l of loaders)enabled.value[l]=first.loaders?.includes(l)??true;
  tab.value=first.tab??'auto';
  for(const key of Object.keys(bindings.value) as Link[])bindings.value[key]=first.links?.[key]??'';
  open.value=true;
}
function request(preview:boolean){
  return window.desktop.changePlatforms(props.session,{ids:selection.value.map(r=>r.id),revision:base,setting:setting.value,preview});
}
watch([open,setting,()=>props.dirty,()=>props.revision],(_,__,cleanup)=>{
  if(busy.value)return;
  const id=++ticket;
  ready.value=false;
  error.value='';
  linked.value=[];
  if(!open.value)return;
  if(props.dirty){error.value=t('workbench.saveFirst');return;}
  if(props.revision!==base){error.value=t('errors.conflict');return;}
  if(scope.value==='java'&&!selected.value.length){error.value=t('studio.sharedTargetsEmpty');return;}
  const timer=setTimeout(async()=>{
    try{
      const affected=await request(true);
      if(id!==ticket)return;
      linked.value=affected.filter(p=>!selection.value.some(e=>e.path===p));
      ready.value=true;
    }catch(e){if(id===ticket)error.value=display(errorMessage(e));}
  },120);
  cleanup(()=>clearTimeout(timer));
});
async function apply(){
  if(!ready.value||busy.value||props.dirty)return;
  busy.value=true;
  try{
    await request(false);
    open.value=false;
    emit('changed');
  }catch(e){error.value=display(errorMessage(e));ready.value=false;}
  finally{busy.value=false;}
}
defineExpose({show});
</script>
<template>
  <LDialog :model-value="open" @update:model-value="!busy && (open=$event)" :title="t('studio.scope.platform')" :close-on-backdrop="false" class="scope-dialog">
    <form class="scope-form" data-scope-dialog @submit.prevent="apply">
      <div class="file"><LIcon name="file"/><span>{{ selection[0]?.key??selection[0]?.path }}</span><b v-if="selection.length>1">+{{ selection.length-1 }}</b></div>
      <LSegmentedControl v-model="scope" :label="t('studio.scope.platform')" :options="platformOptions()" :disabled="busy"/>
      <div v-if="scope==='java'" class="loaders">
        <LCheckbox v-for="l in loaders" :key="l" :data-loader="l" v-model="enabled[l]" :label="labels[l]" :disabled="busy"/>
      </div>
      <template v-if="scope!=='bedrock'">
        <small v-if="scope==='common'&&(hasTab||fields.length)"><LIcon name="code"/>Java</small>
        <label v-if="hasTab"><span>{{ t('studio.scope.tab') }}</span>
          <LSelect data-java-tab v-model="tab" :label="t('studio.scope.tab')" :options="options" :disabled="busy"/></label>
        <label v-for="k in fields" :key="k"><span>{{ t(`studio.scope.${k}`) }}</span>
          <LSelect :data-link="k" v-model="bindings[k]" :label="t(`studio.scope.${k}`)" :options="choices(k)" :disabled="busy"/></label>
      </template>
      <small v-for="path in linked" :key="path" :title="path"><LIcon name="link"/>{{ path.split('/').at(-1) }}</small>
      <div v-if="error" role="alert">{{ error }}</div>
      <footer>
        <LButton type="button" :disabled="busy" @click="open=false">{{ t('common.cancel') }}</LButton>
        <LButton type="submit" variant="primary" icon="check" data-apply-platform :disabled="busy||!ready">{{ t('common.confirm') }}</LButton>
      </footer>
    </form>
  </LDialog>
</template>
<style scoped>
.scope-form { display:grid; gap:14px; width:min(400px,75vw); max-width:100%; grid-template-columns:minmax(0,1fr); }
.file,.loaders,footer,small { display:flex; gap:9px; align-items:center; }
.file span,small,[role=alert] { overflow-wrap:anywhere; }
.file :deep(svg),small :deep(svg) { flex:none; color:var(--l-accent); }
.loaders { justify-content:space-between; gap:8px; flex-wrap:wrap; }
.scope-form>label { display:grid; grid-template-columns:104px minmax(0,1fr); align-items:center; gap:8px; }
.scope-form>label :deep(.l-select) { min-width:0; }
.scope-form>label>span,small { color:var(--l-muted); }
[role=alert] { color:var(--l-danger); font-size:13px; }
footer { justify-content:flex-end; margin-top:6px; }
</style>
