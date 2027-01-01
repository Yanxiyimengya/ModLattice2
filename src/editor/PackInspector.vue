<script setup lang="ts">
import {read,array,text} from '../../electron/serialization/values';
import {InspectorIssue} from './inspectorFeedback';
import { t, msg, display, diagnostic, type Text } from '../../electron/i18n';
import { computed, ref, watch } from 'vue';
import { LButton, LInput, LPropertyGroup, LPropertyRow, LSelect } from 'lattice-ui';
import { strictJson, versionNumber, type Catalog } from '../../electron/platforms/bedrock/bedrock';
import { linkedPack, planPackEdit, manifestRole, type PackEdit } from '../../electron/platforms/bedrock/native/packEdits';
import { packVersion,validUUID } from '../../electron/platforms/bedrock/native/manifest';
import type { Target } from '../../electron/platforms/bedrock/compatibility/target';
import { inspectNative } from '../../electron/platforms/bedrock/compatibility/inspect';
import { availableModules, moduleDecision } from '../../electron/platforms/bedrock/compatibility/modules';
import type { Document } from './documents';
import SubpackPanel from './native/SubpackPanel.vue';

const props = defineProps<{ doc: Document; project: Target;catalog:Catalog;files:Document[];session:string }>();
const emit = defineEmits<{ edit: [keys: (string | number)[], value: unknown];open:[path:string];
  replace:[doc:Document,before:string,after:string];resource:[path:string];copied:[path:string] }>();
const data = computed(() => {
  if (!props.doc.revision || !props.doc.model) return;
  try { return strictJson(props.doc.model.getValue()); } catch { return; }
});
const deps = computed(() => array(data.value?.dependencies).map(d=>({
  module_name:text(read(d,'module_name')),uuid:text(read(d,'uuid')),version:read(d,'version'),
})));
const side=computed(()=>manifestRole(props.doc.path,props.catalog.roots));
const peer=computed(()=>side.value?props.catalog.packIdentities?.find(p=>p.path!==props.doc.path):undefined);
const pending=computed(()=>props.files.some(doc=>doc.path===peer.value?.path && (doc.dirty || doc.external || doc.saving)));
const linked=computed(()=>linkedPack(data.value,peer.value));
const user=computed(()=>{
  const id=data.value?.header?.uuid;
  if (!validUUID(id)) return;
  return peer.value?.dependencies.find(dep=>dep.id===id.toLowerCase() && dep.version!==packVersion(data.value?.header?.version));
});
const conflict = computed(()=>data.value && inspectNative('manifest',data.value,props.project).find(i=>i.level==='error')?.message);
const options = (name:string,current:string) => {
  const allowed = availableModules(props.project,name);
  return [...new Set([current,...allowed])].map(value=>({value,label:value,disabled:!allowed.includes(value)}));
};
const locked = computed(() => props.doc.external || !data.value?.header);
const target = ref('');
const version = ref('1.0.0');
watch(()=>[target.value.trim(),props.project.version],([name])=>{
  const stable = availableModules(props.project,name).find(v=>versionNumber(v)>0);
  if (stable) version.value=stable;
});
const error = ref<Text>('');
function applyPack(edit:PackEdit) {
  if (locked.value) return;
  try {
    const plan=planPackEdit(data.value,edit,pending.value?undefined:peer.value);
    emit('edit',plan.keys,plan.value);
    error.value='';
  } catch (reason) {error.value=diagnostic(reason);}
}
const label = (value: unknown) => Array.isArray(value) ? value.join('.') : String(value ?? '');
function update(event: Event, path: (string|number)[], previous: unknown) {
  const input = event.target as HTMLInputElement;
  const text = input.value.trim();
  input.value = label(previous);
  if (side.value && path[0]==='header' && path[1]==='version' && text!==label(previous))
    return applyPack({action:'setVersion',version:text});
  if (['version','min_engine_version','base_game_version'].includes(String(path.at(-1))) && !versionNumber(text)) { error.value = msg('packs.invalidVersion'); return; }
  if (text && text !== label(previous)) emit('edit',path,Array.isArray(previous) ? text.split('.').map(Number) : text);
  error.value = '';
}
function add() {
  const value = target.value.trim();
  const module = /^@[a-z0-9_-]+\/[a-z0-9_-]+$/.test(value);
  if (!module && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)) return error.value = msg('packs.invalidId');
  if (module) {
    const result=moduleDecision(props.project,value,version.value);
    if (!result.allowed) return error.value=result.reason!;
  } else if (!versionNumber(version.value)) return error.value = msg('packs.invalidVersion');
  if (String(data.value.header.uuid).toLowerCase()===value.toLowerCase() ||
    deps.value.some(d => String(d?.module_name || d?.uuid).toLowerCase()===value.toLowerCase()) ||
    Array.isArray(data.value.modules) && data.value.modules.some((m:unknown)=>String(read(m,'uuid')).toLowerCase()===value.toLowerCase()))
    return error.value = msg('packs.duplicate');
  const dep = module ? { module_name:value,version:version.value } : { uuid:value,version:version.value.split('.').map(Number) };
  emit('edit',['dependencies',deps.value.length],dep);
  target.value = error.value = '';
}
</script>
<template>
  <aside class="inspector semantic pack-inspector">
    <div class="identity"><strong>{{ t('packs.title') }}</strong></div>
    <p v-if="locked" class="warning">{{ t('packs.locked') }}</p>
    <template v-else>
      <InspectorIssue v-if="conflict" :message="display(conflict)"/>
      <LPropertyGroup :label="t('packs.info')">
        <LPropertyRow v-for="k in ['name','description','version']" :key="k" :label="k === 'name' ? t('packs.name') : k === 'description' ? t('packs.description') : t('packs.version')" :title="k === 'version' && side ? t('native.packReleaseInfo') : undefined">
          <LInput :data-pack-header="k" :label="'header.' + k" :model-value="label(data.header[k])" @change="update($event,['header',k],data.header[k])"/>
        </LPropertyRow>
        <LPropertyRow v-if="data.header.min_engine_version" :label="t('compatibility.engine')">
          <LInput :label="t('compatibility.engine')" :model-value="label(data.header.min_engine_version)"
            @change="update($event,['header','min_engine_version'],data.header.min_engine_version)"/>
        </LPropertyRow>
        <LPropertyRow label="UUID"><small>{{ data.header.uuid }}</small></LPropertyRow>
        <div v-if="peer && user" class="dep">
          <small class="warning">{{ t('native.dependentVersion',{path:peer.path,version:user.version??'—'}) }}</small>
          <LButton data-pack-peer variant="subtle" @click="emit('open',peer.path)">{{ t('native.openLinked') }}</LButton>
        </div>
      </LPropertyGroup>
      <SubpackPanel v-if="side==='rp' && data?.format_version===2" :session="session" :catalog="catalog" :manifest="data" :doc="doc" :files="files"
        @replace="(d,b,a)=>emit('replace',d,b,a)" @resource="emit('resource',$event)" @copied="emit('copied',$event)"/>
      <LPropertyGroup :label="t('packs.deps', { count: deps.length })">
        <div v-for="(dep,index) in deps" :key="index" class="dep">
          <small>{{ dep?.module_name ?? dep?.uuid ?? t('packs.unknown') }}</small>
          <LPropertyRow :label="t('packs.version')">
            <LSelect v-if="dep?.module_name" :label="t('packs.depVersion',{index})" :options="options(dep.module_name,label(dep.version))"
              :model-value="label(dep.version)" @update:model-value="emit('edit',['dependencies',index,'version'],$event)"/>
            <LInput v-else :label="t('packs.depVersion', { index })" :model-value="label(dep?.version)" @change="update($event,['dependencies',index,'version'],dep?.version)"/>
          </LPropertyRow>
          <template v-if="linked?.index===index">
            <small data-pack-link :class="{warning:!linked.matched}">{{ t('native.linkedVersion',{path:linked.path,version:linked.version}) }}</small>
            <small v-if="pending" class="warning">{{ t('native.peerPending') }}</small>
            <LButton v-else-if="!linked.matched" data-pack-sync @click="applyPack({action:'syncDependency'})">{{ t('native.syncPack') }}</LButton>
            <LButton data-pack-peer variant="subtle" @click="emit('open',linked.path)">{{ t('native.openLinked') }}</LButton>
          </template>
          <LButton icon="minus" variant="subtle" @click="emit('edit',['dependencies',index],undefined)">{{ t('packs.unlink') }}</LButton>
        </div>
        <form @submit.prevent="add">
          <LInput v-model="target" :label="t('packs.id')" :placeholder="t('packs.placeholder')"/>
          <LSelect v-if="availableModules(project,target.trim()).length" v-model="version" :options="options(target.trim(),version)" :label="t('packs.newVersion')"/>
          <LInput v-else v-model="version" :label="t('packs.newVersion')" placeholder="1.0.0"/>
          <LButton type="submit" icon="plus">{{ t('packs.add') }}</LButton>
        </form>
        <InspectorIssue v-if="error" :message="display(error)"/>
      </LPropertyGroup>
    </template>
  </aside>
</template>
<style scoped>
.dep,form { display: grid; gap: 6px; padding: 8px 4px; border-bottom: 1px solid var(--l-line); }
form { border-bottom: none; }
</style>
