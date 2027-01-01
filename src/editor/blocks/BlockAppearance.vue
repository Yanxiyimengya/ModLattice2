<script setup lang="ts">
import { read, record, text } from '../../../electron/serialization/values';
import type {Scope} from '../../../electron/application/itemTargets';
import {materialFields,sharedRenderMethods} from '../../../electron/platforms/bedrock/componentContract';
import {uncovered} from '../../../electron/platforms/bedrock/discovery/panels';
import {properties} from '../../../electron/platforms/bedrock/discovery/properties';
import PropertyNode from '../entities/PropertyNode.vue';
import type {FieldHost} from '../entities/fieldHost';
import {modernMaterial,renderMethods,validAmbient,maskedTintAllowed} from '../../../electron/platforms/bedrock/blocks/renderMethods';
import { assetProvider } from '../resources/selection';
import type { Target } from '../../../electron/platforms/bedrock/compatibility/target';
import { capability, ruleFor } from '../../../electron/platforms/bedrock/compatibility/bedrock';
import { context } from '../../../electron/platforms/bedrock/compatibility/target';
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue';
import { LNumber, LButton, LDialog, LIcon, LMenu, LPropertyGroup, LPropertyRow, LSelect, LSwitch, LTooltip, type MenuItem } from 'lattice-ui';
import { object, type Catalog } from '../../../electron/platforms/bedrock/bedrock';
import { t, failure, diagnostic, type Text } from '../../../electron/i18n';
import { appearanceChanges, assignTexture, bindings, builtinBlock, crossBlock, faces, fullBlock, geometry, geometryId, geometryMatches, groupOf, legacyMap,
  assignMaterialSetting, mappingMode, material, materials, materialSlots, type Change, type Data, type Face, type Mode } from '../../../electron/platforms/bedrock/blocks/materials';
import { faceEditingKey } from './faceEditing';
import { resourceType } from '../drag';
import { basename } from '../documents';
import { usePreviews } from '../previews';
import AssetSlot from '../AssetSlot.vue';
import TexturePicker from '../TexturePicker.vue';
import Thumbnail from '../Thumbnail.vue';
import {cubeChanges,fullCube,legacyFullBlock,rotatedDown} from '../../../electron/platforms/bedrock/blocks/materials';

const props = defineProps<{
  platform?:Scope; session: string; catalog: Catalog; id: string; format: string; target: Target; local: Data; base: Data;
  override: boolean; visibleScope: boolean; locked: boolean; revision: number; register: (path: string) => Promise<string>;
}>();
const emit = defineEmits<{ edit: [changes: Change[]]; notify: [error: Text]; locate: [path: string, inspect?: boolean]; source: [] }>();
const face = defineModel<Face>('face');
const cache = usePreviews();
const ctx=computed(()=>context(props.target,props.format));
const portable=computed(()=>props.platform!==undefined&&props.platform!=='bedrock');
const geo = computed(() => props.local[geometry] ?? props.base[geometry]);
const modelId = computed(() => geometryId(geo.value));
const cube = computed(() => fullCube(modelId.value));
const modesUV=computed(()=>[{value:'format',label:t('native.cubeFormat')},{value:'original',label:t('native.cubeOriginal')}]);
const orientations=computed(()=>{
  if(portable.value)return [];
  const hand=read(props.local,'minecraft:item_visual','geometry');
  const allowed=capability(context(props.target,props.format),'block.full_block_v1').allowed;
  return [geo.value,hand].flatMap((value,i)=>{
    const id=geometryId(value);
    if (!value||!fullCube(id)||!allowed&&id!==legacyFullBlock) return [];
    return [{hand:!!i,label:t(i?'native.cubeHand':'native.cubeBottom'),mode:id===legacyFullBlock?'original':'format',
      hint:t(rotatedDown(id,props.format)?'native.cubeRotated':'native.cubeLegacy')}];
  });
});
function orient(mode:string,hand:boolean) {
  if (disabled.value || mode!=='format'&&mode!=='original') return;
  try {emit('edit',cubeChanges(props.local,props.base,context(props.target,props.format),mode,hand))}
  catch(error){emit('notify',diagnostic(error))}
}
const model = computed(() => {
  if (builtinBlock(modelId.value)) return;
  const matches = geometryMatches(props.catalog,modelId.value);
  return matches.length === 1 && !matches[0].issue ? matches[0] : undefined;
});
const info = computed(() => model.value?.models?.[modelId.value]);
const slots = computed(() => materialSlots(geo.value,info.value));
const slot = ref('');
watch(slots, list => { if (cube.value || !list.includes(slot.value)) slot.value = cube.value ? '' : list[0] ?? ''; }, { immediate: true });
const legacy = computed(() => legacyMap((props.catalog.legacyBlocks?.[props.id] as Data)?.textures));
const inherited = computed(() => props.base[materials] ?? (cube.value ? legacy.value : {}));
const rawMap = computed(() => props.local[materials] ?? inherited.value);
const map = computed<Data>(() => record(rawMap.value));
const active = computed(() => bindings(map.value,slots.value));
const mode = ref<Mode>(cube.value ? mappingMode(map.value) : 'all');
const busy = ref(false);
defineExpose({ busy });
const disabled = computed(() => props.locked || busy.value || !object(rawMap.value)
  || !capability(context(props.target,props.format),'block.appearance').allowed);
const editing = inject(faceEditingKey)!;
const over = editing.hover;
const focused = computed(() => over.value ?? face.value);
const group = computed(() => focused.value ? groupOf(mode.value, focused.value) : []);
const targets = computed(() => {
  if (!cube.value) return [slot.value];
  if (portable.value) return faces;
  return face.value ? groupOf(mode.value, face.value) : [];
});
const groupLabel = computed(() => {
  if (!cube.value || !face.value) return t('inspector.material');
  if (targets.value.length === 6) return t('blocks.all');
  if (targets.value.length === 4) return t('blocks.sides');
  if (targets.value.length === 2) return t('blocks.ends');
  return t(('blocks.' + face.value) as 'blocks.south');
});
const modes = computed(() => (['all','caps','split','each'] as const).map(value => ({ value, label: t('blocks.' + value as 'blocks.all') })));
const renderTargets = computed<readonly string[]>(() => cube.value && mode.value === 'all' ? faces : targets.value);
const renderModes = computed(() => new Set(active.value.slots
  .filter(s => s.texture && renderTargets.value.includes(s.name))
  .map(s => text(s.def?.render_method) ?? 'opaque')));
const methodOptions = computed(() => {
  const options = (portable.value?sharedRenderMethods:renderMethods(ctx.value)).map(value => ({ value, label: t('blocks.' + value as 'blocks.opaque') }));
  if (!cube.value || renderModes.value.size === 1) return options;
  const label = !renderTargets.value.length ? t('blocks.renderPick')
    : renderModes.value.size ? t('blocks.renderMixed') : t('blocks.pick');
  return [{value:'',label,disabled:true}, ...options];
});
const textures = computed(() => props.catalog.objects.filter(o => o.kind === 'texture'));
const models = computed(() => props.catalog.objects.filter(o => o.kind === 'model'));
const provider = computed(()=>assetProvider(props.catalog.objects));
function pathFor(key: string) {
  const name = material(map.value,key)?.texture;
  if (typeof name !== 'string' || !Object.hasOwn(props.catalog.terrain ?? {},name)) return;
  const path = props.catalog.terrain![name];
  return provider.value.resolve(path)?.type === 'texture' ? path : undefined;
}
const texture = computed(() => {
  const key = cube.value ? portable.value ? '*' : face.value : slot.value;
  return key ? pathFor(key) : undefined;
});
const current = computed(() => active.value.slots.find(s => s.name === slot.value));
const settings=computed(()=>active.value.slots.find(s=>s.texture&&renderTargets.value.includes(s.name))?.def);
const ambient=computed(()=>{
  const v=settings.value?.ambient_occlusion;
  return typeof v==='number'?Math.max(0,Math.min(10,v)):v===false?0:1;
});
const invalidAmbient=computed(()=>settings.value?.ambient_occlusion!==undefined&&!validAmbient(ctx.value,settings.value.ambient_occlusion));
const schema=computed(()=>portable.value?undefined:properties(ctx.value,'block',materials));
const extra=computed(()=>uncovered(schema.value?.fields?.['*'],settings.value,materialFields));
// Preserve named definitions that have no bound face or model slot. Resolved
// aliases and active definitions are already edited by the slot controls.
const unbound=computed(()=>schema.value?.map?Object.keys(map.value).filter(k=>!active.value.used.has(k)
  || !active.value.slots.some(s=>s.texture&&s.path.has(k))):[]);
const slotHost:FieldHost={
  get ctx(){return ctx.value},get catalog(){return props.catalog},get locked(){return disabled.value},
  set(keys,value){
    if(keys.length===2&&!maskedTintAllowed({...record(map.value[keys[0]]),[keys[1]]:value})){
      emit('notify',diagnostic(failure('blocks.maskTint')));
      return;
    }
    patch([{keys,value}]);
  }
};
const host:FieldHost={
  get ctx(){return ctx.value},get catalog(){return props.catalog},get locked(){return disabled.value},
  set([key],value){changeSetting(String(key),value)}
};
const picking = ref(false), chooseModel = ref(false);
const confirm = ref(false), clearing = ref(false);
let pending: (() => void) | undefined;
let alive = true;
onBeforeUnmount(() => { alive = false; });
watch(() => props.revision, () => { confirm.value = false; pending = undefined; });
watch(modelId, () => {
  face.value = undefined;
  mode.value = cube.value ? mappingMode(map.value) : 'all';
  slot.value = cube.value ? '' : slots.value[0] ?? '';
  picking.value = confirm.value = false;
  pending = undefined;
});
function pick(isModel: boolean) {
  chooseModel.value = isModel;
  picking.value = true;
}
function patch(changes: Change[], id?: string) {
  if (!alive || props.locked) return;
  const base = { ...props.base, [materials]: inherited.value };
  emit('edit',appearanceChanges(props.local,base,props.format,changes,id,!props.override && !Object.keys(legacy.value).length));
}
function changeSetting(name:string,value:unknown) {
  if(disabled.value)return;
  const keys=renderTargets.value;
  if(active.value.slots.some(s=>keys.includes(s.name)&&s.def&&!maskedTintAllowed({...s.def,[name]:value}))){
    emit('notify',diagnostic(failure('blocks.maskTint')));
    return;
  }
  const changes=assignMaterialSetting(map.value,keys,name,value,slots.value);
  if(changes.length)patch(changes);
}
async function bindModel(path: string, selected?: string) {
  if (disabled.value||portable.value) return;
  const revision = props.revision;
  busy.value = true;
  try {
    if (!path) return patch([],fullBlock);
    const row = models.value.find(o => o.path === path);
    const preferred = props.catalog.imports[path]?.preview;
    const id = selected ?? (preferred && row?.geometry?.includes(preferred) ? preferred : row?.id);
    const data = id && row?.models?.[id];
    if (data && data.invalidUV) throw failure('preview.uv');
    if (!row || row.issue || !id || !data || data.unsupported) throw failure('blocks.unsupportedModel');
    if (data.rotated && !capability(context(props.target,data.format),'geometry.uv_rotation').allowed)
      throw failure('blocks.uvVersion',{version:ruleFor('geometry.uv_rotation')!.format!});
    if (geometryMatches(props.catalog,id).length !== 1) throw failure('preview.noModel',{ id });
    const disk = await window.desktop.readDocument(props.session,path);
    if (disk.hash !== row.hash) throw failure('studio.reselect');
    await cache.mesh(path,true,id,disk,true);
    if (!alive || revision !== props.revision || geometryMatches(props.catalog,id).length !== 1 ||
        props.catalog.objects.find(o => o.path === path)?.hash !== disk.hash)
      throw failure('studio.reselect');
    patch([],id);
  } catch (error) { emit('notify',diagnostic(error)); }
  finally { busy.value = false; }
}
function bindTexture(path: string, keys: readonly string[] = targets.value) {
  if (disabled.value || !keys[0]) return;
  const revision = props.revision, isCube = cube.value, hash = model.value?.hash, id = modelId.value;
  const stale = () => !alive || revision !== props.revision || props.locked || hash !== model.value?.hash || id !== modelId.value;
  async function apply() {
    busy.value = true;
    try {
      let key = '';
      if (path) {
        if (!textures.value.some(o => o.path === path && !o.issue)) throw failure('studio.dropTexture');
        const img = new Image();
        img.src = (await window.desktop.readDocument(props.session,path)).content;
        await img.decode();
        if (stale()) throw failure('studio.reselect');
        key = await props.register(path);
      }
      if (stale()) throw failure('studio.reselect');
      const changes = assignTexture(map.value,keys,key,isCube,slots.value);
      if (changes.length) patch(changes);
    } catch (error) { emit('notify', diagnostic(error)); }
    finally { busy.value = false; }
  }
  const mixed = new Set(keys.map(k => material(map.value,k)?.texture)).size > 1;
  if (mixed && keys.some(k => material(map.value,k)?.texture && pathFor(k) !== path)) {
    clearing.value = !path;
    pending = apply;
    confirm.value = true;
  } else void apply();
}
function drag(event: DragEvent, name?: Face) {
  const transfer = event.dataTransfer;
  if (!transfer?.types.includes(resourceType)) return;
  const drop = event.type === 'drop';
  const path = drop ? transfer.getData(resourceType) : editing.source();
  if (!name || disabled.value || !cube.value || !path || provider.value.resolve(path)?.type !== 'texture'
    || (drop && (path !== editing.source() || (over.value && over.value !== name)))) {
    over.value = undefined;
    transfer.dropEffect = 'none';
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  transfer.dropEffect = 'copy';
  if (!drop) { over.value = name; return; }
  editing.end();
  face.value = name;
  // Use the actual hit, never the previous v-model value during this event.
  bindTexture(path, groupOf(mode.value,name));
}
const editableView = computed(() => cube.value && props.visibleScope && props.catalog.roots.rp !== undefined);
watch(editableView,(active,_,cleanup) => {
  if (!active) return;
  const control = {
    drag,
    highlight: () => focused.value ? {
      face: focused.value, group: group.value, dragging: !!over.value,
    } : undefined,
  };
  editing.target.value = control;
  cleanup(() => {
    if (editing.target.value === control) {
      editing.target.value = undefined;
      over.value = undefined;
    }
  });
},{ immediate:true });
const bound = (name: Face) => !!material(map.value,name)?.texture;
const actions = computed<MenuItem[]>(() => [
  { id:'select', label:t('lattice.selectResource'), icon:'search', disabled:disabled.value },
  { id:'locate', label:t('lattice.locate'), icon:'arrowUpRight', disabled:!texture.value },
  { id:'separator', label:'', separator:true },
  { id:'clear', label:t('lattice.clear'), icon:'close', shortcut:'Del', disabled:disabled.value || !face.value || !bound(face.value) },
]);
function action(id: string) {
  if (!face.value) return;
  if (id === 'locate' && texture.value) emit('locate',texture.value,false);
  if (disabled.value) return;
  if (id === 'select') pick(false);
  if (id === 'clear' && bound(face.value)) bindTexture('');
}
function clearFace(name: Face) {
  if (!bound(name) || disabled.value) return;
  face.value = name;
  bindTexture('',groupOf(mode.value,name));
}
const labels = computed(() => ({
  west: t('blocks.west'), east: t('blocks.east'), up: t('blocks.up'), down: t('blocks.down'),
  south: t('blocks.south'), north: t('blocks.north'),
}));
const axes = { west: '−X', east: '+X', up: '+Y', down: '−Y', south: '+Z', north: '−Z' };
</script>

<template>
  <LPropertyGroup class="block-look" :label="t('inspector.appearance')">
    <p v-if="catalog.roots.rp === undefined" class="hint">{{ t('blocks.noPack') }}</p>
    <template v-else>
      <AssetSlot v-if="!portable" slot-id="model" :label="cube ? t('blocks.cube') : modelId === crossBlock ? t('blocks.cross') : t('blocks.model')" :provider="provider"
                 :path="model?.path" :model-id="modelId" :bound="!builtinBlock(modelId)" :locked="disabled" @bind="(_,path) => bindModel(path)"
                 @pick="pick(true)" @locate="emit('locate',$event)"/>
      <LButton v-if="modelId === crossBlock" variant="subtle" icon="reset" :disabled="disabled"
               @click="bindModel('')">{{ t('blocks.cube') }}</LButton>
      <LPropertyRow v-if="!portable && model && (model.geometry?.length ?? 0) > 1" :label="t('blocks.modelId')">
        <LSelect :label="t('blocks.modelId')" :options="model.geometry!.map(value => ({ label:value,value }))" :model-value="modelId"
                 :disabled="disabled" @update:model-value="bindModel(model!.path,$event)"/>
      </LPropertyRow>
      <LPropertyRow v-for="row of orientations" :key="row.label" :label="row.label" :title="row.hint">
        <LSelect :label="row.label" :data-cube-uv="row.hand?'hand':'block'" :model-value="row.mode" :options="modesUV"
          :disabled="disabled" @update:model-value="orient($event,row.hand)"/>
      </LPropertyRow>
      <AssetSlot v-if="portable && cube" slot-id="material" :label="t('kind.texture')" :provider="provider" :path="texture"
                 :bound="!!settings" :locked="disabled" @bind="(_,path)=>bindTexture(path)" @pick="pick(false)" @locate="emit('locate',$event)"/>
      <template v-else-if="cube">
        <LPropertyRow :label="t('blocks.mapping')" :title="t('blocks.keep')">
          <LSelect v-model="mode" :label="t('blocks.mapping')" :options="modes" class="block-mapping" :disabled="disabled"/>
        </LPropertyRow>
        <LMenu class="face-actions" :label="t('lattice.resourceMenu')" :items="actions" @select="action">
          <template #trigger="{ openAt, opened, controls }">
            <div class="face-net" :class="{ interacting: opened || over }">
              <LTooltip v-for="name in faces" :key="name" :style="{ gridArea:name, minWidth:0 }"
                        :text="labels[name] + ' ' + axes[name] + ' (' + (pathFor(name) ? basename(pathFor(name)!) : t('blocks.pick')) + ')'">
                <button type="button" :data-face="name" :aria-label="labels[name] + ' ' + axes[name]"
                        :data-drop-target="over === name || undefined" :aria-pressed="group.includes(name)" :aria-expanded="opened && name === face"
                        :aria-controls="name === face ? controls : undefined" aria-haspopup="menu"
                        :class="{ primary: name === focused, over: over && group.includes(name) }"
                        @click="face = name" @dblclick="face = name; !disabled && pick(false)"
                        @contextmenu.stop.prevent="face = name; openAt($event)"
                        @keydown.up.down="face = name"
                        @keydown.enter.prevent="face = name; !disabled && pick(false)" @keydown.delete.stop.prevent="clearFace(name)"
                        @dragover="drag($event,name)" @dragleave="over = undefined" @drop="drag($event,name)">
                  <Thumbnail v-if="pathFor(name)" :path="pathFor(name)!"/>
                  <LIcon v-else-if="bound(name)" name="alert"/>
                  <span class="face-name">{{ labels[name] }}</span>
                </button>
              </LTooltip>
            </div>
          </template>
        </LMenu>
      </template>
      <LPropertyRow v-else-if="slots.length" :label="t('blocks.slot')">
        <LSelect v-model="slot" :label="t('blocks.slot')" :disabled="disabled"
                 :options="slots.map(value => ({ value, label: value === '*' ? t('blocks.defaultSlot') : value }))"/>
      </LPropertyRow>
      <LButton v-else variant="subtle" icon="code" :title="t('blocks.invalidAppearance')" @click="emit('source')">{{ t('workbench.source') }}</LButton>
      <template v-if="cube || slot">
        <AssetSlot v-if="!cube" :key="slot" slot-id="material" :label="t('inspector.material')" :provider="provider" :path="texture"
                   :bound="!!current?.texture || (!current?.def && !!current?.path.size)" :locked="disabled" @bind="(_,path) => bindTexture(path)"
                   @pick="pick(false)" @locate="emit('locate',$event)"/>
        <p v-if="!cube && active.missing.length" class="hint" role="status">
          {{ t('blocks.unassigned',{names:active.missing.map(name => name === '*' ? t('blocks.defaultSlot') : name).join(', ')}) }}
        </p>
      </template>
      <template v-if="override">
        <LButton v-if="local[geometry] || local[materials]" variant="subtle" icon="reset" :disabled="disabled"
                 @click="emit('edit',[geometry,materials].map(k => ({keys:[k],value:undefined})))">{{ t('blocks.revert') }}</LButton>
      </template>
      <TexturePicker v-model="picking" folder="blocks" :model="chooseModel" :textures="chooseModel ? models : textures" :session="session"
                     :active="chooseModel ? model?.path : texture" @choose="chooseModel ? bindModel($event) : bindTexture($event)"/>
      <LDialog v-model="confirm" :title="t(clearing ? 'blocks.clearGroup' : 'blocks.confirmGroup')">
        <p>{{ groupLabel }}: {{ t('blocks.mixed') }}</p>
        <div class="block-actions">
          <LButton @click="confirm = false">{{ t('common.cancel') }}</LButton>
          <LButton variant="primary" @click="confirm = false; pending?.()">{{ t('common.confirm') }}</LButton>
        </div>
      </LDialog>
    </template>
    <template v-if="settings">
      <LPropertyRow :label="t('blocks.render')">
        <LSelect data-block-render :label="t('blocks.render')" :options="methodOptions"
                 :model-value="renderModes.size===1?[...renderModes][0]:''" :disabled="disabled"
                 @update:model-value="changeSetting('render_method',$event)"/>
      </LPropertyRow>
      <LPropertyRow :label="t('blocks.dimming')">
        <LSwitch :model-value="settings.face_dimming!==false" hide-label :label="t('blocks.dimming')" :disabled="disabled"
                 @update:model-value="changeSetting('face_dimming',$event)"/>
      </LPropertyRow>
      <LPropertyRow data-ambient :label="t('blocks.ao')" :invalid="invalidAmbient" :title="invalidAmbient?t('blocks.invalidAmbient'):undefined">
        <LNumber v-if="modernMaterial(ctx)||typeof settings.ambient_occlusion==='number'||invalidAmbient"
                 :model-value="ambient" :label="t('blocks.ao')" :min="0" :max="10" :step=".1" :disabled="disabled"
                 @update:model-value="changeSetting('ambient_occlusion',$event)"/>
        <LSwitch v-else :model-value="settings.ambient_occlusion!==false" hide-label :label="t('blocks.ao')" :disabled="disabled"
                 @update:model-value="changeSetting('ambient_occlusion',$event)"/>
        <template v-if="invalidAmbient" #actions>
          <LButton data-fix-ambient icon="check" icon-only variant="subtle" :disabled="disabled" :label="t('common.confirm')"
                   :title="String(settings.ambient_occlusion)+' → '+ambient" @click="changeSetting('ambient_occlusion',ambient)"/>
        </template>
      </LPropertyRow>
      <PropertyNode v-if="extra" :host="host" :spec="extra.spec" :value="extra.value" :path="[]" :component="materials" name="*" root/>
    </template>
    <template v-if="schema?.map">
      <PropertyNode v-for="name in unbound" :key="name" :host="slotHost" :spec="schema.map" :value="map[name]"
        :path="[name]" :component="materials" :name="name"/>
    </template>
  </LPropertyGroup>
</template>

<style scoped>
.face-actions { display: block; min-width: 0; }
.face-net {
  display: grid; width: min(100%, 272px); margin: 4px auto 6px; gap: 5px;
  grid-template-areas: ". up . ." "west south east north" ". down . .";
  grid-template-columns: repeat(4,minmax(0,1fr));
}
.face-net :deep(.l-tooltip-wrap) { display: block; aspect-ratio: 1; width: 100%; }
.face-net.interacting :deep(.l-tooltip-bubble) { display: none; }
.face-net button {
  position: relative; display: grid; place-items: center; width: 100%; min-width: 0; aspect-ratio: 1;
  font: inherit; font-size: 11px; color: var(--l-text-2); cursor: pointer;
  background-color: var(--canvas); padding: 0; border: 1px solid var(--l-line-strong); border-radius: 4px; overflow: hidden;
}
.face-net :deep(.thumbnail) { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.face-net [data-face=down] :deep(img) { transform: rotate(180deg); }
.face-net :deep(.thumbnail img) { object-fit: fill; }
.face-net button > * { pointer-events: none; }
.face-net button[aria-pressed=true] { outline: 1px solid var(--l-accent); color:var(--l-text); }
.face-net button.primary, .face-net button.over { outline: 2px solid var(--l-accent); }
.face-net button:hover { background: var(--l-accent-soft); border-color: var(--l-accent); }
.face-net button.over::after { position: absolute; content: ""; inset: 0; background: var(--l-accent-soft); }
.face-net button.over.primary::after { box-shadow: inset 0 0 0 2px var(--l-accent); }
.face-net :is(.thumbnail,.l-icon) ~ .face-name { position: absolute; bottom: 1px; left: 1px; background: #101217bd; color: white; border-radius: 2px; padding: 1px 3px; }
.face-name { line-height: 1.15; }
.hint { color: var(--l-text-2); font-size: 12px; line-height: 1.4; }
@container l-inspector (max-width: 225px) {
  .face-net button { font-size: 10px; }
  .face-net .face-name { max-width: 100%; text-overflow: ellipsis; overflow: hidden; }
}
</style>
