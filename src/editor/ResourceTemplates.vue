<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { LDialog, LIcon, LInput } from 'lattice-ui';
import { t } from '../../electron/i18n';
import type { Catalog, CreateInput } from '../../electron/platforms/bedrock/bedrock';
import { creationSections } from './resourceCreation';
import EntityIcon from './entities/EntityIcon.vue';

const props = defineProps<{ catalog: Catalog }>();
const emit = defineEmits<{ select: [kind: CreateInput['kind'], folder?: string] }>();
const visible = ref(false);
const query = ref('');
const category = ref('');
const panel = ref<HTMLElement>();
const results = ref<HTMLElement>();
let parent: string | undefined;
const sections = computed(() => creationSections(props.catalog));
const matches = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/);
  return sections.value.map(group => ({
    ...group,
    choices: group.choices.filter(choice => words.every(word =>
      choice.keywords.includes(word) || group.label.toLowerCase().includes(word))),
  }));
});
const count = computed(() => matches.value.reduce((n, group) => n + group.choices.length, 0));
const shown = computed(() => matches.value.filter(group => group.choices.length && (!category.value || category.value === group.id)));
watch(query, () => { category.value = ''; });
watch([category, query], () => { if (results.value) results.value.scrollTop = 0; });

async function show(folder?: string) {
  if (!sections.value.length) return;
  parent = folder;
  category.value = query.value = '';
  visible.value = true;
  await nextTick();
  panel.value?.querySelector('input')?.focus();
}
async function select(kind: CreateInput['kind']) {
  visible.value = false;
  await nextTick();
  emit('select', kind, parent);
}
function searchKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  const first = results.value?.querySelector<HTMLButtonElement>('button:enabled');
  if (event.key === 'ArrowDown') first?.focus();
  else if (event.key === 'Enter') first?.click();
  else return;
  event.preventDefault();
}
defineExpose({ show });
</script>

<template>
  <LDialog v-model="visible" class="resource-templates" :title="t('library.templates')">
    <div v-if="visible" ref="panel" class="chooser">
      <LInput v-model="query" type="search" icon="search" :placeholder="t('library.searchTemplates')"
              :label="t('library.searchTemplates')" @keydown="searchKey"/>
      <div class="browse">
        <nav :aria-label="t('native.family')">
          <button type="button" :aria-pressed="!category" @click="category = ''">
            <LIcon name="list"/>{{ t('common.all') }}<small>{{ count }}</small>
          </button>
          <button v-for="group in matches" :key="group.id" type="button" :data-category="group.id"
                  :aria-pressed="category === group.id" :disabled="!group.choices.length" @click="category = group.id">
            <LIcon :name="group.icon"/>{{ group.label }}<small>{{ group.choices.length }}</small>
          </button>
        </nav>
        <div ref="results" class="results">
          <section v-for="group in shown" :key="group.id">
            <h3>{{ group.label }}</h3>
            <div class="cards">
              <button v-for="choice in group.choices" :key="choice.kind" :data-template="choice.kind"
                      type="button" :disabled="!!choice.reason" :title="choice.reason || choice.path" @click="select(choice.kind)">
                <EntityIcon v-if="choice.kind === 'entity'"/>
                <LIcon v-else :name="choice.icon"/>
                <span>{{ choice.label }}<small>{{ choice.reason || choice.path }}</small></span>
              </button>
            </div>
          </section>
          <p v-if="!shown.length" role="status">{{ t('library.noResults') }}</p>
        </div>
      </div>
    </div>
  </LDialog>
</template>

<style scoped>
.resource-templates { width: var(--l-dialog-xl); }
.chooser { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.browse { display: grid; grid-template-columns: 204px minmax(0, 1fr); height: min(clamp(220px, 56dvh, 680px), max(140px, 100dvh - 174px)); }
nav, .results { overflow-y: auto; overscroll-behavior: contain; }
nav { padding-right: 12px; border-right: 1px solid var(--l-line); }
button { display: flex; align-items: center; gap: 9px; border-radius: 5px; text-align: left; color: var(--l-text); }
button:hover:enabled { background: var(--l-hover); }
button:disabled { color: var(--l-text-3); }
nav button { width: 100%; padding: 9px; margin-bottom: 2px; }
nav button[aria-pressed=true] { color: var(--l-accent); background: var(--l-accent-soft); font-weight: 600; }
nav small { margin-left: auto; font-variant-numeric: tabular-nums; font-size: 12px; }
nav .l-icon { flex: none; width: 16px; }
.results { padding: 0 8px 6px 16px; }
h3 { margin: 0 0 8px; font-size: 13px; font-weight: 600; color: var(--l-text-2); }
section + section { margin-top: 18px; }
.cards { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(min(180px, 100%), 1fr)); }
.cards button { min-width: 0; padding: 10px; min-height: 62px; border: 1px solid var(--l-line); }
.cards button:hover:enabled { border-color: var(--l-accent); }
.cards .l-icon, .cards .entity-icon { flex: none; color: var(--l-accent); height: 19px; width: 19px; }
.cards :disabled .l-icon, .cards :disabled .entity-icon { color: inherit; }
.cards span { min-width: 0; font-weight: 550; }
.cards small { display: block; margin-top: 3px; color: var(--l-text-3); font-size: 11px; font-weight: 400; }
.cards :enabled small { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.results p { margin-top: 48px; text-align: center; color: var(--l-text-2); }
@media (max-width: 600px) {
  .browse { grid-template-columns: 128px minmax(0, 1fr); }
  nav .l-icon, nav small { display: none; }
  .results { padding-left: 10px; }
}
</style>
