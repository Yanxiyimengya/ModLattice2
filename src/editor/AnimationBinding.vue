<script setup lang="ts">
import {InspectorIssue} from './inspectorFeedback';
import ResourceField from './resources/ResourceField.vue';
import { computed, ref, watch } from 'vue';
import { LButton, LIcon, LInput, LPropertyGroup, LPropertyRow, LSelect } from 'lattice-ui';
import { validAlias, type AnimationLink, type AnimationTrigger } from '../../electron/platforms/bedrock/animationLinks';
import { motionPicker } from './animation/resources';
import { motions } from '../../electron/platforms/bedrock/controllers/binding';
import type { Entry } from '../../electron/platforms/bedrock/bedrock';
import { t } from '../../electron/i18n';

const props = defineProps<{ resources: Entry[]; attachment: Entry; locked: boolean; armor?: boolean }>();
const emit = defineEmits<{ apply: [link: AnimationLink]; locate: [path: string, id: string] }>();
const collapsed = defineModel<boolean>('collapsed', { required: true });
const refs = computed(() => props.attachment.animationRefs ?? {});
const aliases = computed(() => Object.keys(refs.value));
const selected = ref('');
const alias = ref('');
const clip = ref<string | null>(null);
const trigger = ref<AnimationTrigger>('reference');
const active = computed(() => props.attachment.animationTriggers?.[selected.value]);
const custom = computed(() => !!selected.value && (active.value === 'custom' || !validAlias(selected.value)
  || !/^(?:controller\.)?animation\./.test(refs.value[selected.value])));
const aliasError = computed(() => selected.value ? '' : !validAlias(alias.value) ? t('assets.invalidAlias')
  : Object.hasOwn(refs.value, alias.value) ? t('assets.aliasTaken') : '');
const picker = computed(() => motionPicker(motions(props.resources,'rp')));
const provider = computed(() => picker.value.provider);
function choose(id:string|null) {
  clip.value = id && picker.value.exact(id)?.id || null;
}
function locate(id:string) {
  const row = picker.value.exact(id);
  if (row) emit('locate',row.path,row.id);
}
function load(value: string) {
  selected.value = value;
  const base = props.armor ? 'wear' : 'hold';
  alias.value = value || base;
  for (let i = 2; !value && Object.hasOwn(refs.value, alias.value); i++) alias.value = base + '_' + i;
  clip.value = value ? refs.value[value] : null;
  trigger.value = active.value && active.value !== 'custom' ? active.value : 'reference';
}
watch(() => props.attachment.hash, () => {
  load(Object.hasOwn(refs.value, alias.value) ? alias.value : aliases.value[0] ?? '');
}, { immediate: true });
const changed = computed(() => selected.value
  ? clip.value !== refs.value[selected.value] || trigger.value !== active.value
  : !!clip.value);
const canSave = computed(() => changed.value && !custom.value && !props.locked && !aliasError.value
  && (!clip.value || provider.value.resolve(clip.value)));
function apply() {
  if (!canSave.value) return;
  emit('apply', { alias: alias.value, clip: clip.value, trigger: trigger.value,
    previous: selected.value ? refs.value[selected.value] : undefined });
}
const triggers = computed(() => (['reference', 'always', 'first', 'third'] as const)
  .map(value => ({ label: t(`assets.${value}`), value })));
</script>

<template>
  <LPropertyGroup class="animation-binding" :label="armor?t('components.armorAnimation'):t('assets.animationGroup')" v-model:collapsed="collapsed" :disabled="locked">
    <LPropertyRow v-if="aliases.length" :label="t('assets.link')">
      <LSelect :label="t('assets.link')" :model-value="selected" :disabled="locked"
               :options="[...aliases.map(value => ({ label: value, value })), { label: t('assets.newLink'), value: '' }]"
               @update:model-value="load"/>
    </LPropertyRow>
    <LPropertyRow v-if="!selected" :label="t('assets.alias')">
      <LInput v-model="alias" data-animation-alias :label="t('assets.alias')" :disabled="locked" :invalid="!!aliasError"/>
    </LPropertyRow>
    <InspectorIssue v-if="aliasError" :message="aliasError"/>
    <LPropertyRow class="asset-slot" :label="t('assets.clip')">
      <ResourceField :label="t('assets.clip')" data-slot="animation" :provider="provider" :types="picker.types"
                       :disabled="locked || custom" :model-value="clip" @update:model-value="choose" @locate="locate">
        <template #icon><LIcon name="command"/></template>
      </ResourceField>
    </LPropertyRow>
    <p v-if="clip && !provider.resolve(clip)" class="unresolved">{{ clip }}</p>
    <p v-if="custom">{{ t('assets.customTrigger') }}</p>
    <template v-else>
      <LPropertyRow :label="t('assets.trigger')">
        <LSelect v-model="trigger" data-animation-trigger :label="t('assets.trigger')" :options="triggers" :disabled="locked || !clip"/>
      </LPropertyRow>
      <p>{{ t('assets.animationHint') }}</p>
      <LButton data-animation-apply :disabled="!canSave" :variant="selected && !clip ? 'danger' : 'secondary'" @click="apply">
        {{ selected && !clip ? t('assets.removeLink') : t('assets.saveLink') }}
      </LButton>
    </template>
  </LPropertyGroup>
</template>

<style scoped>
.animation-binding :deep(.l-property-content:not([hidden])) { grid-template-columns: minmax(0, 1fr); gap: 6px; }
.animation-binding :deep(.l-resource-trigger) { gap: 5px; padding-inline: 5px; font-size: 12px; }
.animation-binding :deep(.l-field) { min-width: 0; }
.animation-binding :deep(.l-resource[data-over]) { background: var(--l-accent-soft); box-shadow: inset 0 0 0 2px var(--l-accent); }
.animation-binding .unresolved { font-family: var(--l-mono); user-select: text; }
.animation-binding p { font-size: 12px; line-height: 1.45; color: var(--l-text-2); }
.animation-binding .warning { color: var(--l-accent-amber); }
</style>
