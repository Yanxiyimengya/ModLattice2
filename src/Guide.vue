<script setup lang="ts">
import { t } from '../electron/i18n';
import { computed, ref, watch } from 'vue';
import { LButton, LDialog, LInput, LTree, filterTree } from 'lattice-ui';
import { plugin } from '../electron/platforms/bedrock/bedrock';
import { components, describe, docsURL, hint, type Rule } from '../electron/platforms/bedrock/components';

const opened = defineModel<boolean>({ required: true });
const emit=defineEmits<{reference:[symbol?:string]}>();
const query = ref('');
const pages = [
  { id: 'library', get label() { return t('guide.organize'); }, get text() { return t('guide.organizeHelp'); } },
  { id: 'inspector', get label() { return t('guide.configure'); }, get text() { return t('guide.configureHelp'); } },
  { id: 'assets', get label() { return t('guide.models'); }, get text() { return t('guide.modelsHelp'); } },
  { id: 'share', get label() { return t('guide.share'); }, get text() { return t('guide.shareHelp'); } },
];
const reference = new Map<string, Rule>();
const nodes = computed(() => [...pages, ...(['item', 'block', 'entity'] as const).map(kind => ({
  id: kind, label: t('guide.components', { kind: plugin(kind).label }), children: components.filter(r => r.kind === kind).map(rule => {
    const id = kind + '.' + rule.key;
    reference.set(id, rule);
    return { id, label: rule.label };
  }),
}))]);
const expanded = ref<string[]>([]);
const selected = ref<string | null>('library');
const rule = computed(() => reference.get(selected.value ?? ''));
const view = computed(() => filterTree(nodes.value, n => (n.label + ' ' + n.id).toLowerCase().includes(query.value.trim().toLowerCase())));
watch(query, () => {
  const value = view.value;
  expanded.value = value.expanded;
  selected.value = value.nodes[0]?.children?.[0]?.id ?? value.nodes[0]?.id ?? null;
});
</script>
<template>
  <LDialog v-model="opened" :title="t('commands.guide')" class="guide">
    <LInput v-model="query" type="search" :label="t('guide.find')" icon="search" :placeholder="t('guide.search')"/>
    <LButton icon="code" variant="subtle" @click="opened=false;emit('reference')">{{ t('commands.scriptHelp') }}</LButton>
    <div class="body">
      <LTree v-model="selected" :label="t('guide.contents')" v-model:expanded="expanded" :nodes="view.nodes" />
      <article v-if="rule">
        <strong>{{ rule.label }}</strong><code>{{ rule.key }}</code>
        <p>{{ describe(rule) }}</p>
        <p v-for="field in rule.fields" :key="field.path ?? rule.key">{{ hint(field, rule) }}</p>
        <LButton v-if="rule.key==='modlattice:machine'" icon="code" variant="subtle" @click="opened=false;emit('reference','Machine')">Machine</LButton>
        <LButton v-else-if="rule.key==='modlattice:storage'" icon="code" variant="subtle" @click="opened=false;emit('reference','blockEntities.get')">blockEntities.get</LButton>
        <a v-else :href="docsURL(rule)" target="_blank" rel="noopener">{{ t('guide.official') }}</a>
      </article>
      <article v-else>{{ pages.find(p => p.id === selected)?.text ?? t('guide.select') }}</article>
    </div>
  </LDialog>
</template>
<style scoped>
.guide { width: var(--l-dialog-lg); font-size: 13px; }
.body { display: grid; grid-template-columns: 34% 1fr; gap: 20px; margin-top: 14px; }
article { min-width: 0; line-height: 1.8; overflow-wrap: anywhere; user-select: text; }
code, p { display: block; margin-bottom: 12px; color: var(--l-text-2); }
a { color: var(--l-accent); }
</style>
