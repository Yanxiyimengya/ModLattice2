<script setup lang="ts">
import {array,read,record,text} from '../../electron/serialization/values';
import {computed,ref,shallowRef,watch} from 'vue';
import {LButton,LPropertyGroup,LPropertyRow,LSelect,LSwitch} from 'lattice-ui';
import {documentJson,patch,type Catalog} from '../../electron/platforms/bedrock/bedrock';
import {availableModules,resolveModules} from '../../electron/platforms/bedrock/compatibility/modules';
import type {Target} from '../../electron/platforms/bedrock/compatibility/target';
import {t,display,failure} from '../../electron/i18n';
import {errorMessage} from '../start/projects';
import {InspectorIssue} from './inspectorFeedback';
import type {Document,useDocuments} from './documents';
const props=defineProps<{doc:Document;project:Target;session:string;docs:ReturnType<typeof useDocuments>;catalog:Catalog}>();
const emit=defineEmits<{open:[path:string];save:[]}>();
const bp=computed(()=>props.catalog.roots.bp!);
const path=computed(()=>bp.value+'manifest.json');
const address=(file:string)=>props.catalog.entries?.find(f=>f.path===file)?.virtualPath??file;
const manifestPath=computed(()=>address(path.value));
const scriptPath=(file:string)=>{
  const source=props.catalog.objects.find(o=>o.kind==='script'&&o.path.replace(/\.ts$/,'.js')===bp.value+file);
  return source?.virtualPath??(file?'/'+file:file);
};
const entry=computed(()=>props.doc.path.slice(bp.value.length).replace(/\.ts$/,'.js'));
const platform=computed(()=>props.catalog.platforms?.find(r=>r.path===props.doc.path));
const java=computed(()=>platform.value?.scope==='java');
const draft=computed(()=>props.docs.files.find(d=>d.path===path.value));
const disk=shallowRef<{content:string;hash:string}>();
const names=ref<string[]>([]),issue=ref(''),scanError=ref(''),busy=ref(false);
const versions=ref<Record<string,string>>({});
const add=ref(false);
const scripts=computed(()=>props.catalog.objects.filter(o=>o.kind==='script'&&!o.path.endsWith('.d.ts')).map(o=>o.path.slice(bp.value.length).replace(/\.ts$/,'.js')));
watch([manifestPath,()=>props.catalog,java],async([file],_,cleanup)=>{
  if(java.value)return;
  let stale=false;cleanup(()=>stale=true);
  try{const result=await window.desktop.readDocument(props.session,file);if(!stale){disk.value=result;issue.value='';}}
  catch(error){if(!stale){disk.value=undefined;issue.value=display(errorMessage(error));}}
},{immediate:true});
watch([()=>props.doc.revision,java],(_,__,cleanup)=>{
  if(java.value)return;
  let stale=false;
  const id=setTimeout(async()=>{
    try{
      const imported=await window.desktop.scriptImports(props.session,props.doc.model!.getValue());
      if(!stale){names.value=imported;scanError.value='';}
    }catch(error){if(!stale)scanError.value=display(errorMessage(error));}
  },150);
  cleanup(()=>{stale=true;clearTimeout(id);});
},{immediate:true});
const raw=computed(()=>{void draft.value?.revision;return draft.value?.model?.getValue()??disk.value?.content.replace(/^\uFEFF/,'');});
const manifest=computed(()=>{
  try{
    const m=documentJson(path.value,raw.value??'');
    if(Array.isArray(m.modules)&&(m.dependencies===undefined||Array.isArray(m.dependencies)))return m;
  }catch{}
});
const entries=computed(()=>array(manifest.value?.modules).flatMap((m,i)=>{
  const entry=text(read(m,'entry'))??'';
  return read(m,'type')==='script'?[{index:i,path:entry,missing:!scripts.value.includes(entry)}]:[];
}));
const active=computed(()=>entries.value.some(e=>e.path===entry.value));
const implicit=computed(()=>!entries.value.length&&scripts.value.includes('scripts/main.js'));
const deps=computed(()=>array(manifest.value?.dependencies));
const rows=computed(()=>{
  const required=new Set(names.value);
  if(required.delete('@modlattice/core')||required.has('@minecraft/server-ui')||implicit.value||add.value)required.add('@minecraft/server');
  return [...new Set([...required,'@minecraft/server','@minecraft/server-ui'])].map(name=>{
    const index=deps.value.findIndex(d=>read(d,'module_name')===name);
    const current=text(read(deps.value,index,'version'));
    const options=availableModules(props.project,name);
    const selected=versions.value[name]??current??(required.has(name)?options.find(v=>!v.includes('-')):'');
    return {name,index,current,selected,required:required.has(name),options:[...new Set([...(current?[current]:[]),...options])].map(value=>({value,label:value,disabled:!options.includes(value)}))};
  });
});
const proposal=computed(()=>{
  const changes=rows.value.filter(r=>r.selected&&r.selected!==r.current);
  const out=deps.value.slice();
  for(const r of changes){
    if(r.index<0)out.push({module_name:r.name,version:r.selected});
    else out[r.index]={...record(out[r.index]),version:r.selected};
  }
  const errors=resolveModules(props.project,out).issues.filter(i=>!i.warning);
  return {changes,errors};
});
const changed=computed(()=>proposal.value.changes.length||add.value&&!active.value);
const locked=computed(()=>busy.value||!manifest.value||!!proposal.value.errors.length||
  !!draft.value?.external||!!draft.value?.saving||!!draft.value?.readOnly||!!props.doc.external);
const history=computed(()=>{
  const d=draft.value;
  void d?.revision;
  if(!d?.model||d.external||d.readOnly)return;
  const undo=d.model.canUndo(),redo=d.model.canRedo();
  if(undo||redo)return {undo,redo};
});
watch([entry,implicit,active,()=>entries.value.length],()=>{
  add.value=!active.value&&!entries.value.length&&(!implicit.value||entry.value==='scripts/main.js');
},{immediate:true});
async function apply(replace?:number){
  if(!raw.value||!manifest.value||locked.value)return;
  const source=raw.value;
  const baseline=draft.value?.disk.hash??disk.value?.hash;
  if(!baseline)return;
  let next=source;
  busy.value=true;
  try{
    const put=(keys:(string|number)[],value:unknown)=>next=patch(next,keys,value,path.value);
    let length=deps.value.length;
    for(const row of proposal.value.changes){
      if(row.index<0)put(['dependencies',length++],{module_name:row.name,version:row.selected});
      else put(['dependencies',row.index,'version'],row.selected);
    }
    if(replace!==undefined)put(['modules',replace,'entry'],entry.value);
    else if(add.value&&!active.value){
      let n=manifest.value.modules.length;
      // Materializing another entry must not disable the implicit main.
      for(const file of new Set([...(implicit.value?['scripts/main.js']:[]),entry.value]))
        put(['modules',n++],{type:'script',language:'javascript',entry:file,version:[1,0,0],uuid:crypto.randomUUID()});
    }
    await props.docs.editRelated(path.value,baseline,text=>{
      if(text!==source||draft.value?.saving)throw failure('documents.changed');
      return next;
    });
    versions.value={};add.value=false;issue.value='';
    emit('save');
  }catch(error){issue.value=display(errorMessage(error));}
  finally{busy.value=false;}
}
</script>
<template>
  <section class="script-setup" data-script-setup>
    <template v-if="java">
      <LPropertyRow :label="t('studio.scope.platform')">
        {{ t('studio.scope.java') }} {{ platform?.loaders?.join(' / ') }}
      </LPropertyRow>
      <LPropertyRow :label="t('documents.path')"><code>{{ address(doc.path) }}</code></LPropertyRow>
    </template>
    <LPropertyGroup v-else :label="t('scriptPanel.modules')">
      <LPropertyRow :label="t('scriptPanel.entries')" :title="platform ? t('reference.scope',{scope:t(`studio.scope.${platform.scope}`)}) : undefined">
        <div v-for="item in entries" :key="item.index" class="entry">
          <code :class="{missing:item.missing}">{{scriptPath(item.path) || t('scriptPanel.missing')}}</code>
          <LButton v-if="item.missing&&!active" :disabled="locked" @click="apply(item.index)">{{t('scriptPanel.switch')}}</LButton>
          <small v-else-if="item.missing && item.path" class="missing">{{t('scriptPanel.missing')}}</small>
        </div>
        <code v-if="implicit" class="entry" :title="t('scriptPanel.implicit')">{{scriptPath('scripts/main.js')}}</code>
        <small v-else-if="!entries.length">{{t('scriptPanel.none')}}</small>
      </LPropertyRow>
      <LPropertyRow v-if="!active" :label="t('scriptPanel.register')" :title="address(doc.path)">
        <LSwitch v-model="add" hide-label data-script-entry :label="t('scriptPanel.register')"/>
      </LPropertyRow>
      <LPropertyRow v-for="r in rows" :key="r.name" :label="r.name.replace(/^@minecraft\//,'')" :title="r.name" :data-script-module="r.name">
        <LSelect v-if="r.options.length" :label="r.name" :options="[{label:t('scriptPanel.empty'),value:'',disabled:!!r.current},...r.options]"
          :model-value="r.selected||''" @update:model-value="v=>versions[r.name]=v"/>
        <small v-else>{{t('scriptPanel.unavailable')}}</small>
      </LPropertyRow>
      <InspectorIssue v-for="(error,i) in proposal.errors" :key="i" :message="display(error.reason)"/>
      <InspectorIssue v-if="issue||scanError||!manifest&&disk" :message="issue||scanError||t('inspector.checkJson')"/>
      <LButton v-if="changed" data-script-fix icon="save" variant="primary" :disabled="locked" @click="apply()">
        {{t('scriptPanel.apply')}}
      </LButton>
      <div class="manifest">
        <LButton variant="subtle" icon="arrowUpRight" :title="manifestPath" @click="emit('open',path)">{{t('packs.title')}}</LButton>
        <div v-if="history" class="history">
          <LButton variant="subtle" icon="reset" icon-only :label="t('scriptPanel.undo')" :title="t('scriptPanel.undo')"
            :disabled="!history.undo||busy||draft?.saving" @click="docs.undoDocument(draft)"/>
          <LButton variant="subtle" data-manifest-redo icon="reset" icon-only :label="t('scriptPanel.redo')" :title="t('scriptPanel.redo')"
            :disabled="!history.redo||busy||draft?.saving" @click="docs.undoDocument(draft,'redo')"/>
        </div>
      </div>
    </LPropertyGroup>
  </section>
</template>
<style scoped>
.script-setup{overflow-wrap:anywhere}
.entry,.manifest,.history{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.entry,.manifest{justify-content:space-between}
.entry{min-height:24px}
code,small{font-size:12px;line-height:1.5;user-select:text}
code{font-family:var(--l-mono)}
small{color:var(--l-text-2)}
.missing{color:var(--l-accent-amber)}
.manifest{padding-top:4px;border-top:1px solid var(--l-line)}
[data-manifest-redo] :deep(svg){transform:scaleX(-1)}
</style>
