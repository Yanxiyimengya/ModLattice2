<script setup lang="ts">
import {computed,nextTick,onMounted,ref,shallowRef,watch} from 'vue';
import {LButton,LDialog,LInput,LSelect} from 'lattice-ui';
import {t,diagnostic,display} from '../../electron/i18n';
import {gameVersion,runtimeVersion} from '../../electron/application/itemTargets';
import type {ScriptReference} from '../../electron/application/scriptHelp';
import {extension,indexTopics,kinds,platforms,type ReferenceContext,type Topic,type Kind,type Platform} from './model';
import ApiDetail from './ApiDetail.vue';

const props=defineProps<{context:ReferenceContext}>();
const emit=defineEmits<{close:[]}>();
const search=ref<InstanceType<typeof LInput>>(),content=ref<HTMLElement>(),list=ref<HTMLElement>();
const sdk=shallowRef<ScriptReference>();
const query=ref(''),kind=ref<Kind>('all'),platform=ref<Platform>('targets');
const chosen=ref(''),limit=ref(80),status=ref(''),sdkError=ref('');
const index=computed(()=>indexTopics(sdk.value?.entries??[]));
const results=computed(()=>index.value.filter(query.value,kind.value,platform.value));
const current=computed(()=>index.value.byKey.get(chosen.value)??results.value[0]);
const filters=computed(()=>kinds.map(value=>({value,label:t(`reference.${value}`)})));
const targets=computed(()=>platforms.map(value=>({value,label:t(`reference.${value}`)})));
const version=computed(()=>[...(['server','ui'] as const)].map(key=>{
  const pin=props.context.target[key],v=sdk.value?.[key];
  return (key==='ui'?'server-ui':'server')+' '+(v??'—')+' · '+(pin?t('reference.pinned'):t('reference.default'));
}).join('　'));
const history=ref<string[]>([]),cursor=ref(-1);
const stats=computed(()=>sdk.value?.entries.filter(e=>e.kind==='event'&&e.module==='@minecraft/server')??[]);
const position=computed(()=>results.value.findIndex(r=>r.key===current.value?.key));
const label=(row:Topic)=>extension(row.api)?'Java':t(`reference.${row.kind}`);
function remember(key:string){
  if(history.value[cursor.value]===key)return;
  history.value.splice(cursor.value+1);
  history.value.push(key);
  if(history.value.length>80)history.value.shift();
  cursor.value=history.value.length-1;
}
function scroll(){
  void nextTick(()=>{
    content.value?.scrollTo(0,0);
    const option=list.value?.querySelector<HTMLElement>('[aria-selected=true]');
    if(list.value?.contains(document.activeElement))option?.focus({preventScroll:true});
    option?.scrollIntoView({block:'nearest'});
  });
}
function choose(row:Topic,record=true){
  if(record&&current.value)remember(current.value.key);
  status.value='';
  chosen.value=row.key;
  if(record)remember(row.key);
  scroll();
}
function jump(key:string,record=true){
  const row=index.value.resolve(key);
  if(!row){status.value=t('reference.unavailable',{name:key});return;}
  if(record&&current.value)remember(current.value.key);
  if(!results.value.includes(row)||results.value.indexOf(row)>=limit.value){
    query.value=row.title;
    platform.value='targets';
    kind.value='all';
  }
  choose(row,false);
  if(record)remember(row.key);
}
function move(delta:number){
  const key=history.value[cursor.value+delta];
  if(key){cursor.value+=delta;jump(key,false);}
}
function arrow(delta:number){
  const pos=Math.max(0,Math.min(results.value.length-1,position.value+delta));
  if(pos>=limit.value)limit.value+=80;
  const row=results.value[pos];
  if(row)choose(row,false);
}
watch([query,kind,platform],()=>{
  chosen.value='';
  status.value='';
  limit.value=80;
  list.value?.scrollTo(0,0);
  content.value?.scrollTo(0,0);
},{flush:'sync'});
async function readSdk(){
  sdkError.value='';
  try{sdk.value=await window.desktop.scriptReference(props.context.target);}
  catch(e){sdkError.value=display(diagnostic(e));}
}
onMounted(async()=>{
  search.value?.focusAndSelect();
  await readSdk();
  if(!list.value)return;
  const word=props.context.symbol;
  if(word&&!query.value&&kind.value==='all'&&!chosen.value){
    const row=index.value.resolve(word);
    query.value=row?.title??word;
    if(row)choose(row,false);
  }
  if(current.value)remember(current.value.key);
});
</script>
<template>
  <LDialog :model-value="true" :title="t('commands.scriptHelp')" class="api-browser" @update:model-value="emit('close')">
    <div class="layout" @keydown.alt.left.prevent="move(-1)" @keydown.alt.right.prevent="move(1)" @keydown.ctrl.f.stop.prevent="search?.focusAndSelect()">
      <div class="tools">
        <LButton icon="chevronRight" class="back" variant="subtle" icon-only :disabled="cursor<=0" :label="t('reference.back')" @click="move(-1)"/>
        <LButton icon="chevronRight" variant="subtle" icon-only :disabled="cursor>=history.length-1" :label="t('reference.next')" @click="move(1)"/>
        <LInput ref="search" data-ref-search v-model="query" type="search" autofocus icon="search"
          :label="t('reference.search')" :placeholder="t('reference.search')" @keydown.down.prevent="arrow(1)" @keydown.up.prevent="arrow(-1)"
          @keydown.enter.prevent="current&&choose(current)"/>
        <LSelect v-model="kind" :options="filters" data-ref-kind :label="t('reference.kind')"/>
        <LSelect v-model="platform" :options="targets" data-ref-platform :label="t('reference.platform')"/>
      </div>
      <div v-if="status||sdkError||context.warning||sdk?.issues.length" role="alert" class="error">
        {{ status||sdkError||(context.warning?t('reference.pinWarning'):sdk?.issues.map(issue=>display(issue)).join(' ')) }}
        <LButton v-if="sdkError" icon="reset" variant="subtle" @click="readSdk">{{ t('reference.retry') }}</LButton>
      </div>
      <div class="panes">
        <aside>
          <small aria-live="polite">{{ !sdk&&!sdkError?t('reference.loading'):t('reference.results',{count:results.length}) }}</small>
          <div ref="list" class="results" role="listbox" :aria-label="t('guide.contents')" @keydown.down.prevent="arrow(1)" @keydown.up.prevent="arrow(-1)">
            <button v-for="row in results.slice(0,limit)" :key="row.key" :data-topic="row.key" role="option" class="entry"
              :tabindex="row===current?0:-1" :aria-selected="row===current" :title="row.title" @click="choose(row)">
              <small :class="{linked:row.api.java==='mapped'}">{{ label(row) }}</small><span>{{ row.title }}</span>
            </button>
            <LButton v-if="results.length>limit" variant="subtle" icon="chevronDown" @click="limit+=80">{{ t('reference.more') }}</LButton>
          </div>
        </aside>
        <article ref="content" tabindex="0" data-reference-content>
          <ApiDetail v-if="current" :key="current.key" :api="current.api" :index="index" :context="context" @jump="jump"/>
          <p v-else>{{ !sdk&&!sdkError?t('reference.loading'):t('reference.noResults') }}</p>
        </article>
      </div>
      <footer>
        <span v-if="context.scope">{{ t('reference.scope',{scope:t(`studio.scope.${context.scope}`)}) }} {{ context.loaders?.join(' / ') }}</span>
        <span>{{ 'Bedrock '+context.target.version }}　{{ version }}</span>
        <span>{{ 'Java '+gameVersion+' · ML '+runtimeVersion }}</span>
        <span v-if="stats.length">{{ t('reference.event') }} {{ stats.filter(e=>e.java==='mapped').length }}/{{ stats.length }}</span>
      </footer>
    </div>
  </LDialog>
</template>
<style scoped>
.api-browser{width:var(--dialog-workspace-width);overflow:hidden;}
.layout{display:flex;flex-direction:column;height:min(740px,calc(100dvh - 145px));font-size:13px;gap:10px;}
.tools{display:grid;grid-template-columns:auto auto minmax(0,1fr) minmax(120px,16%) minmax(140px,18%);align-items:center;gap:6px;padding-inline:3px;}
.back :deep(svg){transform:rotate(180deg);}
.error{color:var(--l-accent-amber);max-height:65px;overflow:auto;}
.panes{display:grid;grid-template-columns:clamp(230px,31%,340px) minmax(0,1fr);flex:1;min-height:0;border-block:1px solid var(--l-line);}
aside{display:flex;flex-direction:column;padding:10px 8px 10px 0;border-right:1px solid var(--l-line);min-height:0;}
aside>small{margin:0 0 6px 7px;}
.results,article{overflow:auto;min-width:0;overscroll-behavior:contain;scrollbar-gutter:stable;}
article{padding:16px 18px 32px 22px;}
footer{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--l-muted);}
.entry{display:flex;align-items:center;gap:9px;width:100%;border-radius:var(--l-radius);height:32px;background:transparent;text-align:left;padding:0 8px;color:var(--l-text-2);font-size:13px;}
.entry span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.entry small{color:var(--l-muted);flex:none;min-width:30px;font-size:11px;}
.entry .linked{color:var(--l-accent-teal);}
.entry:hover{background:var(--l-bg);}
.entry[aria-selected=true]{background:color-mix(in srgb,var(--l-accent) 16%,transparent);color:var(--l-text);box-shadow:inset 2px 0 var(--l-accent);}
@media(max-width:850px){
  .tools{grid-template-columns:auto auto minmax(0,1fr) minmax(0,1fr) minmax(0,1fr);}
  .tools [data-ref-search]{grid-column:3 / -1;}
  .tools [data-ref-kind]{grid-column:1 / 4;}
  .tools [data-ref-platform]{grid-column:4 / -1;}
  .panes{grid-template-columns:minmax(158px,32%) minmax(0,1fr);}
  article{padding-inline:12px;}
}
</style>
