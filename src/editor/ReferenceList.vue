<script setup lang="ts">
import { computed } from 'vue';
import { LButton, LIcon } from 'lattice-ui';
import { t, display } from '../../electron/i18n';
import { plugin, type Catalog, type Kind } from '../../electron/platforms/bedrock/bedrock';
import type { ReferenceReport, Point, User } from '../../electron/platforms/bedrock/references/graph';

const props = defineProps<{ report: ReferenceReport; catalog: Catalog; busy: boolean }>();
defineEmits<{ locate:[point: Point] }>();
const names = computed(()=>new Map(props.catalog.objects.map(row=>[row.path,row.label])));
function label(row:User) {
  const name = names.value.get(row.ownerPath ?? row.path);
  return [plugin(row.kind as Kind)?.label, name && name!==row.id && !name.endsWith('.json') ? name : '', row.id || row.path.split('/').at(-1)]
    .filter(Boolean).join(', ');
}
const manual = computed(()=>props.report.mappings.filter(m=>!m.managed && !m.used));

</script>

<template>
  <section class="refs" data-reference-report>
    <strong v-if="report.users.length">{{ t('refs.users',{count:report.users.length}) }}</strong>
    <strong v-else-if="!report.issues.length">{{ t('refs.empty') }}</strong>
    <div class="rows">
      <template v-if="report.issues.length">
        <p role="alert">{{ t('refs.incomplete') }}</p>
        <LButton v-for="issue in report.issues" :key="issue.path" class="ref-row" variant="subtle" :disabled="busy"
                 @click="$emit('locate',{path:issue.path,field:[]})">{{ issue.path }} / {{ display(issue.reason) }}</LButton>
      </template>
      <LButton v-for="(row,i) in report.users" :key="i" class="ref-row" variant="subtle" :disabled="busy"
               :data-ref-path="row.path" :data-ref-id="row.id" :title="t('workbench.goTo')" @click="$emit('locate', row)">
        <span class="ref-body">
          <b>{{ label(row) }} <em v-if="row.draft">{{ t('refs.draft') }}</em> <LIcon name="arrowUpRight"/></b>
          <code v-if="row.ownerPath && row.ownerPath!==row.path">{{ row.ownerPath }}</code>
          <code>{{ row.path }}</code>
          <span>{{ row.field.join(' / ') || row.target.id }}</span>
          <small v-if="row.scope || row.via.length">{{ t('refs.via',{names:[row.scope,...row.via.map(v=>v.id)].filter(Boolean).join(' → ')}) }} → {{ row.target.id }}</small>
          <small v-else-if="row.target.field.length || report.users.length>1">→ {{ row.target.id }}</small>
        </span>
      </LButton>
      <template v-if="manual.length">
        <p>{{ t('refs.explicit') }}</p>
        <LButton v-for="(m,i) in manual" :key="i" variant="subtle" class="ref-row" :disabled="busy"
                 @click="$emit('locate',m)">{{ m.path }} / {{ m.field.join(' / ') }}</LButton>
      </template>
      <template v-if="report.dynamic.length">
        <p>{{ t('refs.dynamic') }}</p>
        <LButton v-for="(row,i) in report.dynamic" :key="i" class="ref-row" variant="subtle" :disabled="busy"
                 data-ref-dynamic @click="$emit('locate',row)">{{ row.path }} / {{ row.call }}(…)</LButton>
      </template>
    </div>
  </section>
</template>

<style scoped>
.refs { min-width:0; display:grid; grid-template-columns:minmax(0,1fr); gap:7px; font-size:13px; }
.rows { max-height:40vh; overflow-y:auto; overflow-x:hidden; display:flex; flex-direction:column; gap:3px; }
.rows:empty { display:none; }
.ref-row { flex:none; box-sizing:border-box; width:100%; min-width:0; justify-content:flex-start; height:auto; padding:8px 10px; text-align:left;
  overflow-wrap:anywhere; white-space:normal; border:1px solid var(--l-line); }
.ref-body { display:grid; min-width:0; gap:3px; overflow-wrap:anywhere; white-space:normal; line-height:1.45; color:var(--l-text-2); font-size:12px; }
b { font-size:13px; font-weight:600; color:var(--l-text); }
b :deep(svg) { width:14px; height:14px; vertical-align:middle; }
code { font-family:var(--l-mono); }
em,[role=alert] { color:var(--l-accent-amber); font-style:normal; }
small { font-size:12px; }
p { margin:0; font-size:12.5px; }
</style>
