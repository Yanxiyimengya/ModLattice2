<script setup lang="ts">
import { type Selection } from './resources/selection';
import ResourceField from './resources/ResourceField.vue';
import { computed } from 'vue';
import { LIcon, LPropertyRow } from 'lattice-ui';
import type { Slot } from './drag';
import Thumbnail from './Thumbnail.vue';

const props = defineProps<{ slotId: Slot; label: string; path?: string; modelId?: string; provider: Selection; locked: boolean; bound?: boolean }>();
const emit = defineEmits<{ pick: [slot: Slot]; bind: [slot: Slot, path: string]; locate: [path: string] }>();
const types = computed(() => [props.slotId === 'model' ? 'model' : 'texture']);
</script>
<template>
  <LPropertyRow :label="label" :disabled="locked" class="asset-slot" :class="slotId">
    <ResourceField :label="label" :data-slot="slotId" :provider="provider" :types="types" :disabled="locked"
                     :model-value="path || (bound ? 'unresolved' : null)" :browse="() => emit('pick',slotId)"
                     @update:model-value="emit('bind',slotId,$event ?? '')" @locate="emit('locate',$event)">
      <template #icon="{ item }">
        <Thumbnail v-if="item" :path="item.id" :model-ref="modelId ? { path:item.id, geometry:modelId } : undefined"/>
        <LIcon v-else :name="slotId === 'model' ? 'vector3' : 'color'"/>
      </template>
    </ResourceField>
  </LPropertyRow>
</template>
<style scoped>
.asset-slot { --slot-size: 25px; }
.icon { --slot-size: 30px; }
.material { --slot-size: 21px; }
.asset-slot :deep(.l-resource-picker) { --l-control-h: calc(var(--slot-size) + 8px); }
/* Keep LResourcePicker's drop cue above the theme's generic field surface. */
.asset-slot :deep(.l-resource[data-over]) {
  background: var(--l-accent-soft);
  box-shadow: inset 0 0 0 2px var(--l-accent);
}
.asset-slot :deep(.l-resource-trigger) { gap: 6px; padding-inline: 5px 7px; }
.asset-slot :deep(.thumbnail) { height: var(--slot-size); flex: 0 0 var(--slot-size); }
.asset-slot :deep(.l-resource-trigger > .l-icon:first-child) { width: var(--slot-size); color: var(--l-text-2); }
.asset-slot :deep(.l-resource-trigger > span:not(.thumbnail)) { font-size: 12px; }
@container l-inspector (max-width: 180px) {
  .asset-slot { --slot-size: 22px; }
  .asset-slot :deep(.l-resource-trigger) { gap: 3px; padding-inline: 4px; }
  .asset-slot :deep(.l-menu-arrow) { width: 14px; }
}
.material :deep(.l-property-label) { padding-inline-start: 10px; position: relative; }
.material :deep(.l-property-label)::before { content: ""; position: absolute; left: 1px; top: 2px; width: 5px; height: 7px;
  border: solid var(--l-line-strong); border-width: 0 0 1px 1px; }
</style>
