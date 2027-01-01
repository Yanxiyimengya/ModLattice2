<script setup lang="ts">
import {computed,reactive,ref,shallowRef,watch} from 'vue';
import {LButton,LCheckbox,LDialog,LIcon,LInput,LSelect} from 'lattice-ui';
import {t,msg,display,type Text} from '../../electron/i18n';
import {localeTag,validTextKey} from '../../electron/kernel/localization';
import type {ProjectLocalizationView,ProjectTranslationRow,ProjectLocalizationUpdate,ProjectLanguageAction,ProjectLanguageReview} from '../../electron/application/localization';
import type {TranslationCsv} from '../../electron/platforms/bedrock/translationCsv';
import type {Catalog} from '../../electron/platforms/bedrock/bedrock';
import SettingsWindow from '../settings/SettingsWindow.vue';
import TranslationImport from './TranslationImport.vue';
import {errorMessage} from '../start/projects';
import type {Document} from './documents';

const props=defineProps<{session:string;catalog:Catalog;files:Document[];refresh:()=>Promise<void>;
  reload:(doc:Document)=>Promise<void>;closeDocument:(doc:Document)=>Promise<boolean>}>();
const opened=ref(false),busy=ref(false),importing=ref(false),removing=ref(''),error=ref<Text>('');
const query=ref(''),locale=ref(''),filter=ref(''),typeFilter=ref(''),fieldFilter=ref(''),custom=ref(''),missing=ref(false),editing=ref('');
const limit=ref(80),scroll=ref<HTMLElement>();
const filterOpen=ref(false),details=ref(new Set<string>());
const rowIcon=(kind?:string)=>kind==='block'?'vector3':kind==='item'?'layers':kind==='entity'?'eye':'file';
function toggleRow(id:string){
  if(details.value.has(id))details.value.delete(id);
  else details.value.add(id);
}
const base=shallowRef<ProjectLocalizationView>();
const draftRows=ref<ProjectTranslationRow[]>([]);
const locales=ref<string[]>([]);
const changes=reactive(new Map<string,ProjectLocalizationUpdate['cells'][number]>());
const syncReview=shallowRef<ProjectLanguageReview>();
const rows=computed(()=>[...draftRows.value,...(base.value?.rows??[])]);
const byId=computed(()=>new Map(rows.value.map(r=>[r.id,r])));
const primary=computed(()=>locales.value.includes('en-US')?'en-US':locales.value[0]??'en-US');
const columns=computed(()=>filter.value?[filter.value]:locales.value);
const removed=computed(()=>(base.value?.locales??[]).filter(l=>!locales.value.includes(l)));
const dirty=computed(()=>opened.value&&!!base.value&&(changes.size>0||draftRows.value.length>0||
  removed.value.length>0||locales.value.length!==base.value.locales.length));
const locked=computed(()=>busy.value||!base.value);
const supported=['en-US','zh-CN','zh-TW','ja-JP','ko-KR','en-GB','de-DE','es-ES','es-MX','fr-FR','fr-CA','it-IT','pt-BR','pt-PT',
  'ru-RU','nl-NL','bg-BG','cs-CZ','da-DK','el-GR','fi-FI','hu-HU','id-ID','nb-NO','pl-PL','sk-SK','sv-SE','tr-TR','uk-UA'];
const localeName=(code:string)=>{
  try{return new Intl.DisplayNames([document.documentElement.lang||'zh-CN'],{type:'language'}).of(code)??'';}
  catch{return '';}
};
const option=(value:string)=>({value,label:(value+' '+localeName(value)).trim()});
const localeOptions=computed(()=>[...new Set([...supported,...(base.value?.locales??[]),...locales.value])].map(value=>({...option(value),disabled:locales.value.includes(value)})));
const filterOptions=computed(()=>[{value:'',label:t('settings.allLanguages')},...locales.value.map(option)]);
const kindLabel=(k:string)=>k==='item'?t('localization.itemType'):k==='block'?t('localization.blockType'):
  k==='entity'?t('localization.entityType'):k==='custom'?t('localization.customType'):k;
const fieldLabel=(k:string)=>k==='displayName'?t('localization.displayName'):k==='spawnEggName'?t('localization.spawnEggName'):k;
const types=computed(()=>[{value:'',label:t('localization.allTypes')},...new Set(rows.value.flatMap(r=>r.bindings.length?r.bindings.map(b=>b.kind):['custom']))].map(o=>typeof o==='string'?{value:o,label:kindLabel(o)}:o));
const fields=computed(()=>[{value:'',label:t('localization.allFields')},...new Set(rows.value.flatMap(r=>r.bindings.map(b=>b.field)))].map(o=>typeof o==='string'?{value:o,label:fieldLabel(o)}:o));
const token=(row:string,code:string)=>row+'/'+code;
function value(row:ProjectTranslationRow,code:string){
  const changed=changes.get(token(row.id,code));
  if(changed)return changed.value;
  const literal=code===primary.value?row.bindings.find(b=>b.literal!==undefined)?.literal:undefined;
  return literal??row.values[code]??'';
}
function edit(row:ProjectTranslationRow,code:string,text:string){
  if(row.locked||locked.value)return;
  changes.set(token(row.id,code),{row:row.id,locale:code,value:text});
}
const shown=computed(()=>{
  const needle=query.value.trim().toLowerCase();
  return rows.value.filter(row=>{
    if(row.id===editing.value)return true;
    if(typeFilter.value&&(typeFilter.value==='custom'?row.bindings.length!==0:!row.bindings.some(b=>b.kind===typeFilter.value)))return false;
    if(fieldFilter.value&&!row.bindings.some(b=>b.field===fieldFilter.value))return false;
    if(missing.value&&!columns.value.some(l=>!value(row,l).trim()))return false;
    return !needle||[row.key,...row.bindings.flatMap(b=>[b.identifier,b.name,b.field]),...columns.value.map(l=>value(row,l)),
      ...(row.native??[]).map(n=>n.key)].some(v=>v.toLowerCase().includes(needle));
  });
});
const aliases=computed(()=>{
  const map=new Map<string,ProjectTranslationRow[]>();
  for(const row of rows.value){
    const keys=new Set([row.key,row.id,...row.bindings.map(b=>b.kind+'.'+b.identifier+'.'+b.field),...(row.native??[]).map(n=>n.key)]);
    for(const key of keys)map.set(key,[...map.get(key)??[],row]);
  }
  return map;
});
const csvKeys=computed(()=>[...aliases.value].filter(([,r])=>r.length===1).map(([key])=>key));
function csvValue(key:string,code:string){
  const found=aliases.value.get(key);
  return found?.length===1?value(found[0]!,code):'';
}
watch([query,filter,typeFilter,fieldFilter,missing],()=>{limit.value=80;scroll.value?.scrollTo(0,0);});
function nextLocale(){locale.value=localeOptions.value.find(o=>!o.disabled)?.value??'';}
async function show(key=''){
  if(opened.value)return;
  opened.value=true;busy.value=true;error.value='';
  const session=props.session;
  try{
    const result=await window.desktop.projectLocalization(session);
    if(props.session!==session||!opened.value)return;
    load(result,key);
  }catch(reason){error.value=errorMessage(reason);}
  finally{busy.value=false;}
}
function load(result:ProjectLocalizationView,key=''){
  filterOpen.value=false;details.value.clear();
  base.value=result;locales.value=[...result.locales];draftRows.value=[];changes.clear();
  syncReview.value=undefined;query.value=key;filter.value=typeFilter.value=fieldFilter.value=custom.value=editing.value=removing.value='';
  missing.value=importing.value=false;limit.value=80;error.value='';nextLocale();
}
watch(()=>props.session,()=>{opened.value=false;base.value=undefined;changes.clear();draftRows.value=[];});
const syncLabel=(action:ProjectLanguageAction)=>t(action==='sync'?'native.langSync':action==='undoSync'?'native.langUndo':'native.langRedo');
function pendingNative(){
  // Translation saves can convert a literal name in its original resource.
  const touched=new Set([...changes.values()].flatMap(c=>(byId.value.get(c.row)?.bindings??[]).map(b=>b.identifier)));
  return props.files.find(d=>(/(^|\/)texts\//.test(d.path)||props.catalog.objects.some(e=>e.path===d.path&&e.id&&touched.has(e.id)))&&
    (d.dirty||d.external||d.saving));
}
async function sync(action:ProjectLanguageAction='sync',stamp?:string){
  if(locked.value||dirty.value)return;
  const pending=pendingNative();if(pending){error.value=msg('errors.file',{path:pending.path,reason:msg('localization.pending')});return;}
  busy.value=true;error.value='';
  try{
    const review=await window.desktop.projectLanguageSync(props.session,action,stamp);
    if(!stamp){syncReview.value=review;return;}
    syncReview.value=undefined;await props.refresh();
    for(const doc of [...props.files]){
      const row=review.files.find(f=>f.path===doc.path);if(!row||doc.dirty)continue;
      if(row.operation==='remove')await props.closeDocument(doc);else await props.reload(doc);
    }
    load(await window.desktop.projectLocalization(props.session));
  }catch(reason){syncReview.value=undefined;error.value=errorMessage(reason);}
  finally{busy.value=false;}
}
function addLocale(){
  if(locked.value||!locale.value||locales.value.includes(locale.value))return;
  if(locales.value.length>=100)return error.value=msg('localization.csvCap');
  locales.value.push(locale.value);filter.value='';nextLocale();error.value='';
}
function draft(key:string){
  const row:ProjectTranslationRow={id:crypto.randomUUID(),key,bindings:[],values:{}};
  draftRows.value.unshift(row);return row;
}
function validKey(key:string){return validTextKey(key)&&!/[\s=#]/.test(key);}
function addKey(){
  const key=custom.value.trim();
  if(!validKey(key)||aliases.value.has(key))return error.value=msg('localization.invalidKey');
  const row=draft(key);edit(row,primary.value,'');
  query.value=custom.value=error.value=typeFilter.value=fieldFilter.value='';scroll.value?.scrollTo(0,0);
}
function removeLocale(){
  const code=removing.value;
  if(locales.value.length<=1||!code)return;
  locales.value=locales.value.filter(l=>l!==code);
  for(const [id,c] of changes)if(c.locale===code)changes.delete(id);
  // A new key with no other cell is still a draft: keep it in the new primary locale.
  for(const row of draftRows.value)if(!locales.value.some(l=>changes.has(token(row.id,l))))edit(row,primary.value,'');
  filter.value=removing.value=error.value='';locale.value=code;scroll.value?.scrollTo(0,0);
}
function merge(data:TranslationCsv){
  // Ambiguous native aliases from different members must never fan out.
  for(const key of new Set([...data.keys,...data.cells.map(c=>c.key)])){
    const found=aliases.value.get(key);
    if(found&&(found.length!==1||found[0]!.locked)){error.value=msg('localization.ambiguous');importing.value=false;return;}
  }
  for(const code of data.locales)if(!locales.value.includes(code))locales.value.push(code);
  const mapped=new Map<string,ProjectTranslationRow>();
  for(const key of data.keys){
    const found=aliases.value.get(key)?.[0];mapped.set(key,found??draft(key));
  }
  for(const c of data.cells){
    const row=mapped.get(c.key)??aliases.value.get(c.key)?.[0];
    if(row)edit(row,c.locale,c.value);
  }
  for(const row of draftRows.value)if(!locales.value.some(l=>changes.has(token(row.id,l))))edit(row,primary.value,'');
  filter.value=query.value=typeFilter.value=fieldFilter.value=error.value='';
  missing.value=importing.value=false;nextLocale();scroll.value?.scrollTo(0,0);
}
function discard(){if(busy.value)return;opened.value=false;changes.clear();draftRows.value=[];}
async function save():Promise<Text|undefined>{
  if(!dirty.value||!base.value)return;
  if(locked.value)return error.value||msg('workbench.busy');
  const pending=pendingNative();if(pending)return error.value=msg('errors.file',{path:pending.path,reason:msg('localization.pending')});
  busy.value=true;
  try{
    const changed=await window.desktop.saveProjectLocalization(props.session,{
      revision:base.value.revision,locales:[...locales.value],newKeys:draftRows.value.map(r=>({id:r.id,key:r.key})),
      cells:[...changes.values()].map(c=>({...c})),
    });
    changes.clear();draftRows.value=[];opened.value=false;
    await props.refresh();
    for(const doc of [...props.files]){
      if(doc.dirty||!changed.includes(doc.path))continue;
      if(removed.value.some(l=>doc.path.endsWith('/'+l.replace('-','_')+'.lang')))await props.closeDocument(doc);
      else await props.reload(doc);
    }
  }catch(reason){return error.value=errorMessage(reason);}
  finally{busy.value=false;}
}
defineExpose({show,busy,dirty,save,prefix:computed(()=>t('localization.table'))});
</script>

<template>
  <SettingsWindow :model-value="opened" v-model:query="query" :title="t('commands.localize')"
    class="language-dialog translation" :placeholder="t('localization.search')"
    @update:model-value="v=>{if(!v&&!dirty)discard();else if(!v)error=msg('localization.unsaved')}">
    <template #filters>
      <LButton data-locale-filters variant="subtle" icon="sliders" icon-only :label="t('localization.filters')"
        :aria-expanded="filterOpen" :class="{active:filterOpen||missing||typeFilter||fieldFilter||filter}" @click="filterOpen=!filterOpen"/>
      <form class="languages" @submit.prevent="addLocale">
        <LSelect v-model="locale" :label="t('localization.code')" :options="localeOptions" :disabled="locked"/>
        <LButton type="submit" icon="plus" icon-only :label="t('localization.addLanguage')" :disabled="locked||!locale||locales.includes(locale)"/>
      </form>
      <LButton data-language-sync variant="subtle" icon="reset" icon-only :label="syncLabel('sync')" :disabled="locked||dirty" :title="dirty?t('native.langNotSaved'):syncLabel('sync')" @click="sync()"/>
      <LButton class="import-csv" variant="subtle" icon="file" icon-only :label="t('localization.csv')" :disabled="locked" @click="importing=true"/>
    </template>
    <template #content>
      <div v-if="filterOpen" class="filters">
        <LSelect v-model="typeFilter" data-localization-type class="language-filter" :label="t('library.type')" :options="types"/>
        <LSelect v-model="fieldFilter" class="language-filter" :label="t('localization.field')" :options="fields"/>
        <LSelect v-model="filter" data-localization-language-filter class="language-filter" :label="t('localization.filter')" :options="filterOptions"/>
        <LCheckbox v-model="missing" :label="t('localization.missing')"/>
      </div>
      <div ref="scroll" class="scroll">
        <table data-project-localization>
          <thead><tr>
            <th>{{ t('localization.resource') }}</th>
            <th v-for="l in columns" :key="l" :data-locale="l.replace('-','_')">
              <div class="heading">
                <span v-if="l===primary" role="img" class="primary-locale" :aria-label="t('localization.primary')"><LIcon name="star" :title="t('localization.primary')"/></span>
                <span :title="l">{{ localeName(l)||l }}</span>
                <LButton v-if="locales.length>1" class="delete-language" icon="trash" icon-only variant="subtle"
                  :label="t('localization.remove',{code:l})" :disabled="locked" @click="removing=l"/>
              </div>
            </th>
          </tr></thead>
          <tbody>
            <tr v-for="row in shown.slice(0,limit)" :key="row.id" :data-localization-row="row.id" :data-localization-key="row.key">
              <td>
                <div class="resource-cell">
                  <LIcon :name="rowIcon(row.bindings[0]?.kind)" :title="kindLabel(row.bindings[0]?.kind??'custom')"/>
                  <div class="resource-name">
                    <div v-for="b in row.bindings" :key="b.resource+'/'+b.field" :title="b.identifier">
                      {{ b.name }} <small v-if="b.field!=='displayName'">{{ fieldLabel(b.field) }}</small>
                    </div>
                    <div v-if="!row.bindings.length" :title="row.key">{{ row.key }}</div>
                  </div>
                  <LButton variant="subtle" icon-only icon="info" :label="t('localization.nativeKeys')" :aria-expanded="details.has(row.id)"
                    @click="toggleRow(row.id)"/>
                </div>
                <div v-if="details.has(row.id)" class="native-keys">
                  <code>{{ row.key }}</code>
                  <div v-for="b in row.bindings" :key="b.resource+'/'+b.field">{{ kindLabel(b.kind) }} {{ fieldLabel(b.field) }}<code>{{ b.identifier }}</code></div>
                  <div v-for="n in row.native" :key="n.location+n.key"><code>{{ n.key }}</code><small>{{ n.location }}</small></div>
                </div>
              </td>
              <td v-for="l in columns" :key="l">
                <LInput :label="l+' '+row.key" :model-value="value(row,l)" :placeholder="t('localization.placeholder')"
                  :disabled="locked||row.locked" @focusin="editing=row.id" @focusout="editing=''" @update:model-value="edit(row,l,$event)"/>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="!shown.length&&!busy">{{ missing?t('localization.noMissing'):query?t('localization.noResults'):t('localization.empty') }}</p>
        <LButton v-if="shown.length>limit" icon="chevronDown" @click="limit+=80">{{ t('localization.load') }}</LButton>
      </div>
      <p v-if="error" role="alert">{{ display(error) }}</p>
    </template>
    <template #footer>
      <form class="add-key" @submit.prevent="addKey">
        <LInput v-model="custom" :label="t('localization.newKey')" :placeholder="t('localization.custom')" :disabled="locked"/>
        <LButton type="submit" icon="plus" icon-only :label="t('localization.addKey')" :disabled="locked||!custom.trim()"/>
      </form>
      <LButton :disabled="busy" :icon="dirty?'reset':'close'" @click="discard">{{ dirty?t('localization.discard'):t('common.close') }}</LButton>
      <LButton :disabled="locked||!dirty" icon="save" variant="primary" @click="save">{{ t('commands.save') }}</LButton>
    </template>
  </SettingsWindow>
  <LDialog v-if="syncReview" :model-value="true" class="bedrock-edit" :close-on-backdrop="false"
    :title="syncLabel(syncReview.action)" @update:model-value="!busy&&(syncReview=undefined)">
    <div data-locale-review class="sync-review">
      <p>{{ t(syncReview.action==='sync'?'native.langSyncNote':'native.langSyncRevert') }}</p>
      <p v-if="!syncReview.files.length">{{ t('native.langSynced') }}</p>
      <div v-else><div v-for="row in syncReview.files" :key="row.path" class="sync-row">
        <span>{{ t(row.operation==='create'?'agent.newFile':row.operation==='remove'?'native.langRemove':'agent.updateFile') }}</span><code>{{ row.path }}</code>
      </div></div>
      <code>{{ syncReview.locales.join(', ') }}</code>
    </div>
    <div class="l-dialog-actions">
      <LButton v-if="syncReview.available&&syncReview.action==='sync'" data-sync-reverse variant="subtle" :disabled="busy"
        @click="sync(syncReview.available)">{{ syncLabel(syncReview.available) }}</LButton>
      <LButton :disabled="busy" @click="syncReview=undefined">{{ t('common.close') }}</LButton>
      <LButton v-if="syncReview.files.length" data-sync-apply :disabled="busy"
        :variant="syncReview.action==='undoSync'?'danger':'primary'" @click="sync(syncReview.action,syncReview.stamp)">{{ syncLabel(syncReview.action) }}</LButton>
    </div>
  </LDialog>
  <TranslationImport v-if="importing" :locales="locales" :project-locales="base?.locales??[]" :keys="csvKeys" :value="csvValue"
    @cancel="importing=false" @merge="merge"/>
  <LDialog v-if="removing" :model-value="true" class="remove-language" :close-on-backdrop="false"
    :title="t('localization.remove',{code:removing})" @update:model-value="removing=''">
    <p>{{ t('localization.removeCount',{count:rows.filter(row=>value(row,removing).trim()).length}) }}</p>
    <p>{{ t('localization.removeProject') }}</p>
    <div class="l-dialog-actions">
      <LButton @click="removing=''">{{ t('common.cancel') }}</LButton>
      <LButton icon="trash" variant="danger" @click="removeLocale">{{ t('common.delete') }}</LButton>
    </div>
  </LDialog>
</template>

<style scoped>
.language-dialog { width: min(clamp(680px, 72vw, 1320px), calc(100vw - var(--l-dialog-margin) * 2)); }
.language-dialog :deep(.settings-panel) { display: flex; flex-direction: column; gap: 9px; }
.language-dialog :deep(.l-icon), .remove-language :deep(.l-icon) { width: 19px; height: 19px; flex: none; }
.language-dialog :deep(.settings-toolbar) { gap:6px; flex-wrap:wrap; }
.language-dialog :deep(.settings-toolbar > .l-field) { flex:1 1 170px; }
.filters { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.language-filter { flex:1 1 135px; min-width:0; }
.active { background:var(--l-accent-soft); color:var(--l-accent); }
form, .heading { display: flex; gap: 8px; align-items: center; min-width: 0; }
.languages .l-select { min-width:0; flex:1; }
.languages { flex:0 1 245px; gap:4px; padding-left:10px; border-left:1px solid var(--l-line); }
.heading small.table-warning {color:var(--l-accent-amber)}
.sync-review {display:grid;gap:10px;font-size:12px;line-height:1.6;min-width:0}
.sync-review>div {max-height:30vh;overflow:auto}
.sync-review code {overflow-wrap:anywhere;user-select:text}
.sync-row {display:grid;grid-template-columns:minmax(78px,.6fr) minmax(0,1fr);gap:10px;border-top:1px solid var(--l-line);padding:5px 0}
.sync-row span {color:var(--l-text-2)}
[data-sync-reverse] {margin-right:auto}
.add-key { flex: 1; margin-right: auto; }
.add-key .l-field { flex: 1; max-width: 270px; min-width: 0; }
.language-dialog .add-key .l-button:last-child { min-width:var(--l-control-h); }
.scroll { overflow: auto; flex: 1; min-height: 90px; border: 1px solid var(--l-line); border-radius: var(--l-radius); }
table { border-spacing: 0; width: 100%; background: var(--canvas); }
th, td { text-align: left; padding: 5px 9px; border-bottom: 1px solid var(--l-line); }
th { position: sticky; top: 0; font-weight: 500; height: 41px; z-index: 2; background: var(--strip); }
th:first-child, td:first-child { position: sticky; left: 0; min-width: 185px; width: 27%; border-right: 1px solid var(--l-line); }
th:first-child { z-index: 3; }
td:first-child { z-index: 1; background: var(--l-surface); color: var(--l-text-2); font: 12px var(--l-mono); user-select: text; overflow-wrap: anywhere; }
.heading { min-width: 172px; white-space: nowrap; }
th[data-locale]:not(:last-child), td:not(:first-child,:last-child) { border-right: 1px solid var(--l-line); }
.primary-locale { display: inline-flex; color: var(--l-accent); }
.heading small, .hint { color: var(--l-text-2); font-size: 12px; }
.delete-language { margin-left:auto; color:var(--l-text-2); }
.delete-language:hover, .delete-language:focus-visible { color: var(--l-danger); }
td .l-field { min-width: 176px; width: 100%; --l-control-h: 28px; }
td :deep(input::placeholder) { color: var(--l-accent-amber); }
.scroll p { padding: 24px; text-align: center; color: var(--l-text-2); }
.remove-language { width: var(--l-dialog-md); overflow-wrap: anywhere; }
.remove-language p + p { margin-top: 8px; }
@media (max-width: 730px) {
  .languages strong, .languages > .l-icon { display: none; }
  .language-dialog :deep(.settings-footer) { flex-wrap: wrap; }
  .add-key { min-width: 160px; }
  th:first-child, td:first-child { min-width: 132px; }
}

.resource-cell{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:7px}
.resource-cell .l-button {color:var(--l-text-2)}
.resource-cell .l-button[aria-expanded=true]{color:var(--l-accent)}
.resource-name{color:var(--l-text);font-family:var(--l-font,system-ui);font-size:13px;min-width:0}
.resource-name>div{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:clamp(90px,18vw,205px)}
.native-keys{display:grid;gap:6px;font:11px var(--l-mono);color:var(--l-text-2);white-space:normal;max-width:240px;padding:4px}
.native-keys div{display:grid;gap:2px;overflow-wrap:anywhere}
</style>
