<script setup lang="ts">
import {makeProvider} from '../resources/selection';
import {resourceRegistry} from '../resources/propertyRegistry';
import {computed,ref,watch,h} from 'vue';
import {LButton,LDialog,LPropertyInspector,type PropertyField,type PropertyGroup,
  type PropertyEditor,type PropertyEditorRegistry,type PropertyKind} from 'lattice-ui';
import {diagnostic,display,t,type Text} from '../../../electron/i18n';
import {plugin} from '../../../electron/platforms/bedrock/bedrock';
import {visualKinds,visualPlan,visualSlot,visualState,type VisualKind,type VisualEdit} from '../../../electron/platforms/bedrock/native/clientBiome';
import {nativePicker} from './resources';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor;
const target=computed(()=>e.catalog.target??{version:''});
const rows=computed(()=>visualKinds.map(kind=>{
  const slot=visualState(e.data?.data,target.value,kind);
  const match=slot.current?e.catalog.objects.filter(o=>o.kind===kind && !o.issue && o.nativeIds?.includes(slot.current!)):[];
  return {...slot,path:match.length===1?match[0].path:undefined};
}));
const visible=ref(false),kind=ref<VisualKind>('fog'),value=ref(''),raise=ref(false),chance=ref('');
const error=ref<Text>('');
const chosen=computed(()=>rows.value.find(r=>r.kind===kind.value)!);
const folded=ref(false),detailFolded=ref(false);
let revision:number|undefined;
watch(()=>e.path,()=>{visible.value=false;});
function open(kindValue:VisualKind) {
  revision=e.state?.version;
  kind.value=kindValue;
  value.value=chosen.value.current??'';
  chance.value='';
  raise.value=false;
  error.value='';
  detailFolded.value=false;
  visible.value=true;
}
const draft=computed<VisualEdit>(()=>({kind:kind.value,identifier:value.value.trim(),raiseFormat:raise.value,
  ...(chosen.value.sound!==null?{legacyChance:chance.value.trim()}:{})}));
const problem=computed(()=>{
  if (!visible.value || !value.value.trim() || chosen.value.current===value.value.trim()) return;
  try {visualPlan(e.data?.data,target.value,draft.value);}
  catch (reason) {return diagnostic(reason);}
});
function apply(clear=false) {
  try {
    e.editVisual(clear?{kind:kind.value,clear:true}:draft.value,revision);
    visible.value=false;
  } catch (reason) {error.value=diagnostic(reason);}
}
// Keep the shared resource editor (including drag, clear and locate). Its
// row action allows an external identifier and explicit format migrations.
const resource:PropertyEditor<'resource'>={
  ...resourceRegistry.get('resource')!,
  actions:({field,control,action})=>h(LButton,{variant:'subtle',icon:'code',iconOnly:true,
    'data-visual-edit':field.id,disabled:control.disabled,label:t('native.visualId'),title:t('native.visualId'),onClick:()=>action('id')})
};
const registry:PropertyEditorRegistry={
  register:resourceRegistry.register,
  get<K extends PropertyKind>(name:K){
    return name==='resource'?resource as PropertyEditor<K>:resourceRegistry.get(name);
  }
};
function provider(kind:VisualKind){
  const choices=nativePicker(e.catalog,kind).provider;
  if(kind!=='fog'||!e.vanillaFog)return choices;
  const {id}=e.vanillaFog;
  return makeProvider([...choices.rows,{id,name:id,path:'',kind,type:'Minecraft',origin:'vanilla',icon:'layers'}]);
}
const groups=computed<PropertyGroup[]>(()=>[{
  id:'visuals',label:t('native.biomeVisuals'),collapsed:folded.value,
  fields:rows.value.map(r=>({id:r.kind,kind:'resource',label:plugin(r.kind).label,value:r.current,
    provider:provider(r.kind),disabled:!r.check.allowed&&!r.current}))
}]);
function action(_:string,id:string,what:string){
  const row=rows.value.find(r=>r.kind===id);
  if(!row)return;
  if(what==='locate'&&row.path)emit('open',row.path);
  else open(row.kind);
}
function change(_:string,field:PropertyField){
  const row=rows.value.find(r=>r.kind===field.id);
  if(!row||field.kind!=='resource'||row.current===field.value||e.locked)return;
  if(field.value===null&&!row.removable||field.value!==null&&(row.upgrade||!row.check.allowed)){
    open(row.kind);value.value=field.value??row.current??'';
    return;
  }
  try{
    e.editVisual(field.value===null?{kind:row.kind,clear:true}:{kind:row.kind,identifier:field.value},e.state?.version);
  }catch(reason){open(row.kind);error.value=diagnostic(reason);}
}
const detail=computed<PropertyGroup[]>(()=>{
  const row=chosen.value;
  const fields:PropertyField[]=[{id:'visual-id',kind:'text',label:t('native.visualId'),value:value.value,disabled:!row.check.allowed}];
  if(row.upgrade){
    fields.push({id:'visual-upgrade',kind:'boolean',label:t('native.visualUpgrade',{format:row.format}),value:raise.value});
    if(row.sound!==null)fields.push({id:'visual-chance',kind:'text',label:t('native.visualChance',{asset:row.sound}),value:chance.value});
  }
  return [{id:'binding',label:plugin(kind.value).label,collapsed:detailFolded.value,fields}];
});
function changeDetail(_:string,f:PropertyField){
  if(f.id==='visual-id')value.value=String(f.value);
  if(f.id==='visual-upgrade')raise.value=!!f.value;
  if(f.id==='visual-chance')chance.value=String(f.value);
}
</script>
<template>
  <section data-biome-visuals>
    <LPropertyInspector :label="t('native.biomeVisuals')" :model-value="groups" :registry="registry" :disabled="e.locked"
      @change="change" @action="action" @update:model-value="folded=!!$event[0].collapsed"/>
    <LDialog class="bedrock-edit" v-model="visible" :title="plugin(kind).label" :close-on-backdrop="false">
      <form @submit.prevent="apply()">
        <LPropertyInspector :model-value="detail" :label="plugin(kind).label" :disabled="e.locked"
          @change="changeDetail" @update:model-value="detailFolded=!!$event[0].collapsed"/>
        <small v-if="!chosen.check.allowed && chosen.check.reason">{{ display(chosen.check.reason) }}</small>
        <small v-if="chosen.qualify">{{ t('native.visualNamespace',{id:chosen.qualify}) }}</small>
        <small v-if="chosen.current && !chosen.removable">{{ t('native.visualPreserve') }}</small>
        <small v-if="revision!==e.state?.version">{{ t('documents.changed') }}</small>
        <small v-else-if="problem||error" role="alert">{{ display(problem||error) }}</small>
        <div class="l-dialog-actions">
          <LButton v-if="chosen.removable" type="button" data-visual-clear icon="trash" variant="subtle" :disabled="e.locked || revision!==e.state?.version" @click="apply(true)">{{ t('native.clearVisual') }}</LButton>
          <LButton type="button" @click="visible=false">{{ t('common.cancel') }}</LButton>
          <LButton data-visual-apply type="submit" variant="primary" icon="check" :disabled="e.locked || revision!==e.state?.version || !!problem || !chosen.check.allowed || !value.trim() || chosen.current===value.trim()">{{ t('native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </section>
</template>
<style scoped>
form{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
[role=alert]{color:var(--l-accent-amber)}
</style>
