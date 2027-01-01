<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue';
import { LButton, LResourcePicker, resourceDragType, type ResourceItem, type ResourceProvider } from 'lattice-ui';
import {textureImport} from './textureImport';
import {motionKind} from '../../../electron/platforms/bedrock/animation/classify';
import {resourceJson} from '../../../electron/platforms/bedrock/bedrock';
import {maxAssetBytes} from '../../../electron/texture';
import { diagnostic,display,failure,t } from '../../../electron/i18n';
import {labels} from '../world/labels';
import ResourceBrowser from './ResourceBrowser.vue';
import ResourceIcon from './ResourceIcon.vue';
import {makeProvider,type Selection} from './selection';
import {resolveSubTarget,subDepthKey,subInspectorKey,subLevelColor} from './subInspector';
import SubResourceInspector from '../native/SubResourceInspector.vue';

defineOptions({inheritAttrs:false});
const props=defineProps<{ modelValue:string|null; provider:Selection; label:string; disabled?:boolean;
  importKind?:'texture'|'model'|'bp'|'rp'; types?:readonly string[]; grid?:boolean; browse?:()=>void; displayName?:string; noSubInspector?:boolean }>();
const emit=defineEmits<{ 'update:modelValue':[id:string|null]; locate:[id:string]; reject:[reason:string] }>();
defineSlots<{input?():unknown;tools?(props:{choose:(id:string)=>void}):unknown;feedback?():unknown;icon?(props:{item?:ResourceItem}):unknown}>();
const open=ref(false);
const expanded=ref(false);
const importer=inject(textureImport,undefined),file=ref<HTMLInputElement>();
const subHost=inject(subInspectorKey,undefined);
const parentDepth=inject(subDepthKey,0);
const l=computed(labels);
const busy=ref(false),error=ref(''),importPath=ref('');
const importLabel=computed(()=>props.importKind==='texture'||props.importKind==='model'
  ? t('studio.import',{kind:t(props.importKind==='texture'?'kind.texture':'kind.model')}) : t('common.import'));
const choices=computed(()=>importPath.value?makeProvider(props.provider.rows.filter(r=>r.path===importPath.value)):props.provider);
watch(open,()=>{error.value=importPath.value='';});

const resolvedRow=computed(()=>props.modelValue?props.provider.exact(props.modelValue):null);
const subTarget=computed(()=>{
  if(props.noSubInspector||!subHost)return undefined;
  return resolveSubTarget(subHost.catalog.value,resolvedRow.value,props.modelValue,props.label,props.displayName);
});
const subTargetId=computed(()=>!subTarget.value?'':subTarget.value.mode==='choice'?subTarget.value.id:subTarget.value.path);
const nextDepth=computed(()=>parentDepth+1);
const subColor=computed(()=>subLevelColor(nextDepth.value));
watch(subTargetId,id=>{if(!id)expanded.value=false;});

async function load(){
  const input=file.value,asset=input?.files?.[0],kind=props.importKind;
  if(!asset||!input||busy.value||!importer||!kind)return;
  input.value='';busy.value=true;error.value='';
  try{
    if(asset.size>maxAssetBytes)throw failure('assets.fileLimit');
    const destination=kind==='rp'||kind==='bp'
      ? motionKind(!!resourceJson(await asset.text())?.animation_controllers,kind)
      : kind==='texture'?'entity':'model';
    const path=await importer(asset,destination);
    await nextTick();
    if(file.value!==input||!open.value||kind!==props.importKind)return;
    const matches=props.provider.rows.filter(row=>row.path===path);
    if(matches.length===1)imported(matches[0].id);
    else if(matches.length)importPath.value=path;
    else error.value=t('mob.cannotLink');
  }catch(e){if(file.value===input)error.value=display(diagnostic(e))}
  finally{busy.value=false}
}
function browse() {
  if (props.disabled) return;
  if (props.browse) props.browse();
  else open.value=true;
}
function onTriggerClick(ev:MouseEvent) {
  if (props.disabled || !subTarget.value) return;
  if (!(ev.target as HTMLElement|null)?.closest('.l-resource-trigger')) return;
  ev.preventDefault();
  ev.stopPropagation();
  expanded.value=!expanded.value;
}
defineExpose({browse});
// An unknown native ID is useful for repair but must not validate on drop.
const control=computed<ResourceProvider>(()=>{
  const p=props.provider, id=props.modelValue;
  if (!id || id==='unresolved' || p.exact(id)) return p;
  return {...p,resolve:key=>key===id?{id,name:props.displayName??id,type:props.types?.[0]??''}:p.resolve(key),
    validate:item=>item?.id===id&&!props.displayName?t('loot.badValue'):p.validate?.(item)};
});
function dropInput(event:DragEvent) {
  if (props.disabled || !event.dataTransfer?.types.includes(resourceDragType)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.type==='drop') commit(event.dataTransfer.getData(resourceDragType));
}
function imported(id:string){if(open.value){commit(id);open.value=false;}}
function commit(value:string|null) {
  if (props.disabled) return;
  const row=value ? props.provider.exact(value) : null;
  if (value!==null && (!row || (props.types?.length && !props.types.includes(row.type)))) return;
  const error=props.provider.validate?.(row??null);
  if (error) return emit('reject',error);
  emit('update:modelValue',row?.id??null);
}
</script>
<template>
  <template v-if="subTarget || $slots.input">
    <div class="rf-host" :class="{expanded}" :data-sub-open="expanded?String(nextDepth):undefined" :data-sub-target="subTargetId"
      :style="{'--sub-color':subColor}">
      <div class="rf-bar" :class="{editable:$slots.input}" @click.capture="onTriggerClick">
        <LResourcePicker v-bind="$attrs" :model-value="modelValue" :provider="control" :types="types" :label="label"
          :disabled="disabled || !!$slots.input && !provider.rows.length && !subTarget" :browse="browse" @locate="displayName || provider.exact($event)?emit('locate',$event):browse()"
          @update:model-value="commit" @reject="emit('reject',$event)">
          <template #icon="{item}"><slot name="icon" :item="item"><ResourceIcon :item="item"/></slot></template>
        </LResourcePicker>
        <div v-if="$slots.input" class="rf-input" @dragover="dropInput" @drop="dropInput"><slot name="input"/></div>
        <LButton v-if="!$slots.input||provider.rows.length" data-resource-browse icon="folder" icon-only variant="subtle" :disabled="disabled"
          :title="l.subBrowse" :label="l.subBrowse" @click="browse"/>
      </div>
      <SubResourceInspector v-if="expanded && subTarget" :target="subTarget" :depth="nextDepth" @close="expanded=false" @browse="browse"/>
    </div>
  </template>
  <LResourcePicker v-else v-bind="$attrs" :model-value="modelValue" :provider="control" :types="types" :label="label"
    :disabled="disabled" :browse="browse" @locate="displayName || provider.exact($event)?emit('locate',$event):browse()"
    @update:model-value="commit" @reject="emit('reject',$event)">
    <template #icon="{item}"><slot name="icon" :item="item"><ResourceIcon :item="item"/></slot></template>
  </LResourcePicker>
  <ResourceBrowser v-if="open" :key="importPath" v-model="open" :provider="choices" :title="importPath.split('/').at(-1)||label" :types="types" :active="modelValue"
    :grid="grid" :disabled="disabled" @choose="commit">
    <template v-if="importKind&&importer||$slots.tools" #tools>
      <slot name="tools" :choose="imported">
        <input hidden ref="file" type="file" :accept="importKind==='texture'?'.png,.tga':'.json'" @change="load"/>
        <LButton variant="subtle" icon="plus" data-import-reference :disabled="busy" @click="file?.click()">
          {{ busy?t('studio.busy'):importLabel }}
        </LButton>
      </slot>
    </template>
    <template #feedback><small v-if="error" role="alert" :title="error">{{ error }}</small><slot name="feedback"/></template>
  </ResourceBrowser>
</template>
<style scoped>
.rf-host{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;width:100%}
.rf-bar{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:3px;min-width:0}
.rf-bar :deep(.l-resource-trigger .l-menu-arrow){display:none}
/* One editable reference. The icon keeps the picker menu and nested inspector. */
.rf-bar.editable{grid-template-columns:var(--l-control-h) minmax(0,1fr) auto;gap:0}
.editable :deep(.l-resource-picker){min-width:0;--l-control-h:inherit}
.editable :deep(.l-resource-trigger){justify-content:center;padding:0;gap:0}
.editable :deep(.l-resource-trigger>span:not(.thumbnail)){display:none}
.editable :deep(.l-resource){padding:0;border-start-end-radius:0;border-end-end-radius:0}
.rf-input{min-width:0}
.rf-input :deep(.l-field){min-width:0;border-start-start-radius:0;border-end-start-radius:0;margin-inline-start:-1px}
.rf-input :deep(input){min-width:0;font:12px var(--l-mono)}
.rf-host.expanded>.rf-bar{padding:3px 4px;border-radius:6px 6px 0 0;border:2px solid color-mix(in srgb,var(--sub-color) 78%,transparent);border-bottom:0;background:color-mix(in srgb,var(--sub-color) 28%,var(--l-surface))}
.rf-host.expanded>.rf-bar :deep(.l-resource){border-color:color-mix(in srgb,var(--sub-color) 45%,var(--l-line))}
</style>
