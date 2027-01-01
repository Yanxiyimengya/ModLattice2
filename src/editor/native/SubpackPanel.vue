<script setup lang="ts">
import { makeProvider } from '../resources/selection';
import ResourceField from '../resources/ResourceField.vue';
import {computed,ref,shallowRef} from 'vue';
import {LButton,LDialog,LInput,LNumber,LPropertyGroup} from 'lattice-ui';
import {plugin,type Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {diagnostic,display,failure,t,type Text} from '../../../electron/i18n';
import {declarations,folderName,overrideSource,variantRoot,type SubpackRow} from '../../../electron/platforms/bedrock/native/subpacks';
import {patchSubpack,type SubpackEdit} from '../../../electron/platforms/bedrock/native/subpackEdits';
import type {Document} from '../documents';
import {icons} from '../libraryTree';

const props=defineProps<{session:string;doc:Document;manifest:unknown;catalog:Catalog;files:Document[]}>();
const emit=defineEmits<{replace:[doc:Document,before:string,after:string];resource:[path:string];copied:[path:string]}>();
const rp=computed(()=>props.catalog.roots.rp!);
const inventory=computed(()=>{
  const rows=new Map<string,{row?:SubpackRow;paths:{path:string;name:string;base:boolean}[];overrides:number}>();
  for (const row of declarations(props.manifest)) rows.set(row.folder_name,{row,paths:[],overrides:0});
  for (const entry of props.catalog.objects) {
    const file=entry.subpack;
    if (!file) continue;
    const value=rows.get(file.folder)??{paths:[],overrides:0};
    value.paths.push({path:entry.path,name:file.relative,base:file.replaces});
    if (file.replaces) value.overrides++;
    rows.set(file.folder,value);
  }
  return [...rows].map(([folder,info])=>({folder,...info}));
});
const visible=ref(false),busy=ref(false);
const action=ref<SubpackEdit['action']|'copy'>('add');
const folder=ref(''),name=ref(''),memoryTier=ref(0),source=ref('');
const revision=ref(0),known=ref(false);
const error=shallowRef<Text>();
const title=computed(()=>t(action.value==='copy'?'native.subpackCopy':action.value==='unlink'?'native.subpackUnlink':
  action.value==='update'?'native.subpackConfigure':'native.subpackAdd'));
const stale=computed(()=>props.doc.revision!==revision.value || props.doc.saving || props.doc.external || props.doc.readOnly);
const destination=computed(()=>variantRoot(rp.value,folder.value)+source.value);
const sourcePath=computed(()=>rp.value+source.value);
const choices=computed(()=>{
  const root=rp.value;
  const rows=props.catalog.objects.filter(e=>!e.subpack && e.path.startsWith(root) && overrideSource(e.path.slice(root.length)))
    .map(e=>({id:e.path.slice(root.length),name:e.editorName??e.path.slice(root.length),path:e.path,type:plugin(e.kind).label,icon:icons[e.kind]}));
  const map=new Map(rows.map(row=>[row.id,row]));
  const provider=makeProvider(rows.map(row=>({...row,kind:row.type,origin:'project' as const,aliases:[row.path]})));
  return {provider,map};
});
const exists=computed(()=>!!source.value && props.catalog.objects.some(e=>e.path.toLowerCase()===destination.value.toLowerCase()));
const pending=computed(()=>props.doc.dirty || props.files.some(d=>d.path===sourcePath.value && (d.dirty || d.saving || d.external)));
const disabled=computed(()=>busy.value || stale.value || !folderName(folder.value) ||
  (action.value==='copy' ? pending.value || exists.value || !choices.value.map.has(source.value)
    : action.value!=='unlink' && !name.value.trim()));
const search=ref(''),expanded=ref(''),limit=ref(25);
const shown=computed(()=>{
  const paths=inventory.value.find(g=>g.folder===expanded.value)?.paths??[];
  return search.value?paths.filter(r=>r.name.toLowerCase().includes(search.value.toLowerCase())):paths;
});
function toggle(value:string) {
  expanded.value=expanded.value===value?'':value;
  search.value='';
  limit.value=25;
}
function start(mode:typeof action.value,dir='',row?:SubpackRow) {
  action.value=mode;
  revision.value=props.doc.revision;
  folder.value=dir;
  name.value=typeof row?.name==='string'?row.name:dir;
  memoryTier.value=Number.isSafeInteger(row?.memory_tier)?row!.memory_tier:0;
  known.value=!!dir;
  source.value='';
  error.value=undefined;
  visible.value=true;
}
async function apply() {
  if (disabled.value || !props.doc.model) return;
  busy.value=true;
  try {
    const mode=action.value;
    if (mode==='copy') {
      const path=sourcePath.value,dir=folder.value;
      const hash=props.doc.disk.hash;
      const disk=await window.desktop.readDocument(props.session,path);
      const open=props.files.find(d=>d.path===path);
      if (pending.value || stale.value || path!==sourcePath.value || open && open.disk.hash!==disk.hash)
        throw failure('documents.changed');
      const file=await window.desktop.copySubpack(props.session,dir,path,disk.hash,hash);
      visible.value=false;
      emit('copied',file);
    } else {
      const edit:SubpackEdit=mode==='unlink'?{action:mode,folder:folder.value}:
        {action:mode,folder:folder.value,name:name.value.trim(),memoryTier:memoryTier.value};
      const before=props.doc.model.getValue();
      emit('replace',props.doc,before,patchSubpack(before,edit));
      expanded.value=folder.value;
      search.value='';
      visible.value=false;
    }
  } catch(e) {error.value=diagnostic(e);}
  finally {busy.value=false;}
}
</script>

<template>
  <LPropertyGroup :label="t('native.subpacks')">
    <div class="subpacks">
      <section v-for="group in inventory" :key="group.folder" :data-subpack-row="group.folder">
        <LButton class="folder" variant="subtle" :aria-expanded="expanded===group.folder" @click="toggle(group.folder)">
          <strong>{{ group.row?.name || group.folder }}</strong>
          <span>{{ group.paths.length }}</span>
        </LButton>
        <small v-if="group.row">{{ group.folder }} ({{ t('native.subpackLevel',{tier:group.row.memory_tier}) }})</small>
        <small v-else class="warning">{{ t('native.subpackUnknown',{folder:group.folder}) }}</small>
        <template v-if="expanded===group.folder">
          <small v-if="!group.paths.length">{{ t('native.subpackEmpty') }}</small>
          <template v-else>
            <small>{{ t('native.subpackCount',{overrides:group.overrides,extra:group.paths.length-group.overrides}) }}</small>
            <LInput v-if="group.paths.length>8" v-model="search" :label="t('native.subpackFind')" :placeholder="t('native.subpackSearch')"/>
            <div class="paths">
              <button v-for="p in shown.slice(0,limit)" :key="p.path" type="button" :data-subpack-file="p.path"
                :title="p.path" @click="emit('resource',p.path)">
                <span>{{ t(p.base?'native.subpackOverride':'native.subpackExtra') }}</span>{{ p.name }}
              </button>
              <LButton v-if="shown.length>limit" variant="subtle" @click="limit+=25">{{ t('native.more') }}</LButton>
            </div>
          </template>
          <div v-if="group.row" class="controls">
            <LButton data-subpack-copy :disabled="doc.dirty || doc.saving" @click="start('copy',group.folder,group.row)">{{ t('native.subpackCopy') }}</LButton>
            <LButton variant="subtle" data-subpack-update @click="start('update',group.folder,group.row)">{{ t('native.subpackConfigure') }}</LButton>
            <LButton variant="subtle" data-subpack-unlink @click="start('unlink',group.folder,group.row)">{{ t('native.subpackUnlink') }}</LButton>
          </div>
          <LButton v-else @click="start('add',group.folder)">{{ t('native.subpackRegister') }}</LButton>
          <small v-if="doc.dirty && group.row">{{ t('native.subpackSaved') }}</small>
        </template>
      </section>
      <LButton data-subpack-add icon="plus" @click="start('add')">{{ t('native.subpackAdd') }}</LButton>
    </div>
    <LDialog class="bedrock-edit" v-model="visible" :title="title" :close-on-backdrop="false">
      <form class="subpack-edit" @submit.prevent="apply">
        <template v-if="action==='copy'">
          <small>{{ t('native.subpackCopyHint') }}</small>
          <label>{{ t('native.subpackSelect') }}
            <LInput data-subpack-source v-model="source" :label="t('native.subpackSelect')" :readonly="busy"/>
          </label>
          <ResourceField v-if="choices.map.size" no-sub-inspector :provider="choices.provider" :label="t('native.subpackSearch')"
            :model-value="choices.map.has(source)?source:null" @update:model-value="source=$event??''"/>
          <small v-else>{{ t('native.subpackNoMatch') }}</small>
          <code>{{ destination }}</code>
          <small v-if="pending || exists" class="warning">{{ t(pending?'native.subpackSaved':'native.subpackExisting') }}</small>
        </template>
        <template v-else-if="action==='unlink'">
          <code>{{ folder }}</code>
          <small>{{ t('native.subpackUnlinkHint') }}</small>
        </template>
        <template v-else>
          <label>{{ t('native.subpackFolder') }}
            <LInput data-subpack-folder v-model="folder" :label="t('native.subpackFolder')" :readonly="known" :invalid="!!folder && !folderName(folder)"/>
          </label>
          <label>{{ t('native.subpackName') }}<LInput data-subpack-name v-model="name" :label="t('native.subpackName')"/></label>
          <label>{{ t('native.subpackTier') }}
            <LNumber v-model="memoryTier" :label="t('native.subpackTier')" :precision="0" :step="1" :min="0"/>
          </label>
          <code>{{ variantRoot(rp,folder) }}</code>
        </template>
        <small v-if="error || stale" role="alert" class="warning">{{ error?display(error):t('documents.changed') }}</small>
        <div class="l-dialog-actions">
          <LButton :disabled="busy" @click="visible=false">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" data-subpack-apply variant="primary" :disabled="disabled">{{ t(action==='copy'?'native.subpackCopy':'native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </LPropertyGroup>
</template>

<style scoped>
.subpacks,section,.subpack-edit{display:grid;grid-template-columns:minmax(0,1fr);gap:7px;font-size:12px}
.subpack-edit label{display:grid;grid-template-columns:84px minmax(0,1fr);align-items:center;gap:8px;min-width:0;font-size:12px;color:var(--l-text-2)}
.subpack-edit{gap:12px;width:100%;min-width:0}
section{padding:6px 0 9px;border-bottom:1px solid var(--l-line)}
.folder{justify-content:space-between;padding-inline:0;max-width:100%}
.folder strong{overflow:hidden;text-overflow:ellipsis}
.folder span{flex:none;color:var(--l-text-2);font-size:11px}
.controls{display:flex;gap:4px;align-items:center;flex-wrap:wrap}
.paths{max-height:220px;overflow:auto;display:grid;gap:2px}
.paths button{appearance:none;background:transparent;border:0;cursor:pointer;padding:4px;text-align:left;color:var(--l-text);font:11.5px/1.5 var(--l-mono);overflow-wrap:anywhere}
.paths button:hover{background:var(--l-hover)}
.paths button span{color:var(--l-accent);padding-right:7px}
small,code{color:var(--l-text-2);overflow-wrap:anywhere;line-height:1.5;font-size:11.5px}
code{font-family:var(--l-mono);user-select:text}
</style>
