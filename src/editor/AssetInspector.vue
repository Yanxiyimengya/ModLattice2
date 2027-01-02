<script setup lang="ts">
import {InspectorIssue} from './inspectorFeedback';
import { t, display, msg, type Text } from '../../electron/i18n';
import { computed, ref, watch } from 'vue';
import { LButton, LIcon, LPropertyGroup, LPropertyRow, LRange, LSelect, LSwitch } from 'lattice-ui';
import { plugin, resourceJson, type Asset, type Catalog, type Entry, type ImportOptions } from '../../electron/platforms/bedrock/bedrock';
import { maxEdge, maxScale, minScale, scaledSize, textureDefaults, validDimensions, type Dimensions } from '../../electron/texture';
import type { DiskFile } from '../../electron/api';
import { logicalPath } from '../../electron/diagnostics/location';
import PreviewReference from './PreviewReference.vue';
import Preview from './Preview.vue';
import { usePreviews } from './previews';
import type { PreviewOption } from './modelPreviews';
import { assetPreviews } from './assetPreviews';
import IconButton from './pixels/IconButton.vue';
import { labels as pixelLabels } from './pixels/tools';
import { usePreviewDiagnostics } from './previewDiagnostics';

const props = defineProps<{
  session: string; disk?: DiskFile; error: Text; catalog: Catalog; entry: Entry;
  busy: boolean; bindable: boolean; bound: boolean; embedded?: boolean;
  reimport: (path: string, hash: string, options: ImportOptions) => Promise<boolean>;
}>();
const emit = defineEmits<{ close: []; bind: [path: string]; locate: [path: string]; open: [path:string] }>();
const { modelPreviews } = usePreviews();
const rule = computed(() => props.catalog.imports[props.entry.path]);
const kind = computed<Asset>(() => {
  const provider = plugin(props.entry.kind).import;
  return provider && provider !== 'script' && provider !== 'trade' && provider !== 'entity' ? provider : 'texture';
});
const details = computed(() => {
  const path = props.entry.path;
  if (!props.disk || props.embedded || !logicalPath(path)) return '';
  return t('assets.bytes') + props.disk.bytes.toLocaleString() + ' B\n' + t('assets.path') + (props.entry.virtualPath??path);
});
const changed = computed(() => !!rule.value && rule.value.output !== props.disk?.hash);
const algorithms = [
  { value: 'nearest', get label() { return t('assets.nearest'); } }, { value: 'bilinear', get label() { return t('assets.bilinear'); } }, { value: 'bicubic', get label() { return t('assets.bicubic'); } },
] as const;
const choices = computed(() => {
  if (!props.disk) return [];
  if (kind.value === 'model') return props.entry.geometry ?? [];
  if (props.entry.controllers) return props.entry.controllers;
  if (kind.value === 'animation' || kind.value === 'behaviorAnimation') {
    try { return Object.keys(resourceJson(props.disk.content).animations); } catch { return []; }
  }
  return [];
});
const options = ref<ImportOptions>({ kind: 'texture', folder: '' });
const typedScale = ref<number>();
const scaleRevision = ref(0);
const applying = ref(false);
watch([() => props.entry.path, () => props.disk?.hash, () => JSON.stringify(rule.value)], () => {
  const r = rule.value;
  typedScale.value = undefined;
  options.value = {
    kind: kind.value, folder: r?.folder ?? '', preview: r?.preview ?? choices.value[0], loop: r?.loop ?? false,
    scale: Math.min(r?.scale ?? textureDefaults.scale, maxScale), algorithm: r?.algorithm ?? textureDefaults.algorithm,
  };
}, { immediate: true });

const geometry = computed(() => options.value.preview || props.entry.id || '');
const material = computed(() => kind.value==='model'
  ? modelPreviews.index.value(props.entry.path,geometry.value) : undefined);
const swatches = computed<PreviewOption[]>(() => props.catalog.objects
  .filter(o => o.kind==='texture' && !o.issue)
  .map(o => ({ value:o.path, path:o.path, label:o.label, kind:'texture' })));
const saved = computed(() => modelPreviews.get(props.entry.path,geometry.value));
const reports = usePreviewDiagnostics();
watch([material,geometry,()=>props.entry.path,()=>props.error],()=>{
  reports.clear();
  if (props.error) return reports.report(props.entry.path,props.error);
  if (kind.value!=='model' || !geometry.value) return;
  if (material.value?.missing) reports.report(props.entry.path,msg('motion.missingSurface',{path:material.value.file}),false,'warning');
  else if (!material.value) reports.report(props.entry.path,msg('motion.noSurface',{id:geometry.value}),false,'warning');
},{immediate:true});

// LRange commits keyboard edits on Enter or blur. Show the size while typing too.
function estimate(event: Event) {
  const field = event.target as HTMLInputElement;
  typedScale.value = field.type === 'number' && Number.isFinite(field.valueAsNumber)
    ? Math.max(minScale, Math.min(maxScale, field.valueAsNumber)) : undefined;
}
function resetScale() {
  // Discard an uncommitted numeric draft even when the bound value is already 1.
  if (typedScale.value !== undefined) scaleRevision.value++;
  typedScale.value = undefined;
  options.value.scale = textureDefaults.scale;
}
const effectiveScale = computed(() => typedScale.value ?? options.value.scale ?? textureDefaults.scale);
const projected = computed(() => rule.value?.originalSize && scaledSize(rule.value.originalSize, effectiveScale.value));
const tooLarge = computed(() => !!projected.value && !validDimensions(projected.value));
const pixels = (size: Dimensions) => size.width + ' × ' + size.height + ' px';
async function applyImport() {
  if (!props.disk || props.busy || applying.value || tooLarge.value || changed.value) return;
  applying.value = true;
  try { await props.reimport(props.entry.path, props.disk.hash, { ...options.value, scale: effectiveScale.value }); }
  finally { applying.value = false; }
}
</script>

<template>
  <aside class="inspector semantic asset-inspector" :class="{ embedded }" :data-inspected="embedded ? undefined : entry.path" :data-sub-asset="embedded ? entry.path : undefined">
    <div v-if="!embedded && !$slots.default" class="identity">
      <LIcon :name="kind === 'texture' ? 'color' : 'layers'"/>
      <div><strong>{{ entry.label }}</strong><small>{{ plugin(entry.kind).label }}</small></div>
      <LButton v-if="kind==='model'" icon="vector3" icon-only variant="subtle" data-open-model
        :label="t('voxel.edit')" :title="t('voxel.edit')" @click="emit('open',entry.path)"/>
      <IconButton v-if="/\.png$/i.test(entry.path)" name="pencil" data-open-pixels
        :label="pixelLabels().title" :title="pixelLabels().title" @click="emit('open',entry.path)"/>
      <LButton icon="close" icon-only variant="subtle" :label="t('assets.close')" @click="emit('close')"/>
    </div>
    <InspectorIssue v-if="error" :message="display(error)" reported/>
    <p v-else-if="!disk" class="hint">{{ t('assets.reading') }}</p>
    <KeepAlive>
      <Preview v-if="kind==='model' && disk && !error" :session="session" :resource="entry.path" :draft="disk.content"
               :model="entry.path" :model-id="geometry" :material="material && !material.missing ? material.file : undefined"
               :material-method="material && !material.missing ? material.method : undefined" standalone/>
    </KeepAlive>
    <template v-if="disk && !error">
      <slot v-if="$slots.default"/>
      <component v-else-if="kind!=='model'" :is="assetPreviews[kind]" :entry="entry" :disk="disk" :session="session"
                 :preview="options.preview" :loop="options.loop"/>
      <template v-if="kind==='model' && geometry">
        <LPropertyRow v-if="!rule && choices.length>1" :label="t('assets.preview')">
          <LSelect v-model="options.preview!" :label="t('assets.preview')" :options="choices.map(value => ({ label:value, value }))"/>
        </LPropertyRow>
        <PreviewReference :label="t(material?.native ? 'motion.textureFallback' : 'motion.texture')"
                          :title="material?.native && !material.missing ? t('motion.nativeSurface',{path:material.file}) : undefined"
                          :options="swatches" :value="saved" texture
                          @bind="modelPreviews.set(entry.path,geometry,$event)" @locate="emit('locate',$event)"/>
      </template>
      <LButton v-if="kind === 'texture' && !entry.subpack && bindable && !bound" class="use" icon="link" :disabled="busy"
               @click="emit('bind', entry.path)">{{ t('assets.useIcon') }}</LButton>
      <LPropertyGroup v-if="rule && !($slots.default && changed) && plugin(entry.kind).inspector === 'asset'" :label="t('assets.settings')" :collapsed="!!$slots.default">
        <p v-if="changed && !applying" class="warning">{{ kind === 'animation' ? t('assets.animationEdited') : t('assets.external') }}</p>
        <template v-else>
          <template v-if="kind === 'texture' && !/\.tga$/i.test(entry.path)">
            <p v-if="rule.scale && rule.scale > maxScale" class="hint">{{ t('assets.savedScale', { scale: rule.scale, maxScale }) }}</p>
            <LPropertyRow :label="t('assets.factor')" :model-value="effectiveScale" :default-value="textureDefaults.scale"
                          :disabled="busy || applying" @reset="resetScale">
              <LRange :key="scaleRevision" v-model="options.scale!" :label="t('assets.factor')" unit="×" :min="minScale" :max="maxScale"
                      :step="0.1" :precision="2" :disabled="busy || applying" :invalid="tooLarge" modifiers
                      @input="estimate" @focusout="typedScale = undefined" @keydown.esc.capture="typedScale = undefined"
                      @update:model-value="typedScale = undefined"/>
            </LPropertyRow>
            <LPropertyRow v-model="options.algorithm!" :label="t('assets.sampling')" :default-value="textureDefaults.algorithm"
                          :disabled="busy || applying">
              <LSelect v-model="options.algorithm!" :label="t('assets.sampling')" :options="algorithms" :disabled="busy || applying"/>
            </LPropertyRow>
          </template>
          <LPropertyRow v-if="choices.length > 1" :label="t('assets.preview')">
            <LSelect v-model="options.preview!" :label="t('assets.preview')" :options="choices.map(value => ({ label: value, value }))"/>
          </LPropertyRow>
          <LPropertyRow v-if="kind === 'audio'" :label="t('assets.loopAudio')">
            <LSwitch v-model="options.loop!" :label="t('assets.loopAudio')" hide-label/>
          </LPropertyRow>
          <div class="apply-row">
            <output v-if="projected" :class="{ warning: tooLarge }">{{ t('assets.estimate') }} <span>{{ pixels(projected) }}</span></output>
            <LButton class="apply" icon="reset" variant="primary" :disabled="busy || tooLarge"
                     :aria-busy="applying" @click="applyImport">{{ applying ? t('assets.importing') : t('assets.reimport') }}</LButton>
          </div>
          <InspectorIssue v-if="tooLarge" :message="t('assets.size', { maxEdge })"/>
        </template>
      </LPropertyGroup>
      <textarea v-if="details && !$slots.default" class="asset-info" :aria-label="t('assets.info')" :value="details"
                rows="2" readonly spellcheck="false"/>
    </template>
  </aside>
</template>

<style scoped>
.identity > div { flex: 1; min-width: 0; }
.identity small { font-family: var(--l-font); }
.asset-inspector > :deep(.preview) { height: clamp(185px, 85cqw, 310px); border-radius: 4px; }
.asset-inspector.embedded { padding: 0; overflow: visible; background: transparent; gap: 6px; }
.asset-inspector.embedded > :deep(.preview) { height: clamp(150px, 65cqw, 230px); }
.asset-inspector.embedded > :deep(.image-preview) { margin-bottom: 2px; }
.asset-inspector.embedded > .preview-reference { margin: 2px 0 4px; }
.asset-inspector > .preview-reference { margin-top: 8px; }
.asset-inspector > :deep(audio) { height: 38px; width: 100%; }
.asset-inspector > .use { width: 100%; margin-bottom: 8px; }
.asset-inspector :deep(.l-property-content:not([hidden])) { grid-template-columns: minmax(0,1fr); padding: 8px 5px; gap: 7px; }
.asset-inspector :deep(.l-field) { min-width: 0; }
.asset-inspector :deep(.l-range .l-field) { flex: 0 0 72px; }
.asset-inspector :deep(.l-range .l-slider) { flex: 1; }
.asset-inspector :deep(.l-numeric-input) { padding-inline: 7px 2px; font-family: var(--l-font); }
.apply-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
output { font-size: 12px; color: var(--l-text-2); font-variant-numeric: tabular-nums; }
output span { display: inline-block; margin-left: 3px; color: var(--l-text); }
output.warning span { color: inherit; }
.apply { margin-left: auto; padding-inline: 12px; gap: 6px; font-size: 12.5px; font-weight: 500; }
.apply :deep(.l-icon) { width: 14px; height: 14px; }
.asset-info {
  display: block; flex: none; box-sizing: border-box; overflow: hidden;
  field-sizing: content; width: 100%; min-width: 0; margin: 6px 0 0; padding: 0 2px; border: 0; resize: none;
  background: transparent; color: var(--l-text-2); font: 12px/1.55 var(--l-font); font-variant-numeric: tabular-nums;
  white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;
}
.asset-info:focus-visible { outline: 1px solid var(--l-line-strong); outline-offset: 2px; border-radius: 2px; }
@container (max-width: 240px) {
  .apply { width: 100%; }
}
@container (max-width: 168px) {
  .asset-info { font-size: 11.25px; padding-inline: 0; }
}
</style>
