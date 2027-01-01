<script setup lang="ts">
import type {Scope} from '../../../../electron/application/itemTargets';
import {supportsComponent} from '../../../../electron/platforms/bedrock/componentContract';
import {read,text as asText} from '../../../../electron/serialization/values';
import {inventory,matches,title,tokens,words} from '../../../../electron/platforms/bedrock/discovery/native';
import { assetProvider } from '../../resources/selection';
import { formats } from '../../../../electron/platforms/bedrock/compatibility/bedrock';
import {particlePair} from '../../../../electron/platforms/bedrock/particles/combinations';
import { computed, h, ref, shallowRef, watch } from 'vue';
import { createPropertyEditorRegistry, LButton, LDialog, LPropertyInspector, LPropertyRow, LSegmentedControl,
  LSelect, LTooltip, LTreePicker, type MenuItem, type PropertyField, type PropertyGroup, type TreeNode } from 'lattice-ui';
import { object, particleMaterials, targetContext, type Entry } from '../../../../electron/platforms/bedrock/bedrock';
import {componentMatch,revealComponent} from '../../componentTools';
import { t,type Message } from '../../../../electron/i18n';
import { inspectorFolds, personalIds } from '../../preferences';
import AssetSlot from '../../AssetSlot.vue';
import TexturePicker from '../../TexturePicker.vue';
import ParticleField from './ParticleField.vue';
import Links from './Links.vue';
import { provideInspector } from './context';
import { changes, fields, label, rules, vector, type Change, type Data, type Rule } from './fields';

const props = defineProps<{
  platform?:Scope;
  session: string; resource: string; data: unknown; resources: Entry[]; target: string;
  rp?: string; locked: boolean; order?: string[];
}>();
const emit = defineEmits<{ edit: [changes: Change[]]; source: []; locate: [path: string]; reorder: [order: string[]] }>();
const effect = computed<Data>(() => object(props.data) && object(props.data.particle_effect) ? props.data.particle_effect : {});
const known = computed(() => object(props.data) && props.data.format_version === formats.particle && targetContext(props.target).known);
const locked = computed(() => props.locked || !known.value);
const params = computed(() => {
  const render=read(effect.value,'description','basic_render_parameters');
  return object(render)?render:undefined;
});
const components = computed<Data>(() => object(effect.value.components) ? effect.value.components : {});
const events = computed(() => object(effect.value.events) ? Object.keys(effect.value.events) : []);
const tab = ref('emitter');
const sections = ['emitter','lifetime','motion','appearance'] as const;
const tabs = computed(() => [...sections,'links' as const].map(value => ({ value, label: label(value) })));
const folded = inspectorFolds('components.' + props.resource);
const registry = createPropertyEditorRegistry();
registry.register('particle.field', {
  render: ({ field, control, update, action }) => h(ParticleField, {
    target:props.target,title: field.label, value: field.value, editor: field.editor, spec: field.spec, disabled: control.disabled,
    onChange: update, onAction: action,
  }),
});
const installed = (rule: Rule) => Object.hasOwn(components.value,rule.id);
const active = computed(() => {
  const rank = new Map((props.order ?? []).map((key,i) => [key,i]));
  return rules.filter(installed).sort((a,b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
});
const other = computed(() => Object.keys(components.value).filter(key => !rules.some(rule => rule.id === key)));
const groups = computed<PropertyGroup[]>(() => active.value.filter(rule => rule.tab === tab.value).map(rule => ({
  id: rule.id,label: label(rule.name),collapsed: folded.has(rule.id),fields: fields(rule,components.value[rule.id],events.value),
})));
function reorder(order: string[]) {
  const ids = order.slice();
  emit('reorder',active.value.map(rule => rule.tab === tab.value ? ids.shift()! : rule.id));
}
function collapse(next: PropertyGroup[]) {
  for (const group of next) folded.set(group.id, !!group.collapsed);
}
const component = (id: string) => ['particle_effect','components',id];
const host=ref<HTMLElement>();
const confirm = ref(false);
const message = ref('');
const pending = shallowRef<Change[]>([]);
watch(() => props.data, () => { confirm.value = false; pending.value = []; });
function apply(patches: Change[], warning?: string) {
  if (locked.value || !patches.length) return;
  if (warning) {
    pending.value = patches;
    message.value = warning;
    confirm.value = true;
  } else {
    emit('edit',patches);
    const last=patches.at(-1)!;
    if(last.keys.length===3 && last.value!==undefined && !Object.hasOwn(components.value,last.keys[2]))
      revealComponent(host.value,String(last.keys[2]));
  }
}
function change(id: string, field: PropertyField) {
  const path = field.id ? field.id.split('.') : [];
  const current = read(components.value,id,...path);
  const value = field.value === '' && field.id.endsWith('_event') ? undefined : field.value;
  const retainedColor = id==='minecraft:particle_appearance_tinting' && field.id==='color' &&
    object(value) && !Array.isArray(value) && object(value.gradient) && JSON.stringify(value.gradient['0.0'])===JSON.stringify(current);
  const warn = (!retainedColor && Array.isArray(current) && !Array.isArray(value)) ||
    ((typeof current === 'string' || object(current)) && id === 'minecraft:particle_initial_speed' && Array.isArray(value));
  if (id === 'minecraft:emitter_local_space' && ((field.id==='rotation' && value && !read(components.value,id,'position')) ||
      (field.id==='position' && !value && read(components.value,id,'rotation')))) {
    return apply([...changes([...component(id),...path],current,value),
      {keys:[...component(id), field.id==='rotation' ? 'position' : 'rotation'], value}]);
  }
  apply(changes([...component(id),...path],current,value), warn ? label('replaceValue') : undefined);
}

const opened = ref(false);
const expanded = ref<string[]>([...sections]);
const favorites = personalIds('components.favorites.particle');
const recent = personalIds('components.recent.particle');
const supported=(key:string)=>supportsComponent('particle',key,props.platform);
function blocked(rule: Rule, replacing?:string) {
  if(!supported(rule.id))return label('blocked');
  if (rule.family && (active.value.some(row => row.id!==replacing && row.family === rule.family && !particlePair(rule.id,row.id))
    || (rule.family === 'rate' && replacing!=='minecraft:emitter_rate_manual'&&Object.hasOwn(components.value,'minecraft:emitter_rate_manual')))) return label('exists');
  if (rule.name.endsWith('_events') && !events.value.length) return label('blocked');
  return '';
}
const sourceRows=Object.keys(inventory.particle).filter(name=>!rules.some(r=>r.name===name));
const nodes = computed<TreeNode[]>(() => [...sections.map(section => ({
  id: section, label:label(section),
  children: rules.filter(r => supported(r.id)&&!installed(r) && r.tab === section).map(r => ({ id:r.id,label:label(r.name),icon:'sliders' as const })),
 })).filter(node => node.children.length), ...sourceRows
  .filter(name=>supported('minecraft:'+name)&&!Object.hasOwn(components.value??{},'minecraft:'+name))
  .map(name=>({id:'minecraft:'+name,label:title('particle',name),icon:'sliders' as const}))]);
const find = (id: string) => rules.find(rule => rule.id === id);
function replaces(rule:Rule){
  if(!rule.family||!object(rule.initial))return;
  const conflicts=active.value.filter(r=>r.family===rule.family&&!particlePair(rule.id,r.id));
  const old=conflicts[0];
  if(conflicts.length===1&&object(components.value[old.id])&&!blocked(rule,old.id))return old;
}
function search(node:TreeNode,query:string){
  const rule=find(node.id);
  if(!rule)return node.id.startsWith('minecraft:')&&matches(query,tokens('particle',node.id));
  const key=('particleInspector.'+rule.name) as Message['key'];
  return componentMatch(query,key,node.label,node.id,tokens('particle',node.id)) ||
    rule.name==='particle_appearance_tinting' && componentMatch(query,'particleInspector.tintAliases');
}
function available(node: TreeNode) {
  const r = find(node.id);
  return !!r && !installed(r) && (!blocked(r)||!!replaces(r));
}
function choose(node: TreeNode) {
  const rule = find(node.id);
  if (!rule || !available(node) || locked.value) return;
  const initial = rule.name.endsWith('_events') ? { expiration_event:events.value[0] }
    : rule.name==='particle_motion_parametric' && components.value['minecraft:particle_motion_dynamic']
      ? {rotation:'variable.particle_age * 90'} : rule.initial;
  const previous=replaces(rule);
  if(previous) action(previous.id,rule.id);
  else apply([{ keys: component(rule.id), value: initial }]);
  recent.value = [rule.id,...recent.value.filter(id => id !== rule.id)].slice(0,12);
  folded.set(rule.id,false);
  tab.value = rule.tab;
}
function menu(group: PropertyGroup): MenuItem[] {
  const rule = find(group.id)!;
  const list: MenuItem[] = [{ id:'source', label:t('components.inSource'), icon:'code' }];
  if (rule.family && object(components.value[rule.id])) {
    const variants = rules.filter(r => r.family === rule.family && !installed(r) && !blocked(r,rule.id));
    if (variants.length) list.unshift({ id:'replace', label:label('change'),
      children:variants.map(r => ({ id:r.id,label:label(r.name) })) });
  }
  if (rule.name === 'particle_appearance_billboard' && read(components.value,rule.id,'uv','flipbook'))
    list.push({ id:'removeFlipbook',label:label('removeFlipbook') });
  list.push({ id:'remove',label:t('common.remove'),icon:'trash' });
  return list;
}
function action(id: string, command: string) {
  if (command === 'source') return emit('source');
  const data = components.value[id];
  if (command === 'remove') apply([{ keys:component(id),value:undefined }],label('remove'));
  else if (command === 'removeFlipbook') apply([{ keys:[...component(id),'uv','flipbook'],value:undefined }],label('remove'));
  else {
    const next = find(command);
    if (!object(data) || !next || installed(next) || next.family !== find(id)?.family || !object(next.initial) || blocked(next,id)) return;
    const value = { ...next.initial };
    for (const field of next.rows(value,events.value)) {
      if (Object.hasOwn(data,field.id) && (!['emitter_shape_custom','emitter_shape_point'].includes(next.name) || field.id !== 'direction' || vector(data.direction)))
        value[field.id] = data[field.id];
    }
    const discarded=Object.keys(data).filter(key=>JSON.stringify(data[key])!==JSON.stringify(value[key]));
    apply([{ keys:component(id),value:undefined },{ keys:component(next.id),value }],
      discarded.length?label('replace')+': '+discarded.join(', '):undefined);
  }
}

const picking = ref(false);
const textures = computed(() => props.resources.filter(e => e.kind === 'texture' && !e.issue
  && e.path.startsWith((props.rp ?? '') + 'textures/') && /\.(png|tga)$/i.test(e.path)));
const provider = computed(()=>assetProvider(textures.value,label('required')));
const texture = computed(() => {
  const key = params.value?.texture;
  return typeof key === 'string' ? textures.value.find(e => e.path.slice(props.rp?.length ?? 0,-4) === key.replace(/\.(png|tga)$/i,''))?.path : undefined;
});
const curves = computed(() => object(effect.value.curves) ? Object.keys(effect.value.curves)
  .filter(name=>/^(?:variable|v)\.[a-z_][\w.]*$/i.test(name)) : []);
provideInspector({ session:props.session, texture, curves });
const materials = computed(() => {
  const value = params.value?.material;
  const list = particleMaterials.map(value => ({ value: String(value), label:label(value) }));
  if (typeof value === 'string' && !list.some(option => option.value === value)) list.unshift({ value,label:value });
  return list;
});
function changeRender(key: 'material' | 'texture', value: string) {
  if (key === 'texture' && !provider.value.resolve(value)) return;
  apply([{ keys:['particle_effect','description','basic_render_parameters',key],
    value:key === 'texture' ? value.slice(props.rp?.length ?? 0,-4) : value }]);
}
</script>

<template>
  <aside ref="host" class="inspector semantic particle-inspector">
    <header>
      <small>{{ read(effect,'description','identifier') }}</small>
      <LTooltip :text="t('components.inSource')">
        <LButton icon-only icon="code" variant="subtle" :label="t('components.inSource')" @click="emit('source')"/>
      </LTooltip>
    </header>
    <p v-if="!known" role="status">{{ label('version') }}</p>
    <section v-if="object(params)" class="render">
      <AssetSlot slot-id="icon" :label="label('texture')" :path="texture" :bound="!!params.texture" :provider="provider" :locked="locked"
                 @pick="picking = true" @bind="(_,path) => changeRender('texture',path)" @locate="emit('locate',$event)"/>
      <small v-if="!texture && typeof params.texture === 'string'">{{ params.texture }}</small>
      <LPropertyRow :label="label('material')">
        <LSelect :label="label('material')" :model-value="asText(params.material)??''" :options="materials" :title="asText(params.material)" :disabled="locked"
                 @update:model-value="changeRender('material',$event)"/>
      </LPropertyRow>
      <TexturePicker v-model="picking" folder="particle" :textures="textures" :session="session" :active="texture" @choose="changeRender('texture',$event)"/>
    </section>
    <LSelect class="section-select" v-model="tab" :options="tabs" :label="t('components.installed')"/>
    <LSegmentedControl v-model="tab" :options="tabs" :label="t('components.installed')"/>
    <Links v-if="tab === 'links'" @locate="emit('locate',$event)" :effect="effect" :resources="resources" :locked="locked"
           @edit="(items,warning) => apply(items,warning)" @source="emit('source')"/>
    <section v-else class="component-list">
      <LPropertyInspector :model-value="groups" :registry="registry" :label="t('components.installed')" :disabled="locked"
                          :group-menu="menu" :reorderable="groups.length > 1" @group-action="action" @action="(id,field,cmd) => action(id,cmd)"
                          @update:model-value="collapse" @change="change" @reorder="reorder($event.order)"/>
      <LButton v-if="nodes.length" class="add-component" icon="plus" :disabled="locked || !object(effect.components)" @click="opened = true">{{ t('components.add') }}</LButton>
      <LButton v-for="id in other" :key="id" variant="subtle" icon="code" :title="t('components.inSource')" @click="emit('source')">{{ id }}</LButton>
    </section>
    <LTreePicker class="component-dialog" v-model="opened" v-model:expanded="expanded" :title="t('components.add')" :nodes="nodes"
                 sidebar v-model:favorites="favorites" :recent="recent" :can-add="available" :add-label="t('common.add')"
                 :cancel-label="t('common.cancel')" @add="choose" :match="search">
      <template #trailing="{ node }"><small v-if="node.id.startsWith('minecraft:')&&!find(node.id)">{{ words('unverified') }}</small><span v-else-if="find(node.id) && blocked(find(node.id)!)" class="l-tag">{{ replaces(find(node.id)!) ? label('change') : label('exists') === blocked(find(node.id)!) ? label('exists') : label('event') }}</span></template>
      <template #description="{ node }">
        <template v-if="node && find(node.id)"><code>{{ node.id }}</code><div v-if="replaces(find(node.id)!)">{{ label(replaces(find(node.id)!)!.name) }} → {{ node.label }}</div>
          <div v-else>{{ blocked(find(node.id)!) }}</div></template>
        <span v-else-if="node?.id.startsWith('minecraft:')">{{ node.id }} ({{ words('sourceOnly') }})</span>
        <span v-else>{{ t('components.help') }}</span>
      </template>
    </LTreePicker>
    <LDialog v-model="confirm" :title="t('common.confirm')">
      <p>{{ message }}</p>
      <div class="confirm-actions">
        <LButton @click="confirm = false">{{ t('common.cancel') }}</LButton>
        <LButton variant="primary" @click="confirm = false; apply(pending)">{{ t('common.confirm') }}</LButton>
      </div>
    </LDialog>
  </aside>
</template>

<style scoped>
.particle-inspector > header { display:flex; align-items:center; justify-content:space-between; gap: 5px; padding: 0 4px 5px; }
header small { margin:0; color:var(--l-text); font-size: 13px; }
.render { display:grid; grid-template-columns:minmax(0,1fr); gap:6px; padding:0 5px; }
.l-segmented { width:100%; margin:12px 0 9px; font-size:12px; }
.l-segmented :deep(button) { padding-inline:2px; }
.section-select { display:none; margin:12px 0 9px; }
@container l-inspector (max-width:302px) {
  .particle-inspector .l-segmented { display:none; }
  .particle-inspector .section-select { display:flex; }
  .particle-inspector :deep(.l-number button) { display:none; }
  .particle-inspector :deep(.l-number input) { padding-inline:4px; }
  .particle-inspector :deep(.curve-tools .l-number),
  .particle-inspector :deep(.swatches .l-number) { flex-basis:65px; }
}
@container l-inspector (max-width:420px) {
  .particle-inspector:lang(en) .l-segmented { display:none; }
  .particle-inspector:lang(en) .section-select { display:flex; }
}
.add-component { width:100%; margin-top:9px; }
.confirm-actions { display:flex; justify-content:flex-end; gap:6px; margin-top:18px; }
p[role=status] { color:var(--l-accent-amber); padding: 6px; font-size:12px; }
.particle-inspector :deep(.l-property-row:has(.texture-sheet)) { display:block; }
.particle-inspector :deep(.l-property-row:has(.texture-sheet) > .l-property-label) { display:none; }
.particle-inspector :deep(.l-property-row:has(.texture-sheet) > .l-property-value) { width:100%; }
.particle-inspector :deep(.l-property-row:has(.particle-tint)) { display:block; }
.particle-inspector :deep(.l-property-row:has(.particle-tint) .l-property-label) { display:none; }
.particle-inspector :deep(.l-property-row:has(.particle-tint) > .l-property-value) { width:100%; }
.particle-inspector :deep(.l-property-content:empty) { display:none; }
@container l-inspector (max-width:190px) {
  .particle-inspector :deep(.l-property-row:has(.l-vector)) { grid-template-columns:0 minmax(0,1fr) auto; grid-template-rows:auto auto; }
  .particle-inspector :deep(.l-property-row:has(.l-vector) .l-property-label) { grid-area:1/1/2/-1; translate:none; margin-bottom:4px; }
}
</style>
