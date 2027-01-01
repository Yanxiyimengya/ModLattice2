<script setup lang="ts">
import {read,record,text as asText} from '../../../../electron/serialization/values';
import ResourceField from '../../resources/ResourceField.vue';
import { makeProvider } from '../../resources/selection';
import { computed, ref } from 'vue';
import { LButton, LDialog, LInput, LPropertyGroup, LPropertyRow, LSelect, type MenuItem } from 'lattice-ui';
import { object, type Entry } from '../../../../electron/platforms/bedrock/bedrock';
import { t } from '../../../../electron/i18n';
import { changes, label, age, scalar, options, type Change, type Data } from './fields';
import { chart } from './curve';
import CurveField from './CurveField.vue';
import MolangField from './MolangField.vue';

const props = defineProps<{ effect: Data; resources: Entry[]; locked: boolean }>();
const emit = defineEmits<{ edit: [changes: Change[], warning?: string]; source: []; locate:[path:string] }>();
type Category = 'curves' | 'events';
const curves = computed(() => object(props.effect.curves) ? Object.entries(props.effect.curves)
  .map(([name,value]) => ({ name, value:record(value), curve:chart(value) })) : []);
const events = computed(() => object(props.effect.events) ? Object.entries(props.effect.events)
  .map(([name,value]) => ({ name, value:record(value), spawn:record(read(value,'particle_effect')) })) : []);
const particles=computed(()=>makeProvider(props.resources.filter(e=>e.kind==='particle' && !e.issue && e.id &&
  e.id!==read(props.effect,'description','identifier')).map(e=>({id:e.id!,name:e.label,path:e.path,aliases:[e.path],kind:e.kind,
  type:e.kind,origin:'project' as const})),{required:label('required')}));
function locate(id:string) {
  const path=particles.value.exact(id)?.path;
  if (path) emit('locate',path);
}
const spawnTypes = ['emitter','emitter_bound','particle','particle_with_velocity'];
const category = ref<Category>('curves');
const opened = ref(false);
const title = computed(() => label(category.value === 'curves' ? 'addCurve' : 'addEvent'));
const keyLabel = computed(() => label(category.value === 'curves' ? 'curveName' : 'eventName'));
const name = ref('');
const effectId = ref('');
const kind = ref('expression');
const key = computed(() => (category.value === 'curves' ? 'variable.' : '') + name.value.trim());
const valid = computed(() => /^[a-z_][a-z_0-9]{0,60}$/.test(name.value.trim())
  && !Object.hasOwn(props.effect[category.value] ?? {},key.value)
  && !(category.value === 'curves' && (/^(?:particle|emitter)_(?:age|lifetime|random_[1-4])$/.test(name.value.trim())
    || Object.keys(props.effect.curves ?? {}).some(id => id.toLowerCase().replace(/^v\./,'variable.')===key.value))));
function add(section: Category) {
  if (props.locked) return;
  category.value = section;
  name.value = '';
  kind.value = 'expression';
  effectId.value = '';
  opened.value = true;
}
function accept() {
  if (props.locked || !valid.value || !opened.value || (kind.value==='effect' && !particles.value.exact(effectId.value))) return;
  const value = category.value === 'curves' ? { type:'linear',input:age,horizontal_range:1,nodes:[0,1,1,0] }
    : kind.value === 'expression' ? { expression:'variable.' + name.value.trim() + ' = 1;' }
      : { particle_effect:{ effect:effectId.value,type:'emitter' } };
  emit('edit',[{ keys:['particle_effect',category.value,key.value],value }]);
  opened.value = false;
}
function expression(value:unknown,fallback:number){return scalar(value)?value:fallback;}
function edit(section: Category, id: string, path: string, value: unknown) {
  const parts = path.split('.');
  const previous = read(props.effect,section,id,...parts);
  emit('edit',changes(['particle_effect',section,id,...parts],previous,value));
}
function referenced(section: Category, id: string) {
  if (section === 'events') return JSON.stringify(props.effect.components ?? {}).includes(JSON.stringify(id));
  const base = id.toLowerCase().replace(/^variable\./,'v.');
  const rest = { ...props.effect,curves:{ ...record(props.effect.curves) } };
  delete rest.curves[id];
  return JSON.stringify(rest).toLowerCase().replaceAll('variable.','v.').includes(base);
}
function menu(section: Category, id: string): MenuItem[] {
  const used = referenced(section,id);
  return [{ id:'source',label:t('components.inSource'),icon:'code' },
    { id:'remove',label:used ? label('disabled') : t('common.remove'),disabled:used,icon:'trash' }];
}
function action(section: Category, id: string, command: string) {
  if (command === 'source') return emit('source');
  if (command === 'remove' && !referenced(section,id))
    emit('edit',[{ keys:['particle_effect',section,id],value:undefined }],label('remove'));
}
const keys = ['input','horizontal_range'] as const;
</script>

<template>
  <section class="particle-links">
    <LPropertyGroup v-for="entry in curves" :key="'c' + entry.name" :label="entry.name" :disabled="locked"
                    :menu-items="menu('curves',entry.name)" @action="action('curves',entry.name,$event)">
      <template v-if="entry.curve">
        <CurveField :curve="entry.curve" :disabled="locked" @change="(field,value) => edit('curves',entry.name,field,value)"/>
        <LPropertyRow v-for="field in keys" :key="field" :label="label(field)">
          <MolangField v-if="scalar(entry.value[field]) || entry.value[field] === undefined" :spec="{key:'curve/'+entry.name+'/'+field}" :title="label(field)" :disabled="locked"
                       :value="expression(entry.value[field],field==='input'?0:1)" @change="edit('curves',entry.name,field,$event)"/>
          <LButton v-else variant="subtle" icon="code" @click="emit('source')">{{ label('unsupported') }}</LButton>
        </LPropertyRow>
      </template>
      <LButton v-else variant="subtle" icon="code" @click="emit('source')">{{ label('unsupported') }}</LButton>
    </LPropertyGroup>
    <LButton class="new" :disabled="locked || (effect.curves !== undefined && !object(effect.curves))" icon="plus" @click="add('curves')">{{ label('addCurve') }}</LButton>
    <LPropertyGroup v-for="entry in events" :key="'e' + entry.name" :label="entry.name" :disabled="locked"
                    :menu-items="menu('events',entry.name)" @action="action('events',entry.name,$event)">
      <LPropertyRow v-if="scalar(entry.value?.expression)" :label="label('expression')">
        <MolangField :spec="{key:'event/'+entry.name}" :title="label('expression')" :disabled="locked" :value="entry.value.expression" @change="edit('events',entry.name,'expression',$event)"/>
      </LPropertyRow>
      <template v-if="typeof entry.spawn?.effect === 'string'">
        <LPropertyRow :label="label('effects')">
          <ResourceField :label="label('effects')" :model-value="entry.spawn.effect" :provider="particles" :disabled="locked" @locate="locate"
                   @update:model-value="edit('events',entry.name,'particle_effect.effect',$event)"/>
        </LPropertyRow>
        <LPropertyRow :label="label('spawn')">
          <LSelect :label="label('spawn')" :model-value="asText(entry.spawn.type)??''" :options="options(spawnTypes,entry.spawn.type)" :disabled="locked"
                   @update:model-value="edit('events',entry.name,'particle_effect.type',$event)"/>
        </LPropertyRow>
        <LPropertyRow v-if="entry.spawn.pre_effect_expression === undefined || scalar(entry.spawn.pre_effect_expression)" :label="label('pre_effect_expression')">
          <MolangField :spec="{key:'pre/'+entry.name}" :title="label('pre_effect_expression')" :disabled="locked" :value="entry.spawn.pre_effect_expression ?? 0"
                       @change="edit('events',entry.name,'particle_effect.pre_effect_expression',$event)"/>
        </LPropertyRow>
      </template>
      <LButton v-if="(!scalar(entry.value?.expression) && !entry.spawn?.effect) || entry.value?.sequence || entry.value?.randomize || entry.value?.sound_effect"
               variant="subtle" icon="code" @click="emit('source')">{{ label('unsupported') }}</LButton>
    </LPropertyGroup>
    <LButton class="new" :title="label('eventHint')" :disabled="locked || (effect.events !== undefined && !object(effect.events))" icon="plus" @click="add('events')">{{ label('addEvent') }}</LButton>
    <LDialog v-model="opened" :title="title">
      <div class="add-link">
        <LPropertyRow :label="keyLabel">
          <div class="identifier">
            <span v-if="category === 'curves'">{{ 'variable.' }}</span>
            <LInput v-model="name" :label="keyLabel" :invalid="!!name && !valid" autofocus @keydown.enter="accept"/>
          </div>
        </LPropertyRow>
        <p v-if="name && !valid">{{ /^[a-z_][a-z_0-9]{0,60}$/.test(name.trim()) ? t('inspector.duplicate') : label('unnamed') }}</p>
        <template v-if="category === 'events'">
          <LPropertyRow :label="label('type')">
            <LSelect v-model="kind" :label="label('type')" :options="[{value:'expression',label:label('expression')},
              {value:'effect',label:label('effects'),disabled:!particles.rows.length}]"/>
          </LPropertyRow>
          <LPropertyRow v-if="kind === 'effect'" :label="label('effects')">
            <ResourceField :model-value="effectId||null" :label="label('effects')" :provider="particles" @locate="locate"
              @update:model-value="effectId=$event??''"/>
          </LPropertyRow>
        </template>
        <div class="actions">
          <LButton @click="opened = false">{{ t('common.cancel') }}</LButton>
          <LButton variant="primary" :disabled="!valid || locked || (kind==='effect' && !particles.exact(effectId))" @click="accept">{{ t('common.add') }}</LButton>
        </div>
      </div>
    </LDialog>
  </section>
</template>

<style scoped>
.new { width:100%; margin-bottom:6px; }
.particle-links :deep(.l-property-content:not([hidden])) { grid-template-columns:minmax(0,1fr); }
p { color:var(--l-text-2); font-size:12px; padding:3px 5px 10px; line-height:1.4; }
.add-link { display:grid; gap:8px; --l-property-label-width:96px; min-width:min(340px,75vw); }
.actions, .identifier { display:flex; align-items:center; gap:5px; }
.identifier { color:var(--l-text-2); font:12px var(--l-mono); }
.identifier :deep(.l-field) { flex:1; min-width:0; }
.actions { margin-top:10px; justify-content:flex-end; }
@container l-inspector (max-width:215px) {
  .particle-links :deep(.l-property-header > span) { font-size:11.5px; }
}
</style>
