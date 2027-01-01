<script setup lang="ts">
import { isFiniteNumber, isObject } from '../../../electron/serialization/values';
import {ref,nextTick,computed} from 'vue';
import {LInput,LSegmentedControl,LButton,LPropertyGroup,LPropertyRow,LNumber} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import FunctionActions from './FunctionActions.vue';
import {InspectorIssue} from '../inspectorFeedback';
import {plugin} from '../../../electron/platforms/bedrock/bedrock';
import {resourceTitle} from '../libraryTree';
import {structureFolder,type NativeKind} from '../../../electron/platforms/bedrock/native/registry';
import type {NativeEditor} from './editor';
import type {UIEditor} from './uiEditor';
import UIInspector from './UIInspector.vue';
import OrderedRows from './OrderedRows.vue';
import NativeCollection from './NativeCollection.vue';
import NativeFields from './NativeFields.vue';
import PoolEdits from './PoolEdits.vue';
import WorldRule from './WorldRule.vue';
import JigsawNetwork from './JigsawNetwork.vue';
import JigsawSettings from './JigsawSettings.vue';
import LinkedInspector from './LinkedInspector.vue';
import VoxelInspector from './VoxelInspector.vue';
import OreRules from './OreRules.vue';
import SinglePlacement from './SinglePlacement.vue';
import ScatterBounds from './ScatterBounds.vue';
import type {Field} from '../../../electron/platforms/bedrock/references/graph';
import BiomeComponents from './BiomeComponents.vue';
import NativeProperties from './NativeProperties.vue';
import WorldProperties from './WorldProperties.vue';
import ReferenceRows from './ReferenceRows.vue';
import FeatureSettings from './FeatureSettings.vue';
import {collection,hasDomainList,hasEnvironment,mainProperties} from './presentation';
import DimensionSettings from './DimensionSettings.vue';
import BiomeVisuals from './BiomeVisuals.vue';
import BiomeReplacements from './BiomeReplacements.vue';
import BiomeMusic from './BiomeMusic.vue';
import RenderSettings from './RenderSettings.vue';
import LocalLights from './LocalLights.vue';
import BlockCatalog from './BlockCatalog.vue';
import BlockEvents from './BlockEvents.vue';
import NativeMedia from './NativeMedia.vue';
import UIPackSettings from './UIPackSettings.vue';
import {hasRenderFields} from '../../../electron/platforms/bedrock/native/renderFields';

const props=defineProps<{editor:NativeEditor;ui:UIEditor;target:string;reverse?:'undo'|'redo';resourceOnly?:boolean;dirty?:boolean;external?:boolean;embedded?:boolean}>();
defineEmits<{open:[path:string];create:[kind:NativeKind,target:string];source:[];move:[destination?:string];reverse:[];close:[];reload:[]}>();
const e=props.editor;
const generation=computed(()=>['templatePool','jigsaw','structureSet'].includes(e.kind??''));
const feature=computed(()=>e.kind==='feature'?e.data?.root?.slice(10)??'':'');
const inspectorCollection=computed(()=>!!collection(e.kind)&&!hasDomainList(e.kind)&&!generation.value);
const advanced=ref(false),fields=ref<InstanceType<typeof NativeFields>>();
function jump(path:Field){
  advanced.value=true;
  nextTick(()=>fields.value?.jump(path));
}
const decorations=computed(()=>{
  if(!e.biome?.biome)return [];
  const tags=e.data?.body?.components?.['minecraft:tags']?.tags;
  return e.catalog.objects.filter(o=>o.kind==='featureRule'&&o.nativeLinks?.some(link=>
    link.type==='biome'&&link.id===e.id||link.type==='biomeTag'&&Array.isArray(tags)&&tags.includes(link.id)));
});
const migration=computed(()=>{
  if (e.kind!=='jigsaw' || !e.data?.relative || e.catalog.roots.bp===undefined) return;
  const folder=structureFolder(props.target);
  const relative=e.data.relative.replace(/^worldgen\/(?:jigsaw_structures|structures)\//,folder+'/');
  if (relative!==e.data.relative) return e.catalog.roots.bp+relative;
});
function heightRow(row:unknown):row is [number,number]|{data:number;weight:number} {
  return Array.isArray(row)?isFiniteNumber(row[0])&&isFiniteNumber(row[1]):
    isObject(row)&&isFiniteNumber(row.data)&&isFiniteNumber(row.weight);
}
</script>
<template>
  <aside v-if="e.kind" :data-native-inspector="embedded?undefined:''" :data-sub-native-inspector="embedded?'':undefined"
    :data-resource-only="resourceOnly||undefined" class="inspector native-inspector" :class="{embedded}">
    <template v-if="!embedded">
      <div class="summary">
        <div :title="e.entry && resourceTitle(e.entry)">
          <strong>{{ e.entry?.label || e.id }}<i v-if="resourceOnly&&dirty" class="res-dirty"/></strong>
          <small>{{ plugin(e.biome?'biome':e.kind).label }}</small>
        </div>
        <InspectorIssue v-if="e.state?.error||e.errors.length||e.issue||e.renderError||e.report?.issues.length" data-native-issue/>
        <LButton v-if="resourceOnly" icon="close" icon-only variant="subtle" :label="t('common.close')" :title="t('common.close')" @click="$emit('close')"/>
      </div>
      <div v-if="resourceOnly&&external" class="res-conflict" role="alert">
        <p>{{ t('workbench.changed') }}</p>
        <LButton variant="subtle" @click="$emit('reload')">{{ t('workbench.reload') }}</LButton>
      </div>
    </template>
    <template v-if="e.biome">
      <LInput v-if="e.biome.biome&&!e.id.startsWith('minecraft:')" data-biome-id :label="t('scene.identifier')" :model-value="e.id"
        :disabled="e.locked" @change="e.renameBiome(($event.target as HTMLInputElement).value.trim())"/>
      <LSegmentedControl v-if="e.biome.biome&&e.biome.clientBiome" data-biome-side v-model="e.biomeSide" :label="t('kind.biome')"
        :options="[{value:'biome',label:t('scene.biomePages').split('|')[0]},{value:'clientBiome',label:t('scene.biomePages').split('|')[1]}]"/>
    </template>
    <slot/>
    <FunctionActions v-if="!embedded&&(e.kind==='function'||e.kind==='dialogue'&&e.linked?.kind==='function')" :editor="e" @open="$emit('open',$event)"/>
    <LinkedInspector v-else-if="!embedded&&e.linked" :editor="e" @open="$emit('open',$event)"/>
    <UIInspector v-if="ui.screen&&e.data" :ui="ui" :editor="e" @create="(k,id)=>$emit('create',k,id)" @open="$emit('open',$event)"/>
    <template v-if="e.data">
      <template v-if="generation">
        <WorldRule v-if="e.kind==='jigsaw'" :editor="e" @open="$emit('open',$event)" @jump="jump"/>
        <JigsawSettings v-if="e.kind==='jigsaw'" :editor="e"/>
        <NativeCollection v-else :key="e.path" :editor="e" @open="$emit('open',$event)"/>
        <PoolEdits :editor="e" @jump="jump"/>
      </template>
      <WorldProperties v-if="hasEnvironment(e.kind)" :editor="e"/>
      <NativeCollection v-if="inspectorCollection" :key="e.path" :editor="e" @open="$emit('open',$event)"/>
      <VoxelInspector v-if="e.kind==='voxelShape'" :editor="e"/>
      <WorldRule v-if="e.kind==='featureRule'" :editor="e" @open="$emit('open',$event)" @jump="jump"/>
      <SinglePlacement v-if="feature==='single_block_feature'" :editor="e"/>
      <LPropertyGroup v-if="feature==='ore_feature'&&Number.isInteger(e.data.body?.count)" :label="t('native.count')">
        <LNumber data-ore-count :label="t('native.count')" :model-value="e.data.body.count" :min="1" :max="2147483647" :step="1" :precision="0"
          :disabled="e.locked" @update:model-value="e.edit(['minecraft:ore_feature','count'],$event,e.state?.version)"/>
      </LPropertyGroup>
      <OreRules v-if="feature==='ore_feature'" :editor="e"/>
      <ScatterBounds v-if="e.scatter" :editor="e"/>
      <FeatureSettings v-if="e.kind==='feature'" :editor="e" @open="$emit('open',$event)"/>
      <OrderedRows v-if="feature==='multipart_block_column_feature'&&Array.isArray(e.data.body?.weighted_heights)&&e.data.body.height_range===undefined"
        :editor="e" :path="[e.data.root!,'weighted_heights']" :label="t('native.featureShapeHeight')" :seed="Array.isArray(e.data.body.weighted_heights[0])?[1,1]:{data:1,weight:1}" :min="1">
        <template #default="{value,path}">
          <div v-if="heightRow(value)" class="heights">
            <LPropertyRow :label="t('native.featureShapeHeight')">
              <LNumber :model-value="Array.isArray(value)?value[0]:value.data" :disabled="e.locked" :min="1" :max="2147483647" :step="1" :precision="0"
                :label="t('native.featureShapeHeight')" @update:model-value="e.edit(path.concat(Array.isArray(value)?0:'data'),$event,e.state?.version)"/>
            </LPropertyRow>
            <LPropertyRow :label="t('native.weight')">
              <LNumber :model-value="Array.isArray(value)?value[1]:value.weight" :disabled="e.locked" :min="1.401298464e-45" :max="3.402823466e38" :precision="6"
                :label="t('native.weight')" @update:model-value="e.edit(path.concat(Array.isArray(value)?1:'weight'),$event,e.state?.version)"/>
            </LPropertyRow>
          </div>
          <LButton v-else icon="code" variant="subtle" @click="$emit('source')">{{ t('workbench.source') }}</LButton>
        </template>
      </OrderedRows>
      <ReferenceRows v-if="e.kind==='tick'" :editor="e" :field="['values']" type="function" :label="t('kind.function')" @open="$emit('open',$event)"/>
      <ReferenceRows v-else-if="e.kind==='textureList'" :editor="e" :field="[]" type="texture" :label="t('kind.texture')" @open="$emit('open',$event)"/>
      <NativeProperties v-else-if="mainProperties(e.kind)" :editor="e" @open="$emit('open',$event)"/>
      <UIPackSettings v-else-if="ui.path&&!ui.screen" :ui="ui" :editor="e" @open="$emit('open',$event)"/>
      <BlockCatalog v-else-if="e.kind==='blockCatalog'" :editor="e"/>
      <template v-else-if="e.kind==='soundEvents'">
        <BlockEvents :editor="e"/>
        <NativeMedia v-if="e.sound" :editor="e" :value="{sound:e.sound}" @open="$emit('open',$event)"/>
      </template>
      <LocalLights v-else-if="e.kind==='localLights'" :editor="e" @open="$emit('open',$event)"/>
      <DimensionSettings v-else-if="e.kind==='dimension'" :editor="e" @open="$emit('open',$event)"/>
      <template v-else-if="e.kind==='clientBiome'">
        <NativeProperties :editor="e" @open="$emit('open',$event)"/>
        <BiomeVisuals :editor="e" @open="$emit('open',$event)"/>
        <BiomeMusic :editor="e" @open="$emit('open',$event)"/>
      </template>
      <RenderSettings v-else-if="hasRenderFields(e.kind)" :editor="e"/>
      <OrderedRows v-if="e.kind==='biome'" :editor="e" :path="['minecraft:biome','components','minecraft:tags','tags']" :label="t('native.biomeLabels')" seed="">
        <template #default="{value,path}">
          <LInput v-if="typeof value==='string'" :label="t('native.biomeLabels')" :model-value="value" :disabled="e.locked"
            @change="e.edit(path,($event.target as HTMLInputElement).value.trim(),e.state?.version)"/>
          <LButton v-if="typeof value==='string'&&value" icon="plus" variant="subtle" icon-only :title="t('scene.decoration')" :label="t('scene.decoration')"
            :data-create-decoration="value" :disabled="e.locked" @click="$emit('create','featureRule',value)"/>
        </template>
      </OrderedRows>
      <LPropertyGroup v-if="e.kind==='biome'&&decorations.length" :label="t('kind.featureRule')">
        <LButton v-for="d in decorations" :key="d.path" icon="arrowUpRight" variant="subtle" :title="resourceTitle(d)" @click="$emit('open',d.path)">{{ d.label }}</LButton>
      </LPropertyGroup>
      <JigsawNetwork v-if="!embedded&&(generation||e.biome)&&e.report?.assembly" :network="e.report.assembly" :names="e.namesByPath" :path="e.path" @open="$emit('open',$event)"/>
      <template v-if="e.kind!=='structure'">
        <LButton variant="subtle" icon="sliders" :data-native-advanced="embedded?undefined:''" :aria-pressed="advanced" @click="advanced=!advanced">{{ t('native.nativeTools') }}</LButton>
        <NativeFields v-if="advanced" :key="e.path" ref="fields" :editor="e" @open="$emit('open',$event)"/>
      </template>
      <BiomeComponents v-if="e.kind==='biome'||e.kind==='clientBiome'" :editor="e"/>
      <BiomeReplacements v-if="e.kind==='biome'" :editor="e"/>
    </template>
    <template v-if="!embedded">
    <LButton v-if="e.kind==='feature' || e.kind==='featureRule'" data-rename-feature variant="subtle"
      :disabled="e.locked || !e.data" @click="$emit('move')">{{ t('native.renameFeature') }}</LButton>
    <LButton v-if="migration" data-structure-folder :disabled="e.locked" @click="$emit('move',migration)">{{ t('native.correctPath') }}</LButton>
    <LButton v-if="reverse" :data-rename-reverse="reverse" :disabled="e.locked" @click="$emit('reverse')">
      {{ t(reverse==='undo'?'native.renameUndo':'native.renameRedo') }}
    </LButton>
    <LPropertyGroup v-if="e.subpack" :label="t('native.subpacks')">
      <code data-native-subpack>{{ e.subpack.folder }}</code>
      <LButton v-if="e.subpack.replaces" variant="subtle" data-native-base @click="$emit('open',e.subpack.base)">
        {{ t('native.subpackOrigin') }}
      </LButton>
    </LPropertyGroup>
    <LPropertyGroup v-if="e.rendering" :label="t('native.rendering')">
      <LButton v-if="e.upgrade" data-migrate-lights :disabled="e.locked || e.preparing" @click="e.upgradeLights">{{ t('native.migrateLight') }}</LButton>
      <LButton v-if="e.rendering.available && (!e.rendering.pbr || e.rendering.needsEngine)" data-pbr-enable
        :disabled="e.locked || e.rendering.dirty || e.preparing" @click="e.configurePbr(true,e.rendering.needsEngine)">
        {{ t(e.rendering.needsEngine?'native.updatePbr':'native.enablePbr') }}
      </LButton>
      <LButton v-else-if="e.rendering.pbr" data-pbr-disable variant="subtle"
        :disabled="e.locked || e.rendering.dirty || e.preparing" @click="e.configurePbr(false,false)">
        {{ t('native.disablePbr') }}
      </LButton>
      <LButton data-pbr-open variant="subtle" icon="code" :title="e.rendering.path" @click="$emit('open',e.rendering.path)">{{ t('native.viewManifest') }}</LButton>
    </LPropertyGroup>
    <LPropertyGroup v-if="e.next.length && e.data" :label="t('native.next')">
      <LButton v-for="n in e.next" :key="n.kind" :data-native-next="n.kind" :icon="n.existing?'arrowUpRight':'plus'" variant="subtle"
        :title="n.existing??n.label" :disabled="e.locked" @click="n.existing?$emit('open',n.existing):$emit('create',n.kind,n.target)">{{ n.label }}</LButton>
    </LPropertyGroup>
    <LButton v-if="!ui.screen&&(resourceOnly||e.visual)" variant="subtle" icon="code" @click="$emit('source')">{{ t(e.kind==='structure'?'native.sourceNBT':'workbench.source') }}</LButton>
    </template>
  </aside>
</template>
<style scoped>
.native-inspector :deep(.line.weight){grid-template-columns:minmax(0,1fr) 16% 22px 51px;gap:5px}
.native-inspector :deep(.actions){flex-wrap:wrap}
.native-inspector{overflow:auto;container:native / inline-size}
.native-inspector.embedded{overflow:visible;padding:0;background:transparent;border:none;display:grid;gap:6px}
.native-inspector.embedded :deep(.l-property-content:not([hidden])){padding:4px 2px 6px}
.summary{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:2px 2px 6px}
.summary>div:first-child{min-width:0;overflow-wrap:anywhere}
.summary strong{display:inline-flex;align-items:center;gap:6px}
.summary small{display:block;color:var(--l-text-2);margin-top:2px}
.res-dirty{width:6px;height:6px;border-radius:50%;background:var(--l-accent)}
.res-conflict{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;margin-bottom:6px;border:1px solid var(--l-accent-amber);border-radius:6px}
.res-conflict p{color:var(--l-accent-amber);margin:0}
.native-inspector :deep(.l-property-content:not([hidden])){display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:6px 4px 12px}
code,p,.l-button{overflow-wrap:anywhere;font-size:12px;line-height:1.55}
code{user-select:text;font:11.5px/1.55 var(--l-mono)}
code,p{color:var(--l-text-2)}
.l-button{justify-content:start;padding:4px 5px;white-space:normal;text-align:left;height:auto;min-width:0}
.heights{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
</style>
