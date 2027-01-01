<script setup lang="ts">
import type {Scope} from '../../electron/application/itemTargets';
import {foodCompanions,supportsComponent} from '../../electron/platforms/bedrock/componentContract';
import {InspectorIssue,propertyFields} from './inspectorFeedback';
import type { Target } from '../../electron/platforms/bedrock/compatibility/target';
import { t, display } from '../../electron/i18n';
import { itemShapes } from '../../electron/platforms/bedrock/items/catalog';
import { componentDecision } from '../../electron/platforms/bedrock/compatibility/bedrock';
import { itemFindings } from '../../electron/platforms/bedrock/items/diagnostics';
import { context } from '../../electron/platforms/bedrock/compatibility/target';
import type { Entry } from '../../electron/platforms/bedrock/bedrock';
import { itemForm, type Edit, type ItemField } from './itemForms';
import ItemReference from './ItemReference.vue';
import { computed, ref, h, watch } from 'vue';
import { createPropertyEditorRegistry, LButton, LPropertyInspector, type PropertyField, type PropertyGroup, type MenuItem,
  type PropertyEditor, type PropertyKind, type PropertyEditorRegistry } from 'lattice-ui';
import { components, fieldsFor, unavailable, fieldKey, fieldValue, hint, validField, initial, componentIssues,
  type Field, type Rule, type Subject } from '../../electron/platforms/bedrock/components';
import ComponentPicker from './ComponentPicker.vue';
import { inspectorFolds } from './preferences';

const props = defineProps<{
  platform?:Scope; kind: Subject; data: Record<string, unknown>; locked: boolean; target: Target; format: string;
  resource: string; resources?: Entry[]; order?: string[]; reorderable?: boolean;
}>();
const emit = defineEmits<{ pickEntity: []; edit: [changes: Edit[]]; locate:[path:string]; source: []; reorder: [order: string[]] }>();
const opened = ref(false);
const folded = inspectorFolds('components.' + props.resource);
const rules = computed(() => components.filter(r => r.kind === props.kind));
const portableFood=computed(()=>props.kind==='item'&&props.platform!==undefined&&props.platform!=='bedrock');
const allowed=(id:string)=>supportsComponent(props.kind,id,props.platform);
const companion=(id:string)=>portableFood.value&&foodCompanions.includes(id)&&Object.hasOwn(props.data,'minecraft:food');
const active = computed(() => {
  const rank = new Map((props.order ?? Object.keys(props.data)).map((key, i) => [key, i]));
  return rules.value.filter(r => Object.hasOwn(props.data, r.key)&&!(companion(r.key)&&r.key==='minecraft:use_animation'&&props.data[r.key]==='eat'))
    .sort((a,b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity));
});
const unknown = computed(() => Object.keys(props.data).filter(k => !rules.value.some(r => r.key === k)
  && !(props.kind === 'entity' && ['minecraft:loot','minecraft:trade_table','minecraft:economy_trade_table'].includes(k))
  && !(props.kind === 'item' && ['minecraft:icon','minecraft:display_name'].includes(k))));
const registry=createPropertyEditorRegistry();
registry.register('item.control',{
  render:({field,control,action})=>h('div',{class:'item-actions'},[
    h('span',{title:field.value},field.value),
    ...field.commands.map(cmd=>h(LButton,{variant:'subtle',iconOnly:true,disabled:control.disabled,
      icon:cmd==='add'?'plus':'code',label:t(cmd==='add'?'common.add':'components.inSource'),
      onClick:()=>action(cmd)})),
  ]),
});
registry.register('item.reference',{
  render:({field,control,update,action})=>h(ItemReference,{...control,value:field.value,kind:field.refKind,
    removable:field.removable,onClear:()=>action(field.value===null?'cancel':'remove'),
    resources:props.resources??[],target:props.target,onChange:update,onLocate:path=>emit('locate',path)}),
});
// Keep the built-in editors and their validation. LPropertyInspector checks
// editor identity before accepting an event, so decorate each editor only once.
const decorated=new WeakMap<object,object>();
const itemRegistry:PropertyEditorRegistry={
  register:registry.register,
  get<K extends PropertyKind>(kind:K) {
    const editor=registry.get(kind);
    if (!editor) return;
    const cached=decorated.get(editor) as PropertyEditor<K>|undefined;
    if (cached) return cached;
    const entry:PropertyEditor<K>={...editor,actions(ctx) {
      const {removal,confirm}=ctx.field as Pick<ItemField,'removal'|'confirm'>;
      const original=editor.actions?.(ctx);
      if (!removal) return original;
      const params={field:ctx.field.label};
      const button={variant:'subtle' as const,iconOnly:true,disabled:ctx.control.disabled,
        onMousedown:(e:MouseEvent)=>e.preventDefault()};
      return [original,confirm && h(LButton,{...button,icon:'check',label:t('components.confirmField',params),
        'data-item-action':'confirm',onClick:()=>ctx.action('confirm')}),
        h(LButton,{...button,icon:removal==='remove'?'trash':'close','data-item-action':removal,
          label:removal==='remove'?t('common.remove'):removal==='cancel'?t('components.cancelField',params):t('components.unsetField',params),
          onClick:()=>ctx.action(removal==='cancel'?'cancel':'remove')})];
    }};
    decorated.set(editor,entry);
    return entry;
  },
};
// Only the active empty editor lives here. Actual values and undo always
// come from the native document, including explicit false, zero and "".
const pending=ref<{group:string;field:string}>();
const forms=computed(()=>{
  const results=new Map<string,ReturnType<typeof itemForm>>();
  if (props.kind==='item') {
    const ctx=context(props.target,props.format);
    const schemas=itemShapes(ctx);
    for (const rule of active.value) {
      const schema=schemas.get(rule.key);
      if (schema) results.set(rule.key,itemForm(rule,schema,props.data[rule.key],
        !allowed(rule.key)||!componentDecision(props.target,props.format,'item',rule.key).allowed,
        pending.value?.group===rule.key?pending.value.field:undefined,props.platform));
    }
  }
  return results;
});
// Saving and reindexing may replace props.data with an equivalent object.
// Keep an active picker open until the field changes or leaves this document.
function draftEnded() {
  const draft=pending.value;
  return !!draft && !forms.value.get(draft.group)?.fields.some(f=>f.id===draft.field && f.removal==='cancel');
}
watch([()=>props.resource,()=>props.format,()=>props.target.version,()=>props.locked,draftEnded],
  ()=>{ pending.value=undefined; });
function rowAction(id:string,field:string,command:string) {
  if (command==='source') return emit('source');
  const form=forms.value.get(id), row=form?.rows.get(field);
  const cell=form?.fields.find(f=>f.id===field);
  if (props.locked || !row || !cell || cell.disabled) return;
  if (command==='add' && row.begin) { pending.value={group:id,field}; return; }
  if (command==='cancel' && cell.removal==='cancel') { pending.value=undefined; return; }
  if (command==='confirm' && cell.confirm) return change(id,cell);
  const edit=command==='add'?row.add?.():command==='remove' && cell.removal?row.remove?.():undefined;
  if (edit) emit('edit',[edit]);
}
const issues = computed(() => props.kind==='item' ?
  itemFindings(props.data,context(props.target,props.format)).map(i=>({
    message:display(i.message),warning:i.level==='warning',keys:['minecraft:item','components',...i.path],
    code:i.code,alternate:display(i.message,'en-US'),
  })) : componentIssues(props.kind,props.data,props.target,props.format)
    .map(reason=>({message:display(reason),warning:false,keys:undefined})));
const invalid=computed(()=>new Map(issues.value.filter(issue=>issue.keys&&!issue.warning)
  .map(issue=>[JSON.stringify(issue.keys),issue.message])));
const path = (rule: Rule) => ['minecraft:' + props.kind, 'components', rule.key];
function keys(rule: Rule, field: Field) {
  const key = fieldKey(field, props.data[rule.key]);
  return key ? [...path(rule), key] : path(rule);
}
const vPropertyFields=propertyFields((group,id)=>{
  const rule=active.value.find(item=>item.key===group);
  if(!rule)return;
  if(props.kind==='item'){
    const row=forms.value.get(group)?.rows.get(id);
    if(!row)return;
    const at=[...path(rule),...row.path];
    return {keys:at,error:invalid.value.get(JSON.stringify(at))};
  }
  const field=rule.fields.find(item=>(item.path??'value')===id);
  if(field)return {keys:keys(rule,field)};
});
function apply(items: Rule[]) {
  if(portableFood.value&&items.some(r=>r.key==='minecraft:food')){
    items=[...new Set([...items,...rules.value.filter(r=>foodCompanions.includes(r.key)&&!Object.hasOwn(props.data,r.key))])];
  }
  if (props.locked || !items.length || items.some(r => !allowed(r.key)||Object.hasOwn(props.data, r.key) || unavailable(r, props.target, props.format))) return;
  for (const rule of items) folded.set(rule.key, false);
  emit('edit', items.map(r => ({ keys: path(r), value: portableFood.value&&r.key==='minecraft:use_animation'?'eat':initial(r,props.target,props.format) })));
}
function property(rule: Rule, field: Field): PropertyField {
  const raw = fieldValue(field, props.data[rule.key]);
  const value = raw === undefined && field.feature ? field.initial : raw;
  const base = { id: field.path ?? 'value', label: t(field.label) };
  if (unavailable(rule,props.target,props.format) || typeof value !== typeof field.initial) return { ...base, kind: 'text', value: t('components.inSource'), disabled: true };
  if (typeof value === 'boolean') return { ...base, kind: 'boolean', value };
  if (field.options && typeof value==='string') return { ...base, kind: 'enum', value, options: field.options.map(v => ({ label: v, value: v })) };
  if (typeof value === 'string') return {...base,kind:'text',value};
  if (typeof value!=='number') return { ...base,kind:'text',value:t('components.inSource'),disabled:true };
  return { ...base, kind: 'number', value, min: field.min ?? -Number.MAX_SAFE_INTEGER,
    max: field.max ?? Number.MAX_SAFE_INTEGER, step: field.step ?? 1, modifiers: !!field.step };
}
const groups = computed<PropertyGroup[]>(() => active.value.map(rule => ({
  id: rule.key, label: rule.labelKey === 'components.maxStack' ? t('inspector.stacking') : rule.label, collapsed: folded.has(rule.key),
  fields: props.kind==='item' ? forms.value.get(rule.key)?.fields ??
    [{id:'source',kind:'text' as const,value:t('components.nativeSource'),disabled:true,label:rule.key}]
    : fieldsFor(rule,props.target,props.format).map(field => property(rule, field)),
})));
function collapse(next: PropertyGroup[]) {
  const changed = next.find(g => !!g.collapsed !== folded.has(g.id));
  if (changed) folded.set(changed.id, !!changed.collapsed);
}
function fieldFor(id: string, fieldId: string) {
  const rule = active.value.find(rule => rule.key === id)!;
  return { rule, field: rule.fields.find(field => (field.path ?? 'value') === fieldId)! };
}
function validate(id: string, proposal: { id: string; value: unknown }) {
  if (props.kind==='item') return forms.value.get(id)?.validate(proposal.id,proposal.value);
  const { rule, field } = fieldFor(id, proposal.id);
  return validField(field, proposal.value) ? undefined : hint(field, rule);
}
function change(id: string, proposal: PropertyField) {
  if (props.kind==='item') {
    const changes=forms.value.get(id)?.changes(proposal.id,proposal.value);
    if (!props.locked && changes?.length) emit('edit',changes);
    return;
  }
  const { rule, field } = fieldFor(id, proposal.id);
  if (!props.locked && !unavailable(rule,props.target,props.format) && fieldsFor(rule,props.target,props.format).includes(field) && validField(field, proposal.value)) emit('edit', [{ keys: keys(rule, field), value: proposal.value }]);
}
function menu(group: PropertyGroup, i: number): MenuItem[] {
  const actions: MenuItem[] = [{ id: 'reset', label: t('common.reset'), icon: 'reset', disabled: group.fields.some(f => f.disabled) }];
  const form=forms.value.get(group.id);
  if (form) {
    actions[0].label=t('components.restoreDefaults');
    if (!form.reset.length) actions[0].disabled=true;
    if (form.optional.length) actions.push({id:'optional',label:t('components.removeField'),disabled:group.fields.some(f=>f.disabled),
      children:form.optional.map(field=>{
        const label=form.fields.find(f=>f.id===field)?.label;
        return {id:'remove:'+field,label:label && label!==field?label+' / '+field:field};
      })});
    actions.push({id:'source',label:t('workbench.source'),icon:'code'});
  }
  if (props.reorderable) actions.push({ id: 'up', label: t('components.up'), disabled: i === 0 },
    { id: 'down', label: t('components.down'), disabled: i === groups.value.length - 1 });
  if(companion(group.id))return actions;
  return [...actions, { id: 'remove', label: t('common.remove'), icon: 'trash' }];
}
function action(id: string, command: string) {
  const rule = active.value.find(rule => rule.key === id);
  if (!rule || props.locked) return;
  if (command==='source') return emit('source');
  if (command.startsWith('remove:')) return rowAction(id,command.slice(7),'remove');
  if (command === 'remove') {
    if(companion(id))return;
    const remove=portableFood.value&&id==='minecraft:food'?[id,...foodCompanions]:[id];
    emit('edit',remove.filter(key=>Object.hasOwn(props.data,key)).map(key=>({keys:['minecraft:'+props.kind,'components',key],value:undefined})));
  }
  else if (command === 'reset' && !unavailable(rule,props.target,props.format)) {
    if (props.kind==='item') {
      const changes=forms.value.get(id)?.reset;
      if (changes?.length) emit('edit',changes);
      return;
    }
    // Patch only supported fields, retaining object variants and extensions.
    emit('edit', fieldsFor(rule,props.target,props.format).map(f => ({ keys: keys(rule, f), value: f.initial })));
  } else if (props.reorderable && (command === 'up' || command === 'down')) {
    const order = active.value.map(r => r.key);
    const i = order.indexOf(id), next = i + (command === 'up' ? -1 : 1);
    if (next < 0 || next >= order.length) return;
    [order[i], order[next]] = [order[next], order[i]];
    emit('reorder', order);
  }
}
</script>

<template>
  <section v-property-fields class="component-list">
    <InspectorIssue v-for="(issue,index) in issues" :key="index" v-bind="issue"/>
    <LPropertyInspector :registry="kind==='item'?itemRegistry:registry" @action="rowAction" :label="t('components.installed')" :model-value="groups" :disabled="locked" :validate="validate"
                        :reorderable="reorderable" :group-menu="menu" @group-action="action"
                        @update:model-value="collapse" @change="change" @reorder="emit('reorder', $event.order)"/>
    <LButton v-if="groups.some(g => g.fields.some(f => f.disabled))" icon="code" variant="subtle" @click="emit('source')">{{ t('components.inSource') }}</LButton>
    <LButton v-for="name in unknown" :key="name" class="unknown" variant="subtle" icon="code" @click="emit('source')">{{ name }} {{ t('components.sourceSuffix') }}</LButton>
    <LButton class="add-component" icon="plus" :disabled="locked" @click="kind==='entity' ? emit('pickEntity') : opened=true">{{ t('components.add') }}</LButton>
    <ComponentPicker :platform="platform" v-model="opened" :kind="kind" :data="data" :target="target" :format="format" :locked="locked" @add="apply"/>
  </section>
</template>

<style scoped>
.component-list :deep(.item-actions) { display:flex; min-width:0; width:100%; align-items:center; gap:3px; }
.component-list :deep(.l-property-actions:has([data-item-action])) { padding-right:0; }
.component-list :deep(.l-property-actions:empty) { display:none; }
.component-list :deep(.item-actions span) { flex:1; font-size:12px; color:var(--l-text-2); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.unknown { max-width: 100%; margin: 4px 0; }
.add-component { width: 100%; margin-top: 8px; }
[role=alert] { color: var(--l-accent-amber); padding: 6px; }
</style>
