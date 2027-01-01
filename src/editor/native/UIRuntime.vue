<script setup lang="ts">
import {computed,ref} from 'vue';
import {LButton,LDialog,LInput} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {parseSample} from '../../../electron/platforms/bedrock/native/uiPreviewData';
import {words} from './quest';
import {useNativePicker} from './resources';
import ResourceField from '../resources/ResourceField.vue';
import CommandComposer from './CommandComposer.vue';
import type {NativeEditor} from './editor';
import type {UIEditor} from './uiEditor';
const {editor:e,ui:u}=defineProps<{editor:NativeEditor;ui:UIEditor}>();
const emit=defineEmits<{createDefs:[];open:[file:string]}>();
const pick=useNativePicker(),l=computed(words),show=ref(false),compose=ref(false),busy=ref(false);
const file=ref(''),confirm=ref(false);
const funcs=computed(()=>pick(e.catalog,'function'));
const path=computed(()=>funcs.value.exact(file.value)?.path);
const host=computed(()=>u.sceneNamespace+'.'+u.root?.name);
const references=computed(()=>e.catalog.objects.filter(x=>x.kind==='uiScreen'&&x.nativeLinks?.some(r=>r.type==='uiControl'&&r.id===host.value)));
const label=computed(()=>u.selected?.kind==='label'?u.selected:undefined);
const canBind=computed(()=>{const n=label.value;return n&&!e.locked&&!n.readOnly&&!n.template&&n.declared.bindings===undefined&&typeof n.declared.text==='string'&&!/^[#$@]/.test(n.declared.text)});
const binding=computed(()=>{
  const rows=label.value?.declared.bindings;
  const row=Array.isArray(rows)&&rows.find(b=>b?.binding_name_override==='#text'&&(!b.binding_type||b.binding_type==='global'));
  return typeof row?.binding_name==='string'&&/^#[\w.]+$/.test(row.binding_name)?row.binding_name:undefined;
});
const sample=computed(()=>parseSample(u.state.sampleJson));
const content=computed(()=>String(label.value?.attributes.text??''));
const isTitle=computed(()=>binding.value==='#hud_title_text_string');
function preview(text:string){
  if(!binding.value)return;
  const raw=JSON.stringify({...sample.value,values:{...sample.value?.values,[binding.value]:text}});
  if(parseSample(raw))u.state.sampleJson=raw;
}
async function append(line:string){
  if(!path.value||busy.value)return;
  busy.value=true;
  try{if(await u.appendNotice(path.value,line)){compose.value=false;show.value=true;}}finally{busy.value=false;}
}
</script>
<template>
  <LButton v-if="u.defs&&u.registered" variant="subtle" icon="check" data-ui-list :title="u.defs.path" @click="u.open('uiDefs')">{{ l.registered }}</LButton>
  <LButton v-else-if="!e.subpack&&u.defs" icon="link" variant="subtle" data-ui-register :disabled="e.locked||u.loading" @click="u.register">{{ l.register }}</LButton>
  <LButton v-else-if="!e.subpack" icon="plus" variant="subtle" data-native-next="uiDefs" :disabled="e.locked" @click="emit('createDefs')">{{ l.createDefs }}</LButton>
  <LButton variant="subtle" icon="eye" data-ui-runtime @click="show=true;confirm=false">{{ l.run }}</LButton>
  <LDialog v-model="show" :title="l.run" class="screen-help">
    <div class="screen-content">
      <code>{{ host }}</code>
      <small>{{ l.runtime }}</small>
      <small v-if="!references.length">{{ l.unbound }}</small>
      <LButton v-for="r in references" :key="r.path" icon="arrowUpRight" variant="subtle" @click="show=false;emit('open',r.path)">{{ r.path }}</LButton>
      <small>{{ l.form }}</small>
      <template v-if="label">
        <code>{{ label.name }} / {{ content }}</code>
        <template v-if="canBind">
          <small v-if="confirm">{{ l.bindHint }}</small>
          <LButton data-title-bind icon="link" :disabled="e.locked" @click="confirm?u.bindTitle():confirm=true">{{ confirm?t('native.apply'):l.titleBind }}</LButton>
        </template>
        <template v-if="binding">
          <strong>{{ l.sample }} / {{ binding }}</strong>
          <LInput :model-value="String(sample?.values?.[binding]??'')" data-screen-sample :label="l.sample" @update:model-value="preview"/>
          <small>{{ l.sampleHint }}</small>
        </template>
        <LButton data-screen-send icon="plus" :disabled="!content.trim()||/^[#$]/.test(content)||e.locked||!funcs.count" @click="show=false;compose=true">
          {{ isTitle?l.heading:l.title }} / {{ l.append }}
        </LButton>
        <small v-if="!funcs.count">{{ l.noFunction }}</small>
        <template v-if="path"><small>{{ l.invoke }}</small><code>{{ '/execute as @p run function '+file }}</code>
          <LButton icon="arrowUpRight" variant="subtle" @click="show=false;emit('open',path)">{{ file }}</LButton>
        </template>
      </template>
      <small v-else>{{ l.staticText }}</small>
    </div>
  </LDialog>
  <CommandComposer v-if="compose" :editor="e" :hud="content" :initial="isTitle?'heading':'title'" :disabled="!path||busy"
    @cancel="compose=false" @apply="append($event[0])">
    <small>{{ l.hud }}</small>
    <ResourceField v-model="file" data-hud-function no-sub-inspector :label="t('kind.function')" :provider="funcs.provider"/>
  </CommandComposer>
</template>
<style scoped>
:global(dialog.screen-help){width:var(--l-dialog-md)}
.screen-content{display:grid;grid-template-columns:minmax(0,1fr);gap:9px;line-height:1.5}
code{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;color:var(--l-accent)}
small{font-size:12px;color:var(--l-text-2)}
</style>
